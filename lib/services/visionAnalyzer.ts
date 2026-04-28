import type { TimelineContext, VisionQualityAnalysis } from './analyticsTypes';
import {
  clamp,
  distance,
  eventPosition,
  eventsBetween,
  objectiveName,
  playerRef,
} from './timelineProcessor';

const DRAGON_PIT = { x: 9800, y: 4400 };
const BARON_PIT = { x: 5000, y: 10400 };

function isNearObjective(position: { x: number; y: number } | null): boolean {
  return distance(position, DRAGON_PIT) < 2600 || distance(position, BARON_PIT) < 2600;
}

function isDeepWard(position: { x: number; y: number } | null, teamId: number): boolean {
  if (!position) return false;
  const diagonal = position.x + position.y;
  return teamId === 100 ? diagonal > 16500 : diagonal < 12500;
}

function isDefensiveWard(position: { x: number; y: number } | null, teamId: number): boolean {
  if (!position) return false;
  const diagonal = position.x + position.y;
  return teamId === 100 ? diagonal < 11500 : diagonal > 17500;
}

function isUselessWard(position: { x: number; y: number } | null): boolean {
  if (!position) return false;
  return (position.x < 1800 && position.y < 1800) || (position.x > 13200 && position.y > 13200);
}

export function analyzeVisionQuality(ctx: TimelineContext): VisionQualityAnalysis {
  const target = ctx.target;
  const targetId = target?.participantId;
  const targetTeam = target?.teamId;
  const wardPlaced = ctx.events.filter(e => e.type === 'WARD_PLACED' && e.creatorId === targetId);
  const wardKilled = ctx.events.filter(e => e.type === 'WARD_KILL' && e.killerId === targetId);
  const purchases = ctx.events.filter(e => e.type === 'ITEM_PURCHASED' && e.participantId === targetId);
  const controlWardPurchases = purchases.filter(e => e.itemId === 2055).length;
  const sweeperUsage = Number(target?.item6 === 3364 || purchases.some(e => e.itemId === 3364));

  let wardsNearUpcomingObjectives = 0;
  let deepWards = 0;
  let defensiveWards = 0;
  let uselessWards = 0;
  let visionBeforeDragonBaron = 0;

  for (const ward of wardPlaced) {
    const position = eventPosition(ward);
    if (isNearObjective(position)) wardsNearUpcomingObjectives += 1;
    if (isDeepWard(position, targetTeam)) deepWards += 1;
    if (isDefensiveWard(position, targetTeam)) defensiveWards += 1;
    if (isUselessWard(position)) uselessWards += 1;

    const objectiveSoon = eventsBetween(ctx, ward.timestamp || 0, (ward.timestamp || 0) + 120000)
      .find(e => {
        const name = objectiveName(e);
        return name.includes('dragon') || name.includes('baron') || name.includes('elder');
      });
    if (objectiveSoon && isNearObjective(position)) visionBeforeDragonBaron += 1;
  }

  let score = 30;
  score += Math.min(wardPlaced.length * 2.2, 18);
  score += Math.min(wardsNearUpcomingObjectives * 6, 24);
  score += Math.min(controlWardPurchases * 5, 20);
  score += Math.min(wardKilled.length * 3.4, 18);
  score += Math.min(deepWards * 3.2, 12);
  score += Math.min(visionBeforeDragonBaron * 5, 20);
  score += sweeperUsage * 5;
  score -= Math.min(uselessWards * 8, 20);
  score = Math.round(clamp(score, 0, 100));

  const advice: string[] = [];
  if (visionBeforeDragonBaron < 2) advice.push('Place vision 60-90 seconds before dragon or Baron, not after the fight starts.');
  if (controlWardPurchases < 2) advice.push('Buy more control wards when objectives are spawning; vision quality is about timing and location.');
  if (wardKilled.length < 2 && target?.teamPosition !== 'BOTTOM') advice.push('Use sweeper/control wards to deny flank and river vision before roaming.');
  if (deepWards < 2 && ['MIDDLE', 'JUNGLE', 'UTILITY'].includes(target?.teamPosition)) advice.push('Add deep wards after pushing waves so roams and jungle tracking become safer.');
  if (uselessWards > 0) advice.push('Avoid wards inside dead zones near base corners; they rarely change objective decisions.');
  if (advice.length === 0) advice.push(`${playerRef(target).champion} had useful vision habits this game; keep syncing wards with objective timers.`);

  return {
    visionQualityScore: score,
    wardsPlaced: wardPlaced.length,
    wardsNearUpcomingObjectives,
    controlWardPurchases,
    sweeperUsage,
    wardsCleared: wardKilled.length,
    deepWards,
    defensiveWards,
    uselessWards,
    visionBeforeDragonBaron,
    advice,
  };
}
