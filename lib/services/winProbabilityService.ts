import type { MinuteFeatures, SwingWindow, TimelineContext, WinProbabilityPoint } from './analyticsTypes';
import {
  activeObjectiveBuffDiff,
  clamp,
  eventSummary,
  eventsBetween,
  formatTimestamp,
  objectiveTimerPressure,
  round,
  sigmoid,
  teamEventCounts,
  teamStatsAtMinute,
} from './timelineProcessor';

export interface WinProbabilityModel {
  predict(features: MinuteFeatures): number;
}

function buildFeatures(ctx: TimelineContext, minute: number): MinuteFeatures {
  const targetStats = teamStatsAtMinute(ctx, ctx.targetTeamId, minute);
  const enemyStats = teamStatsAtMinute(ctx, ctx.enemyTeamId, minute);
  const targetCounts = teamEventCounts(ctx, minute, ctx.targetTeamId);
  const enemyCounts = teamEventCounts(ctx, minute, ctx.enemyTeamId);
  const durationMinutes = Math.max(1, ctx.durationMs / 60000);

  return {
    minute,
    goldDiff: targetStats.totalGold - enemyStats.totalGold,
    xpDiff: targetStats.xp - enemyStats.xp,
    killDiff: targetCounts.kills - enemyCounts.kills,
    towerDiff: targetCounts.towers - enemyCounts.towers,
    dragonDiff: targetCounts.dragons + targetCounts.elders - enemyCounts.dragons - enemyCounts.elders,
    baronActiveDiff: activeObjectiveBuffDiff(ctx, minute, 'baron'),
    elderActiveDiff: activeObjectiveBuffDiff(ctx, minute, 'elder'),
    heraldDiff: targetCounts.heralds - enemyCounts.heralds,
    plateDiff: targetCounts.plates - enemyCounts.plates,
    csDiff: targetStats.cs - enemyStats.cs,
    visionDiff: (targetCounts.wardsPlaced + targetCounts.wardsKilled * 1.4) - (enemyCounts.wardsPlaced + enemyCounts.wardsKilled * 1.4),
    shutdownGoldDiff: targetCounts.shutdownGold - enemyCounts.shutdownGold,
    objectiveTimerPressure: objectiveTimerPressure(ctx, minute),
    durationProgress: clamp(minute / durationMinutes, 0, 1),
  };
}

function ruleBasedWinProbability(features: MinuteFeatures): number {
  let score = 0;
  score += features.goldDiff / 4500 * 1.12;
  score += features.xpDiff / 5000 * 0.44;
  score += features.killDiff * 0.065;
  score += features.towerDiff * 0.13;
  score += features.dragonDiff * 0.075;
  score += features.baronActiveDiff * 0.20;
  score += features.elderActiveDiff * 0.34;
  score += features.heraldDiff * 0.045;
  score += features.plateDiff * 0.028;
  score += features.csDiff / 90 * 0.10;
  score += features.visionDiff / 24 * 0.035;
  score += features.shutdownGoldDiff / 900 * 0.055;
  score += features.objectiveTimerPressure * 0.055;

  const gamePhaseMultiplier = 0.68 + features.durationProgress * 0.52;
  return round(clamp(sigmoid(score * gamePhaseMultiplier) * 100, 1, 99), 1);
}

export function calculateWinProbabilityTimeline(ctx: TimelineContext, model?: WinProbabilityModel): WinProbabilityPoint[] {
  const durationMinutes = Math.max(1, Math.ceil(ctx.durationMs / 60000));
  const points: WinProbabilityPoint[] = [];

  for (let minute = 0; minute <= durationMinutes; minute += 1) {
    const features = buildFeatures(ctx, minute);
    const probability = model ? model.predict(features) : ruleBasedWinProbability(features);
    points.push({
      minute,
      time: formatTimestamp(minute * 60000),
      probability: round(clamp(probability, 1, 99), 1),
      rawScore: round((probability - 50) / 50, 3),
      features,
    });
  }

  return points;
}

function linkedEvents(ctx: TimelineContext, startMinute: number, endMinute: number): string[] {
  return eventsBetween(ctx, Math.max(0, startMinute * 60000 - 15000), endMinute * 60000 + 15000)
    .filter(e => ['CHAMPION_KILL', 'ELITE_MONSTER_KILL', 'BUILDING_KILL', 'TURRET_PLATE_DESTROYED'].includes(e.type))
    .slice(-5)
    .map(e => `${formatTimestamp(e.timestamp)} ${eventSummary(ctx, e)}`);
}

function classifySwing(delta: number): SwingWindow['classification'] {
  if (delta >= 14) return 'game-winning play';
  if (delta >= 5) return 'good play';
  if (delta <= -14) return 'game-losing mistake';
  if (delta <= -5) return 'mistake';
  return 'neutral trade';
}

export function detectMomentumShifts(ctx: TimelineContext, points: WinProbabilityPoint[]): SwingWindow[] {
  const shifts: SwingWindow[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1];
    const current = points[i];
    const delta = round(current.probability - previous.probability, 1);
    if (Math.abs(delta) < 4.5) continue;
    const events = linkedEvents(ctx, previous.minute, current.minute);
    const classification = classifySwing(delta);
    shifts.push({
      startMinute: previous.minute,
      endMinute: current.minute,
      startProbability: previous.probability,
      endProbability: current.probability,
      delta,
      events,
      classification,
      reason: events[0] || `Win probability changed by ${delta} points.`,
    });
  }
  return shifts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

export function biggestSwings(shifts: SwingWindow[]): {
  biggestPositiveSwings: SwingWindow[];
  biggestNegativeSwings: SwingWindow[];
} {
  return {
    biggestPositiveSwings: shifts.filter(s => s.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 5),
    biggestNegativeSwings: shifts.filter(s => s.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 5),
  };
}

export function detectComebackAndThrowWindows(ctx: TimelineContext, points: WinProbabilityPoint[]): {
  comebackWindows: SwingWindow[];
  throwWindows: SwingWindow[];
} {
  const comebackWindows: SwingWindow[] = [];
  const throwWindows: SwingWindow[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const start = points[i];
    for (let j = i + 3; j < Math.min(points.length, i + 9); j += 1) {
      const end = points[j];
      const delta = round(end.probability - start.probability, 1);
      if (start.probability <= 40 && end.probability >= 52 && delta >= 12) {
        comebackWindows.push({
          startMinute: start.minute,
          endMinute: end.minute,
          startProbability: start.probability,
          endProbability: end.probability,
          delta,
          events: linkedEvents(ctx, start.minute, end.minute),
          classification: 'game-winning play',
          reason: 'Recovered from a losing state into a playable or favored state.',
        });
        break;
      }
      if (start.probability >= 62 && end.probability <= 48 && delta <= -12) {
        throwWindows.push({
          startMinute: start.minute,
          endMinute: end.minute,
          startProbability: start.probability,
          endProbability: end.probability,
          delta,
          events: linkedEvents(ctx, start.minute, end.minute),
          classification: 'game-losing mistake',
          reason: 'A favored state collapsed into neutral or losing territory.',
        });
        break;
      }
    }
  }

  return {
    comebackWindows: comebackWindows.slice(0, 3),
    throwWindows: throwWindows.slice(0, 3),
  };
}
