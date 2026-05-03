// Main analysis transform: profile data → CoachContext

import type { MatchStatInput, ChampPoolInput, SoloEntryInput, CoachContext, SampleInfo, RankedIdentity } from './types';
import {
  calculateNormalizedStats,
  calculateBestWorstComparison,
  detectPhaseLeaks,
  calculateRoleProfile,
  calculateChampionProfile,
  calculateEarlyGameProfile,
  calculateMidGameProfile,
  calculateLateGameProfile,
  calculateDeathProfile,
  calculateEconomyProfile,
  calculateVisionProfile,
  calculateCombatProfile,
  calculateConsistencyProfile,
  calculateTiltRiskProfile,
} from './metrics';
import { determineArchetype, prioritizeFocus, calculateCoachConfidence, scoreAllLeaks } from './scoring';

function buildSampleInfo(matches: MatchStatInput[]): SampleInfo {
  const timestamps = matches.map(m => m.timestamp).filter(Boolean);
  const champions = new Set(matches.map(m => m.champion));
  const roles = new Set(matches.map(m => m.role).filter(Boolean));
  return {
    totalGames: matches.length,
    rankedGames: matches.length,
    uniqueChampions: champions.size,
    uniqueRoles: roles.size,
    dateRangeMs: timestamps.length >= 2 ? Math.max(...timestamps) - Math.min(...timestamps) : 0,
    newestTimestamp: timestamps.length ? Math.max(...timestamps) : 0,
    oldestTimestamp: timestamps.length ? Math.min(...timestamps) : 0,
  };
}

function buildRankedIdentity(soloEntry: SoloEntryInput | null | undefined, mmr: any): RankedIdentity {
  const wins = soloEntry?.wins ?? 0;
  const losses = soloEntry?.losses ?? 0;
  const total = wins + losses;
  return {
    tier: soloEntry?.tier ?? 'Unranked',
    rank: soloEntry?.rank ?? '',
    leaguePoints: soloEntry?.leaguePoints ?? 0,
    seasonWins: wins,
    seasonLosses: losses,
    seasonWinRate: total > 0 ? Math.round((wins / total) * 100) / 100 : 0,
    mmrHealthScore: mmr?.score ?? null,
    mmrLabel: mmr?.label ?? null,
  };
}

function deriveKeyPatterns(
  deathProfile: ReturnType<typeof calculateDeathProfile>,
  visionProfile: ReturnType<typeof calculateVisionProfile>,
  combatProfile: ReturnType<typeof calculateCombatProfile>,
  consistencyProfile: ReturnType<typeof calculateConsistencyProfile>,
  tiltRisk: ReturnType<typeof calculateTiltRiskProfile>,
  roleProfile: ReturnType<typeof calculateRoleProfile>,
): string[] {
  const patterns: string[] = [];
  if (deathProfile.severity !== 'low')
    patterns.push(`Death pattern: ${deathProfile.mainDeathPattern} — ${deathProfile.avgDeaths} avg deaths`);
  if (visionProfile.classification === 'Vision Neglect')
    patterns.push('Consistent vision neglect — ward placement is not part of the decision loop');
  if (combatProfile.classification === 'Coinflip Fighter')
    patterns.push('Fight output is coinflip: high kills and high deaths means conversion is unstable');
  if (consistencyProfile.volatilityScore >= 60)
    patterns.push(`High volatility: floor KDA ${consistencyProfile.floorKDA} vs ceiling ${consistencyProfile.ceilingKDA}`);
  if (tiltRisk.streakVulnerability)
    patterns.push('Streak vulnerability detected — bad games tend to cluster, suggesting tilt behavior');
  if (roleProfile.rolesPlayed >= 4)
    patterns.push(`Role dispersion: ${roleProfile.rolesPlayed} roles played — not building deep mastery in any one`);
  return patterns;
}

function deriveRedFlags(
  deathProfile: ReturnType<typeof calculateDeathProfile>,
  consistencyProfile: ReturnType<typeof calculateConsistencyProfile>,
  tiltRisk: ReturnType<typeof calculateTiltRiskProfile>,
  economyProfile: ReturnType<typeof calculateEconomyProfile>,
): string[] {
  const flags: string[] = [];
  if (deathProfile.severity === 'critical') flags.push(`CRITICAL: ${deathProfile.avgDeaths} avg deaths — game-losing impact every game`);
  if (deathProfile.severity === 'high') flags.push(`High deaths: ${deathProfile.avgDeaths} avg — primary LP drain`);
  if (tiltRisk.tiltScore >= 70) flags.push('Tilt risk HIGH — high-death games cluster, likely queuing on tilt');
  if (consistencyProfile.volatilityScore >= 70) flags.push(`Floor KDA ${consistencyProfile.floorKDA} — bad games are too bad`);
  if (economyProfile.avgCsPerMin < 5 && economyProfile.classification !== 'Low-Income Utility')
    flags.push(`CS/min ${economyProfile.avgCsPerMin} — below minimum threshold for climbing`);
  return flags;
}

