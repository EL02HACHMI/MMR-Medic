import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import path from 'path';
import {
  getPuuidByRiotId,
  getPlayerPlatform,
  getLeagueEntries,
  getRankedSoloMatchIds,
  fetchMatchesChunked,
  getMatchDetail,
  getMatchTimeline,
  getChampionMastery,
  REGIONS,
  CLUSTERS,
} from '@/lib/riot-api';
import {
  extractParticipantStats,
  fillDamageShare,
  analyzeMatchImpact,
  buildKeyGameEvents,
  computeMmrHealth,
  summarizeChampPool,
} from '@/lib/mmr-calculator';
import { getDb } from '@/lib/mongodb';
import { compactAnalysisForStorage, processMatchAnalysis } from '@/lib/services/matchProcessor';
import { analyzeItemBuild } from '@/lib/services/itemBuildAnalyzer';
import { getHighEloBuildReferences } from '@/lib/services/highEloBuildService';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

let itemMapPromise;
let itemMapLoadedAt = 0;
const ITEM_MAP_TTL_MS = 1000 * 60 * 60 * 6;

function json(data, status = 200) {
  return NextResponse.json(data, { status });
}

function errorResponse(err) {
  const msg = err?.message || String(err);
  if (msg === 'RIOT_API_KEY_MISSING') {
    return json({ error: 'RIOT_API_KEY_MISSING', message: 'Riot API key not configured. Add RIOT_API_KEY to .env' }, 500);
  }
  if (msg === 'RIOT_API_KEY_INVALID') {
    return json({ error: 'RIOT_API_KEY_INVALID', message: 'Your Riot API key is invalid or expired (dev keys expire in 24h).' }, 403);
  }
  if (msg === 'NOT_FOUND') {
    return json({ error: 'NOT_FOUND', message: 'Riot ID not found. Check spelling and region.' }, 404);
  }
  if (msg === 'INVALID_REGION') {
    return json({ error: 'INVALID_REGION', supported: { clusters: CLUSTERS, platforms: REGIONS } }, 400);
  }
  if (msg === 'MONGO_URL_MISSING') {
    return json({ error: 'MONGO_URL_MISSING', message: 'MongoDB is not configured. Add MONGO_URL to .env.local.' }, 500);
  }
  if (msg === 'RIOT_API_UNAVAILABLE') {
    return json({
      error: 'RIOT_API_UNAVAILABLE',
      message: 'Could not reach Riot API from this machine. Check your connection/firewall/VPN and try again.',
      retryable: true,
      networkCode: err?.networkCode,
    }, 503);
  }
  return json({ error: 'INTERNAL', message: msg }, 500);
}

async function callAiCoach(payload) {
  return new Promise((resolve) => {
    const pythonBin = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
    const coachPath = path.join(process.cwd(), 'lib', 'ai_coach.py');
    const proc = spawn(pythonBin, ['-u', coachPath], {
      env: { ...process.env },
    });
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => (stdout += d.toString()));
    proc.stderr.on('data', d => (stderr += d.toString()));
    proc.on('error', err => {
      finish({ error: 'AI_PROCESS_FAILED', message: err.message });
    });
    proc.on('close', () => {
      try {
        const parsed = JSON.parse(stdout.trim());
        finish(parsed);
      } catch (e) {
        finish({ error: 'AI_PARSE_FAILED', raw: stdout.slice(0, 500), stderr: stderr.slice(0, 500) });
      }
    });
    try {
      proc.stdin.write(JSON.stringify(payload));
      proc.stdin.end();
    } catch (err) {
      finish({ error: 'AI_PROCESS_FAILED', message: err.message });
    }
  });
}

function pickBestChampion(championPool = []) {
  const playable = championPool.filter(c => c.games >= 2);
  const pool = playable.length > 0 ? playable : championPool;
  return [...pool].sort((a, b) => {
    const winrateGap = (b.winrate || 0) - (a.winrate || 0);
    if (Math.abs(winrateGap) > 0.05) return winrateGap;
    return (b.avgKda || 0) - (a.avgKda || 0);
  })[0] || null;
}

