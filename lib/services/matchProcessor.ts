import type {
  AdvancedMatchAnalysis,
  DeathImpact,
  LanePhaseAnalysis,
  ObjectiveTrade,
  PrioritizedMistake,
  RolePerformanceScore,
  TeamfightAnalysis,
  TimelineContext,
} from './analyticsTypes';
import { buildAiCoachInput, buildAiCoachSummary } from './aiCoachService';
import { enrichMistakesWithDecisionEngine } from './decisionEngineService';
import { analyzeDeaths, deathPatternAdvice, summarizeDeathForMistake } from './deathAnalyzer';
import { segmentEncounters } from './encounterSegmentationService';
import { evaluateGoldEfficiency } from './goldEfficiencyService';
import { analyzeObjectiveTrades, detectKillChaseTrades, objectiveSummary } from './objectiveAnalyzer';
import {
  buildCoachingInsights,
  buildPlayerProfile,
  mineRecurringPatterns,
  rateSkill,
} from './playerModelingService';
import { detectTeamfights, teamfightSummary } from './teamfightAnalyzer';
import {
  buildTimelineContext,
  clamp,
  eventOwnerTeam,
  formatTimestamp,
  getFrameAtMinute,
  participantName,
  participantStatsAtMinute,
  playerRef,
  round,
} from './timelineProcessor';
import { analyzeVisionQuality } from './visionAnalyzer';
import {
  biggestSwings,
  calculateWinProbabilityTimeline,
  detectComebackAndThrowWindows,
  detectMomentumShifts,
} from './winProbabilityService';
import type { AnalyticsInput } from './analyticsTypes';

function laneOpponent(ctx: TimelineContext): any | null {
  const role = ctx.target?.teamPosition || ctx.target?.individualPosition;
  return ctx.participants.find(p => p.teamId !== ctx.targetTeamId && (p.teamPosition || p.individualPosition) === role) || null;
}

function countEventsForParticipant(ctx: TimelineContext, participantId: number, type: string, maxMinute: number): number {
  return ctx.events.filter(e => e.type === type && e.participantId === participantId && (e.timestamp || 0) <= maxMinute * 60000).length;
}

