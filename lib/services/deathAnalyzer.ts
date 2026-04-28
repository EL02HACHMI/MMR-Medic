import type { DeathImpact, DeathClassification, TimelineContext } from './analyticsTypes';
import {
  clamp,
  eventOwnerTeam,
  eventPosition,
  eventSummary,
  eventsBetween,
  formatTimestamp,
  getEnemyTeamId,
  locationLabel,
  objectiveName,
  objectiveValue,
  participantStatsAtMinute,
  playerRef,
  round,
} from './timelineProcessor';

function classifyDeath(score: number): DeathClassification {
  if (score >= 78) return 'game-losing death';
  if (score >= 58) return 'high-impact death';
  if (score >= 32) return 'bad death';
  return 'acceptable death';
}

function isTeamfightDeath(ctx: TimelineContext, deathEvent: any): boolean {
  const nearbyKills = eventsBetween(ctx, (deathEvent.timestamp || 0) - 12000, (deathEvent.timestamp || 0) + 12000)
    .filter(e => e.type === 'CHAMPION_KILL');
  const involvedTeams = new Set(nearbyKills.flatMap(e => {
    const killer = ctx.participantById[e.killerId];
    const victim = ctx.participantById[e.victimId];
    return [killer?.teamId, victim?.teamId].filter(Boolean);
  }));
  return nearbyKills.length >= 3 && involvedTeams.size >= 2;
}

function isSplitPushDeath(ctx: TimelineContext, deathEvent: any): boolean {
  const victim = ctx.participantById[deathEvent.victimId];
  const position = eventPosition(deathEvent);
  const location = locationLabel(position);
  const sideLane = location === 'top lane' || location === 'bot lane';
  if (!sideLane || !victim) return false;
  const alliedNearby = (deathEvent.assistingParticipantIds || [])
    .some((id: number) => ctx.participantById[id]?.teamId === victim.teamId);
  return !alliedNearby;
}

function waveStateFor(ctx: TimelineContext, deathEvent: any): string {
  const victim = ctx.participantById[deathEvent.victimId];
  if (!victim) return 'unknown';
  const minute = Math.max(1, Math.floor((deathEvent.timestamp || 0) / 60000));
  const pf = participantStatsAtMinute(ctx, victim.participantId, minute);
  const location = locationLabel(eventPosition(deathEvent));
  if (location === 'top lane' || location === 'bot lane' || location === 'mid lane') {
    return pf.cs >= minute * 5.8 ? 'likely pushing or catching wave' : 'wave state unclear from timeline';
  }
  return 'no reliable lane-wave data in Match-V5 timeline';
}

function objectiveLossesAfterDeath(ctx: TimelineContext, deathEvent: any): any[] {
  const victim = ctx.participantById[deathEvent.victimId];
  if (!victim) return [];
  const enemyTeam = getEnemyTeamId(victim.teamId);
  return eventsBetween(ctx, deathEvent.timestamp || 0, (deathEvent.timestamp || 0) + 90000)
    .filter(e => {
      if (!['ELITE_MONSTER_KILL', 'BUILDING_KILL', 'TURRET_PLATE_DESTROYED'].includes(e.type)) return false;
      return eventOwnerTeam(ctx, e) === enemyTeam;
    });
}