function pickWorstChampion(championPool = []) {
  const playable = championPool.filter(c => c.games >= 2);
  const pool = playable.length > 0 ? playable : championPool;
  return [...pool].sort((a, b) => {
    const winrateGap = (a.winrate || 0) - (b.winrate || 0);
    if (Math.abs(winrateGap) > 0.05) return winrateGap;
    return (a.avgKda || 0) - (b.avgKda || 0);
  })[0] || null;
}

function buildLocalCoaching(payload, fallbackReason = 'LOCAL_ANALYSIS') {
  const championPool = payload.championPool || [];
  const bestChamp = pickBestChampion(championPool);
  const worstChamp = pickWorstChampion(championPool);
  const restrictedPool = championPool
    .filter(c => c.games >= 2 && c.winrate >= 0.45)
    .sort((a, b) => (b.games - a.games) || ((b.winrate || 0) - (a.winrate || 0)))
    .slice(0, 2)
    .map(c => c.champion);
  const fallbackPool = championPool.slice(0, 2).map(c => c.champion);
  const pool = restrictedPool.length > 0 ? restrictedPool : fallbackPool;

  let primaryLeak = 'inconsistent conversion';
  if ((payload.avgDeaths || 0) >= 7) primaryLeak = 'too many deaths';
  else if ((payload.avgCsPerMin || 0) < 5.5) primaryLeak = 'low CS/min';
  else if ((payload.avgKda || 0) < 2) primaryLeak = 'low KDA';
  else if ((payload.recentWinrate || 0) < 0.45) primaryLeak = 'low recent winrate';

  const winrateText = payload.recentWinrate == null
    ? 'unknown winrate'
    : `${Math.round(payload.recentWinrate * 100)}% recent winrate`;
  const bestText = bestChamp
    ? `${bestChamp.champion} is your best current signal (${Math.round((bestChamp.winrate || 0) * 100)}% WR, ${bestChamp.avgKda} KDA).`
    : 'No champion has enough signal yet.';
  const worstText = worstChamp
    ? `${worstChamp.champion} is the first bench candidate (${Math.round((worstChamp.winrate || 0) * 100)}% WR, ${worstChamp.avgKda} KDA).`
    : 'No clear bench candidate yet.';

  return {
    source: 'local_fallback',
    fallbackReason,
    triage: {
      title: 'Stats-Based Triage',
      verdict: `${payload.rank} with ${winrateText}, ${payload.avgKda ?? '-'} avg KDA and ${payload.avgCsPerMin ?? '-'} CS/min. ${bestText} ${worstText}`,
      worstChamp: worstChamp?.champion || null,
      bestChamp: bestChamp?.champion || null,
    },
    macro: {
      title: 'Primary Leak',
      verdict: `Your biggest measurable leak is ${primaryLeak}. Current averages: ${payload.avgDeaths ?? '-'} deaths, ${payload.avgCsPerMin ?? '-'} CS/min, ${payload.avgKda ?? '-'} KDA.`,
      primaryLeak,
    },
    fixStrategy: {
      title: 'Fix MMR Protocol',
      restrictedPool: pool,
      antiTilt: 'Stop ranked after 2 losses in a session; take a 20 minute reset before queueing again.',
      dodgeRules: [
        'Dodge if your main role is off-role and your champion pool comfort drops.',
        'Dodge obvious no-CC or full-tilt drafts instead of forcing a low-quality game.',
      ],
      threeSteps: [
        'Play only the restricted pool for the next 20 ranked games.',
        'Review every death above 6 per game and write the exact avoidable trigger.',
        'Prioritize 6+ CS/min before roaming unless the fight is guaranteed and nearby.',
      ],
    },
  };
}

