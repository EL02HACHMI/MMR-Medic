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

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function playerName(participant) {
  const gameName = participant.riotIdGameName || participant.summonerName || 'Unknown';
  const tagLine = participant.riotIdTagline;
  return tagLine ? `${gameName}#${tagLine}` : gameName;
}

function impactLabel(score) {
  if (score >= 78) return 'Hard Carry';
  if (score >= 66) return 'Carry';
  if (score >= 50) return 'Stable';
  if (score >= 36) return 'Struggled';
  return 'Inted';
}

export function analyzeMatchImpact(match, targetPuuid) {
  const info = match?.info;
  const participants = info?.participants || [];
  if (!info || participants.length === 0) return null;

  const durationMin = (info.gameDuration || 1) / 60;
  const teamTotals = participants.reduce((acc, p) => {
    if (!acc[p.teamId]) {
      acc[p.teamId] = { kills: 0, deaths: 0, damage: 0, gold: 0, objectives: 0 };
    }
    acc[p.teamId].kills += p.kills || 0;
    acc[p.teamId].deaths += p.deaths || 0;
    acc[p.teamId].damage += p.totalDamageDealtToChampions || 0;
    acc[p.teamId].gold += p.goldEarned || 0;
    acc[p.teamId].objectives += p.damageDealtToObjectives || 0;
    return acc;
  }, {});

  const ranked = participants.map((p) => {
    const team = teamTotals[p.teamId] || {};
    const role = p.teamPosition || p.individualPosition || p.lane || 'UNKNOWN';
    const kills = p.kills || 0;
    const deaths = p.deaths || 0;
    const assists = p.assists || 0;
    const kda = deaths === 0 ? kills + assists : (kills + assists) / deaths;
    const killParticipation = team.kills > 0 ? (kills + assists) / team.kills : 0;
    const damageShare = team.damage > 0 ? (p.totalDamageDealtToChampions || 0) / team.damage : 0;
    const goldShare = team.gold > 0 ? (p.goldEarned || 0) / team.gold : 0;
    const teamDeathShare = team.deaths > 0 ? deaths / team.deaths : 0;
    const cs = (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0);
    const csPerMin = cs / durationMin;
    const visionPerMin = (p.visionScore || 0) / durationMin;
    const objPerMin = (p.damageDealtToObjectives || 0) / durationMin;
    const isSupport = role === 'UTILITY';

    let score = 35;
    score += p.win ? 8 : -5;
    score += killParticipation * 18;
    score += damageShare * 22;
    score += goldShare * 12;
    score += Math.min(kda, 8) * 4;
    score += isSupport ? Math.min(visionPerMin * 4, 10) : Math.min(csPerMin * 1.6, 14);
    score += Math.min(objPerMin / 250, 8);
    score -= deaths * 2.7;
    score -= Math.max(0, teamDeathShare - 0.28) * 30;
    if (p.firstBloodKill) score += 2;
    score = Math.round(clamp(score, 0, 100));

    return {
      puuid: p.puuid,
      name: playerName(p),
      champion: p.championName,
      championId: p.championId,
      teamId: p.teamId,
      side: p.teamId === 100 ? 'Blue' : 'Red',
      ally: p.teamId === participants.find(x => x.puuid === targetPuuid)?.teamId,
      role,
      win: !!p.win,
      kills,
      deaths,
      assists,
      kda: round(kda, 2),
      csPerMin: round(csPerMin, 1),
      visionScore: p.visionScore || 0,
      killParticipation: round(killParticipation, 3),
      damageShare: round(damageShare, 3),
      goldShare: round(goldShare, 3),
      impactScore: score,
      impactLabel: impactLabel(score),
    };
  }).sort((a, b) => b.impactScore - a.impactScore);

  const target = ranked.find(p => p.puuid === targetPuuid) || null;
  const teamIds = [...new Set(participants.map(p => p.teamId))];
  const teams = teamIds.map((teamId) => {
    const players = ranked
      .filter(p => p.teamId === teamId)
      .sort((a, b) => b.impactScore - a.impactScore);
    return {
      teamId,
      side: teamId === 100 ? 'Blue' : 'Red',
      result: players[0]?.win ? 'WIN' : 'LOSS',
      carry: players[0] || null,
      inter: players[players.length - 1] || null,
      players,
    };
  });

  let verdict = 'You were stable.';
  if (target) {
    if (target.impactScore >= 75) verdict = 'You hard carried this game.';
    else if (target.impactScore >= 65) verdict = 'You were one of the carries.';
    else if (target.impactScore <= 35) verdict = 'You were one of the main problems.';
    else if (target.deaths >= 7) verdict = 'You leaked too many deaths.';
    else if (target.win) verdict = 'You got carried well enough.';
    else verdict = 'You were not the deciding carry.';
  }

  return {
    matchId: match.metadata?.matchId,
    timestamp: info.gameEndTimestamp || info.gameStartTimestamp,
    durationMin: round(durationMin, 0),
    overallCarry: ranked[0] || null,
    overallInter: ranked[ranked.length - 1] || null,
    target,
    verdict,
    teams,
    players: ranked,
  };
}

function formatGameTime(ms = 0) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function roleLabel(role) {
  return {
    TOP: 'Top',
    JUNGLE: 'Jungle',
    MIDDLE: 'Mid',
    BOTTOM: 'ADC',
    UTILITY: 'Support',
  }[role] || 'Unknown';
}

function participantLookup(match) {
  const participants = match?.info?.participants || [];
  return {
    byId: Object.fromEntries(participants.map(p => [p.participantId, p])),
    byPuuid: Object.fromEntries(participants.map(p => [p.puuid, p])),
  };
}

