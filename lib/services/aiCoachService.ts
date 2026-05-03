import type {
  AdvancedMatchAnalysis,
  AiCoachStructuredInput,
  AiCoachSummary,
  LanePhaseAnalysis,
  PrioritizedMistake,
  RolePerformanceScore,
  TeamfightAnalysis,
  TimelineContext,
} from './analyticsTypes';
import { participantName, roleLabel } from './timelineProcessor';

export function buildAiCoachInput(args: {
  ctx: TimelineContext;
  lanePhase: LanePhaseAnalysis;
  fights: TeamfightAnalysis[];
  topMistakes: PrioritizedMistake[];
  roleScore: RolePerformanceScore;
  analysis: Partial<AdvancedMatchAnalysis>;
  rank?: string;
}): AiCoachStructuredInput {
  const { ctx, lanePhase, fights, topMistakes, roleScore, analysis, rank } = args;
  const p = ctx.target;
  const opponent = lanePhase.laneOpponent;
  const enemyTeam = Object.values(ctx.participantById || {})
    .filter((participant: any) => participant?.teamId !== p.teamId)
    .map((participant: any) => participant?.championName)
    .filter(Boolean);
  return {
    matchOverview: {
      matchId: ctx.match?.metadata?.matchId,
      durationMinutes: Math.round(ctx.durationMs / 60000),
      result: p.win ? 'win' : 'loss',
      platform: ctx.match?.info?.platformId,
    },
    playerIdentity: {
      name: participantName(p),
      champion: p.championName,
      role: roleLabel(p.teamPosition || p.individualPosition),
      rank: rank || 'unknown',
    },
    enemyTeam,
    laneMatchup: {
      opponent: opponent ? `${opponent.champion} (${opponent.name})` : 'unknown',
      laneScore: lanePhase.laneScore,
      goldDiffAt14: lanePhase.goldDiffAt14,
      xpDiffAt14: lanePhase.xpDiffAt14,
      deathsBefore14: lanePhase.deathsBefore14,
      soloKillsBefore14: lanePhase.soloKillsBefore14,
    },
    finalStats: {
      kda: `${p.kills}/${p.deaths}/${p.assists}`,
      gold: p.goldEarned,
      damage: p.totalDamageDealtToChampions,
      damageTaken: p.totalDamageTaken,
      cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
      visionScore: p.visionScore,
    },
    timelineSummary: {
      biggestPositiveSwings: analysis.biggestPositiveSwings?.slice(0, 3),
      biggestNegativeSwings: analysis.biggestNegativeSwings?.slice(0, 3),
      comebackWindows: analysis.comebackWindows,
      throwWindows: analysis.throwWindows,
    },
    keyFights: fights.slice(0, 4).map(f => ({
      time: f.startTime,
      outcome: f.outcome,
      location: f.location,
      contribution: f.playerContributionScore,
      objectiveContext: f.objectiveContext,
      explanation: f.explanation,
    })),
    keyDeaths: analysis.deathReview?.targetDeaths?.slice(0, 5).map(d => ({
      time: d.time,
      classification: d.classification,
      impactScore: d.impactScore,
      context: d.deathContext,
      mapLocation: d.mapLocation,
      waveState: d.waveState,
      killer: d.killer,
      shutdownValue: d.shutdownValue,
      objectiveWithin90s: d.objectiveWithin90s,
      objectiveLoss: d.causedObjectiveLoss,
      towerLoss: d.causedTowerLoss,
      explanation: d.explanation,
    })) || [],
    objectiveTrades: analysis.objectiveReview?.trades?.slice(0, 5) || [],
    winProbabilitySwings: analysis.momentumShifts?.slice(0, 5) || [],
    prioritizedMistakes: topMistakes,
    roleBasedScore: roleScore,
    recurringWeaknesses: analysis.recurringWeaknesses || [],
    playerProfile: analysis.playerProfile,
    recurringPatterns: analysis.recurringPatterns,
    encounterSegments: analysis.encounterSegments?.slice(0, 8),
    insights: analysis.insights ? {
      decisionAccuracy: analysis.insights.decisionAccuracy,
      playstyle: analysis.insights.playstyle,
      skillRating: analysis.insights.skillRating,
      improvementFocus: analysis.insights.improvementFocus,
      modelMetadata: analysis.insights.modelMetadata,
    } : undefined,
  };
}

function enemyList(input: AiCoachStructuredInput): string {
  return (input.enemyTeam || []).slice(0, 5).join(', ') || 'the enemy comp';
}

function laneOpponentName(input: AiCoachStructuredInput): string {
  return String(input.laneMatchup?.opponent || 'your lane opponent').split(' (')[0];
}

function findDeath(input: AiCoachStructuredInput, time: string): any | null {
  return input.keyDeaths.find((death: any) => death.time === time) || null;
}

