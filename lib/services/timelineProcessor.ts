import type { PlayerRef, TeamId, TimelineContext } from './analyticsTypes';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

export function formatTimestamp(ms = 0): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export function minuteFromTimestamp(ms = 0): number {
  return Math.max(0, Math.floor(ms / 60000));
}

export function participantName(participant: any): string {
  const gameName = participant?.riotIdGameName || participant?.summonerName || 'Unknown';
  const tagLine = participant?.riotIdTagline;
  return tagLine ? `${gameName}#${tagLine}` : gameName;
}

export function playerRef(participant: any): PlayerRef {
  return {
    puuid: participant?.puuid || '',
    participantId: participant?.participantId || 0,
    teamId: participant?.teamId || 0,
    name: participantName(participant),
    champion: participant?.championName || 'Unknown',
    role: participant?.teamPosition || participant?.individualPosition || participant?.lane || 'UNKNOWN',
  };
}

export function getParticipants(match: any): any[] {
  return match?.info?.participants || [];
}

export function getFrames(timeline: any): any[] {
  return timeline?.info?.frames || [];
}

export function getAllEvents(timeline: any): any[] {
  return getFrames(timeline).flatMap(frame => frame?.events || []);
}

export function buildTimelineContext(match: any, timeline: any | null, targetPuuid: string): TimelineContext {
  const participants = getParticipants(match);
  const participantById = Object.fromEntries(participants.map(p => [p.participantId, p]));
  const participantByPuuid = Object.fromEntries(participants.map(p => [p.puuid, p]));
  const target = participantByPuuid[targetPuuid] || participants[0] || {};
  const targetTeamId = target?.teamId || 100;
  const enemyTeamId = participants.find(p => p.teamId && p.teamId !== targetTeamId)?.teamId || (targetTeamId === 100 ? 200 : 100);
  const frames = getFrames(timeline);
  const events = getAllEvents(timeline);
  const objectiveEvents = events.filter(isObjectiveEvent);
  const killEvents = events.filter(e => e?.type === 'CHAMPION_KILL');
  const durationMs = (match?.info?.gameDuration || 0) * 1000 || frames.at(-1)?.timestamp || 0;

  return {
    match,
    timeline,
    frames,
    events,
    participants,
    participantById,
    participantByPuuid,
    target,
    targetTeamId,
    enemyTeamId,
    targetPuuid,
    durationMs,
    objectiveEvents,
    killEvents,
  };
}

export function getEnemyTeamId(teamId: TeamId): TeamId {
  return Number(teamId) === 100 ? 200 : 100;
}

export function getParticipantFrame(frame: any, participantId: number): any {
  return frame?.participantFrames?.[String(participantId)] || frame?.participantFrames?.[participantId];
}

export function getFrameAtMinute(ctx: TimelineContext, minute: number): any | null {
  if (!ctx.frames.length) return null;
  const targetTs = minute * 60000;
  let selected = ctx.frames[0];
  for (const frame of ctx.frames) {
    if ((frame?.timestamp || 0) <= targetTs + 30000) selected = frame;
    else break;
  }
  return selected;
}

export function teamStatsAtMinute(ctx: TimelineContext, teamId: TeamId, minute: number): {
  totalGold: number;
  currentGold: number;
  xp: number;
  cs: number;
  level: number;
} {
  const frame = getFrameAtMinute(ctx, minute);
  const teamParticipants = ctx.participants.filter(p => p.teamId === teamId);
  if (!frame) {
    return teamParticipants.reduce((acc, p) => {
      acc.totalGold += p.goldEarned || 0;
      acc.xp += p.champExperience || 0;
      acc.cs += (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0);
      acc.level += p.champLevel || 0;
      return acc;
    }, { totalGold: 0, currentGold: 0, xp: 0, cs: 0, level: 0 });
  }

  return teamParticipants.reduce((acc, p) => {
    const pf = getParticipantFrame(frame, p.participantId);
    acc.totalGold += pf?.totalGold || 0;
    acc.currentGold += pf?.currentGold || 0;
    acc.xp += pf?.xp || 0;
    acc.cs += (pf?.minionsKilled || 0) + (pf?.jungleMinionsKilled || 0);
    acc.level += pf?.level || 0;
    return acc;
  }, { totalGold: 0, currentGold: 0, xp: 0, cs: 0, level: 0 });
}