function eventTag({ targetIsVictim, targetIsKiller, soloKill, shutdownGold, turretDamage, beforeObjective }) {
  if (targetIsVictim && turretDamage >= 1000) return 'TOWER DIVE';
  if (targetIsVictim && shutdownGold >= 100) return 'SHUTDOWN DEATH';
  if (targetIsVictim && soloKill) return 'CAUGHT ALONE';
  if (targetIsVictim && beforeObjective) return 'POOR OBJECTIVE POSITIONING';
  if (targetIsVictim) return 'DEATH';
  if (targetIsKiller && shutdownGold >= 100) return 'SHUTDOWN KILL';
  if (targetIsKiller && beforeObjective) return 'OBJECTIVE SETUP';
  if (targetIsKiller && soloKill) return 'SOLO KILL';
  return 'GOOD FIGHT';
}

export function buildKeyGameEvents(match, timeline, targetPuuid, limit = 8) {
  const frames = timeline?.info?.frames || [];
  const { byId, byPuuid } = participantLookup(match);
  const target = byPuuid[targetPuuid];
  if (!target || frames.length === 0) return [];

  const objectiveTimes = frames.flatMap(frame => frame.events || [])
    .filter(e => ['ELITE_MONSTER_KILL', 'BUILDING_KILL'].includes(e.type))
    .map(e => e.timestamp || 0);

  const events = frames.flatMap(frame => frame.events || [])
    .filter(e => e.type === 'CHAMPION_KILL')
    .map((event) => {
      const killer = byId[event.killerId];
      const victim = byId[event.victimId];
      if (!killer || !victim) return null;

      const assists = event.assistingParticipantIds || [];
      const targetIsVictim = victim.puuid === targetPuuid;
      const targetIsKiller = killer.puuid === targetPuuid;
      const targetAssisted = assists.some(id => byId[id]?.puuid === targetPuuid);
      const allyInvolved = killer.teamId === target.teamId || victim.teamId === target.teamId || assists.some(id => byId[id]?.teamId === target.teamId);
      if (!targetIsVictim && !targetIsKiller && !targetAssisted && !allyInvolved) return null;

      const shutdownGold = event.shutdownBounty || event.bounty || 0;
      const turretDamage = (event.victimDamageReceived || [])
        .filter(d => String(d.name || d.type || '').toLowerCase().includes('turret'))
        .reduce((sum, d) => sum + (d.physicalDamage || 0) + (d.magicDamage || 0) + (d.trueDamage || 0), 0);
      const beforeObjective = objectiveTimes.some(ts => ts > event.timestamp && ts - event.timestamp <= 90000);
      const soloKill = assists.length === 0;
      const tag = eventTag({ targetIsVictim, targetIsKiller, soloKill, shutdownGold, turretDamage, beforeObjective });

      let delta = targetIsVictim ? -4.5 : targetIsKiller ? 4.2 : targetAssisted ? 2.2 : victim.teamId === target.teamId ? -2.4 : 1.8;
      if (shutdownGold >= 100) delta += targetIsVictim || victim.teamId === target.teamId ? -1.8 : 1.8;
      if (soloKill) delta += targetIsVictim ? -0.9 : targetIsKiller ? 1.1 : 0;
      if (turretDamage >= 1000) delta -= targetIsVictim ? 1.4 : 0.4;
      if (beforeObjective) delta += targetIsVictim || victim.teamId === target.teamId ? -1.0 : 1.0;
      delta = round(clamp(delta, -9.9, 9.9), 1);

      const victimRole = roleLabel(victim.teamPosition || victim.individualPosition || victim.lane);
      const killerName = playerName(killer);
      const victimName = playerName(victim);
      const shutdownText = shutdownGold >= 100 ? ` (shutdown: ${shutdownGold}g)` : '';
      const soloText = soloKill ? ' (solo kill)' : '';
      const targetPrefix = targetIsVictim ? 'You died' : targetIsKiller ? 'You killed' : targetAssisted ? 'You assisted' : `${victimRole} (${victim.championName}) died`;
      const summary = targetIsVictim
        ? `You died to ${killer.championName}${shutdownText}${soloText}`
        : targetIsKiller
          ? `You killed ${victim.championName}${shutdownText}${soloText}`
          : `${targetPrefix} to ${killer.championName}${shutdownText}${soloText}`;

      return {
        time: formatGameTime(event.timestamp),
        timestamp: event.timestamp,
        tag,
        summary,
        delta,
        killer: { name: killerName, champion: killer.championName, teamId: killer.teamId },
        victim: { name: victimName, champion: victim.championName, teamId: victim.teamId },
        targetInvolved: targetIsVictim || targetIsKiller || targetAssisted,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const targetGap = Number(b.targetInvolved) - Number(a.targetInvolved);
      if (targetGap !== 0) return targetGap;
      return Math.abs(b.delta) - Math.abs(a.delta);
    })
    .slice(0, limit)
    .sort((a, b) => b.timestamp - a.timestamp);

  return events;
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
    diagnosis = 'System is under-rewarding you. Your hidden MMR is likely below your visible rank; you need to grind through the demotion protection zone.';
    signals.push('High winrate but low rank position');
  } else if (winrate < 0.45 && streakSigned <= -3) {
    label = 'TILT_SPIRAL';
    color = 'red';
    diagnosis = 'You are on a losing streak with a sub-50% winrate. Classic tilt pattern. LP losses will compound if you keep queuing.';
    signals.push(`${Math.abs(streakSigned)}-loss streak`);
  } else if (winrate >= 0.55 && avgKda >= 3) {
    label = 'CLIMBING';
    color = 'green';
    diagnosis = 'Your MMR is healthy and trending up. Keep queuing; the system is rewarding you correctly.';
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