export function analyzeLanePhase(ctx: TimelineContext): LanePhaseAnalysis {
  const p = ctx.target;
  const opponent = laneOpponent(ctx);
  const p5 = participantStatsAtMinute(ctx, p.participantId, 5);
  const p10 = participantStatsAtMinute(ctx, p.participantId, 10);
  const p14 = participantStatsAtMinute(ctx, p.participantId, 14);
  const o5 = opponent ? participantStatsAtMinute(ctx, opponent.participantId, 5) : { totalGold: 0, xp: 0, cs: 0 };
  const o10 = opponent ? participantStatsAtMinute(ctx, opponent.participantId, 10) : { totalGold: 0, xp: 0, cs: 0 };
  const o14 = opponent ? participantStatsAtMinute(ctx, opponent.participantId, 14) : { totalGold: 0, xp: 0, cs: 0 };
  const before14Kills = ctx.killEvents.filter(e => (e.timestamp || 0) <= 14 * 60000);
  const deathsBefore14 = before14Kills.filter(e => e.victimId === p.participantId).length;
  const soloKillsBefore14 = before14Kills.filter(e => e.killerId === p.participantId && (e.assistingParticipantIds || []).length === 0).length;
  const jungleIds = ctx.participants.filter(x => x.teamPosition === 'JUNGLE' || x.individualPosition === 'JUNGLE').map(x => x.participantId);
  const jungleGanksReceived = before14Kills.filter(e => e.victimId === p.participantId && [e.killerId, ...(e.assistingParticipantIds || [])].some((id: number) => jungleIds.includes(id))).length;
  const recallProxyCount = countEventsForParticipant(ctx, p.participantId, 'ITEM_PURCHASED', 14);
  const platesBefore14 = ctx.events.filter(e => e.type === 'TURRET_PLATE_DESTROYED' && (e.timestamp || 0) <= 14 * 60000);
  const platesGained = platesBefore14.filter(e => eventOwnerTeam(ctx, e) === ctx.targetTeamId).length;
  const platesLost = platesBefore14.filter(e => eventOwnerTeam(ctx, e) === ctx.enemyTeamId).length;

  const goldDiffAt14 = p14.totalGold - o14.totalGold;
  const xpDiffAt14 = p14.xp - o14.xp;
  const csPerMin14 = round(p14.cs / 14, 1);
  let score = 50;
  score += clamp(goldDiffAt14 / 55, -18, 22);
  score += clamp(xpDiffAt14 / 90, -12, 14);
  score += clamp((p14.cs - o14.cs) * 1.1, -12, 12);
  score += soloKillsBefore14 * 8;
  score += (platesGained - platesLost) * 4;
  score -= deathsBefore14 * 10;
  score -= jungleGanksReceived * 3;
  score = Math.round(clamp(score, 0, 100));

  const feedback: string[] = [];
  if (goldDiffAt14 >= 600) feedback.push('You created a meaningful lane gold lead by 14 minutes.');
  if (goldDiffAt14 <= -600) feedback.push('Lane economy fell behind; stabilize waves before forcing roams.');
  if (deathsBefore14 > 1) feedback.push('Early deaths damaged lane tempo and made objective setup harder.');
  if (soloKillsBefore14 > 0) feedback.push('You found solo-kill pressure; convert it faster into plates or river control.');
  if (csPerMin14 < 6 && p.teamPosition !== 'UTILITY') feedback.push('CS baseline before 14 minutes was low for your role.');
  if (feedback.length === 0) feedback.push('Lane phase was stable; look for cleaner conversion after first push or recall.');

  return {
    laneScore: score,
    laneOpponent: opponent ? playerRef(opponent) : null,
    csPerMin14,
    goldDiffAt5: (p5.totalGold || 0) - (o5.totalGold || 0),
    goldDiffAt10: (p10.totalGold || 0) - (o10.totalGold || 0),
    goldDiffAt14,
    xpDiffAt5: (p5.xp || 0) - (o5.xp || 0),
    xpDiffAt10: (p10.xp || 0) - (o10.xp || 0),
    xpDiffAt14,
    deathsBefore14,
    soloKillsBefore14,
    jungleGanksReceived,
    recallProxyCount,
    platesGained,
    platesLost,
    feedback,
  };
}

function roleWeights(role: string): Record<string, number> {
  return {
    TOP: { cs: 0.2, sidePressure: 0.22, deaths: 0.2, damageTaken: 0.12, towerPressure: 0.26 },
    JUNGLE: { objective: 0.34, gank: 0.2, farm: 0.14, vision: 0.16, deaths: 0.16 },
    MIDDLE: { roam: 0.22, cs: 0.18, damage: 0.2, deaths: 0.2, objectiveSetup: 0.2 },
    BOTTOM: { damageGold: 0.3, positioning: 0.24, cs: 0.2, survival: 0.16, teamfight: 0.1 },
    UTILITY: { vision: 0.34, roam: 0.18, engage: 0.18, deaths: 0.16, objectiveSetup: 0.14 },
  }[role] || { cs: 0.2, damage: 0.2, deaths: 0.2, vision: 0.2, objective: 0.2 };
}

