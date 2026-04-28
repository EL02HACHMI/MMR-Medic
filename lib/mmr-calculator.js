// MMR Heuristic Engine - deterministic MMR Health Score from Riot data
const TIER_VALUES = {
  IRON: 0, BRONZE: 1, SILVER: 2, GOLD: 3, PLATINUM: 4, EMERALD: 5,
  DIAMOND: 6, MASTER: 7, GRANDMASTER: 8, CHALLENGER: 9,
};
const DIV_VALUES = { IV: 0, III: 1, II: 2, I: 3 };

export function rankToNumeric(tier, division, lp) {
  const t = TIER_VALUES[tier?.toUpperCase()] ?? 0;
  const d = DIV_VALUES[division] ?? 0;
  // Each tier = 400 LP worth, each div = 100, apex tiers are flat
  if (t >= 7) return 2800 + (lp || 0); // Master+
  return t * 400 + d * 100 + (lp || 0);
}

export function extractParticipantStats(match, puuid) {
  const info = match?.info;
  if (!info) return null;
  const p = info.participants?.find(x => x.puuid === puuid);
  if (!p) return null;
  const durationMin = (info.gameDuration || 1) / 60;
  return {
    matchId: match.metadata?.matchId,
    timestamp: info.gameEndTimestamp || info.gameStartTimestamp,
    champion: p.championName,
    championId: p.championId,
    win: p.win,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    kda: p.deaths === 0 ? (p.kills + p.assists) : (p.kills + p.assists) / p.deaths,
    cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
    csPerMin: ((p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0)) / durationMin,
    visionScore: p.visionScore || 0,
    damageShare: 0, // filled below
    damageDealt: p.totalDamageDealtToChampions || 0,
    goldPerMin: (p.goldEarned || 0) / durationMin,
    objDamage: p.damageDealtToObjectives || 0,
    durationMin,
    role: p.teamPosition || p.individualPosition,
    lane: p.lane,
    teamId: p.teamId,
  };
}

export function fillDamageShare(stats, match, puuid) {
  const info = match?.info;
  if (!info) return stats;
  const p = info.participants?.find(x => x.puuid === puuid);
  if (!p) return stats;
  const teamTotal = info.participants
    .filter(x => x.teamId === p.teamId)
    .reduce((s, x) => s + (x.totalDamageDealtToChampions || 0), 0);
  stats.damageShare = teamTotal > 0 ? (p.totalDamageDealtToChampions || 0) / teamTotal : 0;
  return stats;
}

