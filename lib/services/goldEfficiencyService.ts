import type { GoldEfficiencyAnalysis, TeamfightAnalysis, TimelineContext } from './analyticsTypes';
import { clamp, eventsBetween, objectiveName, round } from './timelineProcessor';

function roleDamageExpectation(role: string): number {
  return {
    TOP: 1150,
    JUNGLE: 950,
    MIDDLE: 1300,
    BOTTOM: 1450,
    UTILITY: 520,
  }[role] || 950;
}

export function evaluateGoldEfficiency(ctx: TimelineContext, fights: TeamfightAnalysis[]): GoldEfficiencyAnalysis {
  const p = ctx.target;
  const role = p?.teamPosition || p?.individualPosition || 'UNKNOWN';
  const goldEarned = p?.goldEarned || 0;
  const damagePer1000Gold = round((p?.totalDamageDealtToChampions || 0) / Math.max(1, goldEarned) * 1000, 1);
  const damageTakenPer1000Gold = round((p?.totalDamageTaken || 0) / Math.max(1, goldEarned) * 1000, 1);
  const teamKills = ctx.participants.filter(x => x.teamId === p.teamId).reduce((sum, x) => sum + (x.kills || 0), 0);
  const killParticipation = teamKills > 0 ? (p.kills + p.assists) / teamKills : 0;
  const targetObjectiveEvents = ctx.objectiveEvents.filter(e => {
    const nearby = eventsBetween(ctx, (e.timestamp || 0) - 20000, (e.timestamp || 0) + 20000);
    return nearby.some(n => n.participantId === p.participantId || n.killerId === p.participantId || (n.assistingParticipantIds || []).includes(p.participantId));
  });
  const objectiveParticipation = Math.min(1, targetObjectiveEvents.length / Math.max(1, ctx.objectiveEvents.length));
  const expected = roleDamageExpectation(role);

  let score = 45;
  score += clamp((damagePer1000Gold - expected) / 20, -18, 20);
  score += killParticipation * 18;
  score += objectiveParticipation * 15;
  score += fights.filter(f => f.killParticipation && f.outcome === 'won').length * 3;
  score -= Math.max(0, p.deaths - 5) * 4;
  score = Math.round(clamp(score, 0, 100));

  const purchases = ctx.events
    .filter(e => e.type === 'ITEM_PURCHASED' && e.participantId === p.participantId && e.itemId && e.timestamp)
    .slice(0, 8)
    .map(e => `${Math.floor((e.timestamp || 0) / 60000)}m item ${e.itemId}`);
  const objectiveText = targetObjectiveEvents.slice(0, 3).map(objectiveName).join(', ');
  const label = score >= 72 ? 'efficient' : score >= 50 ? 'mixed' : 'inefficient';

  return {
    score,
    label,
    goldEarned,
    damagePer1000Gold,
    damageTakenPer1000Gold,
    killParticipation: round(killParticipation, 3),
    objectiveParticipation: round(objectiveParticipation, 3),
    itemTimingSummary: purchases,
    verdict: label === 'efficient'
      ? `You converted gold well for ${role}; damage and objective participation justified your income.`
      : label === 'mixed'
        ? `Gold conversion was playable, but deaths or objective involvement limited the return on your income.${objectiveText ? ` Objective touches: ${objectiveText}.` : ''}`
        : `Gold conversion was weak for ${role}; the resources you earned did not become enough damage, survival, or objective pressure.`,
  };
}