export function scoreRolePerformance(ctx: TimelineContext, lane: LanePhaseAnalysis, vision: any, deaths: DeathImpact[], fights: TeamfightAnalysis[], objectiveTrades: ObjectiveTrade[], goldScore: number): RolePerformanceScore {
  const p = ctx.target;
  const role = p.teamPosition || p.individualPosition || 'UNKNOWN';
  const durationMin = Math.max(1, ctx.durationMs / 60000);
  const csPerMin = ((p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0)) / durationMin;
  const teamKills = ctx.participants.filter(x => x.teamId === p.teamId).reduce((sum, x) => sum + (x.kills || 0), 0);
  const kp = teamKills ? (p.kills + p.assists) / teamKills : 0;
  const deathScore = clamp(100 - p.deaths * 8 - deaths.filter(d => d.victim.puuid === p.puuid && d.impactScore >= 58).length * 10, 0, 100);
  const components: Record<string, number> = {
    cs: clamp(csPerMin * 12, 0, 100),
    sidePressure: clamp((p.damageDealtToTurrets || p.damageDealtToBuildings || 0) / 100, 0, 100),
    deaths: deathScore,
    damageTaken: clamp((p.totalDamageTaken || 0) / Math.max(1, p.deaths + 4) / 180, 0, 100),
    towerPressure: clamp((p.damageDealtToTurrets || p.damageDealtToBuildings || 0) / 90, 0, 100),
    objective: clamp(objectiveTrades.filter(t => t.teamId === p.teamId && t.classification === 'positive').length * 20 + (p.damageDealtToObjectives || 0) / 250, 0, 100),
    gank: clamp(kp * 100, 0, 100),
    farm: clamp(csPerMin * 12, 0, 100),
    vision: vision.visionQualityScore,
    roam: clamp(kp * 80 + fights.filter(f => f.killParticipation).length * 4, 0, 100),
    damage: clamp((p.totalDamageDealtToChampions || 0) / Math.max(1, p.goldEarned || 1) * 650, 0, 100),
    objectiveSetup: clamp(vision.visionBeforeDragonBaron * 12 + objectiveTrades.filter(t => t.classification === 'positive').length * 8, 0, 100),
    damageGold: goldScore,
    positioning: deathScore,
    survival: deathScore,
    teamfight: clamp(fights.filter(f => f.killParticipation && f.outcome === 'won').length * 18 + fights.filter(f => f.killParticipation).length * 5, 0, 100),
    engage: clamp(fights.filter(f => f.killParticipation).length * 12 + kp * 45, 0, 100),
  };

  const weights = roleWeights(role);
  const score = Math.round(Object.entries(weights).reduce((sum, [key, weight]) => sum + (components[key] || 0) * weight, 0));
  const feedback: string[] = [];
  if (score >= 75) feedback.push(`Strong ${role} profile: your role-specific outputs were above expectation.`);
  else if (score >= 55) feedback.push(`Playable ${role} profile, but the review has clear optimization points.`);
  else feedback.push(`${role} impact was below expectation; prioritize the lowest component first.`);
  const weakest = Object.entries(weights).sort((a, b) => (components[a[0]] || 0) - (components[b[0]] || 0))[0]?.[0];
  if (weakest) feedback.push(`Lowest weighted component: ${weakest}.`);

  return {
    role,
    score,
    label: score >= 75 ? 'strong' : score >= 55 ? 'stable' : score >= 40 ? 'struggling' : 'critical',
    components: Object.fromEntries(Object.keys(weights).map(key => [key, Math.round(components[key] || 0)])),
    feedback,
  };
}

function mistakeFromDeath(death: DeathImpact): PrioritizedMistake {
  return {
    id: `mistake-${death.id}`,
    time: death.time,
    title: `${death.classification}: ${death.deathContext} death`,
    impactScore: death.impactScore,
    source: 'death',
    evidence: summarizeDeathForMistake(death),
    practicalFix: death.objectiveWithin90s
      ? 'Before objective timers, give the wave and live. Your body is worth more than one extra side-lane wave.'
      : 'Track missing enemies before showing; push once, disappear, and only re-enter with an exit path.',
  };
}

function prioritizeMistakes(args: {
  deaths: DeathImpact[];
  trades: ObjectiveTrade[];
  momentumShifts: any[];
  fights: TeamfightAnalysis[];
  targetPuuid: string;
}): PrioritizedMistake[] {
  const mistakes: PrioritizedMistake[] = [];
  args.deaths
    .filter(d => d.victim.puuid === args.targetPuuid && d.impactScore >= 32)
    .slice(0, 6)
    .forEach(d => mistakes.push(mistakeFromDeath(d)));

  args.trades
    .filter(t => t.classification === 'negative')
    .slice(0, 4)
    .forEach(t => mistakes.push({
      id: `mistake-${t.id}`,
      time: t.time,
      title: 'Negative objective trade',
      impactScore: Math.round(Math.min(100, Math.abs(t.score) * 18 + 35)),
      source: 'objective',
      evidence: t.explanation,
      practicalFix: 'Name the trade before starting it. If the enemy response is worth more, reset and contest vision instead.',
    }));

  args.momentumShifts
    .filter(s => s.delta <= -7)
    .slice(0, 4)
    .forEach(s => mistakes.push({
      id: `mistake-shift-${s.startMinute}-${s.endMinute}`,
      time: `${s.startMinute}-${s.endMinute}m`,
      title: s.classification || 'Momentum mistake',
      impactScore: Math.round(Math.abs(s.delta) * 5),
      source: 'momentum',
      evidence: s.reason || s.events?.[0] || 'Large negative win probability swing.',
      practicalFix: 'Pause after a lost event: clear wave, set vision, and only fight again when cooldowns and numbers are restored.',
    }));

  return mistakes
    .sort((a, b) => b.impactScore - a.impactScore)
    .slice(0, 3);
}