export function participantStatsAtMinute(ctx: TimelineContext, participantId: number, minute: number): {
  totalGold: number;
  xp: number;
  cs: number;
  level: number;
  position?: { x: number; y: number };
} {
  const frame = getFrameAtMinute(ctx, minute);
  const participant = ctx.participantById[participantId];
  const pf = frame ? getParticipantFrame(frame, participantId) : null;
  if (pf) {
    return {
      totalGold: pf.totalGold || 0,
      xp: pf.xp || 0,
      cs: (pf.minionsKilled || 0) + (pf.jungleMinionsKilled || 0),
      level: pf.level || 0,
      position: pf.position,
    };
  }
  return {
    totalGold: participant?.goldEarned || 0,
    xp: participant?.champExperience || 0,
    cs: (participant?.totalMinionsKilled || 0) + (participant?.neutralMinionsKilled || 0),
    level: participant?.champLevel || 0,
  };
}

export function eventsUntil(ctx: TimelineContext, minute: number): any[] {
  const maxTs = minute * 60000;
  return ctx.events.filter(e => (e?.timestamp || 0) <= maxTs);
}

export function eventsBetween(ctx: TimelineContext, startMs: number, endMs: number): any[] {
  return ctx.events.filter(e => {
    const ts = e?.timestamp || 0;
    return ts >= startMs && ts <= endMs;
  });
}

export function isObjectiveEvent(event: any): boolean {
  return event?.type === 'ELITE_MONSTER_KILL'
    || event?.type === 'BUILDING_KILL'
    || event?.type === 'TURRET_PLATE_DESTROYED';
}

export function eventOwnerTeam(ctx: TimelineContext, event: any): TeamId | null {
  if (!event) return null;
  if (event.type === 'CHAMPION_KILL') {
    return ctx.participantById[event.killerId]?.teamId || null;
  }
  if (event.type === 'WARD_PLACED') {
    return ctx.participantById[event.creatorId]?.teamId || null;
  }
  if (event.type === 'WARD_KILL') {
    return ctx.participantById[event.killerId]?.teamId || null;
  }
  if (event.type === 'ELITE_MONSTER_KILL') {
    return ctx.participantById[event.killerId]?.teamId || null;
  }
  if (event.type === 'BUILDING_KILL' || event.type === 'TURRET_PLATE_DESTROYED') {
    return getEnemyTeamId(event.teamId);
  }
  return null;
}

export function objectiveName(event: any): string {
  if (!event) return 'objective';
  if (event.type === 'TURRET_PLATE_DESTROYED') return 'plate';
  if (event.type === 'BUILDING_KILL') {
    if (event.buildingType === 'INHIBITOR_BUILDING') return 'inhibitor';
    const lane = event.laneType ? event.laneType.replace('_LANE', '').toLowerCase() : 'tower';
    return `${lane} tower`;
  }
  if (event.type === 'ELITE_MONSTER_KILL') {
    const monster = String(event.monsterType || '').toLowerCase();
    if (monster === 'dragon') {
      const sub = event.monsterSubType ? String(event.monsterSubType).replace('_DRAGON', '').toLowerCase() : '';
      return sub ? `${sub} dragon` : 'dragon';
    }
    if (monster === 'baron_nashor') return 'baron';
    if (monster === 'rift_herald') return 'herald';
    if (monster === 'horde') return 'voidgrub';
    return monster || 'objective';
  }
  return event.type || 'objective';
}

export function objectiveValue(event: any): number {
  const name = objectiveName(event);
  if (name.includes('elder')) return 6;
  if (name.includes('baron')) return 5;
  if (name.includes('inhibitor')) return 4;
  if (name.includes('dragon')) return 2.4;
  if (name.includes('herald')) return 1.8;
  if (name.includes('voidgrub')) return 1;
  if (name.includes('tower')) return 1.4;
  if (name.includes('plate')) return 0.35;
  return 1;
}

export function eventSummary(ctx: TimelineContext, event: any): string {
  if (!event) return 'event';
  if (event.type === 'CHAMPION_KILL') {
    const killer = ctx.participantById[event.killerId];
    const victim = ctx.participantById[event.victimId];
    const shutdown = (event.shutdownBounty || event.bounty || 0) >= 100
      ? ` shutdown ${event.shutdownBounty || event.bounty}g`
      : '';
    return `${participantName(killer)} killed ${participantName(victim)}${shutdown}`;
  }
  if (isObjectiveEvent(event)) {
    const team = eventOwnerTeam(ctx, event);
    return `Team ${team} took ${objectiveName(event)}`;
  }
  if (event.type === 'WARD_PLACED') return 'ward placed';
  if (event.type === 'WARD_KILL') return 'ward cleared';
  return event.type || 'event';
}

