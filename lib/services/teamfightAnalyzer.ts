import type { TeamfightAnalysis, TimelineContext } from './analyticsTypes';
import {
  eventPosition,
  eventsBetween,
  formatTimestamp,
  locationLabel,
  objectiveName,
  playerRef,
  round,
} from './timelineProcessor';

function clusterKillEvents(events: any[]): any[][] {
  const sorted = [...events].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const clusters: any[][] = [];
  let current: any[] = [];
  for (const event of sorted) {
    const previous = current[current.length - 1];
    if (!previous || (event.timestamp || 0) - (previous.timestamp || 0) <= 25000) {
      current.push(event);
    } else {
      if (current.length > 0) clusters.push(current);
      current = [event];
    }
  }
  if (current.length > 0) clusters.push(current);
  return clusters.filter(cluster => cluster.length >= 2);
}

function averagePosition(events: any[]): { x: number; y: number } | null {
  const positions = events.map(eventPosition).filter(Boolean) as Array<{ x: number; y: number }>;
  if (!positions.length) return null;
  return {
    x: positions.reduce((sum, p) => sum + p.x, 0) / positions.length,
    y: positions.reduce((sum, p) => sum + p.y, 0) / positions.length,
  };
}

export function detectTeamfights(ctx: TimelineContext): TeamfightAnalysis[] {
  const clusters = clusterKillEvents(ctx.killEvents);

  return clusters.map((cluster, index) => {
    const startTimestamp = cluster[0].timestamp || 0;
    const endTimestamp = cluster[cluster.length - 1].timestamp || startTimestamp;
    const participantIds = new Set<number>();
    const deaths = [];
    let killsFor = 0;
    let killsAgainst = 0;

    for (const event of cluster) {
      participantIds.add(event.killerId);
      participantIds.add(event.victimId);
      (event.assistingParticipantIds || []).forEach((id: number) => participantIds.add(id));
      const victim = ctx.participantById[event.victimId];
      if (victim) deaths.push(playerRef(victim));
      const killer = ctx.participantById[event.killerId];
      if (killer?.teamId === ctx.targetTeamId) killsFor += 1;
      if (killer?.teamId === ctx.enemyTeamId) killsAgainst += 1;
    }

    const participants = [...participantIds].map(id => ctx.participantById[id]).filter(Boolean).map(playerRef);
    const targetInvolved = participants.some(p => p.puuid === ctx.targetPuuid);
    const targetDeath = deaths.some(p => p.puuid === ctx.targetPuuid);
    const targetParticipant = ctx.target;
    const objective = eventsBetween(ctx, startTimestamp - 45000, endTimestamp + 90000)
      .find(e => ['ELITE_MONSTER_KILL', 'BUILDING_KILL'].includes(e.type));
    const location = locationLabel(averagePosition(cluster));
    const outcome: TeamfightAnalysis['outcome'] = killsFor > killsAgainst ? 'won' : killsFor < killsAgainst ? 'lost' : 'even';

    let contribution = 45;
    if (targetInvolved) contribution += 22;
    if (targetDeath) contribution -= 24;
    contribution += (killsFor - killsAgainst) * 8;
    contribution += Math.min((targetParticipant?.totalDamageDealtToChampions || 0) / Math.max(1, targetParticipant?.goldEarned || 1) * 1600, 14);
    contribution = Math.max(0, Math.min(100, Math.round(contribution)));

    const targetFocus = cluster
      .map(e => ctx.participantById[e.victimId]?.championName)
      .filter(Boolean)
      .reduce((acc: Record<string, number>, champ: string) => {
        acc[champ] = (acc[champ] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);
    const mostFocused = Object.entries(targetFocus).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0] || 'split targets';

    return {
      id: `fight-${index}-${startTimestamp}`,
      startTime: formatTimestamp(startTimestamp),
      endTime: formatTimestamp(endTimestamp),
      startTimestamp,
      endTimestamp,
      participants,
      location,
      objectiveContext: objective ? `${formatTimestamp(objective.timestamp || 0)} ${objectiveName(objective)}` : null,
      killsFor,
      killsAgainst,
      deaths,
      killParticipation: targetInvolved,
      targetFocus: mostFocused,
      outcome,
      playerContributionScore: round(contribution, 0),
      explanation: targetInvolved
        ? `You were involved in a ${outcome} fight around ${location}; focus target was ${mostFocused}.`
        : `Fight happened around ${location} without your direct participation.`,
      damageSource: 'final_match_proxy' as const,
    };
  }).sort((a, b) => Math.abs((b.killsFor - b.killsAgainst)) - Math.abs((a.killsFor - a.killsAgainst)));
}

export function teamfightSummary(fights: TeamfightAnalysis[]): string {
  if (!fights.length) return 'No multi-kill teamfight clusters were detected from timeline kills.';
  const involved = fights.filter(f => f.killParticipation).length;
  const lost = fights.filter(f => f.killParticipation && f.outcome === 'lost').length;
  if (lost >= 2) return 'Teamfight impact was unstable: you joined multiple fights that ended poorly.';
  if (involved >= fights.length / 2) return 'You were present for most important fights; now optimize target selection and survival.';
  return 'You missed several fight windows; review whether you were side-laning while the map needed you.';
}