function recurringWeaknesses(deaths: DeathImpact[], trades: ObjectiveTrade[], lane: LanePhaseAnalysis, vision: any): string[] {
  const weaknesses: string[] = [];
  const targetDeaths = deaths.filter(d => d.targetInvolved && d.victim.puuid);
  if (targetDeaths.filter(d => d.objectiveWithin90s).length >= 1) weaknesses.push('dying before objective windows');
  if (targetDeaths.filter(d => d.deathContext === 'alone' || d.deathContext === 'split-pushing').length >= 2) weaknesses.push('overstaying alone on side waves');
  if (trades.filter(t => t.classification === 'negative').length >= 2) weaknesses.push('negative objective trades');
  if (lane.laneScore < 45) weaknesses.push('lane phase economy deficit');
  if (vision.visionQualityScore < 50) weaknesses.push('late or low-value objective vision');
  if (weaknesses.length === 0) weaknesses.push('conversion after winning moments');
  return weaknesses.slice(0, 5);
}

export function processMatchAnalysis(input: AnalyticsInput): AdvancedMatchAnalysis {
  const ctx = buildTimelineContext(input.match, input.timeline, input.targetPuuid);
  const fallbackNotes: string[] = [];
  if (!input.timeline) fallbackNotes.push('Timeline unavailable; algorithms fell back to final Match-V5 participant stats where possible.');
  if (!ctx.frames.length) fallbackNotes.push('No per-minute participant frames were available, so minute-level estimates are reduced fidelity.');

  const winProbabilityByMinute = calculateWinProbabilityTimeline(ctx);
  const momentumShifts = detectMomentumShifts(ctx, winProbabilityByMinute);
  const { biggestPositiveSwings, biggestNegativeSwings } = biggestSwings(momentumShifts);
  const { comebackWindows, throwWindows } = detectComebackAndThrowWindows(ctx, winProbabilityByMinute);
  const deaths = analyzeDeaths(ctx);
  const lanePhase = analyzeLanePhase(ctx);
  const objectiveTrades = [...analyzeObjectiveTrades(ctx), ...detectKillChaseTrades(ctx)]
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
    .slice(0, 12);
  const visionReview = analyzeVisionQuality(ctx);
  const fights = detectTeamfights(ctx);
  const goldEfficiency = evaluateGoldEfficiency(ctx, fights);
  const roleScore = scoreRolePerformance(ctx, lanePhase, visionReview, deaths, fights, objectiveTrades, goldEfficiency.score);
  const targetDeaths = deaths.filter(d => d.victim.puuid === input.targetPuuid);
  const topMistakes = enrichMistakesWithDecisionEngine({
    ctx,
    mistakes: prioritizeMistakes({ deaths, trades: objectiveTrades, momentumShifts, fights, targetPuuid: input.targetPuuid }),
    winProbability: winProbabilityByMinute,
    deaths,
    trades: objectiveTrades,
    momentumShifts,
  });
  const weaknesses = recurringWeaknesses(targetDeaths, objectiveTrades, lanePhase, visionReview);
  const targetRef = playerRef(ctx.target);
  const performanceScore = Math.round(clamp(
    roleScore.score * 0.38
    + lanePhase.laneScore * 0.15
    + visionReview.visionQualityScore * 0.12
    + goldEfficiency.score * 0.15
    + (100 - Math.min(100, targetDeaths.reduce((sum, d) => sum + d.impactScore, 0) / Math.max(1, targetDeaths.length || 1))) * 0.12
    + (fights[0]?.playerContributionScore || 50) * 0.08,
    0,
    100,
  ));
  const encounterSegments = segmentEncounters({
    ctx,
    fights,
    trades: objectiveTrades,
    deaths,
  });
  const playerProfile = buildPlayerProfile({
    ctx,
    deaths,
    trades: objectiveTrades,
    lane: lanePhase,
    vision: visionReview,
    fights,
    topMistakes,
    recurringWeaknesses: weaknesses,
  });
  const recurringPatterns = mineRecurringPatterns({
    ctx,
    deaths,
    trades: objectiveTrades,
    fights,
    mistakes: topMistakes,
  });
  const skillRating = rateSkill({
    rank: input.rank,
    performanceScore,
    roleScore,
    lane: lanePhase,
    vision: visionReview,
    gold: goldEfficiency,
    mistakes: topMistakes,
  });
  const insights = buildCoachingInsights({
    playerProfile,
    recurringPatterns,
    encounterSegments,
    skillRating,
    topMistakes,
    improvementFocusFallback: weaknesses,
  });

  const partial: Partial<AdvancedMatchAnalysis> = {
    biggestPositiveSwings,
    biggestNegativeSwings,
    comebackWindows,
    throwWindows,
    momentumShifts,
    deathReview: { allDeaths: deaths, targetDeaths },
    objectiveReview: { trades: objectiveTrades, summary: objectiveSummary(objectiveTrades) },
    recurringWeaknesses: weaknesses,
    encounterSegments,
    playerProfile,
    recurringPatterns,
    insights,
  };
  const aiCoachInput = buildAiCoachInput({
    ctx,
    lanePhase,
    fights,
    topMistakes,
    roleScore,
    analysis: partial,
    rank: input.rank,
  });
  const aiCoachSummary = buildAiCoachSummary(aiCoachInput);

  return {
    version: '1.0.0',
    source: 'riot_match_v5_timeline_rule_engine',
    generatedAt: new Date().toISOString(),
    player: targetRef,
    performanceScore,
    playerPerformanceScores: {
      [input.targetPuuid]: roleScore,
    },
    winProbabilityByMinute,
    biggestPositiveSwings,
    biggestNegativeSwings,
    comebackWindows,
    throwWindows,
    momentumShifts,
    deathReview: {
      allDeaths: deaths,
      targetDeaths,
    },
    lanePhase,
    visionReview: {
      ...visionReview,
      advice: [...visionReview.advice, ...deathPatternAdvice(deaths, input.targetPuuid)].slice(0, 5),
    },
    objectiveReview: {
      trades: objectiveTrades,
      summary: objectiveSummary(objectiveTrades),
    },
    teamfightReview: {
      fights,
      summary: teamfightSummary(fights),
    },
    goldEfficiency,
    topMistakes,
    recurringWeaknesses: weaknesses,
    encounterSegments,
    playerProfile,
    recurringPatterns,
    insights,
    aiCoachInput,
    aiCoachSummary,
    fallbackNotes,
  };
}