export function eventPosition(event: any): { x: number; y: number } | null {
  return event?.position || null;
}

export function distance(a: { x: number; y: number } | null | undefined, b: { x: number; y: number } | null | undefined): number {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0));
}

export function locationLabel(position?: { x: number; y: number } | null): string {
  if (!position) return 'unknown';
  const { x, y } = position;
  const dragon = { x: 9800, y: 4400 };
  const baron = { x: 5000, y: 10400 };
  if (distance(position, dragon) < 2200) return 'dragon river';
  if (distance(position, baron) < 2200) return 'baron river';
  if (x < 4500 && y > 9500) return 'top lane';
  if (x > 9800 && y < 5200) return 'bot lane';
  if (Math.abs(x - y) < 1800) return 'mid lane';
  if (x < 6000 && y < 6000) return 'blue jungle';
  if (x > 9000 && y > 9000) return 'red jungle';
  return 'river/jungle';
}

export function roleLabel(role: string): string {
  return {
    TOP: 'Top',
    JUNGLE: 'Jungle',
    MIDDLE: 'Mid',
    BOTTOM: 'ADC',
    UTILITY: 'Support',
  }[role] || role || 'Unknown';
}

export function teamEventCounts(ctx: TimelineContext, minute: number, teamId: TeamId): Record<string, number> {
  const events = eventsUntil(ctx, minute);
  const counts = {
    kills: 0,
    towers: 0,
    dragons: 0,
    barons: 0,
    elders: 0,
    heralds: 0,
    plates: 0,
    wardsPlaced: 0,
    wardsKilled: 0,
    shutdownGold: 0,
  };

  for (const event of events) {
    const owner = eventOwnerTeam(ctx, event);
    if (owner !== teamId) continue;
    if (event.type === 'CHAMPION_KILL') {
      counts.kills += 1;
      counts.shutdownGold += event.shutdownBounty || event.bounty || 0;
    } else if (event.type === 'BUILDING_KILL') {
      if (event.buildingType === 'TOWER_BUILDING') counts.towers += 1;
    } else if (event.type === 'TURRET_PLATE_DESTROYED') {
      counts.plates += 1;
    } else if (event.type === 'ELITE_MONSTER_KILL') {
      const name = objectiveName(event);
      if (name.includes('elder')) counts.elders += 1;
      else if (name.includes('dragon')) counts.dragons += 1;
      else if (name.includes('baron')) counts.barons += 1;
      else if (name.includes('herald') || name.includes('voidgrub')) counts.heralds += 1;
    } else if (event.type === 'WARD_PLACED') {
      counts.wardsPlaced += 1;
    } else if (event.type === 'WARD_KILL') {
      counts.wardsKilled += 1;
    }
  }
  return counts;
}

export function activeObjectiveBuffDiff(ctx: TimelineContext, minute: number, objective: 'baron' | 'elder'): number {
  const now = minute * 60000;
  const windowMs = objective === 'baron' ? 180000 : 150000;
  let targetActive = 0;
  let enemyActive = 0;
  for (const event of ctx.objectiveEvents) {
    const name = objectiveName(event);
    if (!name.includes(objective)) continue;
    const ts = event.timestamp || 0;
    if (ts <= now && now - ts <= windowMs) {
      const owner = eventOwnerTeam(ctx, event);
      if (owner === ctx.targetTeamId) targetActive = 1;
      if (owner === ctx.enemyTeamId) enemyActive = 1;
    }
  }
  return targetActive - enemyActive;
}

export function objectiveTimerPressure(ctx: TimelineContext, minute: number): number {
  const now = minute * 60000;
  const upcoming = ctx.objectiveEvents.find(e => {
    const name = objectiveName(e);
    return (name.includes('dragon') || name.includes('baron') || name.includes('elder'))
      && (e.timestamp || 0) > now
      && (e.timestamp || 0) - now <= 90000;
  });
  if (!upcoming) return 0;
  const owner = eventOwnerTeam(ctx, upcoming);
  return owner === ctx.targetTeamId ? 1 : owner === ctx.enemyTeamId ? -1 : 0;
}

export function isTargetParticipant(ctx: TimelineContext, participantId: number): boolean {
  return ctx.participantById[participantId]?.puuid === ctx.targetPuuid;
}
