import { NextResponse } from 'next/server';
import { spawn } from 'child_process';
import {
  getPuuidByRiotId,
  getPlayerPlatform,
  getLeagueEntries,
  getRankedSoloMatchIds,
  fetchMatchesChunked,
  getChampionMastery,
  REGIONS,
  CLUSTERS,
} from '@/lib/riot-api';
import {
  extractParticipantStats,
  fillDamageShare,
  computeMmrHealth,
  summarizeChampPool,
} from '@/lib/mmr-calculator';
import { getDb } from '@/lib/mongodb';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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
  return json({ error: 'INTERNAL', message: msg }, 500);
}

async function callAiCoach(payload) {
  return new Promise((resolve) => {
    const proc = spawn('python3', ['/app/lib/ai_coach.py'], {
      env: { ...process.env },
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', d => (stdout += d.toString()));
    proc.stderr.on('data', d => (stderr += d.toString()));
    proc.on('close', () => {
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve(parsed);
      } catch (e) {
        resolve({ error: 'AI_PARSE_FAILED', raw: stdout.slice(0, 500), stderr: stderr.slice(0, 500) });
      }
    });
    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();
  });
}

async function handleAnalyze(body) {
  const { gameName, tagLine, region, cluster } = body;
  if (!gameName || !tagLine) {
    return json({ error: 'MISSING_FIELDS', message: 'gameName and tagLine required' }, 400);
  }

  // Resolve cluster: either explicit cluster (americas/asia/europe) or derive from platform
  let accountCluster = cluster;
  let knownPlatform = null;
  if (!accountCluster && region) {
    if (CLUSTERS.includes(region)) accountCluster = region;
    else if (REGIONS.includes(region)) { accountCluster = null; knownPlatform = region; }
    else return json({ error: 'INVALID_REGION', supported: { clusters: CLUSTERS, platforms: REGIONS } }, 400);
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
  const matches = await fetchMatchesChunked(matchIds, region);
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
          region: platform,
          platform,
          cluster: accountCluster,
          soloEntry,
          mmr,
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
    champPool,
    mastery,
  });
}

async function handleCoach(body) {
  const { puuid } = body;
  if (!puuid) return json({ error: 'MISSING_PUUID' }, 400);
  const db = await getDb();
  const profile = await db.collection('profiles').findOne({ puuid });
  if (!profile) return json({ error: 'PROFILE_NOT_FOUND', message: 'Run /analyze first.' }, 404);

  // Build compact payload for LLM (token-efficient)
  const matchStats = await db.collection('profiles').findOne({ puuid });
  // We stored everything in profile; but matchStats aren't there. Rebuild from cached matches.
  const matchDocs = await db.collection('matches')
    .find({ 'data.metadata.participants': puuid })
    .limit(20)
    .toArray();
  const stats = matchDocs
    .map(md => extractParticipantStats(md.data, puuid))
    .filter(Boolean)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, 20);

  const payload = {
    puuid,
    gameName: profile.gameName,
    tagLine: profile.tagLine,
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

  const coaching = await callAiCoach(payload);
  if (!coaching.error) {
    await db.collection('coaching_sessions').insertOne({
      puuid,
      coaching,
      payload,
      createdAt: new Date(),
    });
  }
  return json({ coaching, context: payload });
}

export async function GET(request, { params }) {
  const segs = params?.path || [];
  const path = '/' + segs.join('/');
  if (path === '/health') return json({ ok: true, ts: Date.now() });
  if (path === '/regions') return json({ regions: REGIONS });
  if (path.startsWith('/profile/')) {
    const puuid = segs[1];
    const db = await getDb();
    const profile = await db.collection('profiles').findOne({ puuid });
    if (!profile) return json({ error: 'NOT_FOUND' }, 404);
    delete profile._id;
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
    return json({ error: 'NOT_FOUND', path }, 404);
  } catch (err) {
    console.error('API error:', err);
    return errorResponse(err);
  }
}
