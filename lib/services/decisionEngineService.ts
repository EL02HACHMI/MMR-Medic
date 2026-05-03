import type {
  DeathImpact,
  DecisionMoment,
  ObjectiveTrade,
  PrioritizedMistake,
  SwingWindow,
  TimelineContext,
  WinProbabilityPoint,
} from './analyticsTypes';
import { explainWinProbability, simulateDecisionOptions } from './mlModelService';
import {
  formatTimestamp,
  getEnemyTeamId,
  locationLabel,
  objectiveName,
  participantStatsAtMinute,
  round,
  teamEventCounts,
  teamStatsAtMinute,
} from './timelineProcessor';

function minuteFromMistake(mistake: PrioritizedMistake): number {
  const time = String(mistake.time || '');
  const range = time.match(/^(\d+)-(\d+)m$/);
  if (range) return Number(range[1]);
  const timestamp = time.match(/^(\d+):(\d+)/);
  if (timestamp) return Number(timestamp[1]);
  return 0;
}

function pointAt(points: WinProbabilityPoint[], minute: number): WinProbabilityPoint | null {
  if (!points.length) return null;
  return points.reduce((best, point) => {
    return Math.abs(point.minute - minute) < Math.abs(best.minute - minute) ? point : best;
  }, points[0]);
}

function winBeforeAfter(points: WinProbabilityPoint[], minute: number, source: PrioritizedMistake['source']): {
  before: number;
  after: number;
} {
  const beforeMinute = Math.max(0, minute - 1);
  const afterMinute = source === 'objective' || source === 'momentum' ? minute + 2 : minute + 1;
  const before = pointAt(points, beforeMinute)?.probability ?? pointAt(points, minute)?.probability ?? 50;
  const after = pointAt(points, afterMinute)?.probability ?? pointAt(points, minute + 1)?.probability ?? before;
  return { before: round(before, 1), after: round(after, 1) };
}

function objectiveState(ctx: TimelineContext, minute: number): string {
  const now = minute * 60000;
  const upcoming = ctx.objectiveEvents
    .filter(event => {
      const ts = event.timestamp || 0;
      if (ts < now || ts > now + 90000) return false;
      const name = objectiveName(event);
      return name.includes('dragon') || name.includes('baron') || name.includes('herald') || name.includes('inhibitor') || name.includes('tower');
    })
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))[0];
  if (!upcoming) return 'no major objective visible inside 90 seconds';
  return `${objectiveName(upcoming)} at ${formatTimestamp(upcoming.timestamp || 0)}`;
}

function gameState(ctx: TimelineContext, minute: number, death?: DeathImpact | null): DecisionMoment['gameState'] {
  const target = teamStatsAtMinute(ctx, ctx.targetTeamId, minute);
  const enemy = teamStatsAtMinute(ctx, getEnemyTeamId(ctx.targetTeamId), minute);
  const targetCounts = teamEventCounts(ctx, minute, ctx.targetTeamId);
  const enemyCounts = teamEventCounts(ctx, minute, getEnemyTeamId(ctx.targetTeamId));
  const targetFrame = participantStatsAtMinute(ctx, ctx.target.participantId, minute);
  const position = death?.mapLocation || locationLabel(targetFrame.position);
  const visionDiff = (targetCounts.wardsPlaced + targetCounts.wardsKilled) - (enemyCounts.wardsPlaced + enemyCounts.wardsKilled);
  return {
    goldDiff: Math.round(target.totalGold - enemy.totalGold),
    xpDiff: Math.round(target.xp - enemy.xp),
    csDiff: Math.round(target.cs - enemy.cs),
    objectiveState: objectiveState(ctx, minute),
    visionState: visionDiff > 2 ? 'your team had vision tempo' : visionDiff < -2 ? 'enemy had vision tempo' : 'vision was close or unclear',
    positionState: `${ctx.target.championName || 'player'} was around ${position}`,
    waveState: death?.waveState || 'wave state inferred from Match-V5 frames only',
    cooldownState: 'summoner spell and ultimate cooldowns are unavailable in Match-V5 timeline',
  };
}

function findDeath(mistake: PrioritizedMistake, deaths: DeathImpact[]): DeathImpact | null {
  return deaths.find(death => mistake.id.includes(death.id) || death.time === mistake.time) || null;
}

function findTrade(mistake: PrioritizedMistake, trades: ObjectiveTrade[]): ObjectiveTrade | null {
  return trades.find(trade => mistake.id.includes(trade.id) || trade.time === mistake.time) || null;
}

function findSwing(mistake: PrioritizedMistake, swings: SwingWindow[]): SwingWindow | null {
  return swings.find(swing => mistake.time === `${swing.startMinute}-${swing.endMinute}m`) || null;
}