export function computeMmrHealth({ leagueEntry, matchStats }) {
  // matchStats ordered newest -> oldest
  if (!matchStats || matchStats.length < 5) {
    return {
      score: null,
      label: 'INSUFFICIENT_DATA',
      color: 'gray',
      diagnosis: 'Not enough ranked data (need 5+ games).',
      recentWinrate: null,
      signals: [],
    };
  }
  const n = matchStats.length;
  const wins = matchStats.filter(m => m.win).length;
  const winrate = wins / n;

  // Streak: consecutive wins/losses most recent
  let streak = 0;
  const firstWin = matchStats[0].win;
  for (const m of matchStats) { if (m.win === firstWin) streak++; else break; }
  const streakSigned = firstWin ? streak : -streak;

  // LP gain inference from league entry + winrate: Riot's hidden MMR leaks through
  // With 'normal' MMR: +20 LP per win, -20 per loss. Deflated: +15/-25. Inflated: +25/-15.
  // Proxy: derive from rank position relative to winrate expectation
  // If winrate > 55% and rank is stuck in lower div -> deflated; if winrate < 45% and climbing -> inflated
  const rankNumeric = leagueEntry
    ? rankToNumeric(leagueEntry.tier, leagueEntry.rank, leagueEntry.leaguePoints)
    : null;
  const totalGames = (leagueEntry?.wins || 0) + (leagueEntry?.losses || 0);
  const seasonWinrate = totalGames > 0 ? (leagueEntry.wins / totalGames) : winrate;

  // Performance consistency
  const avgKda = matchStats.reduce((s, m) => s + m.kda, 0) / n;
  const avgCsPerMin = matchStats.reduce((s, m) => s + m.csPerMin, 0) / n;
  const avgDeaths = matchStats.reduce((s, m) => s + m.deaths, 0) / n;

  // Score computation (0-100)
  let score = 50;
  score += (winrate - 0.5) * 80;                     // winrate impact
  score += Math.min(15, Math.max(-15, (avgKda - 2.5) * 4));  // KDA
  score += Math.min(10, Math.max(-10, (avgCsPerMin - 6) * 2)); // CS
  score -= Math.max(0, (avgDeaths - 6)) * 2;         // deaths penalty
  if (streakSigned <= -3) score -= 8;                // tilt penalty
  if (streakSigned >= 3) score += 5;
  score = Math.round(Math.max(0, Math.min(100, score)));

  // Diagnosis label
  let label, diagnosis, color;
  const signals = [];
  if (winrate >= 0.55 && seasonWinrate >= 0.52 && totalGames > 20 && rankNumeric !== null && rankNumeric < 2000) {
    label = 'DEFLATED_MMR';
    color = 'yellow';
    diagnosis = 'System is under-rewarding you. Your hidden MMR is likely below your visible rank — you need to grind through the demotion protection zone.';
    signals.push('High winrate but low rank position');
  } else if (winrate < 0.45 && streakSigned <= -3) {
    label = 'TILT_SPIRAL';
    color = 'red';
    diagnosis = 'You are on a losing streak with a sub-50% winrate. Classic tilt pattern. LP losses will compound if you keep queuing.';
    signals.push(`${Math.abs(streakSigned)}-loss streak`);
  } else if (winrate >= 0.55 && avgKda >= 3) {
    label = 'CLIMBING';
    color = 'green';
    diagnosis = 'Your MMR is healthy and trending up. Keep queuing — the system is rewarding you correctly.';
  } else if (winrate >= 0.48 && winrate <= 0.52) {
    label = 'STABILIZED';
    color = 'yellow';
    diagnosis = 'Your MMR matches your rank. You need to break the 50% barrier with intentional improvements to climb.';
  } else if (winrate < 0.45) {
    label = 'DECAYING_MMR';
    color = 'red';
    diagnosis = 'You are bleeding LP. Your MMR is actively dropping. Stop playing ranked until you fix one specific leak.';
  } else {
    label = 'NEUTRAL';
    color = 'yellow';
    diagnosis = 'Your MMR is roughly where it should be. Small optimizations can push you into a positive climb.';
  }

  if (avgDeaths > 7) signals.push(`High avg deaths: ${avgDeaths.toFixed(1)}`);
  if (avgCsPerMin < 5.5) signals.push(`Low CS/min: ${avgCsPerMin.toFixed(1)}`);
  if (avgKda < 2) signals.push(`Low KDA: ${avgKda.toFixed(2)}`);

  return {
    score,
    label,
    color,
    diagnosis,
    recentWinrate: winrate,
    seasonWinrate,
    streak: streakSigned,
    avgKda: +avgKda.toFixed(2),
    avgCsPerMin: +avgCsPerMin.toFixed(2),
    avgDeaths: +avgDeaths.toFixed(2),
    rankNumeric,
    signals,
  };
}

export function summarizeChampPool(matchStats) {
  const byChamp = {};
  for (const m of matchStats) {
    if (!byChamp[m.champion]) byChamp[m.champion] = { games: 0, wins: 0, kdaSum: 0, csPerMinSum: 0 };
    const c = byChamp[m.champion];
    c.games++;
    c.wins += m.win ? 1 : 0;
    c.kdaSum += m.kda;
    c.csPerMinSum += m.csPerMin;
  }
  return Object.entries(byChamp).map(([name, v]) => ({
    champion: name,
    games: v.games,
    wins: v.wins,
    winrate: v.wins / v.games,
    avgKda: +(v.kdaSum / v.games).toFixed(2),
    avgCsPerMin: +(v.csPerMinSum / v.games).toFixed(2),
  })).sort((a, b) => b.games - a.games);
}
