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

type ItemCatalog = Record<number, string | { name?: string; tags?: string[] }>;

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
  const references: SimilarMatchReference[] = [...fromExactCache, ...local];
  const maxPlayers = input.maxPlayers ?? 8;
  const maxMatches = input.maxMatches ?? 14;

  try {
    const tiers = ['challenger', 'grandmaster', 'master'];
    const sampledEntries: any[] = [];
    for (const tier of tiers) {
      const league = await getHighEloLeague(input.platform, tier);
      const entries = (league?.entries || [])
        .sort((a: any, b: any) => (b.leaguePoints || 0) - (a.leaguePoints || 0))
        .slice(0, Math.max(4, Math.ceil(maxPlayers / tiers.length)));
      sampledEntries.push(...entries.map((entry: any) => ({ ...entry, tier: league?.tier || tier.toUpperCase() })));
      if (sampledEntries.length >= maxPlayers) break;
    }

    for (const entry of sampledEntries.slice(0, maxPlayers)) {
      const puuid = await resolveEntryPuuid(entry, input.platform);
      if (!puuid) continue;
      const matchIds = await getRankedSoloMatchIds(puuid, input.platform, 5).catch(() => []);
      for (const matchId of matchIds) {
        if (references.length >= maxMatches) break;
        const match = await getMatchDetail(matchId, input.platform).catch(() => null);
        const participant = match?.info?.participants?.find((p: any) => p.puuid === puuid);
        if (!participant) continue;
        if (participant.championName !== champion) continue;
        if ((participant.teamPosition || participant.individualPosition) !== role) continue;
        const ref = referenceFromMatch(match, puuid, input.itemCatalog, rankBracketFromEntry(entry));
        if (ref) references.push(ref);
      }
      if (references.length >= maxMatches) break;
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
  const ranked = topSimilarReferences(current as any, references, maxMatches);
  await writeCachedReferences(key, ranked);
  return ranked;
}