function deriveStrengths(
  combatProfile: ReturnType<typeof calculateCombatProfile>,
  economyProfile: ReturnType<typeof calculateEconomyProfile>,
  visionProfile: ReturnType<typeof calculateVisionProfile>,
  consistencyProfile: ReturnType<typeof calculateConsistencyProfile>,
  matches: MatchStatInput[],
): string[] {
  const strengths: string[] = [];
  if (combatProfile.avgKDA >= 3.5) strengths.push(`Strong KDA: ${combatProfile.avgKDA} average`);
  if (combatProfile.carryGames >= 5) strengths.push(`${combatProfile.carryGames} carry-level games (KDA 4+) — ceiling is there`);
  if (economyProfile.avgCsPerMin >= 7) strengths.push(`Good farmer: ${economyProfile.avgCsPerMin} CS/min`);
  if (visionProfile.classification === 'Strong Map Control' || visionProfile.classification === 'Good Baseline')
    strengths.push(`Vision discipline: ${visionProfile.avgVisionPerMin} vision/min`);
  if (consistencyProfile.consistencyScore >= 65) strengths.push('Consistent performance — floor and ceiling are close');
  const winrate = matches.length > 0 ? matches.filter(m => m.win).length / matches.length : 0;
  if (winrate >= 0.55) strengths.push(`${Math.round(winrate * 100)}% recent winrate — system is rewarding you`);
  if (strengths.length === 0) strengths.push('Shows moments of carrying — ceiling exists, floor needs work');
  return strengths;
}

function deriveWeaknesses(
  deathProfile: ReturnType<typeof calculateDeathProfile>,
  economyProfile: ReturnType<typeof calculateEconomyProfile>,
  visionProfile: ReturnType<typeof calculateVisionProfile>,
  combatProfile: ReturnType<typeof calculateCombatProfile>,
): string[] {
  const weaknesses: string[] = [];
  if (deathProfile.severity !== 'low') weaknesses.push(`Death control: ${deathProfile.avgDeaths} avg deaths — ${deathProfile.mainDeathPattern}`);
  if (economyProfile.avgCsPerMin < 5.5 && economyProfile.classification !== 'Low-Income Utility')
    weaknesses.push(`CS/min ${economyProfile.avgCsPerMin} — gold income is capping item curve`);
  if (visionProfile.classification === 'Vision Neglect')
    weaknesses.push('Vision neglect — dying in unvision spots is costing LP invisibly');
  if (combatProfile.classification === 'Coinflip Fighter')
    weaknesses.push('Fight selection: accepts bad fights, output depends on which coinflip hits');
  return weaknesses;
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function analyzePlayerForCoach(
  matchStats: MatchStatInput[],
  champPool: ChampPoolInput[],
  soloEntry: SoloEntryInput | null | undefined,
  mmr: any,
): CoachContext {
  const matches = matchStats.slice(0, 20);

  const sampleInfo = buildSampleInfo(matches);
  const rankedIdentity = buildRankedIdentity(soloEntry, mmr);

  const normalizedStats = calculateNormalizedStats(matches);
  const bestWorstComparison = calculateBestWorstComparison(matches);
  const phaseLeaks = detectPhaseLeaks(matches);

  const roleProfile = calculateRoleProfile(matches);
  const championProfile = calculateChampionProfile(matches, champPool);
  const earlyGame = calculateEarlyGameProfile(matches);
  const midGame = calculateMidGameProfile(matches);
  const lateGame = calculateLateGameProfile(matches);
  const deathProfile = calculateDeathProfile(matches);
  const economyProfile = calculateEconomyProfile(matches);
  const visionProfile = calculateVisionProfile(matches);
  const combatProfile = calculateCombatProfile(matches);
  const consistencyProfile = calculateConsistencyProfile(matches);
  const tiltRiskProfile = calculateTiltRiskProfile(matches);

  const leakScores = scoreAllLeaks({
    deathProfile, economyProfile, visionProfile, consistencyProfile,
    roleProfile, championProfile, tiltRiskProfile, combatProfile,
    totalGames: matches.length,
  });
  const primaryLeak = leakScores[0] ?? null;

  const playerArchetype = determineArchetype({
    roleProfile, combatProfile, consistencyProfile,
    deathProfile, economyProfile, visionProfile, tiltRiskProfile,
  });

  const recommendedFocus = prioritizeFocus(leakScores);

  const confidence = calculateCoachConfidence({
    totalGames: matches.length,
    uniqueRoles: sampleInfo.uniqueRoles,
    uniqueChampions: sampleInfo.uniqueChampions,
    hasTimelineData: false,
  });

  const keyPatterns = deriveKeyPatterns(deathProfile, visionProfile, combatProfile, consistencyProfile, tiltRiskProfile, roleProfile);
  const redFlags = deriveRedFlags(deathProfile, consistencyProfile, tiltRiskProfile, economyProfile);
  const strengths = deriveStrengths(combatProfile, economyProfile, visionProfile, consistencyProfile, matches);
  const weaknesses = deriveWeaknesses(deathProfile, economyProfile, visionProfile, combatProfile);

  return {
    sampleInfo, rankedIdentity,
    normalizedStats, bestWorstComparison,
    roleProfile, championProfile,
    earlyGame, midGame, lateGame, phaseLeaks,
    combatProfile, economyProfile, visionProfile, deathProfile,
    consistencyProfile, tiltRiskProfile,
    playerArchetype, leakScores, primaryLeak,
    keyPatterns, redFlags, strengths, weaknesses,
    recommendedFocus, confidence,
  };
}