async function getItemMap() {
  const cacheExpired = !itemMapLoadedAt || (Date.now() - itemMapLoadedAt) > ITEM_MAP_TTL_MS;
  if (!itemMapPromise || cacheExpired) {
    itemMapPromise = (async () => {
      try {
        const versions = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', { cache: 'force-cache' }).then(r => r.json());
        const version = versions?.[0];
        if (!version) return {};
        const itemData = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/item.json`, { cache: 'force-cache' }).then(r => r.json());
        const mapped = Object.fromEntries(
          Object.entries(itemData?.data || {}).map(([id, item]) => {
            const itemId = Number(id);
            return [itemId, {
              name: item?.name || `Item ${itemId}`,
              tags: item?.tags || [],
              gold: item?.gold || {},
              iconUrl: `https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${itemId}.png`,
            }];
          })
        );
        itemMapLoadedAt = Date.now();
        return mapped;
      } catch {
        itemMapLoadedAt = Date.now();
        return {};
      }
    })();
  }
  return itemMapPromise;
}

function getParticipant(match, puuid) {
  return match?.info?.participants?.find(p => p.puuid === puuid) || null;
}

function getLaneOpponent(match, participant) {
  if (!participant) return null;
  const role = participant.teamPosition || participant.individualPosition;
  return match?.info?.participants?.find(p => p.teamId !== participant.teamId && (p.teamPosition || p.individualPosition) === role) || null;
}

function formatBuild(participant, itemMap = {}) {
  if (!participant) return [];
  const itemLabel = (id) => {
    const entry = itemMap[id];
    if (!entry) return `Item ${id}`;
    return typeof entry === 'string' ? entry : entry.name || `Item ${id}`;
  };
  return [participant.item0, participant.item1, participant.item2, participant.item3, participant.item4, participant.item5, participant.item6]
    .filter(id => Number.isFinite(id) && id > 0)
    .map(id => itemLabel(id));
}

function buildGameCoaching({ match, impact, keyEvents, targetPuuid, itemMap }) {
  const participant = getParticipant(match, targetPuuid);
  const opponent = getLaneOpponent(match, participant);
  const target = impact?.target;
  const build = formatBuild(participant, itemMap);
  const champion = participant?.championName || target?.champion || 'your champion';
  const opponentChampion = opponent?.championName || 'your lane opponent';
  const durationMin = (match?.info?.gameDuration || 1) / 60;
  const turretDamage = participant?.damageDealtToTurrets || participant?.damageDealtToBuildings || 0;
  const turretDamageText = Math.round(turretDamage).toLocaleString('en-US');
  const objDamage = participant?.damageDealtToObjectives || 0;
  const deaths = participant?.deaths || target?.deaths || 0;
  const csPerMin = target?.csPerMin || 0;
  const kp = Math.round((target?.killParticipation || 0) * 100);
  const damageShare = Math.round((target?.damageShare || 0) * 100);
  const negativeEvents = keyEvents.filter(e => e.delta < 0 && e.targetInvolved);
  const positiveEvents = keyEvents.filter(e => e.delta > 0 && e.targetInvolved);
  const hasTowerDive = negativeEvents.some(e => e.tag === 'TOWER DIVE');
  const hasShutdownDeath = negativeEvents.some(e => e.tag === 'SHUTDOWN DEATH');
  const hasCaughtAlone = negativeEvents.some(e => e.tag === 'CAUGHT ALONE');

  const didWell = [];
  if (turretDamage >= 3000) {
    didWell.push({
      title: 'Sidelane pressure',
      body: `You dealt ${turretDamageText} turret damage on ${champion}. That is real map pressure and it shows you understood how to attack structures instead of only chasing kills.`,
    });
  }
  if (csPerMin >= 6.5) {
    didWell.push({
      title: 'Consistent farming',
      body: `${csPerMin.toFixed(1)} CS/min over ${Math.round(durationMin)} minutes is a strong baseline, especially while still participating in fights.`,
    });
  }
  if (kp >= 55 || damageShare >= 24) {
    didWell.push({
      title: 'Fight impact',
      body: `${kp}% kill participation and ${damageShare}% team damage share means you were involved in the game plan instead of being invisible.`,
    });
  }
  if (positiveEvents.length > 0) {
    didWell.push({
      title: 'Created winning moments',
      body: `Your best event was at ${positiveEvents[0].time}: ${positiveEvents[0].summary}. That kind of timing is what converts pressure into a won fight.`,
    });
  }
  if (didWell.length === 0) {
    didWell.push({
      title: 'You stayed playable',
      body: `Your impact score was ${target?.impactScore ?? '-'}, so this was not a total collapse. The next step is turning stable moments into cleaner win conditions.`,
    });
  }

  const improvements = [];
  if (deaths >= 7) {
    improvements.push({
      title: 'Death discipline',
      body: `${deaths} deaths is the biggest leak in this match. On ${champion}, every death removes your ability to pressure fog, threaten flanks, and punish side waves.`,
    });
  }
  if (hasTowerDive) {
    improvements.push({
      title: 'The tragic art of tower diving CC',
      body: `One of your worst events was a tower-dive style death. Do not dive champions like ${opponentChampion} unless their hard CC is down, the kill is guaranteed, and your exit path is already planned.`,
    });
  }
  if (hasShutdownDeath) {
    improvements.push({
      title: 'Protect shutdown gold',
      body: 'You gave away shutdown value. When you are worth extra gold, your job changes: push the wave, disappear, and make the enemy answer pressure without getting a free payout.',
    });
  }
  if (hasCaughtAlone) {
    improvements.push({
      title: 'Stop showing too long in side lane',
      body: `Your side pressure only works if you vanish after the wave crashes. Staying visible gives the enemy jungle and support a clean collapse timer.`,
    });
  }
  if (csPerMin < 5.5) {
    improvements.push({
      title: 'Farm before coin flips',
      body: `${csPerMin.toFixed(1)} CS/min is low. Before taking a low-percentage roam, catch the guaranteed wave and keep your item curve alive.`,
    });
  }
  if (improvements.length === 0) {
    improvements.push({
      title: 'Sharper conversion',
      body: 'The big improvement is conversion: after you win pressure, immediately turn it into vision, plates, towers, jungle camps, or objective setup.',
    });
  }

  const buildScore = Math.round(Math.max(4, Math.min(10, 7 + (deaths <= 5 ? 1 : 0) + (csPerMin >= 6.5 ? 1 : 0) - (deaths >= 8 ? 1 : 0))));
  const buildPath = build.length > 0 ? build.join(' -> ') : 'No item build detected';
  const buildVerdict = build.length > 0
    ? `Your build path was ${buildPath}. The structure is playable; the bigger issue in this review is execution around deaths and map timing rather than raw itemization.`
    : 'I could not read a full item build from the match payload, so this review focuses on gameplay patterns.';

  const performanceVerdict = `Impact score ${target?.impactScore ?? '-'} (${target?.impactLabel || 'Unknown'}). You showed ${didWell[0].title.toLowerCase()}, but ${improvements[0].title.toLowerCase()} kept this from being a clean carry game.`;
  const takeaways = [
    negativeEvents[0] ? `Review ${negativeEvents[0].time}: ${negativeEvents[0].summary}. That is the first mistake to remove.` : 'Review your first death and identify the cooldown or vision mistake that caused it.',
    deaths >= 7 ? 'Set a hard rule: after 2 avoidable deaths, stop forcing fights and play only wave/objective timers.' : 'Keep deaths under 5 while maintaining your pressure pattern.',
    csPerMin < 6 ? 'Raise your floor to 6 CS/min before judging whether your roams are worth it.' : 'Keep your farming baseline while using fog to threaten rotations.',
    'Before every side-lane push, ask: who can collapse, what wall is my exit, and what objective does this pressure unlock?',
  ];

  return {
    source: 'local_game_review',
    whatYouDidWell: didWell.slice(0, 3),
    areasForImprovement: improvements.slice(0, 4),
    itemBuildReview: {
      buildPath,
      verdict: buildVerdict,
      score: buildScore,
    },
    performance: {
      label: target?.impactLabel || 'Unknown',
      verdict: performanceVerdict,
    },
    keyTakeaways: takeaways,
  };
}

function applyHistoricalPersonalization(advancedAnalysis, priorDocs = []) {
  if (!advancedAnalysis || !Array.isArray(priorDocs) || priorDocs.length === 0) return;
  const weaknessCounts = new Map();
  const patternCounts = new Map();

  for (const weakness of advancedAnalysis.recurringWeaknesses || []) {
    weaknessCounts.set(weakness, (weaknessCounts.get(weakness) || 0) + 1);
  }
  for (const doc of priorDocs) {
    const processed = doc?.processedAnalysis || {};
    for (const weakness of processed.recurringWeaknesses || doc?.recurringWeaknesses || []) {
      weaknessCounts.set(weakness, (weaknessCounts.get(weakness) || 0) + 1);
    }
    for (const pattern of processed.recurringPatterns || []) {
      const key = pattern.pattern || pattern.id;
      if (!key) continue;
      const current = patternCounts.get(key) || {
        ...pattern,
        frequency: 0,
        averageImpactSum: 0,
        games: 0,
        examples: [],
      };
      current.frequency += pattern.frequency || 1;
      current.averageImpactSum += pattern.averageImpact || 0;
      current.games += 1;
      current.examples.push(...(pattern.examples || []).slice(0, 1));
      patternCounts.set(key, current);
    }
  }

  const historicalMistakes = [...weaknessCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([weakness, count]) => `${weakness} (${count} recent games)`);

  if (historicalMistakes.length > 0) {
    advancedAnalysis.playerProfile.recurringMistakes = [
      ...historicalMistakes.slice(0, 3),
      ...(advancedAnalysis.playerProfile.recurringMistakes || []),
    ].slice(0, 5);
    advancedAnalysis.insights.improvementFocus = [
      `Recurring across games: ${historicalMistakes[0]}.`,
      ...(advancedAnalysis.insights.improvementFocus || []),
    ].slice(0, 5);
  }

  const historicalPatterns = [...patternCounts.values()]
    .filter(pattern => pattern.games >= 2)
    .map(pattern => ({
      id: pattern.id || `historical-${String(pattern.pattern || '').replace(/\W+/g, '-').toLowerCase()}`,
      pattern: pattern.pattern,
      frequency: pattern.frequency,
      averageImpact: Math.round(pattern.averageImpactSum / Math.max(1, pattern.games)),
      examples: pattern.examples.slice(0, 3),
      recommendation: pattern.recommendation,
      confidence: Math.min(0.92, Math.max(pattern.confidence || 0.5, 0.58 + pattern.games * 0.08)),
    }))
    .sort((a, b) => b.averageImpact - a.averageImpact)
    .slice(0, 2);

  if (historicalPatterns.length > 0) {
    advancedAnalysis.recurringPatterns = [
      ...historicalPatterns,
      ...(advancedAnalysis.recurringPatterns || []),
    ].slice(0, 4);
    advancedAnalysis.insights.recurringPatterns = advancedAnalysis.recurringPatterns;
  }

  if (advancedAnalysis.aiCoachSummary) {
    advancedAnalysis.aiCoachSummary.playerProfile = advancedAnalysis.playerProfile;
    advancedAnalysis.aiCoachSummary.recurringPatterns = advancedAnalysis.recurringPatterns;
    advancedAnalysis.aiCoachSummary.insights = {
      decisionAccuracy: advancedAnalysis.insights.decisionAccuracy,
      playstyle: advancedAnalysis.insights.playstyle,
      skillRating: advancedAnalysis.insights.skillRating,
      improvementFocus: advancedAnalysis.insights.improvementFocus,
    };
    if (advancedAnalysis.insights.improvementFocus?.length) {
      advancedAnalysis.aiCoachSummary.nextGameFocus = advancedAnalysis.insights.improvementFocus.slice(0, 4);
    }
  }
}

async function handleAnalyze(body) {
  const { gameName, tagLine, region, cluster } = body;
  if (!gameName || !tagLine) {
    return json({ error: 'MISSING_FIELDS', message: 'gameName and tagLine required' }, 400);
  }

  // Resolve cluster: either explicit cluster (americas/asia/europe) or derive from platform
  let accountCluster = typeof cluster === 'string' ? cluster.toLowerCase().trim() : cluster;
  let knownPlatform = null;
  if (!accountCluster && region) {
    const normalizedCluster = typeof region === 'string' ? region.toLowerCase().trim() : region;
    const normalizedPlatform = typeof region === 'string' ? region.toUpperCase().trim() : region;
    if (CLUSTERS.includes(normalizedCluster)) accountCluster = normalizedCluster;
    else if (REGIONS.includes(normalizedPlatform)) { accountCluster = null; knownPlatform = normalizedPlatform; }
    else return json({ error: 'INVALID_REGION', supported: { clusters: CLUSTERS, platforms: REGIONS } }, 400);
  }
  if (accountCluster && !CLUSTERS.includes(accountCluster)) {
    return json({ error: 'INVALID_REGION', supported: { clusters: CLUSTERS, platforms: REGIONS } }, 400);
  }
  if (!accountCluster && !knownPlatform) accountCluster = 'americas'; // sensible default

  // 1. PUUID via account-v1
  const account = await getPuuidByRiotId(gameName, tagLine, accountCluster || knownPlatform);
  const puuid = account.puuid;

  // 2. Auto-detect platform if not explicitly given
  let platform = knownPlatform;
  if (!platform) {
    platform = await getPlayerPlatform(puuid, accountCluster || 'americas');
    if (!platform) {
      return json({
        error: 'PLATFORM_DETECT_FAILED',
        message: 'Resolved PUUID but could not auto-detect the player\'s LoL platform. Please specify region (NA1/EUW1/KR/etc.).',
        puuid,
        account,
      }, 422);
    }
  }

  // 3. Ranked entries (solo queue)
  const entries = await getLeagueEntries(puuid, platform);
  const soloEntry = Array.isArray(entries)
    ? entries.find(e => e.queueType === 'RANKED_SOLO_5x5')
    : null;

  // Warm static item catalog cache in background for faster deep-dive follow-ups.
  getItemMap().catch(() => {});

  // 4. Match IDs (20)
  const matchIds = await getRankedSoloMatchIds(puuid, platform, 20);

  if (!matchIds || matchIds.length < 5) {
    return json({
      puuid,
      account,
      region: platform,
      platform,
      cluster: accountCluster,
      soloEntry,
      matchIds: matchIds || [],
      insufficientData: true,
      message: `Only ${matchIds?.length || 0} ranked solo games found. Need 5+ for analysis.`,
    });
  }

  // 4. Match details chunked
  const matches = await fetchMatchesChunked(matchIds, platform);
  const validMatches = matches.filter(m => !m._error && m.info);

  // 5. Extract stats
  const matchStats = validMatches
    .map(m => {
      const s = extractParticipantStats(m, puuid);
      if (s) fillDamageShare(s, m, puuid);
      return s;
    })
    .filter(Boolean)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  const matchImpacts = validMatches
    .map(m => analyzeMatchImpact(m, puuid))
    .filter(Boolean)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  // 6. MMR Health + champ pool
  const mmr = computeMmrHealth({ leagueEntry: soloEntry, matchStats });
  const champPool = summarizeChampPool(matchStats);

  // 7. Champion mastery
  let mastery = [];
  try { mastery = await getChampionMastery(puuid, platform, 5); } catch (e) { /* non-fatal */ }

  // 8. Persist profile
  try {
    const db = await getDb();
    await db.collection('profiles').updateOne(
      { puuid },
      {
        $set: {
          puuid,
          gameName: account.gameName,
          tagLine: account.tagLine,
          account,
          region: platform,
          platform,
          cluster: accountCluster,
          soloEntry,
          mmr,
          matchStats,
          matchImpacts,
          champPool,
          lastAnalyzed: new Date(),
        },
      },
      { upsert: true }
    );
  } catch (e) { /* ignore */ }

  return json({
    puuid,
    account,
    region: platform,
    platform,
    cluster: accountCluster,
    soloEntry,
    mmr,
    matchStats,
    matchImpacts,
    champPool,
    mastery,
  });
}

async function handleCoach(body) {
  const { puuid, profile: clientProfile } = body;
  if (!puuid) return json({ error: 'MISSING_PUUID' }, 400);
  let db = null;
  let profile = clientProfile && clientProfile.puuid === puuid ? clientProfile : null;

  try {
    db = await getDb();
    const storedProfile = await db.collection('profiles').findOne({ puuid });
    if (storedProfile) profile = storedProfile;
  } catch {
    // If Mongo is unavailable, the dashboard can still provide the fresh analysis payload.
  }

  if (!profile) {
    return json({ error: 'PROFILE_NOT_FOUND', message: 'Run /analyze first.' }, 404);
  }

  // Build compact payload for LLM (token-efficient).
  let stats = Array.isArray(profile.matchStats) ? profile.matchStats : [];
  if (stats.length === 0 && db) {
    const matchDocs = await db.collection('matches')
      .find({ 'data.metadata.participants': puuid })
      .limit(20)
      .toArray();
    stats = matchDocs
      .map(md => extractParticipantStats(md.data, puuid))
      .filter(Boolean);
  }
  stats = stats
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, 20);

  const payload = {
    puuid,
    gameName: profile.gameName || profile.account?.gameName,
    tagLine: profile.tagLine || profile.account?.tagLine,
    rank: profile.soloEntry
      ? `${profile.soloEntry.tier} ${profile.soloEntry.rank} ${profile.soloEntry.leaguePoints}LP`
      : 'Unranked',
    seasonWins: profile.soloEntry?.wins || 0,
    seasonLosses: profile.soloEntry?.losses || 0,
    mmrHealthScore: profile.mmr?.score,
    mmrLabel: profile.mmr?.label,
    diagnosis: profile.mmr?.diagnosis,
    recentWinrate: profile.mmr?.recentWinrate,
    streak: profile.mmr?.streak,
    avgKda: profile.mmr?.avgKda,
    avgCsPerMin: profile.mmr?.avgCsPerMin,
    avgDeaths: profile.mmr?.avgDeaths,
    championPool: profile.champPool?.slice(0, 8),
    recentMatches: stats.slice(0, 10).map(m => ({
      champion: m.champion,
      win: m.win,
      kda: `${m.kills}/${m.deaths}/${m.assists}`,
      csPerMin: +m.csPerMin.toFixed(1),
      visionScore: m.visionScore,
      durationMin: +m.durationMin.toFixed(0),
    })),
  };

  let coaching = await callAiCoach(payload);
  if (coaching.error) {
    coaching = buildLocalCoaching(payload, coaching.error);
  }
  if (!coaching.error && db) {
    await db.collection('coaching_sessions').insertOne({
      puuid,
      coaching,
      payload,
      createdAt: new Date(),
    });
  }
  return json({ coaching, context: payload });
}

async function handleGameReview(body) {
  const { puuid, matchId, platform, profile } = body;
  if (!puuid || !matchId) {
    return json({ error: 'MISSING_FIELDS', message: 'puuid and matchId required' }, 400);
  }
  const resolvedPlatform = (platform || profile?.platform || profile?.region || '').toUpperCase();
  if (!resolvedPlatform || !REGIONS.includes(resolvedPlatform)) {
    return json({ error: 'INVALID_REGION', supported: { platforms: REGIONS } }, 400);
  }

  const [match, timeline, itemMap] = await Promise.all([
    getMatchDetail(matchId, resolvedPlatform),
    getMatchTimeline(matchId, resolvedPlatform).catch(() => null),
    getItemMap(),
  ]);
  const impact = analyzeMatchImpact(match, puuid);
  const keyEvents = timeline ? buildKeyGameEvents(match, timeline, puuid, 8) : [];
  const rank = profile?.soloEntry
    ? `${profile.soloEntry.tier} ${profile.soloEntry.rank} ${profile.soloEntry.leaguePoints}LP`
    : undefined;
  const highEloReferences = await Promise.race([
    getHighEloBuildReferences({
      match,
      targetPuuid: puuid,
      platform: resolvedPlatform,
      itemCatalog: itemMap,
      maxPlayers: 4,
      maxMatches: 10,
    }),
    new Promise(resolve => setTimeout(() => resolve([]), 12000)),
  ]).catch(() => []);
  const itemBuildReview = analyzeItemBuild({
    match,
    timeline,
    targetPuuid: puuid,
    itemCatalog: itemMap,
    highEloReferences,
    rank,
  });
  const advancedAnalysis = processMatchAnalysis({
    match,
    timeline,
    targetPuuid: puuid,
    platform: resolvedPlatform,
    rank,
  });
  advancedAnalysis.itemBuildReview = itemBuildReview;
  if (advancedAnalysis.insights?.modelMetadata?.itemRecommendation) {
    advancedAnalysis.insights.modelMetadata.itemRecommendation = {
      ...advancedAnalysis.insights.modelMetadata.itemRecommendation,
      confidence: itemBuildReview.confidence ?? advancedAnalysis.insights.modelMetadata.itemRecommendation.confidence,
      notes: [
        ...(advancedAnalysis.insights.modelMetadata.itemRecommendation.notes || []),
        ...(itemBuildReview.highElo?.notes || []),
      ].slice(0, 6),
    };
  }
  const coaching = {
    ...buildGameCoaching({ match, impact, keyEvents, targetPuuid: puuid, itemMap }),
    topMistakes: advancedAnalysis.aiCoachSummary?.top3Mistakes || [],
    playerProfile: advancedAnalysis.playerProfile,
    recurringPatterns: advancedAnalysis.recurringPatterns,
    insights: advancedAnalysis.insights,
    itemBuildReview,
    aiCoachSummary: advancedAnalysis.aiCoachSummary,
  };

  try {
    const db = await getDb();
    const priorAnalyses = await db.collection('match_analyses')
      .find({ puuid, matchId: { $ne: matchId } })
      .sort({ updatedAt: -1 })
      .limit(5)
      .project({ itemBuildReview: 1, processedAnalysis: 1, recurringWeaknesses: 1 })
      .toArray();
    applyHistoricalPersonalization(advancedAnalysis, priorAnalyses);
    coaching.playerProfile = advancedAnalysis.playerProfile;
    coaching.recurringPatterns = advancedAnalysis.recurringPatterns;
    coaching.insights = advancedAnalysis.insights;
    coaching.aiCoachSummary = advancedAnalysis.aiCoachSummary;
    const currentPrimaryIssue = itemBuildReview.currentBuildIssues?.[0];
    if (currentPrimaryIssue) {
      const repeatCount = 1 + priorAnalyses.filter(doc => {
        const issues = doc?.itemBuildReview?.currentBuildIssues || [];
        return issues.some(issue => issue.item === currentPrimaryIssue.item || issue.issue === currentPrimaryIssue.issue);
      }).length;
      if (repeatCount >= 2) {
        itemBuildReview.recurringIssue = `Recurring itemization issue: ${currentPrimaryIssue.issue} (${repeatCount} recent games).`;
      }
    }
    await db.collection('match_analyses').updateOne(
      { matchId, puuid },
      {
        $set: {
          matchId,
          puuid,
          platform: resolvedPlatform,
          rawMatch: match,
          rawTimeline: timeline,
          processedAnalysis: compactAnalysisForStorage(advancedAnalysis),
          playerPerformanceScores: advancedAnalysis.playerPerformanceScores,
          winProbabilityTimeline: advancedAnalysis.winProbabilityByMinute,
          detectedMistakes: advancedAnalysis.topMistakes,
          aiCoachOutput: advancedAnalysis.aiCoachSummary,
          itemBuildReview,
          recurringWeaknesses: advancedAnalysis.recurringWeaknesses,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  } catch {
    // MongoDB is a cache/persistence layer; the game review should still work without it.
  }

  return json({
    matchId,
    platform: resolvedPlatform.toLowerCase(),
    impact,
    keyEvents,
    coaching,
    itemReview: itemBuildReview,
    insights: advancedAnalysis.insights,
    advancedAnalysis,
  });
}

export async function GET(request, { params }) {
  const segs = params?.path || [];
  const path = '/' + segs.join('/');
  if (path === '/health') return json({ ok: true, ts: Date.now() });
  if (path === '/regions') return json({ clusters: CLUSTERS, platforms: REGIONS });
  if (path.startsWith('/profile/')) {
    const puuid = segs[1];
    const db = await getDb();
    const profile = await db.collection('profiles').findOne({ puuid });
    if (!profile) return json({ error: 'NOT_FOUND' }, 404);
    delete profile._id;
    if (!profile.account) {
      profile.account = { gameName: profile.gameName, tagLine: profile.tagLine, puuid };
    }
    return json(profile);
  }
  return json({ error: 'NOT_FOUND', path }, 404);
}

export async function POST(request, { params }) {
  const segs = params?.path || [];
  const path = '/' + segs.join('/');
  let body = {};
  try { body = await request.json(); } catch { /* empty */ }
  try {
    if (path === '/analyze') return await handleAnalyze(body);
    if (path === '/coach') return await handleCoach(body);
    if (path === '/game-review') return await handleGameReview(body);
    return json({ error: 'NOT_FOUND', path }, 404);
  } catch (err) {
    console.error('API error:', err);
    return errorResponse(err);
  }
}