function actionModel(args: {
  ctx: TimelineContext;
  mistake: PrioritizedMistake;
  death?: DeathImpact | null;
  trade?: ObjectiveTrade | null;
  swing?: SwingWindow | null;
}): { playerAction: string; bestAction: string; possibleActions: string[]; impactReason: string } {
  const { ctx, mistake, death, trade, swing } = args;
  const champion = ctx.target.championName || 'your champion';
  if (death) {
    if (death.objectiveWithin90s || death.causedObjectiveLoss || death.causedTowerLoss) {
      return {
        playerAction: `stayed contestable and died ${death.deathContext} before the map reward was secured`,
        bestAction: 'drop the extra wave, reset through fog, and arrive first to the objective entrance',
        possibleActions: ['reset', 'push one wave', 'shadow objective entrance', 'fight', 'take vision'],
        impactReason: `${objectiveState(ctx, death.minute)} was in the decision window, so dying removed ${champion}'s flank threat and let the enemy move first.`,
      };
    }
    if (death.deathContext === 'split-pushing' || death.mapLocation === 'top lane' || death.mapLocation === 'bot lane') {
      return {
        playerAction: 'kept showing on side lane until the collapse arrived',
        bestAction: 'crash one wave, leave vision, then choose flank, invade, or reset',
        possibleActions: ['push', 'roam', 'reset', 'take camps', 'fight'],
        impactReason: `${champion} creates pressure by disappearing after the wave, not by being targetable on the next wave.`,
      };
    }
    return {
      playerAction: `took a ${death.deathContext} fight without a guaranteed map reward`,
      bestAction: 'hold fog, wait for cooldowns, and only engage if the kill converts into tower, dragon, or Baron setup',
      possibleActions: ['fight', 'hold fog', 'reset', 'push mid', 'take vision'],
      impactReason: `The fight was only valuable if it converted into tempo; dying handed the enemy the next move.`,
    };
  }
  if (trade) {
    return {
      playerAction: `accepted ${trade.primaryObjective} while the enemy traded back ${trade.tradedFor.join(', ') || 'map control'}`,
      bestAction: 'push mid first, call the trade value, then contest river vision or take the higher-value objective',
      possibleActions: ['take objective', 'trade cross-map', 'push mid', 'contest vision', 'chase kills'],
      impactReason: trade.explanation,
    };
  }
  if (swing) {
    return {
      playerAction: `re-fought or stayed active through a negative ${Math.abs(swing.delta)} point win-probability swing`,
      bestAction: 'stop the chain, clear nearest wave, reset vision, and restart from fog',
      possibleActions: ['fight again', 'reset', 'clear wave', 'take vision', 'roam from fog'],
      impactReason: swing.events?.[0] || swing.reason || 'The enemy got the next tempo window after the swing.',
    };
  }
  return {
    playerAction: mistake.evidence,
    bestAction: mistake.practicalFix,
    possibleActions: ['fight', 'reset', 'push', 'roam', 'take objective'],
    impactReason: mistake.evidence,
  };
}

export function enrichMistakesWithDecisionEngine(args: {
  ctx: TimelineContext;
  mistakes: PrioritizedMistake[];
  winProbability: WinProbabilityPoint[];
  deaths: DeathImpact[];
  trades: ObjectiveTrade[];
  momentumShifts: SwingWindow[];
}): PrioritizedMistake[] {
  return args.mistakes.map(mistake => {
    const minute = minuteFromMistake(mistake);
    const death = findDeath(mistake, args.deaths);
    const trade = findTrade(mistake, args.trades);
    const swing = findSwing(mistake, args.momentumShifts);
    const { before, after } = winBeforeAfter(args.winProbability, minute, mistake.source);
    const model = actionModel({ ctx: args.ctx, mistake, death, trade, swing });
    const state = gameState(args.ctx, minute, death);
    const featurePoint = pointAt(args.winProbability, minute);
    const xai = featurePoint?.features ? explainWinProbability(featurePoint.features).xai : [];
    const simulation = simulateDecisionOptions({
      possibleActions: model.possibleActions,
      playerAction: model.playerAction,
      bestAction: model.bestAction,
      winProbabilityBefore: before,
      source: mistake.source,
      gameState: state,
      features: featurePoint?.features || null,
    });
    const delta = round(after - before, 1);
    const impactExplanation = `Win chance moved from ${before}% to ${after}% because ${model.impactReason}`;
    const decisionContext: DecisionMoment = {
      id: `decision-${mistake.id}`,
      time: mistake.time,
      source: mistake.source,
      playerAction: model.playerAction,
      bestAction: model.bestAction,
      possibleActions: model.possibleActions,
      winProbabilityBefore: before,
      winProbabilityAfter: after,
      winDelta: delta,
      chosenActionEstimate: simulation.chosenActionEstimate,
      bestActionEstimate: simulation.bestActionEstimate,
      gameState: state,
      simulations: simulation.simulations,
      xai,
      model: simulation.model,
      impactExplanation,
    };
    return {
      ...mistake,
      decisionContext,
      playerAction: model.playerAction,
      bestAction: model.bestAction,
      winProbabilityBefore: before,
      winProbabilityAfter: after,
      winImpactExplanation: impactExplanation,
      evidence: mistake.evidence,
      practicalFix: model.bestAction,
    };
  });
}
