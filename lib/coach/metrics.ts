// Derived metric calculators — pure functions, no side effects

import type {
  MatchStatInput,
  ChampPoolInput,
  RoleStats,
  RoleProfile,
  ChampionStats,
  ChampionProfile,
  PhaseProfile,
  PhaseClassification,
  DeathPattern,
  DeathProfile,
  DeathClusterInfo,
  EconomyProfile,
  VisionProfile,
  CombatProfile,
  ConsistencyProfile,
  TiltRiskProfile,
  NormalizedStats,
  GameSnapshot,
  BestWorstComparison,
  PhaseLeakInfo,
} from './types';

const ROLE_LABELS: Record<string, string> = {
  TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support',
};

// Phase proxy boundaries — game duration as proxy for decisive phase
// Early-decisive: games that ended < 20 min (lane phase determined outcome)
// Mid-decisive:   games that ended 20–29 min
// Late-decisive:  games that ended ≥ 30 min
const EARLY_MAX = 20;
const MID_MAX = 30;

function avg(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function stdDev(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = avg(arr);
  return round2(Math.sqrt(avg(arr.map(x => Math.pow(x - m, 2)))));
}

function gradeFromScore(score: number): 'S' | 'A' | 'B' | 'C' | 'D' {
  if (score >= 80) return 'S';
  if (score >= 65) return 'A';
  if (score >= 48) return 'B';
  if (score >= 33) return 'C';
  return 'D';
}

function mode(arr: string[]): string {
  const counts: Record<string, number> = {};
  for (const v of arr) counts[v] = (counts[v] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? arr[0];
}

function roleScore(stats: {
  winRate: number; avgKDA: number; avgDeaths: number;
  avgCsPerMin: number; avgDamageShare: number; games: number;
}): number {
  let s = 0;
  s += Math.min(stats.winRate * 60, 30);
  s += Math.min(stats.avgKDA * 5, 20);
  s -= Math.max(stats.avgDeaths - 4, 0) * 3;
  s += Math.min(stats.avgCsPerMin * 2, 16);
  s += stats.avgDamageShare * 20;
  if (stats.games < 3) s -= 10;
  return Math.max(0, Math.min(100, Math.round(s)));
}

// ─── Normalized Stats ──────────────────────────────────────────────────────────

export function calculateNormalizedStats(matches: MatchStatInput[]): NormalizedStats {
  const totalDuration = matches.reduce((s, m) => s + m.durationMin, 0);
  const deathsPerMin = totalDuration > 0
    ? round2(matches.reduce((s, m) => s + m.deaths, 0) / totalDuration) : 0;
  const damagePerMin = totalDuration > 0
    ? round2(matches.reduce((s, m) => s + m.damageDealt, 0) / totalDuration) : 0;
  const goldPerMin = round2(avg(matches.map(m => m.goldPerMin)));
  const visionPerMin = round2(avg(matches.map(m =>
    m.durationMin > 0 ? m.visionScore / m.durationMin : 0)));

  const totalDamage = matches.reduce((s, m) => s + m.damageDealt, 0);
  const totalGold = matches.reduce((s, m) => s + m.goldPerMin * m.durationMin, 0);
  const goldToDamageRatio = totalGold > 0 ? round2(totalDamage / totalGold) : 0;

  const isSupport = matches.filter(m => m.role === 'UTILITY').length >= matches.length * 0.5;
  let goldToDamageClass: NormalizedStats['goldToDamageClass'];
  if (isSupport) goldToDamageClass = 'Support-expected';
  else if (goldToDamageRatio > 1.1) goldToDamageClass = 'Excellent';
  else if (goldToDamageRatio >= 0.85) goldToDamageClass = 'Good';
  else if (goldToDamageRatio >= 0.65) goldToDamageClass = 'Below average';
  else goldToDamageClass = 'Poor';

  return { deathsPerMin, damagePerMin, goldPerMin, visionPerMin, goldToDamageRatio, goldToDamageClass };
}

// ─── Best/Worst Comparison ─────────────────────────────────────────────────────

function gameSnapshot(games: MatchStatInput[]): GameSnapshot {
  if (games.length === 0) {
    return { count: 0, avgKDA: 0, avgDeaths: 0, avgCsPerMin: 0, avgVisionScore: 0, avgDamageShare: 0, avgGoldToDamage: 0, winRate: 0 };
  }
  return {
    count: games.length,
    avgKDA: round2(avg(games.map(m => m.kda))),
    avgDeaths: round2(avg(games.map(m => m.deaths))),
    avgCsPerMin: round2(avg(games.map(m => m.csPerMin))),
    avgVisionScore: round2(avg(games.map(m => m.visionScore))),
    avgDamageShare: round2(avg(games.map(m => m.damageShare))),
    avgGoldToDamage: round2(avg(games.map(m => {
      const g = m.goldPerMin * m.durationMin;
      return g > 0 ? m.damageDealt / g : 0;
    }))),
    winRate: round2(games.filter(m => m.win).length / games.length),
  };
}

function compositeScore(m: MatchStatInput): number {
  return m.kda * 0.35 + (m.damageShare * 100) * 0.25 - m.deaths * 0.25 + m.csPerMin * 0.15;
}

export function calculateBestWorstComparison(matches: MatchStatInput[]): BestWorstComparison {
  if (matches.length < 4) {
    const empty = gameSnapshot([]);
    return { bestGames: empty, worstGames: empty, kdaGap: 0, deathsGap: 0, csGap: 0, visionGap: 0, damageGap: 0, interpretation: 'Insufficient data for best/worst comparison.' };
  }
  const sorted = [...matches].sort((a, b) => compositeScore(b) - compositeScore(a));
  const n = Math.max(1, Math.ceil(matches.length * 0.25));
  const best = gameSnapshot(sorted.slice(0, n));
  const worst = gameSnapshot(sorted.slice(-n));

  const kdaGap = round2(best.avgKDA - worst.avgKDA);
  const deathsGap = round2(worst.avgDeaths - best.avgDeaths);
  const csGap = round2(best.avgCsPerMin - worst.avgCsPerMin);
  const visionGap = round2(best.avgVisionScore - worst.avgVisionScore);
  const damageGap = round2(best.avgDamageShare - worst.avgDamageShare);

  let interpretation: string;
  if (kdaGap >= 4) {
    interpretation = `Massive gap: best 25% (${best.avgKDA} KDA) vs worst 25% (${worst.avgKDA}). Your floor determines your LP — fixing bad games adds more than improving good ones.`;
  } else if (kdaGap >= 2) {
    interpretation = `Moderate ceiling/floor gap: ${best.avgKDA} vs ${worst.avgKDA} KDA. Worst 25% average ${worst.avgDeaths} deaths — targeting floor games gives fastest LP gains.`;
  } else {
    interpretation = `Consistent floor and ceiling. Focus on raising ceiling performance to ${best.avgKDA}+ KDA consistently.`;
  }
  return { bestGames: best, worstGames: worst, kdaGap, deathsGap, csGap, visionGap, damageGap, interpretation };
}

// ─── Phase Leak Detection ──────────────────────────────────────────────────────

export function detectPhaseLeaks(matches: MatchStatInput[]): PhaseLeakInfo[] {
  const leaks: PhaseLeakInfo[] = [];
  const earlyGames = matches.filter(m => m.durationMin < EARLY_MAX);
  const midGames = matches.filter(m => m.durationMin >= EARLY_MAX && m.durationMin < MID_MAX);
  const lateGames = matches.filter(m => m.durationMin >= MID_MAX);
  const overallAvgDeaths = avg(matches.map(m => m.deaths));
  const isSupport = matches.filter(m => m.role === 'UTILITY').length >= matches.length * 0.5;

  if (earlyGames.length >= 3) {
    const ed = avg(earlyGames.map(m => m.deaths));
    const wr = earlyGames.filter(m => m.win).length / earlyGames.length;
    if (ed >= 4.5) {
      leaks.push({
        phase: 'early', leakType: 'Early Lane Deaths',
        severity: Math.min(10, Math.round((ed - 3) * 2)),
        confidence: Math.min(1, earlyGames.length / 8),
        gameCount: earlyGames.length, avgDeaths: round2(ed), winRate: round2(wr),
        evidence: [
          `${round2(ed)} avg deaths in short games (<${EARLY_MAX} min)`,
          `${Math.round(wr * 100)}% WR in early-decisive games`,
          ed > overallAvgDeaths + 1 ? `Above overall avg deaths (${round2(overallAvgDeaths)})` : `Consistent with overall avg`,
        ],
      });
    }
    const cs = avg(earlyGames.map(m => m.csPerMin));
    if (!isSupport && cs < 5.5) {
      leaks.push({
        phase: 'early', leakType: 'Early CS Deficit',
        severity: Math.min(10, Math.round((6 - cs) * 2)),
        confidence: Math.min(1, earlyGames.length / 8),
        gameCount: earlyGames.length, avgDeaths: round2(ed ?? avg(earlyGames.map(m => m.deaths))),
        winRate: round2(earlyGames.filter(m => m.win).length / earlyGames.length),
        evidence: [`${round2(cs)} CS/min in early games (target 6+)`, `${round2(6 - cs)} CS/min below target`],
      });
    }
  }

  if (midGames.length >= 3) {
    const md = avg(midGames.map(m => m.deaths));
    const wr = midGames.filter(m => m.win).length / midGames.length;
    if (md >= 5.5) {
      leaks.push({
        phase: 'mid', leakType: 'Mid-Game Rotation Deaths',
        severity: Math.min(10, Math.round((md - 4) * 1.5)),
        confidence: Math.min(1, midGames.length / 8),
        gameCount: midGames.length, avgDeaths: round2(md), winRate: round2(wr),
        evidence: [
          `${round2(md)} avg deaths in mid-game length games (${EARLY_MAX}-${MID_MAX} min)`,
          `${Math.round(wr * 100)}% WR — mid-game is a losing phase`,
          'Deaths in mid-game typically come from rotation miscalculation or over-chasing',
        ],
      });
    }
    const midVpm = avg(midGames.map(m => m.durationMin > 0 ? m.visionScore / m.durationMin : 0));
    if (!isSupport && midVpm < 0.55) {
      leaks.push({
        phase: 'mid', leakType: 'Mid Vision Collapse',
        severity: Math.min(10, Math.round((0.8 - midVpm) * 15)),
        confidence: Math.min(1, midGames.length / 8),
        gameCount: midGames.length, avgDeaths: round2(avg(midGames.map(m => m.deaths))),
        winRate: round2(midGames.filter(m => m.win).length / midGames.length),
        evidence: [
          `${round2(midVpm)} vision/min in mid-game length games (target 0.7+)`,
          'Low vision in mid-game creates objective blindness and caught-out deaths',
        ],
      });
    }
  }

  if (lateGames.length >= 3) {
    const ld = avg(lateGames.map(m => m.deaths));
    const wr = lateGames.filter(m => m.win).length / lateGames.length;
    if (ld >= 5 && wr < 0.5) {
      leaks.push({
        phase: 'late', leakType: 'Late Shutdown Deaths',
        severity: Math.min(10, Math.round((ld - 3.5) * 1.5)),
        confidence: Math.min(1, lateGames.length / 8),
        gameCount: lateGames.length, avgDeaths: round2(ld), winRate: round2(wr),
        evidence: [
          `${round2(ld)} avg deaths in long games (${MID_MAX}+ min)`,
          `${Math.round(wr * 100)}% WR in late-decisive games — failing to close`,
          'Late deaths usually from teamfight positioning or split-push misjudgments',
        ],
      });
    }
    const dmg = avg(lateGames.map(m => m.damageShare));
    if (dmg < 0.15 && ld >= 5) {
      leaks.push({
        phase: 'late', leakType: 'Late Teamfight Liability',
        severity: Math.min(10, Math.round(ld)),
        confidence: Math.min(1, lateGames.length / 8),
        gameCount: lateGames.length, avgDeaths: round2(ld),
        winRate: round2(lateGames.filter(m => m.win).length / lateGames.length),
        evidence: [
          `${Math.round(dmg * 100)}% damage share in late-game fights — below contribution threshold`,
          `${round2(ld)} deaths without matching damage output`,
        ],
      });
    }
  }

  const clusterGames = matches.filter(m => m.deaths >= 7).length;
  const clusterFrac = matches.length > 0 ? clusterGames / matches.length : 0;
  if (clusterFrac >= 0.3 && clusterGames >= 3) {
    leaks.push({
      phase: 'mid', leakType: 'Repeated Death Clusters',
      severity: Math.min(10, Math.round(clusterFrac * 12)),
      confidence: Math.min(1, clusterGames / 5),
      gameCount: clusterGames,
      avgDeaths: round2(avg(matches.filter(m => m.deaths >= 7).map(m => m.deaths))),
      winRate: round2(matches.filter(m => m.deaths >= 7 && m.win).length / Math.max(1, clusterGames)),
      evidence: [
        `${clusterGames} games with 7+ deaths (${Math.round(clusterFrac * 100)}% of sample)`,
        'Recurring catastrophic games suggest a behavioral trigger (tilt, over-commit)',
      ],
    });
  }

  return leaks.sort((a, b) => b.severity - a.severity);
}

// ─── Role Profile ──────────────────────────────────────────────────────────────

export function calculateRoleProfile(matches: MatchStatInput[]): RoleProfile {
  const byRole: Record<string, MatchStatInput[]> = {};
  for (const m of matches) {
    const r = m.role || 'UNKNOWN';
    (byRole[r] = byRole[r] || []).push(m);
  }

  const roleTable: RoleStats[] = Object.entries(byRole).map(([role, games]) => {
    const wins = games.filter(g => g.win).length;
    const wr = games.length > 0 ? wins / games.length : null;
    const goldToDamageVals = games.map(m => {
      const g = m.goldPerMin * m.durationMin;
      return g > 0 ? m.damageDealt / g : 0;
    });
    return {
      role: ROLE_LABELS[role] || role,
      games: games.length, wins, winRate: wr,
      avgKDA: round2(avg(games.map(g => g.kda))),
      avgDeaths: round2(avg(games.map(g => g.deaths))),
      avgCsPerMin: round2(avg(games.map(g => g.csPerMin))),
      avgVisionScore: round2(avg(games.map(g => g.visionScore))),
      avgVisionPerMin: round2(avg(games.map(g => g.durationMin > 0 ? g.visionScore / g.durationMin : 0))),
      avgDamageShare: round2(avg(games.map(g => g.damageShare))),
      avgGoldToDamage: round2(avg(goldToDamageVals)),
      performanceScore: roleScore({
        winRate: wr ?? 0.5,
        avgKDA: avg(games.map(g => g.kda)),
        avgDeaths: avg(games.map(g => g.deaths)),
        avgCsPerMin: avg(games.map(g => g.csPerMin)),
        avgDamageShare: avg(games.map(g => g.damageShare)),
        games: games.length,
      }),
      lowSample: games.length < 3,
    } satisfies RoleStats;
  }).sort((a, b) => b.games - a.games);

  const primaryRole = roleTable[0]?.role ?? 'Unknown';
  const eligible = roleTable.filter(r => !r.lowSample);
  const best = eligible.length > 0
    ? [...eligible].sort((a, b) => b.performanceScore - a.performanceScore)[0].role
    : (roleTable[0]?.role ?? 'Unknown');
  const worst = eligible.length > 0
    ? [...eligible].sort((a, b) => a.performanceScore - b.performanceScore)[0].role
    : (roleTable[roleTable.length - 1]?.role ?? 'Unknown');

  const primaryRoleKey = Object.keys(byRole).find(r => (ROLE_LABELS[r] || r) === primaryRole) ?? '';
  const primaryGames = byRole[primaryRoleKey]?.length ?? 0;
  const stabilityScore = matches.length > 0 ? round2(primaryGames / matches.length) : 0;
  const rolesPlayed = roleTable.length;

  let interpretation = '';
  if (rolesPlayed >= 4) {
    interpretation = `Playing ${rolesPlayed} different roles is fragmenting your improvement. Each role has distinct mechanics, win conditions, and champion pools. Spreading across this many roles means you are not building role-specific reads, which directly caps your climb speed.`;
  } else if (stabilityScore < 0.55) {
    interpretation = `Your primary role (${primaryRole}) represents only ${Math.round(stabilityScore * 100)}% of your games. Role stability below 55% means you are developing split habits rather than deep mastery in any single role.`;
  } else if (stabilityScore >= 0.75) {
    interpretation = `Strong role discipline: ${Math.round(stabilityScore * 100)}% of games on ${primaryRole}. This is healthy for ranked climb.`;
  } else {
    interpretation = `Moderate role focus on ${primaryRole}. Consider pushing toward 70%+ on one role for faster improvement.`;
  }

  return { primaryRole, bestRole: best, worstRole: worst, roleStabilityScore: stabilityScore, rolesPlayed, roleTable, interpretation };
}

// ─── Champion Profile ──────────────────────────────────────────────────────────

function classifyChampion(champ: Omit<ChampionStats, 'status' | 'statusReason'>): { status: import('./types').ChampionStatus; statusReason: string } {
  const { games, winRate, avgKDA, avgDeaths, lowSample, performanceScore } = champ;
  const wr = winRate ?? 0.5;
  if (lowSample && wr >= 0.55 && avgKDA >= 2.5)
    return { status: 'TEST', statusReason: `Only ${games} game${games !== 1 ? 's' : ''} — promising but needs 5+ games to confirm.` };
  if (lowSample)
    return { status: 'TEST', statusReason: `Only ${games} game${games !== 1 ? 's' : ''} — insufficient data for a verdict.` };
  if (performanceScore >= 55 && wr >= 0.52)
    return { status: 'CORE', statusReason: `Consistent performance (${Math.round(wr * 100)}% WR, ${avgKDA} KDA over ${games} games). Keep this in your ranked pool.` };
  if (wr >= 0.5 && performanceScore >= 40 && avgDeaths <= 6)
    return { status: 'LEARN', statusReason: `Decent results but not yet exploiting the champion's full potential. Needs focused practice.` };
  if (wr < 0.4 || (avgDeaths >= 8 && games >= 3))
    return { status: 'DROP', statusReason: `${Math.round(wr * 100)}% WR with ${avgDeaths} avg deaths over ${games} games. Bench this in ranked until fundamentals are cleaner.` };
  return { status: 'LEARN', statusReason: `Mixed results — keep playing but track deaths and vision closely.` };
}

export function calculateChampionProfile(matches: MatchStatInput[], champPool: ChampPoolInput[]): ChampionProfile {
  const byChamp: Record<string, MatchStatInput[]> = {};
  for (const m of matches) (byChamp[m.champion] = byChamp[m.champion] || []).push(m);

  const allChampions: ChampionStats[] = Object.entries(byChamp).map(([champion, games]) => {
    const wins = games.filter(g => g.win).length;
    const wr = games.length > 0 ? wins / games.length : null;
    const poolEntry = champPool.find(c => c.champion === champion);
    const roles = games.map(g => g.role).filter(Boolean);
    const primaryRole = roles.length ? ROLE_LABELS[mode(roles)] || mode(roles) : 'Unknown';
    const lowSample = games.length < 3;
    const kdaValues = games.map(g => g.kda);
    const deathValues = games.map(g => g.deaths);
    const kdaStdDev = stdDev(kdaValues);
    const deathsStdDev = stdDev(deathValues);

    const base: Omit<ChampionStats, 'status' | 'statusReason'> = {
      champion, games: games.length, wins, winRate: wr,
      avgKDA: round2(poolEntry?.avgKda ?? avg(kdaValues)),
      avgDeaths: round2(avg(deathValues)),
      avgCsPerMin: round2(poolEntry?.avgCsPerMin ?? avg(games.map(g => g.csPerMin))),
      avgVisionScore: round2(avg(games.map(g => g.visionScore))),
      avgDamageShare: round2(avg(games.map(g => g.damageShare))),
      kdaStdDev, deathsStdDev, isVolatile: kdaStdDev > 2,
      primaryRole,
      performanceScore: roleScore({
        winRate: wr ?? 0.5, avgKDA: avg(kdaValues), avgDeaths: avg(deathValues),
        avgCsPerMin: avg(games.map(g => g.csPerMin)), avgDamageShare: avg(games.map(g => g.damageShare)), games: games.length,
      }),
      lowSample,
    };
    const { status, statusReason } = classifyChampion(base);
    return { ...base, status, statusReason };
  }).sort((a, b) => b.games - a.games);

  const coreChampions = allChampions.filter(c => c.status === 'CORE');
  const testChampions = allChampions.filter(c => c.status === 'TEST');
  const learnChampions = allChampions.filter(c => c.status === 'LEARN');
  const dropChampions = allChampions.filter(c => c.status === 'DROP');
  const poolSize = allChampions.length;
  const recommendedPoolSize = poolSize <= 2 ? 2 : poolSize >= 5 ? 2 : 3;

  let interpretation = '';
  if (coreChampions.length === 0 && poolSize > 0)
    interpretation = `No champion has yet proven reliable enough to be a core pick. Consolidate to your top 2-3 and grind at least 10 games on each before judging.`;
  else if (poolSize >= 6)
    interpretation = `Playing ${poolSize} different champions is diluting your champion-specific mechanics. Reduce to 2-3 champions max until you have a 55%+ WR on at least one.`;
  else if (coreChampions.length >= 2)
    interpretation = `You have ${coreChampions.length} reliable core picks. Deepen mastery now, don't expand the pool.`;
  else
    interpretation = `Building toward a stable pool. Focus on your best performer and treat the rest as secondary until results confirm them.`;

  return { coreChampions, testChampions, learnChampions, dropChampions, allChampions, poolSizeRecommendation: recommendedPoolSize, interpretation };
}

// ─── Phase Profiles ────────────────────────────────────────────────────────────

function phaseGrade(wr: number, avgDeaths: number, avgDmgShare: number): number {
  let s = 50;
  s += (wr - 0.5) * 60;
  s -= Math.max(avgDeaths - 4, 0) * 5;
  s += avgDmgShare * 30;
  return Math.max(0, Math.min(100, Math.round(s)));
}

export function calculateEarlyGameProfile(matches: MatchStatInput[]): PhaseProfile {
  const shortGames = matches.filter(m => m.durationMin < EARLY_MAX);
  const avgCs = avg(matches.map(m => m.csPerMin));
  const avgDeaths = avg(matches.map(m => m.deaths));
  const shortWr = shortGames.length > 0 ? shortGames.filter(g => g.win).length / shortGames.length : null;
  const shortDeaths = shortGames.length > 0 ? avg(shortGames.map(m => m.deaths)) : null;

  const evidence: string[] = [];
  let classification: PhaseClassification = 'Unknown';
  let score = 50;

  if (avgCs >= 7.5) { evidence.push(`Strong farm: ${round2(avgCs)} CS/min (target 7+)`); score += 15; }
  else if (avgCs >= 6) { evidence.push(`Acceptable farm: ${round2(avgCs)} CS/min`); score += 5; }
  else { evidence.push(`Below-target farm: ${round2(avgCs)} CS/min (target 6-7+)`); score -= 10; }

  if (shortGames.length >= 3) {
    if (shortWr! >= 0.6) { evidence.push(`${Math.round(shortWr! * 100)}% WR in games under ${EARLY_MAX} min`); score += 10; }
    else if (shortWr! <= 0.4) { evidence.push(`${Math.round(shortWr! * 100)}% WR in games under ${EARLY_MAX} min — struggles early`); score -= 10; }
  } else {
    evidence.push(`Small early-game sample (${shortGames.length} short games)`); score -= 5;
  }

  if (shortDeaths !== null && shortDeaths >= 4) {
    evidence.push(`${round2(shortDeaths)} avg deaths in short games`); score -= 10; classification = 'Early Liability';
  }

  if (score >= 65 && avgCs >= 7) classification = 'Stable Farmer';
  else if (score >= 65 && avgCs < 7) classification = 'Lane Bully';
  else if (score < 45 && (shortDeaths ?? 0) >= 4) classification = 'Early Liability';
  else if (avgDeaths <= 4 && avgCs >= 6) classification = 'Stable Farmer';
  else if (avgDeaths >= 6) classification = 'Volatile Fighter';
  else if (classification === 'Unknown') classification = 'Passive Scaler';

  return {
    classification,
    winRate: shortGames.length >= 3 ? shortWr! : null,
    avgDeaths: round2(shortDeaths ?? avgDeaths),
    avgKDA: round2(avg(shortGames.length >= 3 ? shortGames.map(m => m.kda) : matches.map(m => m.kda))),
    avgDamageShare: round2(avg(shortGames.length >= 3 ? shortGames.map(m => m.damageShare) : matches.map(m => m.damageShare))),
    avgCsPerMin: round2(shortGames.length >= 3 ? avg(shortGames.map(m => m.csPerMin)) : avgCs),
    gameCount: shortGames.length,
    evidence,
    grade: gradeFromScore(score),
  };
}

export function calculateMidGameProfile(matches: MatchStatInput[]): PhaseProfile {
  const midGames = matches.filter(m => m.durationMin >= EARLY_MAX && m.durationMin < MID_MAX);
  const fallback = matches;
  const wr = midGames.length > 0 ? midGames.filter(g => g.win).length / midGames.length : null;
  const avgDeaths = avg((midGames.length > 0 ? midGames : fallback).map(m => m.deaths));
  const avgDmg = avg((midGames.length > 0 ? midGames : fallback).map(m => m.damageShare));
  const avgKDA = avg((midGames.length > 0 ? midGames : fallback).map(m => m.kda));
  const avgCsPerMin = avg((midGames.length > 0 ? midGames : fallback).map(m => m.csPerMin));

  const evidence: string[] = [];
  let classification: PhaseClassification = 'Unknown';

  if (midGames.length < 3) evidence.push(`Small mid-game sample (${midGames.length} games ${EARLY_MAX}-${MID_MAX} min). Confidence is low.`);
  if (wr !== null) evidence.push(`${Math.round(wr * 100)}% WR in mid-game length games (${EARLY_MAX}-${MID_MAX} min)`);
  evidence.push(`${round2(avgDeaths)} avg deaths in mid-game range`);

  if (avgDeaths >= 6 && wr !== null && wr < 0.5) { evidence.push('Death spike in mid-game correlates with losses'); classification = 'Overchaser'; }
  else if (avgDmg >= 0.22 && (wr ?? 0) >= 0.55) { evidence.push(`High damage share (${Math.round(avgDmg * 100)}%) in mid-game`); classification = 'Strong Converter'; }
  else if (avgDeaths >= 5 && avgDmg >= 0.2) { evidence.push('Fights a lot but dies too much'); classification = 'Fight-First Player'; }
  else if (classification === 'Unknown') classification = (wr ?? 0) >= 0.5 ? 'Objective-Aware' : 'Overchaser';

  return {
    classification, winRate: wr,
    avgDeaths: round2(avgDeaths), avgKDA: round2(avgKDA),
    avgDamageShare: round2(avgDmg), avgCsPerMin: round2(avgCsPerMin),
    gameCount: midGames.length, evidence,
    grade: gradeFromScore(phaseGrade(wr ?? 0.5, avgDeaths, avgDmg)),
  };
}

export function calculateLateGameProfile(matches: MatchStatInput[]): PhaseProfile {
  const lateGames = matches.filter(m => m.durationMin >= MID_MAX);
  const fallback = matches;
  const wr = lateGames.length > 0 ? lateGames.filter(g => g.win).length / lateGames.length : null;
  const avgDeaths = avg((lateGames.length > 0 ? lateGames : fallback).map(m => m.deaths));
  const avgDmg = avg((lateGames.length > 0 ? lateGames : fallback).map(m => m.damageShare));
  const avgKDA = avg((lateGames.length > 0 ? lateGames : fallback).map(m => m.kda));
  const avgCsPerMin = avg((lateGames.length > 0 ? lateGames : fallback).map(m => m.csPerMin));

  const evidence: string[] = [];
  let classification: PhaseClassification = 'Unknown';

  if (lateGames.length < 3) evidence.push(`Small late-game sample (${lateGames.length} games ${MID_MAX}+ min). Confidence is low.`);
  if (wr !== null) evidence.push(`${Math.round(wr * 100)}% WR in long games (${MID_MAX}+ min)`);
  evidence.push(`${round2(avgDeaths)} avg deaths in late-game scenarios`);

  if (wr !== null && wr < 0.4 && avgDeaths >= 5) { classification = 'Late-Game Throw Risk'; evidence.push('Sub-40% WR with high deaths in late game — throwing from ahead or poor teamfight positioning'); }
  else if (wr !== null && wr >= 0.6 && avgDeaths <= 5) { classification = 'Reliable Closer'; evidence.push('Closes out long games well — strong late-game decision-making'); }
  else if (avgDmg >= 0.25 && (wr ?? 0) >= 0.5) { classification = 'High-Risk Carry'; evidence.push(`High damage share (${Math.round(avgDmg * 100)}%) — teamfight carry but volatile`); }
  else classification = (wr ?? 0.5) >= 0.5 ? 'Reliable Closer' : 'Low Impact Closer';

  return {
    classification, winRate: wr,
    avgDeaths: round2(avgDeaths), avgKDA: round2(avgKDA),
    avgDamageShare: round2(avgDmg), avgCsPerMin: round2(avgCsPerMin),
    gameCount: lateGames.length, evidence,
    grade: gradeFromScore(phaseGrade(wr ?? 0.5, avgDeaths, avgDmg)),
  };
}

// ─── Death Profile ─────────────────────────────────────────────────────────────

export function calculateDeathProfile(matches: MatchStatInput[]): DeathProfile {
  const allDeaths = matches.map(m => m.deaths);
  const avgDeaths = round2(avg(allDeaths));
  const wins = matches.filter(m => m.win);
  const losses = matches.filter(m => !m.win);
  const deathsInWins = round2(avg(wins.map(m => m.deaths)));
  const deathsInLosses = round2(avg(losses.map(m => m.deaths)));
  const winLossDelta = round2(deathsInLosses - deathsInWins);
  const highDeathGames = matches.filter(m => m.deaths >= 7).length;

  const earlyGames = matches.filter(m => m.durationMin < EARLY_MAX);
  const midGames = matches.filter(m => m.durationMin >= EARLY_MAX && m.durationMin < MID_MAX);
  const lateGames = matches.filter(m => m.durationMin >= MID_MAX);
  const phaseDeaths = {
    early: round2(earlyGames.length > 0 ? avg(earlyGames.map(m => m.deaths)) : 0),
    mid: round2(midGames.length > 0 ? avg(midGames.map(m => m.deaths)) : 0),
    late: round2(lateGames.length > 0 ? avg(lateGames.map(m => m.deaths)) : 0),
  };

  let mostDangerousPhase: 'early' | 'mid' | 'late' | 'unknown' = 'unknown';
  if (earlyGames.length >= 3 && phaseDeaths.early > phaseDeaths.mid && phaseDeaths.early > phaseDeaths.late)
    mostDangerousPhase = 'early';
  else if (midGames.length >= 3 && phaseDeaths.mid > phaseDeaths.early && phaseDeaths.mid > phaseDeaths.late)
    mostDangerousPhase = 'mid';
  else if (lateGames.length >= 3 && phaseDeaths.late > phaseDeaths.early && phaseDeaths.late > phaseDeaths.mid)
    mostDangerousPhase = 'late';

  const deathStdDev = stdDev(allDeaths);
  const clusterGames = highDeathGames;
  const clusterFraction = matches.length > 0 ? round2(clusterGames / matches.length) : 0;
  const clusterInfo: DeathClusterInfo = {
    clustered: clusterFraction >= 0.25,
    clusterGames, clusterFraction,
    maxDeathsInSingleGame: allDeaths.length > 0 ? Math.max(...allDeaths) : 0,
    deathStdDev,
  };

  const deathsByRole: Record<string, number> = {};
  const roleGroups: Record<string, number[]> = {};
  for (const m of matches) {
    const r = ROLE_LABELS[m.role] || m.role;
    (roleGroups[r] = roleGroups[r] || []).push(m.deaths);
  }
  for (const [role, deaths] of Object.entries(roleGroups)) deathsByRole[role] = round2(avg(deaths));

  const deathsByChampion: Record<string, number> = {};
  const champGroups: Record<string, number[]> = {};
  for (const m of matches) (champGroups[m.champion] = champGroups[m.champion] || []).push(m.deaths);
  for (const [champ, deaths] of Object.entries(champGroups)) {
    if (champGroups[champ].length >= 2) deathsByChampion[champ] = round2(avg(deaths));
  }

  const highDeathFrac = highDeathGames / matches.length;
  let mainDeathPattern: DeathPattern = 'Unknown';
  if (highDeathFrac >= 0.35) mainDeathPattern = 'Repeated Death Clusters';
  else if (avg(matches.map(m => m.visionScore)) < 20 && avgDeaths >= 5) mainDeathPattern = 'Vision-Blind Deaths';
  else if (mostDangerousPhase === 'early') mainDeathPattern = 'Early Lane Deaths';
  else if (mostDangerousPhase === 'mid' && avgDeaths >= 5) mainDeathPattern = 'Mid-Game Rotation Deaths';
  else if (mostDangerousPhase === 'late') mainDeathPattern = 'Late Shutdown Deaths';
  else if (avgDeaths >= 5 && winLossDelta >= 3) mainDeathPattern = 'Poor Reset Discipline';

  let severity: 'low' | 'medium' | 'high' | 'critical' = 'low';
  if (avgDeaths >= 9) severity = 'critical';
  else if (avgDeaths >= 7) severity = 'high';
  else if (avgDeaths >= 5.5) severity = 'medium';

  const evidence: string[] = [
    `${avgDeaths} avg deaths overall — ${deathsInWins} in wins, ${deathsInLosses} in losses (delta: +${winLossDelta})`,
    `${highDeathGames} games with 7+ deaths (${Math.round(highDeathFrac * 100)}% of games)`,
    `Death std dev: ${deathStdDev} — ${deathStdDev >= 3 ? 'highly inconsistent' : 'moderate variance'}`,
  ];
  if (mostDangerousPhase !== 'unknown')
    evidence.push(`Most deaths cluster in ${mostDangerousPhase}-game phase (game duration proxy)`);
  const worstChamp = Object.entries(deathsByChampion).sort((a, b) => b[1] - a[1])[0];
  if (worstChamp && worstChamp[1] > avgDeaths + 1.5)
    evidence.push(`${worstChamp[0]} has ${worstChamp[1]} avg deaths — outlier champion`);

  const correctionMap: Partial<Record<DeathPattern, string>> = {
    'Vision-Blind Deaths': 'Place a ward before every push past river. Rule: no crossing river after 14:00 without visible enemy jungler or a ward in tribush/river brush.',
    'Repeated Death Clusters': 'Stop queuing after two consecutive 7+ death games. The pattern is behavioral — your next game after a high-death game is statistically your most dangerous.',
    'Mid-Game Rotation Deaths': 'After crashing a wave past river, check if you have a wall exit. If the enemy jungler position is unknown, treat that side lane as a 2v1 until vision says otherwise.',
    'Late Shutdown Deaths': 'Before engaging in teamfights, identify where the highest-damage enemy is. Do not walk toward them without cc or a shield. Positioning over aggression.',
    'Early Lane Deaths': 'Before 14 min, only fight when you have level advantage, HP advantage, or your jungler in range. Respect kill pressure and track enemy jungler.',
  };
  const correction = correctionMap[mainDeathPattern] ?? 'Track which champion or role has the highest death average and focus practice sessions there first.';

  return { avgDeaths, deathsInWins, deathsInLosses, winLossDelta, highDeathGames, mostDangerousPhase, phaseDeaths, mainDeathPattern, clusterInfo, deathsByRole, deathsByChampion, severity, evidence, correction };
}

// ─── Economy Profile ───────────────────────────────────────────────────────────

const ROLE_CS_TARGETS: Record<string, number> = {
  ADC: 8, Mid: 7.5, Top: 7, Jungle: 4.5, Support: 1.5,
};

export function calculateEconomyProfile(matches: MatchStatInput[]): EconomyProfile {
  const avgCsPerMin = round2(avg(matches.map(m => m.csPerMin)));
  const avgGoldPerMin = round2(avg(matches.map(m => m.goldPerMin)));
  const csInWins = round2(avg(matches.filter(m => m.win).map(m => m.csPerMin)));
  const csInLosses = round2(avg(matches.filter(m => !m.win).map(m => m.csPerMin)));
  const goldInWins = round2(avg(matches.filter(m => m.win).map(m => m.goldPerMin)));
  const goldInLosses = round2(avg(matches.filter(m => !m.win).map(m => m.goldPerMin)));

  const totalDamage = matches.reduce((s, m) => s + m.damageDealt, 0);
  const totalGold = matches.reduce((s, m) => s + m.goldPerMin * m.durationMin, 0);
  const goldToDamageRatio = totalGold > 0 ? round2(totalDamage / totalGold) : 0;

  const isSupport = matches.filter(m => m.role === 'UTILITY').length >= matches.length * 0.6;
  let goldToDamageClass: string;
  if (isSupport) goldToDamageClass = 'Support-expected';
  else if (goldToDamageRatio > 1.1) goldToDamageClass = 'Excellent';
  else if (goldToDamageRatio >= 0.85) goldToDamageClass = 'Good';
  else if (goldToDamageRatio >= 0.65) goldToDamageClass = 'Below average';
  else goldToDamageClass = 'Poor';

  const byRoleRaw: Record<string, MatchStatInput[]> = {};
  for (const m of matches) {
    const r = ROLE_LABELS[m.role] || m.role;
    (byRoleRaw[r] = byRoleRaw[r] || []).push(m);
  }
  const byRole: Record<string, { avgCsPerMin: number; target: number; gap: number }> = {};
  for (const [role, games] of Object.entries(byRoleRaw)) {
    const a = round2(avg(games.map(g => g.csPerMin)));
    const target = ROLE_CS_TARGETS[role] ?? 6;
    byRole[role] = { avgCsPerMin: a, target, gap: round2(a - target) };
  }

  const evidence: string[] = [
    `${avgCsPerMin} CS/min overall (wins: ${csInWins}, losses: ${csInLosses})`,
    `Gold/min: ${avgGoldPerMin} (wins: ${goldInWins}, losses: ${goldInLosses})`,
    `Gold-to-damage conversion: ${goldToDamageRatio} (${goldToDamageClass})`,
  ];
  const avgDamageShare = round2(avg(matches.map(m => m.damageShare)));
  const avgKDA = avg(matches.map(m => m.kda));

  let classification: EconomyProfile['classification'] = 'Good Scaling Profile';
  if (isSupport) { classification = 'Low-Income Utility'; evidence.push('Support-primary: evaluate via vision score, not CS'); }
  else if (avgCsPerMin < 5 && avgKDA >= 3) { classification = 'Kill-Reliant'; evidence.push('High KDA but low CS/min — income depends on volatile kill income'); }
  else if (avgCsPerMin < 5.5 && avgDamageShare < 0.18) { classification = 'Farm-Neglecting Fighter'; evidence.push('Both CS and damage below expectations'); }
  else if (avgCsPerMin >= 7 && avgDamageShare >= 0.22) { classification = 'Efficient Carry'; evidence.push('Strong CS and high damage share — gold converting well'); }
  else if (goldToDamageClass === 'Poor') { classification = 'Poor Conversion'; evidence.push(`Gold-to-damage ratio ${goldToDamageRatio} — gold not converting to damage`); }
  else if (avgCsPerMin < 5.5) { classification = 'Poor Conversion'; evidence.push(`${avgCsPerMin} CS/min below 6+ target`); }

  return { avgCsPerMin, avgGoldPerMin, csInWins, csInLosses, goldInWins, goldInLosses, goldToDamageRatio, goldToDamageClass, byRole, classification, evidence };
}

// ─── Vision Profile ────────────────────────────────────────────────────────────

export function calculateVisionProfile(matches: MatchStatInput[]): VisionProfile {
  const avgVisionScore = round2(avg(matches.map(m => m.visionScore)));
  const avgVisionPerMin = round2(avg(matches.map(m => m.durationMin > 0 ? m.visionScore / m.durationMin : 0)));
  const visionInWins = round2(avg(matches.filter(m => m.win).map(m => m.visionScore)));
  const visionInLosses = round2(avg(matches.filter(m => !m.win).map(m => m.visionScore)));
  const visionWinLossDelta = round2(visionInWins - visionInLosses);

  const byRole: Record<string, number> = {};
  const byRolePerMin: Record<string, number> = {};
  const roleGroups: Record<string, MatchStatInput[]> = {};
  for (const m of matches) {
    const r = ROLE_LABELS[m.role] || m.role;
    (roleGroups[r] = roleGroups[r] || []).push(m);
  }
  for (const [role, games] of Object.entries(roleGroups)) {
    byRole[role] = round2(avg(games.map(g => g.visionScore)));
    byRolePerMin[role] = round2(avg(games.map(g => g.durationMin > 0 ? g.visionScore / g.durationMin : 0)));
  }

  const isSupport = matches.filter(m => m.role === 'UTILITY').length >= matches.length * 0.5;
  let controlWardProxy: VisionProfile['controlWardProxy'];
  if (isSupport) controlWardProxy = 'Support-expected';
  else if (avgVisionPerMin >= 0.85) controlWardProxy = 'Active buyer';
  else if (avgVisionPerMin >= 0.6) controlWardProxy = 'Inconsistent';
  else controlWardProxy = 'Not buying';

  const evidence: string[] = [
    `${avgVisionScore} avg vision score — ${visionInWins} in wins, ${visionInLosses} in losses (delta: ${visionWinLossDelta >= 0 ? '+' : ''}${visionWinLossDelta})`,
    `${avgVisionPerMin} vision/min — control ward behavior proxy: ${controlWardProxy}`,
  ];

  let classification: VisionProfile['classification'] = 'Good Baseline';
  if (isSupport) {
    classification = avgVisionPerMin >= 1.5 ? 'Strong Map Control' : 'Support-Inflated';
    evidence.push('Support-primary: assess vision per-minute, not raw score');
  } else if (avgVisionPerMin < 0.6) {
    classification = 'Vision Neglect'; evidence.push('Vision per minute critically low for non-support');
  } else if (avgVisionPerMin < 0.9) {
    classification = 'Objective-Blind'; evidence.push('Vision present but not timed around objectives — passive warding');
  } else if (avgVisionPerMin >= 1.2) {
    classification = 'Strong Map Control'; evidence.push('High vision rate — actively controlling map information');
  } else {
    classification = 'Role-Appropriate';
  }

  if (visionWinLossDelta < -5)
    evidence.push(`Vision drops ${Math.abs(visionWinLossDelta)} points in losses — skipping wards when behind or tilting`);

  return { avgVisionScore, avgVisionPerMin, visionInWins, visionInLosses, visionWinLossDelta, controlWardProxy, byRole, byRolePerMin, classification, evidence };
}

// ─── Combat Profile ────────────────────────────────────────────────────────────

export function calculateCombatProfile(matches: MatchStatInput[]): CombatProfile {
  const wins = matches.filter(m => m.win);
  const losses = matches.filter(m => !m.win);
  const avgKDA = round2(avg(matches.map(m => m.kda)));
  const avgKills = round2(avg(matches.map(m => m.kills)));
  const avgAssists = round2(avg(matches.map(m => m.assists)));
  const avgDeaths = round2(avg(matches.map(m => m.deaths)));
  const avgDamageShare = round2(avg(matches.map(m => m.damageShare)));
  const avgObjDamage = round2(avg(matches.map(m => m.objDamage)));
  const kdaInWins = round2(avg(wins.map(m => m.kda)));
  const kdaInLosses = round2(avg(losses.map(m => m.kda)));
  const totalDamage = matches.reduce((s, m) => s + m.damageDealt, 0);
  const totalGold = matches.reduce((s, m) => s + m.goldPerMin * m.durationMin, 0);
  const goldToDamageRatio = totalGold > 0 ? round2(totalDamage / totalGold) : 0;
  const carryGames = matches.filter(m => m.kda >= 4).length;
  const lowImpactGames = matches.filter(m => m.kda < 1.5 && m.deaths >= 5).length;

  const evidence: string[] = [
    `${avgKDA} avg KDA (${avgKills}/${avgDeaths}/${avgAssists}) — wins: ${kdaInWins}, losses: ${kdaInLosses}`,
    `${Math.round(avgDamageShare * 100)}% avg damage share`,
    `${carryGames} carry games (KDA 4+), ${lowImpactGames} low-impact games`,
  ];

  let classification: CombatProfile['classification'] = 'Coinflip Fighter';
  if (avgKDA >= 4 && avgDamageShare >= 0.23) { classification = 'Mechanical Carry'; evidence.push('Consistently high KDA with strong damage share'); }
  else if (avgKills >= 7 && avgDeaths >= 6) { classification = 'Coinflip Fighter'; evidence.push('High kills but also high deaths — volatile output'); }
  else if (avgAssists >= 8 && avgKills <= 3) { classification = 'Teamfight Contributor'; evidence.push('High assist rate — fights with team, not as lone carry'); }
  else if (avgDamageShare >= 0.22 && avgKDA >= 2.5) { classification = 'Skirmish-Heavy'; evidence.push('Damage present, kills spread — strong skirmish pattern'); }
  else if (avgKDA < 2 && avgDamageShare < 0.16) { classification = 'Low Impact'; evidence.push('Both KDA and damage share low — not influencing game outcomes'); }
  else classification = 'Cleanup Player';

  return { avgKDA, avgKills, avgAssists, avgDeaths, avgDamageShare, avgObjDamage, goldToDamageRatio, kdaInWins, kdaInLosses, carryGames, lowImpactGames, classification, evidence };
}

// ─── Consistency Profile ───────────────────────────────────────────────────────

export function calculateConsistencyProfile(matches: MatchStatInput[]): ConsistencyProfile {
  if (matches.length < 4) {
    return {
      consistencyScore: 50, volatilityScore: 50,
      floorKDA: 0, ceilingKDA: 0, floorCsPerMin: 0, ceilingCsPerMin: 0,
      floorDeaths: 0, ceilingDeaths: 0, floorVision: 0, ceilingVision: 0,
      worstGameDeaths: 0, bestGameDeaths: 0,
      interpretation: 'Insufficient data for consistency analysis.',
    };
  }

  const sorted = [...matches].sort((a, b) => b.kda - a.kda);
  const n = Math.max(1, Math.ceil(sorted.length * 0.25));
  const topQ = sorted.slice(0, n);
  const botQ = sorted.slice(-n);

  const ceilingKDA = round2(avg(topQ.map(m => m.kda)));
  const floorKDA = round2(avg(botQ.map(m => m.kda)));
  const ceilingCsPerMin = round2(avg(topQ.map(m => m.csPerMin)));
  const floorCsPerMin = round2(avg(botQ.map(m => m.csPerMin)));
  const ceilingDeaths = round2(avg(topQ.map(m => m.deaths)));
  const floorDeaths = round2(avg(botQ.map(m => m.deaths)));
  const ceilingVision = round2(avg(topQ.map(m => m.visionScore)));
  const floorVision = round2(avg(botQ.map(m => m.visionScore)));

  const kdaDiff = ceilingKDA - floorKDA;
  const volatilityScore = Math.min(100, Math.round(kdaDiff * 10));
  const consistencyScore = Math.max(0, 100 - volatilityScore);

  let interpretation: string;
  if (volatilityScore >= 70)
    interpretation = `Your ceiling is ${ceilingKDA} KDA but your floor is ${floorKDA}. The gap of ${round2(kdaDiff)} KDA points means your bad games destroy LP faster than your good games earn it.`;
  else if (volatilityScore >= 40)
    interpretation = `Moderate variance: ceiling ${ceilingKDA} vs floor ${floorKDA} KDA. Floor games (${floorCsPerMin} CS/min, ${floorDeaths} deaths) need improvement before ceiling matters.`;
  else
    interpretation = `Reasonably consistent: ceiling ${ceilingKDA} vs floor ${floorKDA} KDA. Focus on raising the ceiling.`;

  return {
    consistencyScore, volatilityScore,
    floorKDA, ceilingKDA, floorCsPerMin, ceilingCsPerMin,
    floorDeaths, ceilingDeaths, floorVision, ceilingVision,
    worstGameDeaths: floorDeaths, bestGameDeaths: ceilingDeaths,
    interpretation,
  };
}

// ─── Tilt Risk Profile ─────────────────────────────────────────────────────────

export function calculateTiltRiskProfile(matches: MatchStatInput[]): TiltRiskProfile {
  const highDeathGames = matches.filter(m => m.deaths >= 7).length;
  const highDeathFrequency = matches.length > 0 ? round2(highDeathGames / matches.length) : 0;
  const deathVariance = stdDev(matches.map(m => m.deaths));

  const sorted = [...matches].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  let maxConsecutiveLosses = 0;
  let current = 0;
  for (const m of sorted) {
    if (!m.win) { current++; maxConsecutiveLosses = Math.max(maxConsecutiveLosses, current); }
    else current = 0;
  }
  const streakVulnerability = maxConsecutiveLosses >= 4;

  let tiltScore = Math.round(
    highDeathFrequency * 50 + Math.min(deathVariance * 5, 25) + (streakVulnerability ? 20 : 0)
  );
  tiltScore = Math.min(100, tiltScore);

  const evidence: string[] = [
    `${Math.round(highDeathFrequency * 100)}% of games have 7+ deaths (${highDeathGames}/${matches.length} games)`,
    `Death std dev: ${deathVariance} — ${deathVariance >= 3 ? 'high variance' : 'moderate variance'}`,
  ];
  if (streakVulnerability)
    evidence.push(`Max consecutive losses: ${maxConsecutiveLosses} — streak vulnerability detected`);

  return { tiltScore, highDeathFrequency, deathVariance, streakVulnerability, maxConsecutiveLosses, evidence };
}