export function compactAnalysisForStorage(analysis: AdvancedMatchAnalysis): Record<string, any> {
  return {
    version: analysis.version,
    generatedAt: analysis.generatedAt,
    player: analysis.player,
    performanceScore: analysis.performanceScore,
    winProbabilityByMinute: analysis.winProbabilityByMinute,
    biggestPositiveSwings: analysis.biggestPositiveSwings,
    biggestNegativeSwings: analysis.biggestNegativeSwings,
    comebackWindows: analysis.comebackWindows,
    throwWindows: analysis.throwWindows,
    momentumShifts: analysis.momentumShifts,
    deathReview: analysis.deathReview,
    lanePhase: analysis.lanePhase,
    visionReview: analysis.visionReview,
    objectiveReview: analysis.objectiveReview,
    teamfightReview: analysis.teamfightReview,
    goldEfficiency: analysis.goldEfficiency,
    itemBuildReview: analysis.itemBuildReview,
    topMistakes: analysis.topMistakes,
    recurringWeaknesses: analysis.recurringWeaknesses,
    encounterSegments: analysis.encounterSegments,
    playerProfile: analysis.playerProfile,
    recurringPatterns: analysis.recurringPatterns,
    insights: analysis.insights,
    aiCoachInput: analysis.aiCoachInput,
    aiCoachSummary: analysis.aiCoachSummary,
    fallbackNotes: analysis.fallbackNotes,
  };
}
