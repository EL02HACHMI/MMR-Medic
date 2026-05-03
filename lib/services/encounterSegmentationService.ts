import type {
  DeathImpact,
  EncounterSegment,
  ObjectiveTrade,
  TeamfightAnalysis,
  TimelineContext,
} from './analyticsTypes';
import { eventSummary, eventsBetween, formatTimestamp } from './timelineProcessor';

function relatedEventSummaries(ctx: TimelineContext, startMs: number, endMs: number): string[] {
  return eventsBetween(ctx, startMs, endMs)
    .filter(event => ['CHAMPION_KILL', 'ELITE_MONSTER_KILL', 'BUILDING_KILL', 'TURRET_PLATE_DESTROYED'].includes(event.type))
    .slice(0, 5)
    .map(event => `${formatTimestamp(event.timestamp || 0)} ${eventSummary(ctx, event)}`);
}

function laneSegment(ctx: TimelineContext): EncounterSegment {
  const endTimestamp = Math.min(ctx.durationMs, 14 * 60000);
  const p = ctx.target;
  const laneScore = p?.win ? 58 : 50;
  return {
    id: 'segment-laning',
    type: 'laning',
    startTime: '0:00',
    endTime: formatTimestamp(endTimestamp),
    startTimestamp: 0,
    endTimestamp,
    location: p?.teamPosition === 'JUNGLE' ? 'jungle pathing' : 'lane phase',
    outcome: 'neutral',
    playerContributionScore: laneScore,
    relatedEvents: relatedEventSummaries(ctx, 0, endTimestamp),
    coachingRead: 'First 14 minutes are treated as the base economy and matchup segment.',
  };
}

function fightSegment(ctx: TimelineContext, fight: TeamfightAnalysis): EncounterSegment {
  const type = fight.objectiveContext ? 'objective_fight' : 'teamfight';
  const outcome = fight.outcome === 'won' || fight.outcome === 'lost' || fight.outcome === 'even' ? fight.outcome : 'neutral';
  return {
    id: `segment-${fight.id}`,
    type,
    startTime: fight.startTime,
    endTime: fight.endTime,
    startTimestamp: fight.startTimestamp,
    endTimestamp: fight.endTimestamp,
    location: fight.location,
    outcome,
    playerContributionScore: fight.playerContributionScore,
    relatedEvents: relatedEventSummaries(ctx, fight.startTimestamp - 15000, fight.endTimestamp + 15000),
    coachingRead: fight.objectiveContext
      ? `Objective fight around ${fight.location}: ${fight.explanation}`
      : `Teamfight around ${fight.location}: ${fight.explanation}`,
  };
}

function objectiveSegment(ctx: TimelineContext, trade: ObjectiveTrade): EncounterSegment {
  const startTimestamp = Math.max(0, trade.timestamp - 45000);
  const endTimestamp = Math.min(ctx.durationMs, trade.timestamp + 45000);
  return {
    id: `segment-${trade.id}`,
    type: 'objective_fight',
    startTime: formatTimestamp(startTimestamp),
    endTime: formatTimestamp(endTimestamp),
    startTimestamp,
    endTimestamp,
    location: trade.primaryObjective,
    outcome: trade.classification === 'positive' ? 'won' : trade.classification === 'negative' ? 'lost' : 'even',
    playerContributionScore: trade.classification === 'positive' ? 68 : trade.classification === 'negative' ? 34 : 50,
    relatedEvents: trade.relatedEvents?.length ? trade.relatedEvents : relatedEventSummaries(ctx, startTimestamp, endTimestamp),
    coachingRead: trade.explanation,
  };
}

function deathSkirmishSegment(ctx: TimelineContext, death: DeathImpact): EncounterSegment {
  const startTimestamp = Math.max(0, death.timestamp - 12000);
  const endTimestamp = Math.min(ctx.durationMs, death.timestamp + 12000);
  return {
    id: `segment-${death.id}`,
    type: death.deathContext === 'teamfight' ? 'teamfight' : 'skirmish',
    startTime: formatTimestamp(startTimestamp),
    endTime: formatTimestamp(endTimestamp),
    startTimestamp,
    endTimestamp,
    location: death.mapLocation,
    outcome: death.victim.puuid === ctx.targetPuuid ? 'lost' : 'neutral',
    playerContributionScore: death.victim.puuid === ctx.targetPuuid ? Math.max(0, 70 - death.impactScore) : 50,
    relatedEvents: relatedEventSummaries(ctx, startTimestamp, endTimestamp),
    coachingRead: death.explanation,
  };
}

function overlaps(a: EncounterSegment, b: EncounterSegment): boolean {
  return a.startTimestamp <= b.endTimestamp && b.startTimestamp <= a.endTimestamp;
}

export function segmentEncounters(args: {
  ctx: TimelineContext;
  fights: TeamfightAnalysis[];
  trades: ObjectiveTrade[];
  deaths: DeathImpact[];
}): EncounterSegment[] {
  const segments: EncounterSegment[] = [laneSegment(args.ctx)];

  for (const fight of args.fights.slice(0, 8)) {
    segments.push(fightSegment(args.ctx, fight));
  }

  for (const trade of args.trades.slice(0, 8)) {
    const segment = objectiveSegment(args.ctx, trade);
    if (!segments.some(existing => existing.type === 'objective_fight' && overlaps(existing, segment))) {
      segments.push(segment);
    }
  }

  for (const death of args.deaths.filter(death => death.victim.puuid === args.ctx.targetPuuid).slice(0, 6)) {
    const segment = deathSkirmishSegment(args.ctx, death);
    if (!segments.some(existing => overlaps(existing, segment))) {
      segments.push(segment);
    }
  }

  return segments
    .sort((a, b) => a.startTimestamp - b.startTimestamp)
    .slice(0, 18);
}
