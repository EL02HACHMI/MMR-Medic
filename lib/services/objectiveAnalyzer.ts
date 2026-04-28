import type { ObjectiveTrade, TimelineContext, TradeClassification } from './analyticsTypes';
import {
  eventOwnerTeam,
  eventSummary,
  eventsBetween,
  formatTimestamp,
  getEnemyTeamId,
  objectiveName,
  objectiveValue,
  round,
} from './timelineProcessor';

function classifyTrade(score: number): TradeClassification {
  if (score >= 0.75) return 'positive';
  if (score <= -0.75) return 'negative';
  return 'neutral';
}

function tradeExplanation(classification: TradeClassification, primary: string, tradedFor: string[], score: number): string {
  if (tradedFor.length === 0) {
    return classification === 'positive'
      ? `Clean ${primary}: no meaningful cross-map payment was given.`
      : `${primary} happened without a visible trade window.`;
  }
  if (classification === 'positive') return `${primary} was worth more than the trade-back (${tradedFor.join(', ')}).`;
  if (classification === 'negative') return `The response (${tradedFor.join(', ')}) was more valuable than ${primary}; this was a losing exchange.`;
  return `${primary} for ${tradedFor.join(', ')} was close to even based on objective value.`;
}

export function analyzeObjectiveTrades(ctx: TimelineContext): ObjectiveTrade[] {
  const objectiveEvents = ctx.objectiveEvents
    .filter(e => ['ELITE_MONSTER_KILL', 'BUILDING_KILL', 'TURRET_PLATE_DESTROYED'].includes(e.type))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const trades: ObjectiveTrade[] = [];
  for (const event of objectiveEvents) {
    const owner = eventOwnerTeam(ctx, event);
    if (!owner) continue;
    const enemy = getEnemyTeamId(owner);
    const primaryName = objectiveName(event);
    const primaryValue = objectiveValue(event);
    const responseEvents = eventsBetween(ctx, event.timestamp || 0, (event.timestamp || 0) + 90000)
      .filter(e => e !== event)
      .filter(e => ['ELITE_MONSTER_KILL', 'BUILDING_KILL', 'TURRET_PLATE_DESTROYED'].includes(e.type))
      .filter(e => eventOwnerTeam(ctx, e) === enemy);
    const responseValue = responseEvents.reduce((sum, e) => sum + objectiveValue(e), 0);
    const perspectiveMultiplier = owner === ctx.targetTeamId ? 1 : -1;
    const score = round((primaryValue - responseValue) * perspectiveMultiplier, 2);
    const classification = classifyTrade(score);

    trades.push({
      id: `objective-${event.timestamp}-${primaryName}`,
      time: formatTimestamp(event.timestamp || 0),
      timestamp: event.timestamp || 0,
      primaryObjective: primaryName,
      teamId: owner,
      tradedFor: responseEvents.map(objectiveName),
      score,
      classification,
      explanation: tradeExplanation(classification, primaryName, responseEvents.map(objectiveName), score),
      relatedEvents: [event, ...responseEvents].map(e => `${formatTimestamp(e.timestamp || 0)} ${eventSummary(ctx, e)}`),
    });
  }

  return trades.sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).slice(0, 12);
}

export function detectKillChaseTrades(ctx: TimelineContext): ObjectiveTrade[] {
  const trades: ObjectiveTrade[] = [];
  const kills = ctx.killEvents.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  for (let i = 0; i < kills.length; i += 1) {
    const event = kills[i];
    const owner = eventOwnerTeam(ctx, event);
    if (!owner) continue;
    const nearbyKillsForOwner = eventsBetween(ctx, event.timestamp || 0, (event.timestamp || 0) + 45000)
      .filter(e => e.type === 'CHAMPION_KILL' && eventOwnerTeam(ctx, e) === owner);
    if (nearbyKillsForOwner.length < 2) continue;

    const enemyObjective = eventsBetween(ctx, event.timestamp || 0, (event.timestamp || 0) + 90000)
      .find(e => ctx.objectiveEvents.includes(e) && eventOwnerTeam(ctx, e) === getEnemyTeamId(owner));
    const ownerObjective = eventsBetween(ctx, event.timestamp || 0, (event.timestamp || 0) + 90000)
      .find(e => ctx.objectiveEvents.includes(e) && eventOwnerTeam(ctx, e) === owner);
    if (!enemyObjective || ownerObjective) continue;

    const score = owner === ctx.targetTeamId ? -objectiveValue(enemyObjective) : objectiveValue(enemyObjective);
    trades.push({
      id: `kill-chase-${event.timestamp}`,
      time: formatTimestamp(event.timestamp || 0),
      timestamp: event.timestamp || 0,
      primaryObjective: 'kill chase',
      teamId: owner,
      tradedFor: [objectiveName(enemyObjective)],
      score: round(score, 2),
      classification: score < -0.75 ? 'negative' : score > 0.75 ? 'positive' : 'neutral',
      explanation: `A kill window did not become an objective; enemy converted ${objectiveName(enemyObjective)} within 90 seconds.`,
      relatedEvents: nearbyKillsForOwner.slice(0, 3).map(e => `${formatTimestamp(e.timestamp || 0)} ${eventSummary(ctx, e)}`),
    });
  }
  return trades;
}

export function objectiveSummary(trades: ObjectiveTrade[]): string {
  const positive = trades.filter(t => t.classification === 'positive').length;
  const negative = trades.filter(t => t.classification === 'negative').length;
  if (negative > positive) return 'Objective trading was a leak: the enemy got the higher-value responses too often.';
  if (positive > negative) return 'Objective trading was mostly favorable; your team converted pressure into map value.';
  return 'Objective trades were close to even. The next edge is cleaning up setup deaths before objectives.';
}
