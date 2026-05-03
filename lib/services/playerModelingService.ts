import type {
  CoachingInsights,
  DeathImpact,
  EncounterSegment,
  LanePhaseAnalysis,
  ObjectiveTrade,
  PlayerProfileModel,
  PrioritizedMistake,
  RecurringPattern,
  RolePerformanceScore,
  SkillRating,
  TeamfightAnalysis,
  TimelineContext,
} from './analyticsTypes';
import {
  DECISION_MODEL_METADATA,
  ITEM_RECOMMENDATION_MODEL_METADATA,
  PLAYER_MODEL_METADATA,
  WIN_PROBABILITY_MODEL_METADATA,
} from './mlModelService';
import { clamp, round } from './timelineProcessor';
import type { VisionQualityAnalysis, GoldEfficiencyAnalysis } from './analyticsTypes';

function average(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function rankExpectedPerformance(rank?: string): number {
  const value = String(rank || '').toUpperCase();
  if (value.includes('CHALLENGER')) return 94;
  if (value.includes('GRANDMASTER')) return 90;
  if (value.includes('MASTER')) return 84;
  if (value.includes('DIAMOND')) return 76;
  if (value.includes('EMERALD')) return 68;
  if (value.includes('PLATINUM')) return 62;
  if (value.includes('GOLD')) return 54;
  if (value.includes('SILVER')) return 46;
  if (value.includes('BRONZE')) return 38;
  if (value.includes('IRON')) return 30;
  return 55;
}

function ratingLabel(rating: number): string {
  if (rating >= 90) return 'Challenger-level signal';
  if (rating >= 82) return 'Master-level signal';
  if (rating >= 74) return 'Diamond-level signal';
  if (rating >= 66) return 'Emerald-level signal';
  if (rating >= 58) return 'Platinum-level signal';
  if (rating >= 50) return 'Gold-level signal';
  if (rating >= 42) return 'Silver-level signal';
  return 'Bronze/Iron-level signal';
}

function topMistakeLabels(mistakes: PrioritizedMistake[], fallback: string[]): string[] {
  const labels = mistakes.map(mistake => mistake.title).filter(Boolean);
  return (labels.length ? labels : fallback).slice(0, 4);
}

export function buildPlayerProfile(args: {
  ctx: TimelineContext;
  deaths: DeathImpact[];
  trades: ObjectiveTrade[];
  lane: LanePhaseAnalysis;
  vision: VisionQualityAnalysis;
  fights: TeamfightAnalysis[];
  topMistakes: PrioritizedMistake[];
  recurringWeaknesses: string[];
}): PlayerProfileModel {
  const p = args.ctx.target;
  const targetDeaths = args.deaths.filter(death => death.victim.puuid === args.ctx.targetPuuid);
  const highImpactDeaths = targetDeaths.filter(death => death.impactScore >= 58);
  const objectiveDeaths = targetDeaths.filter(death => death.objectiveWithin90s || death.causedObjectiveLoss);
  const sideDeaths = targetDeaths.filter(death => death.deathContext === 'split-pushing' || death.deathContext === 'alone');
  const targetFights = args.fights.filter(fight => fight.killParticipation);
  const teamKills = args.ctx.participants
    .filter(participant => participant.teamId === p.teamId)
    .reduce((sum, participant) => sum + (participant.kills || 0), 0);
  const kp = teamKills ? ((p.kills || 0) + (p.assists || 0)) / teamKills : 0;

  const aggressionScore = Math.round(clamp(kp * 65 + targetFights.length * 6 + (p.kills || 0) * 2 - highImpactDeaths.length * 5, 0, 100));
  const greedScore = Math.round(clamp(sideDeaths.length * 18 + objectiveDeaths.length * 14 + highImpactDeaths.length * 10 - args.vision.visionQualityScore * 0.12, 0, 100));
  const objectiveDisciplineScore = Math.round(clamp(100 - objectiveDeaths.length * 22 - args.trades.filter(trade => trade.classification === 'negative').length * 12, 0, 100));
  const visionDisciplineScore = Math.round(clamp(args.vision.visionQualityScore, 0, 100));
  const fightSelectionScore = Math.round(clamp(100 - highImpactDeaths.length * 18 - args.fights.filter(fight => fight.killParticipation && fight.outcome === 'lost').length * 12, 0, 100));

  let playstyle: PlayerProfileModel['playstyle'] = 'controlled';
  if (greedScore >= 62 && aggressionScore >= 58) playstyle = 'volatile';
  else if (greedScore >= 58) playstyle = 'greedy';
  else if (aggressionScore >= 66) playstyle = 'aggressive';
  else if (aggressionScore <= 35 && kp < 0.42) playstyle = 'passive';
  else if (objectiveDisciplineScore >= 72 && args.vision.visionQualityScore >= 58) playstyle = 'objective-focused';

  const roleWeaknesses = [
    objectiveDisciplineScore < 55 ? 'objective timing discipline' : null,
    fightSelectionScore < 55 ? 'fight selection after first contact' : null,
    args.lane.laneScore < 48 ? 'lane economy and recall timing' : null,
    visionDisciplineScore < 50 ? 'objective vision setup' : null,
    greedScore >= 58 ? 'overstaying for low-value waves' : null,
  ].filter(Boolean) as string[];

  const championPoolHints = [
    `${p.championName || 'Champion'} ${p.teamPosition || p.individualPosition || 'role'} profile: ${playstyle}.`,
    aggressionScore >= 60
      ? 'Use aggression from fog and objective entrances, not from visible lane positions.'
      : 'Look for more proactive windows when wave state and objective timer are favorable.',
  ];

  return {
    playstyle,
    aggressionScore,
    greedScore,
    objectiveDisciplineScore,
    visionDisciplineScore,
    fightSelectionScore,
    roleWeaknesses: roleWeaknesses.length ? roleWeaknesses : ['conversion after winning pressure'],
    recurringMistakes: topMistakeLabels(args.topMistakes, args.recurringWeaknesses),
    championPoolHints,
  };
}

export function mineRecurringPatterns(args: {
  ctx: TimelineContext;
  deaths: DeathImpact[];
  trades: ObjectiveTrade[];
  fights: TeamfightAnalysis[];
  mistakes: PrioritizedMistake[];
}): RecurringPattern[] {
  const targetDeaths = args.deaths.filter(death => death.victim.puuid === args.ctx.targetPuuid);
  const patterns: RecurringPattern[] = [];
  const objectiveDeaths = targetDeaths.filter(death => death.objectiveWithin90s || death.causedObjectiveLoss);
  if (objectiveDeaths.length) {
    patterns.push({
      id: 'pattern-death-objective-window',
      pattern: 'death -> objective window -> enemy map reward',
      frequency: objectiveDeaths.length,
      averageImpact: Math.round(average(objectiveDeaths.map(death => death.impactScore))),
      examples: objectiveDeaths.slice(0, 3).map(death => ({ time: death.time, context: death.explanation })),
      recommendation: 'In the 90 seconds before a neutral objective or exposed tower, spend pressure on vision and reset timing instead of another wave or chase.',
      confidence: round(clamp(0.5 + objectiveDeaths.length * 0.12, 0.5, 0.9), 2),
    });
  }

  const sideDeaths = targetDeaths.filter(death => death.deathContext === 'split-pushing' || death.deathContext === 'alone');
  if (sideDeaths.length >= 2) {
    patterns.push({
      id: 'pattern-visible-side-lane',
      pattern: 'side push -> stayed visible -> collapse death',
      frequency: sideDeaths.length,
      averageImpact: Math.round(average(sideDeaths.map(death => death.impactScore))),
      examples: sideDeaths.slice(0, 3).map(death => ({ time: death.time, context: death.explanation })),
      recommendation: 'Crash one wave, disappear into fog, then choose flank/reset/invade. Do not hit the next wave while jungle and support are missing.',
      confidence: round(clamp(0.52 + sideDeaths.length * 0.1, 0.52, 0.86), 2),
    });
  }

  const negativeTrades = args.trades.filter(trade => trade.classification === 'negative');
  if (negativeTrades.length) {
    patterns.push({
      id: 'pattern-negative-objective-trade',
      pattern: 'active play -> worse cross-map trade',
      frequency: negativeTrades.length,
      averageImpact: Math.round(average(negativeTrades.map(trade => Math.abs(trade.score) * 18 + 35))),
      examples: negativeTrades.slice(0, 3).map(trade => ({ time: trade.time, context: trade.explanation })),
      recommendation: 'Before chasing, name the payment: tower, dragon, Baron, vision line, or reset. If the enemy payment is bigger, cancel the chase.',
      confidence: round(clamp(0.48 + negativeTrades.length * 0.11, 0.48, 0.84), 2),
    });
  }

  const lostFights = args.fights.filter(fight => fight.killParticipation && fight.outcome === 'lost');
  if (lostFights.length >= 2) {
    patterns.push({
      id: 'pattern-lost-fight-selection',
      pattern: 'joined fight -> lost bodies -> no objective conversion',
      frequency: lostFights.length,
      averageImpact: Math.round(average(lostFights.map(fight => 100 - fight.playerContributionScore))),
      examples: lostFights.slice(0, 3).map(fight => ({ time: fight.startTime, context: fight.explanation })),
      recommendation: 'Only join fights with numbers, first move, or a named objective payoff. If none exist, clear wave and reset vision.',
      confidence: round(clamp(0.45 + lostFights.length * 0.1, 0.45, 0.82), 2),
    });
  }

  if (!patterns.length) {
    patterns.push({
      id: 'pattern-pressure-conversion',
      pattern: 'pressure created -> payoff unclear',
      frequency: Math.max(1, args.mistakes.length),
      averageImpact: Math.round(average(args.mistakes.map(mistake => mistake.impactScore)) || 35),
      examples: args.mistakes.slice(0, 2).map(mistake => ({ time: mistake.time, context: mistake.evidence })),
      recommendation: 'After every winning moment, immediately choose the next payment: wave, plate, tower, neutral objective, jungle camp, reset, or vision.',
      confidence: 0.45,
    });
  }

  return patterns
    .sort((a, b) => b.averageImpact - a.averageImpact)
    .slice(0, 4);
}

export function rateSkill(args: {
  rank?: string;
  performanceScore: number;
  roleScore: RolePerformanceScore;
  lane: LanePhaseAnalysis;
  vision: VisionQualityAnalysis;
  gold: GoldEfficiencyAnalysis;
  mistakes: PrioritizedMistake[];
}): SkillRating {
  const expectedPerformance = rankExpectedPerformance(args.rank);
  const mistakePenalty = average(args.mistakes.map(mistake => mistake.impactScore)) * 0.16;
  const actualPerformance = round(clamp(
    args.performanceScore * 0.42
    + args.roleScore.score * 0.24
    + args.lane.laneScore * 0.12
    + args.vision.visionQualityScore * 0.1
    + args.gold.score * 0.12
    - mistakePenalty,
    0,
    100,
  ), 1);
  const deviation = round(actualPerformance - expectedPerformance, 1);
  const rating = Math.round(clamp((actualPerformance * 0.72) + (expectedPerformance * 0.28), 0, 100));
  return {
    rating,
    label: ratingLabel(rating),
    confidence: round(clamp(0.52 + args.mistakes.length * 0.04, 0.52, 0.74), 2),
    expectedPerformance,
    actualPerformance,
    deviation,
    explanation: deviation >= 6
      ? 'This match performed above the baseline expected for the supplied rank.'
      : deviation <= -6
        ? 'This match performed below the supplied rank baseline, mainly due to high-impact decisions.'
        : 'This match was close to the supplied rank baseline; improvements are mostly decision quality, not mechanics volume.',
  };
}

export function buildCoachingInsights(args: {
  playerProfile: PlayerProfileModel;
  recurringPatterns: RecurringPattern[];
  encounterSegments: EncounterSegment[];
  skillRating: SkillRating;
  topMistakes: PrioritizedMistake[];
  itemModelConfidence?: number;
  improvementFocusFallback: string[];
}): CoachingInsights {
  const averageMistakeImpact = average(args.topMistakes.map(mistake => mistake.impactScore));
  const decisionAccuracy = Math.round(clamp(100 - averageMistakeImpact * 0.68 - args.topMistakes.length * 3, 0, 100));
  const improvementFocus = [
    ...args.topMistakes.map(mistake => mistake.bestAction || mistake.practicalFix),
    ...args.recurringPatterns.map(pattern => pattern.recommendation),
    ...args.improvementFocusFallback,
  ].filter(Boolean).slice(0, 5);

  return {
    decisionAccuracy,
    playstyle: args.playerProfile.playstyle,
    skillRating: args.skillRating,
    improvementFocus,
    playerProfile: args.playerProfile,
    recurringPatterns: args.recurringPatterns,
    encounterSegments: args.encounterSegments,
    modelMetadata: {
      winProbability: WIN_PROBABILITY_MODEL_METADATA,
      decisionEngine: DECISION_MODEL_METADATA,
      itemRecommendation: {
        ...ITEM_RECOMMENDATION_MODEL_METADATA,
        confidence: round(args.itemModelConfidence ?? ITEM_RECOMMENDATION_MODEL_METADATA.confidence, 2),
      },
      playerModeling: PLAYER_MODEL_METADATA,
    },
  };
}