export function analyzeDeaths(ctx: TimelineContext): DeathImpact[] {
  return ctx.killEvents.map((event, index) => {
    const victim = ctx.participantById[event.victimId];
    const killer = ctx.participantById[event.killerId];
    const assistants = (event.assistingParticipantIds || [])
      .map((id: number) => ctx.participantById[id])
      .filter(Boolean);
    const objectiveLosses = objectiveLossesAfterDeath(ctx, event);
    const objectiveWithin90s = objectiveLosses.some(e => objectiveValue(e) >= 1.4);
    const causedTowerLoss = objectiveLosses.some(e => objectiveName(e).includes('tower') || objectiveName(e).includes('inhibitor'));
    const shutdownValue = event.shutdownBounty || 0;
    const bounty = event.bounty || 0;
    const minute = Math.floor((event.timestamp || 0) / 60000);
    const teamfight = isTeamfightDeath(ctx, event);
    const splitPush = isSplitPushDeath(ctx, event);
    const alone = !teamfight && !splitPush && assistants.length === 0;
    const deathContext: DeathImpact['deathContext'] = teamfight ? 'teamfight' : splitPush ? 'split-pushing' : alone ? 'alone' : 'skirmish';
    const location = locationLabel(eventPosition(event));
    const targetInvolved = victim?.puuid === ctx.targetPuuid || killer?.puuid === ctx.targetPuuid || assistants.some(p => p.puuid === ctx.targetPuuid);

    let impactScore = 14;
    impactScore += clamp((shutdownValue + bounty - 300) / 25, 0, 24);
    if (objectiveWithin90s) impactScore += 22;
    if (causedTowerLoss) impactScore += 12;
    if (alone) impactScore += 12;
    if (splitPush) impactScore += 10;
    if (teamfight && objectiveWithin90s) impactScore += 10;
    if (minute >= 20) impactScore += 8;
    if (minute >= 30) impactScore += 7;
    impactScore = Math.round(clamp(impactScore, 0, 100));

    const lostText = objectiveLosses.length
      ? ` Enemy converted into ${objectiveLosses.map(objectiveName).slice(0, 2).join(', ')}.`
      : '';
    const explanation = `${participantStatsAtMinute(ctx, event.victimId, minute).level || victim?.champLevel || '-'} level ${victim?.championName || 'player'} died ${deathContext} at ${location}.${lostText}`;

    return {
      id: `death-${event.timestamp || index}-${event.victimId}`,
      time: formatTimestamp(event.timestamp || 0),
      minute,
      timestamp: event.timestamp || 0,
      victim: playerRef(victim),
      killer: killer ? playerRef(killer) : null,
      assistants: assistants.map(playerRef),
      goldBounty: bounty,
      shutdownValue,
      objectiveWithin90s,
      causedObjectiveLoss: objectiveLosses.length > 0,
      causedTowerLoss,
      deathContext,
      summonerSpellState: 'unknown_from_timeline' as const,
      ultimateState: 'unknown_from_timeline' as const,
      mapLocation: location,
      waveState: waveStateFor(ctx, event),
      impactScore,
      classification: classifyDeath(impactScore),
      explanation,
      targetInvolved,
    };
  }).sort((a, b) => b.impactScore - a.impactScore || b.timestamp - a.timestamp);
}

export function deathPatternAdvice(deaths: DeathImpact[], targetPuuid: string): string[] {
  const targetDeaths = deaths.filter(d => d.victim.puuid === targetPuuid);
  const advice: string[] = [];
  const highImpact = targetDeaths.filter(d => d.impactScore >= 58);
  const soloDeaths = targetDeaths.filter(d => d.deathContext === 'alone' || d.deathContext === 'split-pushing');
  const objectiveDeaths = targetDeaths.filter(d => d.objectiveWithin90s);

  if (highImpact.length > 0) advice.push(`${highImpact.length} deaths had major game impact. Treat those timestamps as review anchors.`);
  if (objectiveDeaths.length > 0) advice.push('Stop fighting or showing on waves during the 90 seconds before major objectives.');
  if (soloDeaths.length > 0) advice.push('Your side-lane deaths need an exit rule: push, disappear, then reappear only when enemy positions are known.');
  if (advice.length === 0) advice.push('Death profile was mostly acceptable; focus on converting pressure after surviving fights.');
  return advice;
}

export function summarizeDeathForMistake(death: DeathImpact): string {
  const objectiveText = death.causedObjectiveLoss ? ' and led to objective loss' : '';
  return `${death.time}: ${death.victim.champion} died ${death.deathContext} at ${death.mapLocation}${objectiveText} (${round(death.impactScore, 0)}/100 impact).`;
}
