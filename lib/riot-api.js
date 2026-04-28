// Riot API service with region routing, chunked fetching, and rate-limit backoff
import { getDb } from './mongodb';

const PLATFORM_TO_REGIONAL = {
  NA1: 'americas', BR1: 'americas', LA1: 'americas', LA2: 'americas', OC1: 'americas',
  EUW1: 'europe', EUN1: 'europe', TR1: 'europe', RU: 'europe', ME1: 'europe',
  KR: 'asia', JP1: 'asia',
  VN2: 'sea', PH2: 'sea', SG2: 'sea', TH2: 'sea', TW2: 'sea',
};

// Account-V1 only supports americas, asia, europe (per Riot docs)
const ACCOUNT_CLUSTERS = ['americas', 'asia', 'europe'];

export const REGIONS = Object.keys(PLATFORM_TO_REGIONAL);
export const CLUSTERS = ACCOUNT_CLUSTERS;

function getKey() {
  const k = process.env.RIOT_API_KEY?.trim();
  if (!k || k === 'REPLACE_WITH_YOUR_RIOT_API_KEY') {
    throw new Error('RIOT_API_KEY_MISSING');
  }
  return k;
}

async function riotFetch(url, retries = 3) {
  const res = await fetch(url, {
    headers: { 'X-Riot-Token': getKey() },
    cache: 'no-store',
  });
  if (res.status === 429 && retries > 0) {
    const retryAfter = parseInt(res.headers.get('Retry-After') || '2', 10);
    await new Promise(r => setTimeout(r, (retryAfter + 1) * 1000));
    return riotFetch(url, retries - 1);
  }
  if (res.status === 401 || res.status === 403) throw new Error('RIOT_API_KEY_INVALID');
  if (res.status === 404) throw new Error('NOT_FOUND');
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Riot API ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function getPuuidByRiotId(gameName, tagLine, clusterOrPlatform) {
  // Accept either a cluster (americas/asia/europe) or a platform (NA1, EUW1, KR, ...)
  const cluster = ACCOUNT_CLUSTERS.includes(clusterOrPlatform)
    ? clusterOrPlatform
    : PLATFORM_TO_REGIONAL[clusterOrPlatform];
  if (!cluster || !ACCOUNT_CLUSTERS.includes(cluster)) throw new Error('INVALID_REGION');
  const url = `https://${cluster}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
  return riotFetch(url);
}

// Auto-detect the player's actual platform (NA1/EUW1/KR/...) from PUUID.
// Uses /riot/account/v1/region/by-game/lol/by-puuid/{puuid} — callable on any cluster.
export async function getPlayerPlatform(puuid, cluster = 'americas') {
  const url = `https://${cluster}.api.riotgames.com/riot/account/v1/region/by-game/lol/by-puuid/${puuid}`;
  try {
    const data = await riotFetch(url);
    // Response: { puuid, game, region }  where region is platform code like "NA1"
    return data?.region || null;
  } catch (e) {
    return null;
  }
}

export async function getLeagueEntries(puuid, platform) {
  const url = `https://${platform.toLowerCase()}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`;
  return riotFetch(url);
}

export async function getRankedSoloMatchIds(puuid, platform, count = 20) {
  const regional = PLATFORM_TO_REGIONAL[platform];
  const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&type=ranked&start=0&count=${count}`;
  return riotFetch(url);
}

export async function getMatchDetail(matchId, platform) {
  const db = await getDb();
  const cached = await db.collection('matches').findOne({ matchId });
  if (cached) return cached.data;
  const regional = PLATFORM_TO_REGIONAL[platform];
  const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}`;
  const data = await riotFetch(url);
  await db.collection('matches').insertOne({ matchId, data, cachedAt: new Date() }).catch(() => { });
  return data;
}

// Chunked fetch: 10 matches in parallel, wait 1.2s between chunks (20 req/s limit)
export async function fetchMatchesChunked(matchIds, platform, chunkSize = 10, delayMs = 1300) {
  const results = [];
  for (let i = 0; i < matchIds.length; i += chunkSize) {
    const chunk = matchIds.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(
      chunk.map(id => getMatchDetail(id, platform).catch(err => ({ _error: err.message, matchId: id })))
    );
    results.push(...chunkResults);
    if (i + chunkSize < matchIds.length) await new Promise(r => setTimeout(r, delayMs));
  }
  return results;
}

export async function getChampionMastery(puuid, platform, count = 5) {
  const url = `https://${platform.toLowerCase()}.api.riotgames.com/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=${count}`;
  return riotFetch(url);
}
