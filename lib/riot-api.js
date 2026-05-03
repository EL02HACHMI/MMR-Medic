// Riot API service with region routing, chunked fetching, and rate-limit backoff
import { getDb } from './mongodb';

const PLATFORM_TO_REGIONAL = {
  NA1: 'americas', BR1: 'americas', LA1: 'americas', LA2: 'americas',
  EUW1: 'europe', EUN1: 'europe', TR1: 'europe', RU: 'europe', ME1: 'europe',
  KR: 'asia', JP1: 'asia',
  OC1: 'sea', VN2: 'sea', PH2: 'sea', SG2: 'sea', TH2: 'sea', TW2: 'sea',
};

const ACCOUNT_CLUSTERS = ['americas', 'asia', 'europe', 'sea'];
const RIOT_FETCH_TIMEOUT_MS = Number(process.env.RIOT_FETCH_TIMEOUT_MS || 7000);
const TRANSIENT_FETCH_CODES = new Set([
  'ABORT_ERR',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENETUNREACH',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
]);

export const REGIONS = Object.keys(PLATFORM_TO_REGIONAL);
export const CLUSTERS = ACCOUNT_CLUSTERS;

function getKey() {
  const k = process.env.RIOT_API_KEY?.trim();
  if (!k || k === 'REPLACE_WITH_YOUR_RIOT_API_KEY') {
    throw new Error('RIOT_API_KEY_MISSING');
  }
  return k;
}

function normalizeCluster(cluster) {
  return typeof cluster === 'string' ? cluster.toLowerCase() : cluster;
}

function normalizePlatform(platform) {
  return typeof platform === 'string' ? platform.toUpperCase() : platform;
}

function getRegionalForPlatform(platform) {
  const normalized = normalizePlatform(platform);
  const regional = PLATFORM_TO_REGIONAL[normalized];
  if (!regional) throw new Error('INVALID_REGION');
  return regional;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getNetworkCode(err) {
  if (err?.name === 'AbortError') return 'ABORT_ERR';
  return err?.cause?.code || err?.code || err?.name;
}

function isTransientNetworkError(err) {
  return err?.name === 'AbortError' || TRANSIENT_FETCH_CODES.has(getNetworkCode(err));
}

async function fetchWithTimeout(url, options = {}) {
  const timeoutMs = Number.isFinite(RIOT_FETCH_TIMEOUT_MS) && RIOT_FETCH_TIMEOUT_MS > 0
    ? RIOT_FETCH_TIMEOUT_MS
    : 10000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function riotFetch(url, retries = 3, networkRetries = 1) {
  let res;
  try {
    res = await fetchWithTimeout(url, {
      headers: { 'X-Riot-Token': getKey() },
      cache: 'no-store',
    });
  } catch (err) {
    if (!isTransientNetworkError(err)) throw err;
    if (networkRetries > 0) {
      const attempt = 2 - networkRetries;
      await delay(500 * attempt);
      return riotFetch(url, retries, networkRetries - 1);
    }
    const unavailable = new Error('RIOT_API_UNAVAILABLE');
    unavailable.cause = err;
    unavailable.networkCode = getNetworkCode(err);
    throw unavailable;
  }
  if (res.status === 429 && retries > 0) {
    const retryAfter = parseInt(res.headers.get('Retry-After') || '2', 10);
    await delay((retryAfter + 1) * 1000);
    return riotFetch(url, retries - 1, networkRetries);
  }
  if (res.status >= 500 && retries > 0) {
    const attempt = 4 - retries;
    await delay(500 * attempt);
    return riotFetch(url, retries - 1, networkRetries);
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
  // Accept either a cluster (americas/asia/europe/sea) or a platform (NA1, EUW1, KR, ...)
  const maybeCluster = normalizeCluster(clusterOrPlatform);
  const cluster = ACCOUNT_CLUSTERS.includes(maybeCluster)
    ? maybeCluster
    : PLATFORM_TO_REGIONAL[normalizePlatform(clusterOrPlatform)];
  if (!cluster || !ACCOUNT_CLUSTERS.includes(cluster)) throw new Error('INVALID_REGION');
  const url = `https://${cluster}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
  return riotFetch(url);
}

// Auto-detect the player's actual platform (NA1/EUW1/KR/...) from PUUID.
// Uses /riot/account/v1/region/by-game/lol/by-puuid/{puuid}, callable on any cluster.
export async function getPlayerPlatform(puuid, cluster = 'americas') {
  const normalizedCluster = normalizeCluster(cluster);
  if (!ACCOUNT_CLUSTERS.includes(normalizedCluster)) throw new Error('INVALID_REGION');
  const url = `https://${normalizedCluster}.api.riotgames.com/riot/account/v1/region/by-game/lol/by-puuid/${puuid}`;
  try {
    const data = await riotFetch(url);
    // Response: { puuid, game, region }  where region is platform code like "NA1"
    return data?.region || null;
  } catch (e) {
    return null;
  }
}

export async function getLeagueEntries(puuid, platform) {
  const normalized = normalizePlatform(platform);
  getRegionalForPlatform(normalized);
  const url = `https://${normalized.toLowerCase()}.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`;
  return riotFetch(url);
}

export async function getSummonerByEncryptedId(encryptedSummonerId, platform) {
  const normalized = normalizePlatform(platform);
  getRegionalForPlatform(normalized);
  const url = `https://${normalized.toLowerCase()}.api.riotgames.com/lol/summoner/v4/summoners/${encodeURIComponent(encryptedSummonerId)}`;
  return riotFetch(url);
}

export async function getHighEloLeague(platform, tier = 'challenger') {
  const normalized = normalizePlatform(platform);
  getRegionalForPlatform(normalized);
  const safeTier = String(tier || 'challenger').toLowerCase();
  if (!['challenger', 'grandmaster', 'master'].includes(safeTier)) throw new Error('INVALID_TIER');
  const url = `https://${normalized.toLowerCase()}.api.riotgames.com/lol/league/v4/${safeTier}leagues/by-queue/RANKED_SOLO_5x5`;
  return riotFetch(url);
}

export async function getRankedSoloMatchIds(puuid, platform, count = 20) {
  const regional = getRegionalForPlatform(platform);
  const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&type=ranked&start=0&count=${count}`;
  return riotFetch(url);
}

export async function getMatchDetail(matchId, platform) {
  let db = null;
  try {
    db = await getDb();
    const cached = await db.collection('matches').findOne({ matchId });
    if (cached) return cached.data;
  } catch {
    // MongoDB is only a cache for matches; Riot fetching should still work without it.
  }
  const regional = getRegionalForPlatform(platform);
  const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}`;
  const data = await riotFetch(url);
  if (db) {
    await db.collection('matches').insertOne({ matchId, data, cachedAt: new Date() }).catch(() => { });
  }
  return data;
}

export async function getMatchTimeline(matchId, platform) {
  let db = null;
  try {
    db = await getDb();
    const cached = await db.collection('timelines').findOne({ matchId });
    if (cached) return cached.data;
  } catch {
    // Timeline caching is optional; keep the review flow working without MongoDB.
  }
  const regional = getRegionalForPlatform(platform);
  const url = `https://${regional}.api.riotgames.com/lol/match/v5/matches/${matchId}/timeline`;
  const data = await riotFetch(url);
  if (db) {
    await db.collection('timelines').insertOne({ matchId, data, cachedAt: new Date() }).catch(() => { });
  }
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
  const normalized = normalizePlatform(platform);
  getRegionalForPlatform(normalized);
  const url = `https://${normalized.toLowerCase()}.api.riotgames.com/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=${count}`;
  return riotFetch(url);
}
