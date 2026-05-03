// Scoring, prioritization, and archetype assignment

import type {
  CoachContext,
  PlayerArchetype,
  CoachConfidence,
  RoleProfile,
  ChampionProfile,
  PhaseProfile,
  DeathProfile,
  EconomyProfile,
  VisionProfile,
  CombatProfile,
  ConsistencyProfile,
  TiltRiskProfile,
  LeakScore,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// LP impact: estimated LP gained per 10 games if this leak is fixed (0-10)
// Ease:      how quickly the habit can change with deliberate practice (1=very hard, 10=very easy)
const LEAK_CONFIG: Record<string, { lpImpact: number; easeOfImprovement: number }> = {
  'death-main':           { lpImpact: 9, easeOfImprovement: 5 },
  'death-clusters':       { lpImpact: 8, easeOfImprovement: 3 },
  'economy-cs':           { lpImpact: 7, easeOfImprovement: 7 },
  'economy-conversion':   { lpImpact: 6, easeOfImprovement: 5 },
  'vision-neglect':       { lpImpact: 6, easeOfImprovement: 8 },
  'vision-objective':     { lpImpact: 4, easeOfImprovement: 7 },
  'role-instability':     { lpImpact: 5, easeOfImprovement: 9 },
  'champion-volatility':  { lpImpact: 5, easeOfImprovement: 6 },
  'consistency-floor':    { lpImpact: 8, easeOfImprovement: 4 },
  'tilt-risk':            { lpImpact: 7, easeOfImprovement: 5 },
};

function calcPriorityScore(lpImpact: number, confidence: number, severity: number, ease: number): number {
  return round2(lpImpact * confidence * (1 + severity / 10) * (1 + ease / 20));
}

// ─── Leak Scorer ──────────────────────────────────────────────────────────────

export function scoreAllLeaks(args: {
  deathProfile: DeathProfile;
  economyProfile: EconomyProfile;
  visionProfile: VisionProfile;
  consistencyProfile: ConsistencyProfile;
  roleProfile: RoleProfile;
  championProfile: ChampionProfile;
  tiltRiskProfile: TiltRiskProfile;
  combatProfile: CombatProfile;
  totalGames: number;
}): LeakScore[] {
  const { deathProfile, economyProfile, visionProfile, consistencyProfile, roleProfile, championProfile, tiltRiskProfile, totalGames } = args;
  const leaks: LeakScore[] = [];
  const baseConf = round2(Math.min(1, totalGames / 15));

  // ─── Death ──────────────────────────────────────────────────────────────────
  if (deathProfile.severity !== 'low') {
    const sevMap = { medium: 5, high: 7, critical: 10 } as const;
    const sev = sevMap[deathProfile.severity as 'medium' | 'high' | 'critical'] ?? 5;
    const conf = round2(Math.min(1, baseConf + 0.1));
    const cfg = LEAK_CONFIG['death-main'];
    leaks.push({
      id: 'death-main',
      title: `${deathProfile.mainDeathPattern} (${deathProfile.avgDeaths} avg deaths)`,
      category: 'death', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: deathProfile.evidence,
    });
  }

  if (deathProfile.clusterInfo.clustered && deathProfile.clusterInfo.clusterGames >= 3) {
    const sev = Math.min(10, Math.round(deathProfile.clusterInfo.clusterFraction * 12));
    const conf = round2(Math.min(1, deathProfile.clusterInfo.clusterGames / 6));
    const cfg = LEAK_CONFIG['death-clusters'];
    leaks.push({
      id: 'death-clusters',
      title: `Repeated Catastrophic Games (${deathProfile.clusterInfo.clusterGames} games with 7+ deaths)`,
      category: 'death', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: deathProfile.clusterInfo.clusterGames,
      evidence: [
        `${Math.round(deathProfile.clusterInfo.clusterFraction * 100)}% of games have 7+ deaths`,
        `Max deaths in a single game: ${deathProfile.clusterInfo.maxDeathsInSingleGame}`,
        `Death std dev: ${deathProfile.clusterInfo.deathStdDev} — high variance`,
      ],
    });
  }

  // ─── Economy ─────────────────────────────────────────────────────────────────
  const isSupport = economyProfile.classification === 'Low-Income Utility';

  if (!isSupport && economyProfile.avgCsPerMin < 6) {
    const sev = Math.min(10, Math.round((6.5 - economyProfile.avgCsPerMin) * 2));
    const conf = round2(Math.min(1, baseConf + 0.05));
    const cfg = LEAK_CONFIG['economy-cs'];
    leaks.push({
      id: 'economy-cs',
      title: `CS/min Deficit (${economyProfile.avgCsPerMin} vs 6+ target)`,
      category: 'economy', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: economyProfile.evidence,
    });
  }

  if (!isSupport && (economyProfile.goldToDamageClass === 'Poor' || economyProfile.goldToDamageClass === 'Below average')) {
    const sev = economyProfile.goldToDamageClass === 'Poor' ? 6 : 3;
    const cfg = LEAK_CONFIG['economy-conversion'];
    leaks.push({
      id: 'economy-conversion',
      title: `Poor Gold-to-Damage Conversion (${economyProfile.goldToDamageRatio} — ${economyProfile.goldToDamageClass})`,
      category: 'economy', severity: sev, confidence: baseConf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, baseConf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames,
      evidence: [`Gold-to-damage ratio: ${economyProfile.goldToDamageRatio} (${economyProfile.goldToDamageClass})`, `Gold/min: ${economyProfile.avgGoldPerMin}, wins: ${economyProfile.goldInWins}, losses: ${economyProfile.goldInLosses}`],
    });
  }

  // ─── Vision ───────────────────────────────────────────────────────────────────
  if (visionProfile.classification === 'Vision Neglect') {
    const sev = Math.min(10, Math.round((0.9 - visionProfile.avgVisionPerMin) * 20));
    const conf = round2(Math.min(1, baseConf + 0.1));
    const cfg = LEAK_CONFIG['vision-neglect'];
    leaks.push({
      id: 'vision-neglect',
      title: `Vision Neglect (${visionProfile.avgVisionPerMin} vision/min, ${visionProfile.controlWardProxy})`,
      category: 'vision', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: visionProfile.evidence,
    });
  } else if (visionProfile.classification === 'Objective-Blind') {
    const cfg = LEAK_CONFIG['vision-objective'];
    leaks.push({
      id: 'vision-objective-blind',
      title: `Passive Warding (${visionProfile.avgVisionPerMin} vision/min — not timed to objectives)`,
      category: 'vision', severity: 4, confidence: baseConf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, baseConf, 4, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: visionProfile.evidence,
    });
  }

  // ─── Role stability ────────────────────────────────────────────────────────────
  if (roleProfile.rolesPlayed >= 4 && roleProfile.roleStabilityScore < 0.5) {
    const sev = Math.min(10, Math.round((0.6 - roleProfile.roleStabilityScore) * 20));
    const cfg = LEAK_CONFIG['role-instability'];
    leaks.push({
      id: 'role-instability',
      title: `Role Instability (${roleProfile.rolesPlayed} roles, ${Math.round(roleProfile.roleStabilityScore * 100)}% on primary)`,
      category: 'role', severity: sev, confidence: baseConf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, baseConf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: [roleProfile.interpretation],
    });
  }

  // ─── Champion volatility ───────────────────────────────────────────────────────
  const volatileChamps = championProfile.allChampions.filter(c => c.isVolatile && !c.lowSample);
  if (volatileChamps.length >= 2) {
    const sev = Math.min(10, volatileChamps.length * 2);
    const conf = round2(Math.min(1, volatileChamps.length / 4));
    const cfg = LEAK_CONFIG['champion-volatility'];
    leaks.push({
      id: 'champion-volatility',
      title: `Champion Pool Volatility (${volatileChamps.length} volatile champions)`,
      category: 'champion', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: volatileChamps.reduce((s, c) => s + c.games, 0),
      evidence: volatileChamps.map(c => `${c.champion}: KDA std dev ${c.kdaStdDev} — inconsistent output`),
    });
  }

  // ─── Consistency floor ─────────────────────────────────────────────────────────
  if (consistencyProfile.volatilityScore >= 50) {
    const sev = Math.min(10, Math.round(consistencyProfile.volatilityScore / 10));
    const cfg = LEAK_CONFIG['consistency-floor'];
    leaks.push({
      id: 'consistency-floor',
      title: `High Game-to-Game Variance (floor KDA ${consistencyProfile.floorKDA} vs ceiling ${consistencyProfile.ceilingKDA})`,
      category: 'consistency', severity: sev, confidence: baseConf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, baseConf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: [consistencyProfile.interpretation],
    });
  }

  // ─── Tilt ───────────────────────────────────────────────────────────────────────
  if (tiltRiskProfile.tiltScore >= 60) {
    const sev = Math.min(10, Math.round(tiltRiskProfile.tiltScore / 10));
    const conf = round2(Math.min(1, tiltRiskProfile.highDeathFrequency + 0.2));
    const cfg = LEAK_CONFIG['tilt-risk'];
    leaks.push({
      id: 'tilt-risk',
      title: `Tilt Risk (score: ${tiltRiskProfile.tiltScore}/100, ${tiltRiskProfile.maxConsecutiveLosses} max loss streak)`,
      category: 'tilt', severity: sev, confidence: conf,
      lpImpact: cfg.lpImpact, easeOfImprovement: cfg.easeOfImprovement,
      priorityScore: calcPriorityScore(cfg.lpImpact, conf, sev, cfg.easeOfImprovement),
      sampleSize: totalGames, evidence: tiltRiskProfile.evidence,
    });
  }

  return leaks.sort((a, b) => b.priorityScore - a.priorityScore);
}

// ─── Priority Focus ────────────────────────────────────────────────────────────

export function prioritizeFocus(leakScores: LeakScore[]): string {
  return leakScores[0]?.title ?? 'Game-to-Game Consistency';
}

// ─── Archetype Assignment ──────────────────────────────────────────────────────

export function determineArchetype(args: {
  roleProfile: RoleProfile;
  combatProfile: CombatProfile;
  consistencyProfile: ConsistencyProfile;
  deathProfile: DeathProfile;
  economyProfile: EconomyProfile;
  visionProfile: VisionProfile;
  tiltRiskProfile: TiltRiskProfile;
}): PlayerArchetype {
  const { roleProfile, combatProfile, consistencyProfile, deathProfile, economyProfile, visionProfile, tiltRiskProfile } = args;

  if (tiltRiskProfile.tiltScore >= 65 && deathProfile.severity !== 'low')
    return 'Tilt-Prone Skirmisher';
  if (roleProfile.rolesPlayed >= 4 && roleProfile.roleStabilityScore < 0.45)
    return 'Role-Hopping Generalist';
  if (consistencyProfile.volatilityScore >= 65 && combatProfile.carryGames >= 3)
    return 'High-Ceiling Low-Floor Player';
  if (combatProfile.avgKills >= 6 && deathProfile.avgDeaths >= 7)
    return 'Mechanical Coinflip Carry';
  if (economyProfile.avgCsPerMin >= 6.5 && deathProfile.avgDeaths <= 5 && combatProfile.avgKDA >= 2.5)
    return 'Stable Scaling Farmer';
  if (deathProfile.mostDangerousPhase === 'late' && combatProfile.carryGames >= 3)
    return 'Lane-Focused Snowballer';
  if (visionProfile.classification === 'Vision Neglect' || visionProfile.classification === 'Objective-Blind')
    return 'Vision-Blind Fighter';
  if (economyProfile.classification === 'Low-Income Utility')
    return 'Low-Econ Utility Player';
  if (combatProfile.avgObjDamage >= 8000 && combatProfile.avgKDA >= 2.5)
    return 'Objective-Minded Climber';
  if (combatProfile.classification === 'Teamfight Contributor' || combatProfile.avgAssists >= 8)
    return 'Teamfight-First Player';
  return 'Stable Scaling Farmer';
}

// ─── Confidence Scoring ────────────────────────────────────────────────────────

export function calculateCoachConfidence(args: {
  totalGames: number;
  uniqueRoles: number;
  uniqueChampions: number;
  hasTimelineData: boolean;
}): CoachConfidence {
  const { totalGames, uniqueRoles, uniqueChampions, hasTimelineData } = args;
  let score = 0;
  const limitingFactors: string[] = [];

  if (totalGames >= 20) score += 40;
  else if (totalGames >= 12) score += 28;
  else if (totalGames >= 7) score += 18;
  else { score += 8; limitingFactors.push(`Only ${totalGames} games — need 15+ for confident analysis`); }

  if (uniqueRoles <= 2) score += 20;
  else if (uniqueRoles <= 3) score += 12;
  else { score += 4; limitingFactors.push(`Playing ${uniqueRoles} different roles fragments analysis`); }

  if (uniqueChampions <= 3) score += 20;
  else if (uniqueChampions <= 5) score += 12;
  else { score += 4; limitingFactors.push(`${uniqueChampions} different champions — many low-sample conclusions`); }

  if (hasTimelineData) score += 20;
  else { score += 5; limitingFactors.push('No timeline data — phase analysis uses game duration proxies, not actual timestamps'); }

  score = Math.min(100, Math.round(score));
  const label: 'low' | 'medium' | 'high' = score >= 65 ? 'high' : score >= 40 ? 'medium' : 'low';

  let reason: string;
  if (label === 'high') reason = `${totalGames} games with strong role/champion focus — high confidence in patterns identified.`;
  else if (label === 'medium') reason = `${totalGames} games analyzed. ${limitingFactors[0] ?? 'Moderate sample — directional insights are reliable.'}`;
  else reason = `Low confidence: ${limitingFactors.join('; ')}. Recommendations are directional, not definitive.`;

  return { score, label, reason, sampleSize: totalGames, limitingFactors };
}