function winFields(mistake: PrioritizedMistake) {
  return {
    winProbabilityBefore: mistake.winProbabilityBefore,
    winProbabilityAfter: mistake.winProbabilityAfter,
    impactExplanation: mistake.winImpactExplanation || mistake.decisionContext?.impactExplanation,
    chosenActionEstimate: mistake.decisionContext?.chosenActionEstimate,
    bestActionEstimate: mistake.decisionContext?.bestActionEstimate,
    actionSimulations: mistake.decisionContext?.simulations?.slice(0, 3),
    decisionDrivers: mistake.decisionContext?.xai?.slice(0, 3),
  };
}

function coachEntryForDeath(input: AiCoachStructuredInput, mistake: PrioritizedMistake, index: number) {
  const champion = input.playerIdentity.champion || 'your champion';
  const role = input.playerIdentity.role || 'your role';
  const opponent = laneOpponentName(input);
  const death = findDeath(input, mistake.time);
  const killer = death?.killer?.champion ? ` to ${death.killer.champion}` : '';
  const location = death?.mapLocation || 'unknown area';
  const context = death
    ? `${mistake.time}: ${champion} died ${death.context} at ${location}${killer}. ${death.shutdownValue ? `You gave ${death.shutdownValue} shutdown gold. ` : ''}${death.objectiveLoss ? 'The enemy converted the death into map value.' : ''}`.trim()
    : `${mistake.time}: ${mistake.evidence}`;
  const sideLane = death?.context === 'split-pushing' || location === 'top lane' || location === 'bot lane';
  const objectiveDeath = Boolean(death?.objectiveWithin90s || death?.objectiveLoss || death?.towerLoss);

  let biggestMistake = `${mistake.time}: ${mistake.title}`;
  let whyItWasBad = `As ${champion} ${role}, you cannot spend your pressure by dying after showing first. Against ${enemyList(input)}, every death removes your fog threat and lets ${opponent} play the next wave/objective without respecting your flank.`;
  let whatToDoInstead = `Clear the wave once, leave vision, and make the enemy guess whether ${champion} is moving to flank or collapsing on mid. Only re-enter if you know the closest two enemies cannot punish you.`;
  let whenToApplyNextGame = `Any time you are on side wave after 14 minutes and two enemy champions are missing.`;

  if (objectiveDeath) {
    biggestMistake = `${mistake.time}: dying before the map reward was decided`;
    whyItWasBad = `Your death removed ${champion}'s flank threat right before a tower or objective sequence. That gives ${enemyList(input)} permission to walk in first, clear vision, and force your team to give the reward or fight 4v5.`;
    whatToDoInstead = `Give the extra wave, reset through fog, and arrive first to the objective entrance. If you cannot one-shot from fog, your job is to threaten the angle until your team can claim vision.`;
    whenToApplyNextGame = `In the 90 seconds before dragon, Baron, Herald, or a tower siege.`;
  } else if (sideLane) {
    biggestMistake = `${mistake.time}: overstaying visible in side lane`;
    whyItWasBad = `${champion} side pressure works when you crash the wave and disappear. Staying visible tells ${enemyList(input)} exactly where to collapse, so your mobility becomes a trap instead of a threat.`;
    whatToDoInstead = `Push one wave, path over a wall into fog, then choose between flanking mid, invading camps, or resetting. Do not hit the next wave until you have seen the enemy jungle/support.`;
    whenToApplyNextGame = `Whenever you finish a side wave and the next wave is past river.`;
  } else if (index === 0) {
    biggestMistake = `${mistake.time}: taking the fight before checking the reward`;
    whyItWasBad = `The fight only matters if it becomes a tower, objective, or clean reset. As ${champion}, forcing without a named reward turns your burst window into a coin flip.`;
    whatToDoInstead = `Before committing, say the reward: kill into tower, kill into dragon, or no fight. If there is no reward, hold fog and make them walk into you.`;
    whenToApplyNextGame = `Before every mid-game engage when your ultimate or main combo is available.`;
  }

  return {
    time: mistake.time,
    context,
    biggestMistake,
    whyItWasBad: `${whyItWasBad} ${mistake.winImpactExplanation || ''}`.trim(),
    whatToDoInstead: mistake.bestAction || whatToDoInstead,
    whenToApplyNextGame,
    mistake: biggestMistake,
    whatShouldHaveBeenDone: mistake.bestAction || whatToDoInstead,
    ...winFields(mistake),
  };
}

