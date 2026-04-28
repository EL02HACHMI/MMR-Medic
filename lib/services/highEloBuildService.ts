import { getDb } from '@/lib/mongodb';
import {
  getHighEloLeague,
  getMatchDetail,
  getRankedSoloMatchIds,
  getSummonerByEncryptedId,
} from '@/lib/riot-api';
import type { SimilarMatchReference } from './analyticsTypes';
import { analyzeEnemyComposition, laneOpponent, rankBracketFromEntry, referenceFromMatch, topSimilarReferences } from './itemBuildAnalyzer';
import { buildTimelineContext } from './timelineProcessor';

type ItemCatalog = Record<number, string | { name?: string; tags?: string[]; iconUrl?: string }>;
type CacheEntry = { expiresAt: number; data: SimilarMatchReference[] };

const MEMORY_CACHE_TTL_MS = 1000 * 60 * 10;
const memoryCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<SimilarMatchReference[]>>();

function cacheKey(input: {
  platform: string;
  champion: string;
  role: string;
  patch?: string;
  laneOpponent?: string;
}) {
  return [
    input.platform,
    input.champion,
    input.role,
    input.patch || 'any',
    input.laneOpponent || 'any',
  ].join(':');
}

async function resolveEntryPuuid(entry: any, platform: string): Promise<string | null> {
  if (entry?.puuid) return entry.puuid;
  if (!entry?.summonerId) return null;
  try {
    const summoner = await getSummonerByEncryptedId(entry.summonerId, platform);
    return summoner?.puuid || null;
  } catch {
    return null;
  }
}

async function cachedReferences(key: string): Promise<SimilarMatchReference[]> {
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.data;
  }
  try {
    const db = await getDb();
    const doc = await db.collection('high_elo_build_references').findOne({
      key,
      cachedAt: { $gte: new Date(Date.now() - 1000 * 60 * 60 * 12) },
    });
    return Array.isArray(doc?.references) ? doc.references : [];
  } catch {
    return [];
  }
}

async function writeCachedReferences(key: string, references: SimilarMatchReference[]) {
  if (!references.length) return;
  memoryCache.set(key, {
    expiresAt: Date.now() + MEMORY_CACHE_TTL_MS,
    data: references,
  });
  try {
    const db = await getDb();
    await db.collection('high_elo_build_references').updateOne(
      { key },
      { $set: { key, references, cachedAt: new Date() } },
      { upsert: true }
    );
  } catch {
    // Cache is optional.
  }
}

function dedupeReferences(references: SimilarMatchReference[]): SimilarMatchReference[] {
  const seen = new Set<string>();
  const unique: SimilarMatchReference[] = [];
  for (const ref of references) {
    const key = `${ref.matchId}:${ref.champion}:${ref.role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ref);
  }
  return unique;
}

async function localCachedMatches(input: {
  champion: string;
  role: string;
  itemCatalog: ItemCatalog;
}): Promise<SimilarMatchReference[]> {
  try {
    const db = await getDb();
    const docs = await db.collection('matches')
      .find({ 'data.info.participants.championName': input.champion })
      .sort({ cachedAt: -1 })
      .limit(80)
      .toArray();
    return docs.flatMap(doc => {
      const match = doc.data;
      const participant = match?.info?.participants?.find((p: any) => p.championName === input.champion && (p.teamPosition || p.individualPosition) === input.role);
      if (!participant) return [];
      const ref = referenceFromMatch(match, participant.puuid, input.itemCatalog, 'cached');
      return ref ? [{ ...ref, source: 'cached_match' as const }] : [];
    });
  } catch {
    return [];
  }
}

export async function getHighEloBuildReferences(input: {
  match: any;
  targetPuuid: string;
  platform: string;
  itemCatalog: ItemCatalog;
  maxPlayers?: number;
  maxMatches?: number;
}): Promise<SimilarMatchReference[]> {
  const requestKey = JSON.stringify({
    matchId: input.match?.metadata?.matchId || 'unknown',
    targetPuuid: input.targetPuuid,
    platform: input.platform,
    maxPlayers: input.maxPlayers ?? 8,
    maxMatches: input.maxMatches ?? 14,
  });
  const active = inFlight.get(requestKey);
  if (active) return active;

  const task = (async () => {
  const ctx = buildTimelineContext(input.match, null, input.targetPuuid);
  const target = ctx.target;
  const opponent = laneOpponent(input.match, target);
  const champion = target?.championName;
  const role = target?.teamPosition || target?.individualPosition || 'UNKNOWN';
  if (!champion || !role) return [];

  const key = cacheKey({
    platform: input.platform,
    champion,
    role,
    patch: String(input.match?.info?.gameVersion || '').split('.').slice(0, 2).join('.'),
    laneOpponent: opponent?.championName,
  });
  const fromExactCache = await cachedReferences(key);
  if (fromExactCache.length >= 8) return fromExactCache;

  const local = await localCachedMatches({ champion, role, itemCatalog: input.itemCatalog });
  const references: SimilarMatchReference[] = dedupeReferences([...fromExactCache, ...local]);
  const maxPlayers = input.maxPlayers ?? 8;
  const maxMatches = input.maxMatches ?? 14;

  try {
    const tiers = ['challenger', 'grandmaster', 'master'];
    const leagues = await Promise.all(
      tiers.map(tier => getHighEloLeague(input.platform, tier).catch(() => null))
    );
    const sampledEntries: any[] = leagues.flatMap((league, idx) => {
      const tier = tiers[idx];
      const entries = (league?.entries || [])
        .sort((a: any, b: any) => (b.leaguePoints || 0) - (a.leaguePoints || 0))
        .slice(0, Math.max(4, Math.ceil(maxPlayers / tiers.length)));
      return entries.map((entry: any) => ({ ...entry, tier: league?.tier || tier.toUpperCase() }));
    }).slice(0, maxPlayers);

    const resolvedPlayers = await Promise.all(
      sampledEntries.map(async (entry) => {
        const puuid = await resolveEntryPuuid(entry, input.platform);
        if (!puuid) return null;
        const matchIds = await getRankedSoloMatchIds(puuid, input.platform, 5).catch(() => []);
        return { entry, puuid, matchIds };
      })
    );

    for (const player of resolvedPlayers.filter(Boolean) as Array<{ entry: any; puuid: string; matchIds: string[] }>) {
      if (references.length >= maxMatches) break;
      const details = await Promise.all(
        player.matchIds.slice(0, 5).map(matchId => getMatchDetail(matchId, input.platform).catch(() => null))
      );
      for (const match of details) {
        if (references.length >= maxMatches) break;
        const participant = match?.info?.participants?.find((p: any) => p.puuid === player.puuid);
        if (!participant) continue;
        if (participant.championName !== champion) continue;
        if ((participant.teamPosition || participant.individualPosition) !== role) continue;
        const ref = referenceFromMatch(match, player.puuid, input.itemCatalog, rankBracketFromEntry(player.entry));
        if (ref) references.push(ref);
      }
    }
  } catch {
    // Live high-elo scan is best-effort; cached/current-match heuristics carry the feature.
  }

  const current = {
    champion,
    role,
    laneOpponent: opponent?.championName,
    enemyComp: analyzeEnemyComposition(input.match, target.teamId),
  };
  const ranked = topSimilarReferences(current as any, dedupeReferences(references), maxMatches);
  await writeCachedReferences(key, ranked);
  return ranked;
  })();

  inFlight.set(requestKey, task);
  try {
    return await task;
  } finally {
    inFlight.delete(requestKey);
  }
}