function coachEntryForObjective(input: AiCoachStructuredInput, mistake: PrioritizedMistake) {
  const champion = input.playerIdentity.champion || 'your champion';
  const role = input.playerIdentity.role || 'your role';
  return {
    time: mistake.time,
    context: `${mistake.time}: ${mistake.evidence}`,
    biggestMistake: `${mistake.time}: accepting a losing objective trade`,
    whyItWasBad: `As ${champion} ${role}, your pressure has to buy a better map payment. This sequence gave the enemy a higher-value response, so your team lost tempo even if the first play looked active. ${mistake.winImpactExplanation || ''}`.trim(),
    whatToDoInstead: mistake.bestAction || `Call the trade before starting it. If the enemy response is worth more, stop chasing, push mid first, and move into river vision before they start the objective.`,
    whenToApplyNextGame: `Any time your team gets a kill window near dragon, Herald, Baron, or an exposed tower.`,
    mistake: `${mistake.time}: accepting a losing objective trade`,
    whatShouldHaveBeenDone: mistake.bestAction || `Call the trade before starting it. If the enemy response is worth more, stop chasing, push mid first, and move into river vision before they start the objective.`,
    ...winFields(mistake),
  };
}

function coachEntryForMomentum(input: AiCoachStructuredInput, mistake: PrioritizedMistake) {
  const champion = input.playerIdentity.champion || 'your champion';
  return {
    time: mistake.time,
    context: `${mistake.time}: ${mistake.evidence}`,
    biggestMistake: `${mistake.time}: giving back tempo after a swing`,
    whyItWasBad: `${champion} is strongest when the enemy has to face-check fog. Re-fighting immediately after a bad swing lets ${enemyList(input)} stabilize, group, and punish your next visible move. ${mistake.winImpactExplanation || ''}`.trim(),
    whatToDoInstead: mistake.bestAction || `After the lost event, clear the nearest wave, reset vision, and wait for your cooldowns. Your next play should start from fog, not from lane vision.`,
    whenToApplyNextGame: `Right after your team loses a kill, objective, or tower and everyone wants to instantly fight again.`,
    mistake: `${mistake.time}: giving back tempo after a swing`,
    whatShouldHaveBeenDone: mistake.bestAction || `After the lost event, clear the nearest wave, reset vision, and wait for your cooldowns. Your next play should start from fog, not from lane vision.`,
    ...winFields(mistake),
  };
}

export function buildAiCoachSummary(input: AiCoachStructuredInput): AiCoachSummary {
  const mistakes = input.recurringWeaknesses.length
    ? input.recurringWeaknesses
    : ['conversion after pressure', 'objective setup discipline', 'death timing'];
  const top3 = (input.prioritizedMistakes?.length
    ? input.prioritizedMistakes
    : (input.keyDeaths.length ? input.keyDeaths : input.winProbabilitySwings).map((item: any, index: number) => ({
      id: `fallback-${index}`,
      time: item.time || `${item.startMinute}-${item.endMinute}m`,
      title: item.classification || item.reason || mistakes[index] || 'low-value decision',
      impactScore: item.impactScore || Math.abs(item.delta || 40),
      source: item.context ? 'death' as const : 'momentum' as const,
      evidence: item.explanation || item.reason || mistakes[index] || 'low-value decision',
      practicalFix: 'Slow the play down, check objective timer and enemy positions, then only commit with a clear exit.',
    }))).slice(0, 3);
  const champion = input.playerIdentity.champion;
  const role = input.playerIdentity.role;
  const decisionRead = input.insights
    ? `Decision accuracy ${input.insights.decisionAccuracy}/100, playstyle: ${input.insights.playstyle}.`
    : 'Decision quality is based on the top three win-impact mistakes.';
  const coachMistakes = top3.map((item: PrioritizedMistake, index: number) => {
    if (item.source === 'objective') return coachEntryForObjective(input, item);
    if (item.source === 'momentum') return coachEntryForMomentum(input, item);
    return coachEntryForDeath(input, item, index);
  });

  return {
    mainDiagnosis: `${champion} ${role}: the fix is not more fighting. Your next jump is only good if it creates tempo, vision control, or an objective. ${decisionRead} These are the three decisions to clean up first.`,
    top3Mistakes: coachMistakes,
    nextGameFocus: input.insights?.improvementFocus?.length
      ? input.insights.improvementFocus.slice(0, 4)
      : coachMistakes.map(item => item.whenToApplyNextGame),
    championSpecificDrills: [
      `On ${champion}, pause before every engage and name the reward: kill into objective, kill into tower, or no fight.`,
      `Replay these timestamps and ask where ${champion} should have disappeared into fog instead of staying visible.`,
    ],
    roleSpecificAdvice: [
      `${role}: your pressure is only real when the enemy loses information about you.`,
      'Move to objective entrances before the wave fully crashes if the next neutral objective is under 90 seconds away.',
    ],
    playerProfile: input.playerProfile,
    recurringPatterns: input.recurringPatterns,
    insights: input.insights ? {
      decisionAccuracy: input.insights.decisionAccuracy,
      playstyle: input.insights.playstyle,
      skillRating: input.insights.skillRating,
      improvementFocus: input.insights.improvementFocus,
    } : undefined,
  };
}
