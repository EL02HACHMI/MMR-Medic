import type {
  BuildAggregateItem,
  BuildMistake,
  BuildRecommendation,
  EnemyCompositionProfile,
  ItemBuildEntry,
  ItemBuildReview,
  SimilarMatchReference,
  TimelineContext,
} from './analyticsTypes';
import {
  buildTimelineContext,
  clamp,
  formatTimestamp,
  participantName,
  round,
} from './timelineProcessor';

type ItemCatalog = Record<number, string | { name?: string; tags?: string[]; gold?: any; iconUrl?: string }>;

const TRINKETS = new Set([3340, 3363, 3364, 3513]);
const CONSUMABLES = new Set([2003, 2010, 2031, 2033, 2055, 2138, 2139, 2140, 2141, 2142]);
const BOOTS = new Set([3006, 3009, 3020, 3047, 3111, 3117, 3158]);
const MIN_HIGH_ELO_MATCHES = 4;
const MIN_HIGH_ELO_CONFIDENCE = 0.45;
const MIN_SIMILARITY_SCORE = 0.58;
const BOOT_NAMES = new Set([
  'Berserker\'s Greaves',
  'Boots of Swiftness',
  'Sorcerer\'s Shoes',
  'Plated Steelcaps',
  'Mercury\'s Treads',
  'Mobility Boots',
  'Ionian Boots of Lucidity',
]);
const BOOT_NAME_PARTS = ['boots', 'greaves', 'steelcaps', 'treads', 'lucidity', 'sorcerer\'s shoes', 'swiftmarch', 'crimson lucidity'];
const LOW_SIGNAL_ITEM_PARTS = [
  'doran',
  'long sword',
  'glowing mote',
  'rectrix',
  'serrated dirk',
  'caulfield',
  'pickaxe',
  'cloak of agility',
  'cloth armor',
  'null-magic mantle',
  'ruby crystal',
  'steel sigil',
  'tunneler',
  'brutalizer',
  'boots',
];

const ITEM = {
  profaneHydra: 6698,
  opportunity: 6701,
  youmuu: 3142,
  edgeOfNight: 3814,
  serylda: 6694,
  axiomArc: 6696,
  serpentsFang: 6695,
  eclipse: 6692,
  blackCleaver: 3071,
  mortalReminder: 3033,
  guardianAngel: 3026,
  maw: 3156,
  deathsDance: 6333,
  mercs: 3111,
  steelcaps: 3047,
  lucidity: 3158,
  platedSteelcaps: 3047,
  executioners: 3123,
};

const AD_ASSASSIN_DEFAULT = [
  ITEM.profaneHydra,
  ITEM.youmuu,
  ITEM.opportunity,
  ITEM.edgeOfNight,
  ITEM.serylda,
];

const TALON_DEFAULT = [
  ITEM.profaneHydra,
  ITEM.youmuu,
  ITEM.opportunity,
  ITEM.edgeOfNight,
  ITEM.serylda,
];

const CHAMPION_BASELINE_REFERENCE: Record<string, { core: number[]; situational: number[]; boots?: number[] }> = {
  Talon: { core: [6698, 3142, 6701, 3814, 6694], situational: [3071, 3026, 3156, 3123], boots: [3158] },
  Zed: { core: [6692, 3142, 3814, 6694, 6696], situational: [3071, 3026, 3156, 3123], boots: [3158] },
  Qiyana: { core: [6692, 3142, 3814, 6694, 6696], situational: [3071, 3026, 3123], boots: [3158] },
  Ahri: { core: [6655, 4645, 3089, 3135, 3165], situational: [3157, 3116, 3020], boots: [3020] },
  Syndra: { core: [6655, 4628, 3089, 3135, 3165], situational: [3157, 4645, 3116], boots: [3020] },
  Viktor: { core: [6655, 3102, 3089, 3135, 4645], situational: [3157, 3116, 4629], boots: [3020] },
  Orianna: { core: [6655, 3116, 3089, 3135, 4628], situational: [3157, 4645, 3102], boots: [3020] },
  Jinx: { core: [6672, 3031, 3094, 3036, 3033], situational: [3072, 3153, 3026], boots: [3006] },
  Caitlyn: { core: [3508, 3031, 3094, 3036, 3033], situational: [3072, 3153, 3026], boots: [3006] },
  Ashe: { core: [6672, 6676, 3031, 3036, 3033], situational: [3072, 3153, 3026], boots: [3006] },
  Yuumi: { core: [6617, 2065, 3222, 3011, 3107], situational: [3158, 3504], boots: [3158] },
  Lulu: { core: [6617, 2065, 3222, 3107, 3504], situational: [3011, 3158], boots: [3158] },
  Soraka: { core: [6617, 2065, 3222, 3011, 3107], situational: [3504, 3158], boots: [3158] },
  Brand: { core: [6653, 3020, 3165, 3135, 4645], situational: [2503, 4628], boots: [3020] },
  Mordekaiser: { core: [4637, 3111, 3157, 3135, 3089], situational: [3742, 3065], boots: [3111] },
  Gwen: { core: [4637, 3020, 3115, 3157, 3135], situational: [3089, 3065], boots: [3020] },
  Diana: { core: [4637, 3020, 3157, 3135, 3089], situational: [4645, 3102], boots: [3020] },
  Kaisa: { core: [6672, 3124, 3006, 3031, 3091], situational: [3153, 3085, 3135, 6655], boots: [3006] },
  Kayle: { core: [3115, 3006, 3124, 3089, 3135], situational: [3111, 6672], boots: [3006] },
};

const TANKS = new Set(['Malphite', 'Ornn', 'Sion', 'Maokai', 'Sejuani', 'Rammus', 'Zac', 'TahmKench', 'Poppy', 'Leona', 'Nautilus', 'Alistar', 'Braum', 'Shen', 'Ksante', 'KSante', 'ChoGath', 'Chogath']);
const BRUISERS = new Set(['Darius', 'Garen', 'Sett', 'Aatrox', 'Renekton', 'Irelia', 'Camille', 'Jax', 'Fiora', 'Mordekaiser', 'Olaf', 'Vi', 'LeeSin', 'Hecarim', 'Warwick', 'Yone', 'Yasuo', 'Gwen', 'Volibear']);
const HIGH_CC = new Set(['Annie', 'Lissandra', 'Malzahar', 'Leona', 'Nautilus', 'Sejuani', 'Maokai', 'Amumu', 'Rell', 'Morgana', 'Ahri', 'TwistedFate', 'Poppy', 'Gragas', 'Seraphine', 'Janna']);
const HIGH_MOBILITY = new Set(['Ahri', 'Ezreal', 'Zeri', 'Lucian', 'Akali', 'Irelia', 'Yasuo', 'Yone', 'Kaisa', 'Kassadin', 'Leblanc', 'Tristana', 'LeeSin', 'Graves', 'Kindred']);
const HEAL_SHIELD = new Set(['Soraka', 'Yuumi', 'Sona', 'Seraphine', 'Janna', 'Lulu', 'Milio', 'Nami', 'Ivern', 'Skarner', 'Taric', 'Senna', 'Aatrox', 'Warwick', 'Vladimir', 'Mundo']);
const BURST = new Set(['Annie', 'Syndra', 'Leblanc', 'Fizz', 'Zed', 'Talon', 'Qiyana', 'Rengar', 'KhaZix', 'Evelynn', 'Diana', 'Akali', 'Tristana', 'Veigar', 'Ahri']);
const SCALERS = new Set(['Kayle', 'Kassadin', 'Jinx', 'Vayne', 'KogMaw', 'Smolder', 'AurelionSol', 'Nasus', 'Veigar', 'Senna', 'MasterYi']);
const MAGIC = new Set(['Annie', 'Ahri', 'Diana', 'Seraphine', 'Velkoz', 'Viktor', 'Syndra', 'Leblanc', 'Lissandra', 'Malzahar', 'Gragas', 'Karthus', 'Evelynn', 'Mordekaiser', 'Gwen']);

function itemName(itemId: number, catalog: ItemCatalog = {}): string {
  const entry = catalog[itemId];
  if (!entry) return `Item ${itemId}`;
  return typeof entry === 'string' ? entry : entry.name || `Item ${itemId}`;
}

function itemTags(itemId: number, catalog: ItemCatalog = {}): string[] {
  const entry = catalog[itemId];
  return typeof entry === 'object' && entry?.tags ? entry.tags : [];
}

function itemIcon(itemId: number, catalog: ItemCatalog = {}): string | undefined {
  const entry = catalog[itemId];
  return typeof entry === 'object' ? entry?.iconUrl : undefined;
}

function itemGoldTotal(itemId: number, catalog: ItemCatalog = {}): number | null {
  const entry = catalog[itemId];
  if (typeof entry !== 'object') return null;
  const total = entry?.gold?.total;
  return Number.isFinite(total) ? Number(total) : null;
}

function isBootItem(itemId: number, name: string, catalog: ItemCatalog = {}): boolean {
  const lower = String(name || itemName(itemId, catalog)).toLowerCase();
  const tags = new Set(itemTags(itemId, catalog));
  return BOOTS.has(itemId) || BOOT_NAMES.has(name) || tags.has('Boots') || BOOT_NAME_PARTS.some(part => lower.includes(part));
}

function isLowSignalComponent(itemId: number, name: string, catalog: ItemCatalog = {}): boolean {
  const lower = String(name || itemName(itemId, catalog)).toLowerCase();
  if (isBootItem(itemId, name, catalog)) return lower === 'boots';
  if (LOW_SIGNAL_ITEM_PARTS.some(part => lower.includes(part))) return true;
  const total = itemGoldTotal(itemId, catalog);
  return total != null && total > 0 && total < 1800;
}

function isMajorItem(item: ItemBuildEntry, catalog: ItemCatalog = {}): boolean {
  const name = item.name || itemName(item.itemId, catalog);
  if (isBootItem(item.itemId, name, catalog)) return true;
  return !isLowSignalComponent(item.itemId, name, catalog);
}

function isRelevantItem(itemId: number, catalog: ItemCatalog = {}): boolean {
  if (!itemId || TRINKETS.has(itemId) || CONSUMABLES.has(itemId)) return false;
  const name = itemName(itemId, catalog);
  if (name === 'Item 0') return false;
  return true;
}

function finalItemIds(participant: any): number[] {
  return [participant?.item0, participant?.item1, participant?.item2, participant?.item3, participant?.item4, participant?.item5]
    .filter((id: number) => Number.isFinite(id) && id > 0);
}

export function extractItemPurchaseTimeline(ctx: TimelineContext, participantId: number, catalog: ItemCatalog = {}): ItemBuildEntry[] {
  const purchases = ctx.events
    .filter(e => e.type === 'ITEM_PURCHASED' && e.participantId === participantId && isRelevantItem(e.itemId, catalog))
    .map(e => ({
      itemId: e.itemId,
      name: itemName(e.itemId, catalog),
      iconUrl: itemIcon(e.itemId, catalog),
      minute: Math.floor((e.timestamp || 0) / 60000),
      timestamp: e.timestamp || 0,
      tags: itemTags(e.itemId, catalog),
      status: 'unknown' as const,
    }));
  if (purchases.length > 0) return purchases;

  return finalItemIds(ctx.participantById[participantId]).map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    iconUrl: itemIcon(itemId, catalog),
    slot: index,
    tags: itemTags(itemId, catalog),
    status: 'final' as const,
  }));
}

function completedBuild(participant: any, timeline: ItemBuildEntry[], catalog: ItemCatalog): ItemBuildEntry[] {
  const finalSet = new Set(finalItemIds(participant));
  const byId = new Map<number, ItemBuildEntry>();
  let bootEntry: ItemBuildEntry | null = null;
  for (const item of timeline) {
    const boot = isBootItem(item.itemId, item.name, catalog);
    if (boot) {
      if (!bootEntry || (item.timestamp || 0) >= (bootEntry.timestamp || 0)) {
        bootEntry = { ...item, status: finalSet.has(item.itemId) ? 'kept' : item.status };
      }
      continue;
    }
    if (finalSet.has(item.itemId) && isMajorItem(item, catalog)) {
      if (!byId.has(item.itemId)) byId.set(item.itemId, { ...item, status: 'kept' });
    }
  }
  for (const [slot, itemId] of finalItemIds(participant).entries()) {
    const name = itemName(itemId, catalog);
    const entry = {
      itemId,
      name,
      iconUrl: itemIcon(itemId, catalog),
      slot,
      tags: itemTags(itemId, catalog),
      status: 'final' as const,
    };
    if (isBootItem(itemId, name, catalog)) {
      bootEntry = { ...entry, minute: bootEntry?.minute, timestamp: bootEntry?.timestamp };
      continue;
    }
    if (!byId.has(itemId) && isMajorItem(entry, catalog)) {
      byId.set(itemId, {
        itemId,
        name,
        iconUrl: itemIcon(itemId, catalog),
        slot,
        tags: itemTags(itemId, catalog),
        status: 'final',
      });
    }
  }
  const items = [...byId.values()];
  if (bootEntry) items.splice(Math.min(1, items.length), 0, bootEntry);
  return items.filter(item => isRelevantItem(item.itemId, catalog));
}

export function analyzeEnemyComposition(match: any, targetTeamId: number): EnemyCompositionProfile {
  const enemies = (match?.info?.participants || []).filter((p: any) => p.teamId !== targetTeamId);
  const count = (set: Set<string>) => enemies.filter((p: any) => set.has(p.championName)).length;
  const tanks = count(TANKS);
  const bruisers = count(BRUISERS);
  const ccLevel = clamp(count(HIGH_CC) * 22 + tanks * 8, 0, 100);
  const mobilityLevel = clamp(count(HIGH_MOBILITY) * 20, 0, 100);
  const healingShielding = clamp(count(HEAL_SHIELD) * 24, 0, 100);
  const burstThreat = clamp(count(BURST) * 24, 0, 100);
  const magicThreat = clamp(count(MAGIC) * 20, 0, 100);
  const physicalThreat = clamp((enemies.length - count(MAGIC)) * 18, 0, 100);
  const scalingLevel = clamp(count(SCALERS) * 22 + enemies.filter((p: any) => ['BOTTOM', 'MIDDLE'].includes(p.teamPosition)).length * 4, 0, 100);
  const squishies = enemies.length - tanks - bruisers;
  const compType = [
    tanks + bruisers >= 3 ? 'frontline-heavy' : 'low-frontline',
    squishies >= 3 ? 'squishy-heavy' : 'durable',
    ccLevel >= 55 ? 'high-cc' : 'low-cc',
    healingShielding >= 40 ? 'sustain/shielding' : 'low-sustain',
    burstThreat >= 50 ? 'burst-threat' : 'lower-burst',
    scalingLevel >= 50 ? 'scaling' : 'early-mid-game',
  ];

  return {
    tanks,
    bruisers,
    squishies,
    ccLevel: round(ccLevel, 0),
    mobilityLevel: round(mobilityLevel, 0),
    healingShielding: round(healingShielding, 0),
    burstThreat: round(burstThreat, 0),
    magicThreat: round(magicThreat, 0),
    physicalThreat: round(physicalThreat, 0),
    scalingLevel: round(scalingLevel, 0),
    compType,
  };
}

export function laneOpponent(match: any, participant: any): any | null {
  const role = participant?.teamPosition || participant?.individualPosition;
  return match?.info?.participants?.find((p: any) => p.teamId !== participant?.teamId && (p.teamPosition || p.individualPosition) === role) || null;
}

function patchOf(match: any): string {
  const version = String(match?.info?.gameVersion || '');
  const parts = version.split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version || 'unknown';
}

function similarity(current: {
  champion: string;
  role: string;
  laneOpponent?: string;
  enemyComp: EnemyCompositionProfile;
  patch?: string;
  rankBracket?: string;
}, ref: SimilarMatchReference): number {
  let score = 0;
  score += ref.champion === current.champion ? 0.25 : 0;
  score += ref.role === current.role ? 0.17 : 0;
  score += ref.laneOpponent && ref.laneOpponent === current.laneOpponent ? 0.16 : 0;
  const compGap =
    Math.abs(ref.enemyComp.tanks - current.enemyComp.tanks) / 5
    + Math.abs(ref.enemyComp.bruisers - current.enemyComp.bruisers) / 5
    + Math.abs(ref.enemyComp.squishies - current.enemyComp.squishies) / 5
    + Math.abs(ref.enemyComp.ccLevel - current.enemyComp.ccLevel) / 100
    + Math.abs(ref.enemyComp.mobilityLevel - current.enemyComp.mobilityLevel) / 100
    + Math.abs(ref.enemyComp.healingShielding - current.enemyComp.healingShielding) / 100
    + Math.abs(ref.enemyComp.burstThreat - current.enemyComp.burstThreat) / 100
    + Math.abs(ref.enemyComp.scalingLevel - current.enemyComp.scalingLevel) / 100;
  score += clamp(0.28 * (1 - compGap / 8), 0, 0.28);
  score += ref.patch && current.patch && ref.patch === current.patch ? 0.08 : 0.03;
  score += ref.rankBracket === current.rankBracket ? 0.06 : 0.03;
  return round(clamp(score, 0, 1), 3);
}

export function referenceFromMatch(match: any, puuid: string, catalog: ItemCatalog = {}, rankBracket = 'Diamond+'): SimilarMatchReference | null {
  const ctx = buildTimelineContext(match, null, puuid);
  const p = ctx.target;
  if (!p?.championName) return null;
  const opponent = laneOpponent(match, p);
  const timeline = completedBuild(p, extractItemPurchaseTimeline(ctx, p.participantId, catalog), catalog);
  return {
    matchId: match?.metadata?.matchId || 'unknown',
    platform: match?.info?.platformId,
    patch: patchOf(match),
    rankBracket,
    champion: p.championName,
    role: p.teamPosition || p.individualPosition || 'UNKNOWN',
    laneOpponent: opponent?.championName,
    enemyComp: analyzeEnemyComposition(match, p.teamId),
    similarityScore: 0,
    win: !!p.win,
    items: timeline,
    finalItemIds: finalItemIds(p),
    source: 'riot_high_elo',
  };
}

export function rankBracketFromEntry(entry: any): string {
  const tier = String(entry?.tier || '').toUpperCase();
  if (['CHALLENGER', 'GRANDMASTER', 'MASTER'].includes(tier)) return tier;
  if (tier === 'DIAMOND') return 'DIAMOND';
  return 'Diamond+';
}

export function topSimilarReferences(current: {
  champion: string;
  role: string;
  laneOpponent?: string;
  enemyComp: EnemyCompositionProfile;
  patch?: string;
  rankBracket?: string;
}, refs: SimilarMatchReference[], limit = 12): SimilarMatchReference[] {
  return refs
    .map(ref => ({ ...ref, similarityScore: similarity(current, ref) }))
    .filter(ref => ref.champion === current.champion && ref.role === current.role && ref.similarityScore >= MIN_SIMILARITY_SCORE)
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, limit);
}

function aggregateItems(refs: SimilarMatchReference[], catalog: ItemCatalog): {
  coreItems: BuildAggregateItem[];
  situationalItems: BuildAggregateItem[];
  optimalIds: number[];
} {
  const total = Math.max(1, refs.length);
  const stats = new Map<number, { games: number; wins: number; orderTotal: number; orderCount: number }>();
  for (const ref of refs) {
    const seen = new Set<number>();
    ref.items.forEach((item, index) => {
      if (!isRelevantItem(item.itemId, catalog) || seen.has(item.itemId)) return;
      seen.add(item.itemId);
      const row = stats.get(item.itemId) || { games: 0, wins: 0, orderTotal: 0, orderCount: 0 };
      row.games += 1;
      row.wins += ref.win ? 1 : 0;
      row.orderTotal += index + 1;
      row.orderCount += 1;
      stats.set(item.itemId, row);
    });
  }

  const rows: BuildAggregateItem[] = [...stats.entries()].map(([itemId, row]) => ({
    itemId,
    name: itemName(itemId, catalog),
    iconUrl: itemIcon(itemId, catalog),
    pickRate: round(row.games / total, 3),
    winRate: round(row.wins / Math.max(1, row.games), 3),
    averageOrder: round(row.orderTotal / Math.max(1, row.orderCount), 1),
    games: row.games,
    tags: itemTags(itemId, catalog),
  })).sort((a, b) => (b.pickRate - a.pickRate) || (b.winRate - a.winRate));

  const coreItems = rows.filter(row => row.pickRate >= 0.34 || row.games >= Math.max(2, Math.ceil(total * 0.3))).slice(0, 5);
  const situationalItems = rows.filter(row => !coreItems.some(core => core.itemId === row.itemId)).slice(0, 8);
  const optimalIds = coreItems
    .sort((a, b) => a.averageOrder - b.averageOrder)
    .map(row => row.itemId);
  return { coreItems, situationalItems, optimalIds };
}

function fallbackCoreIds(champion: string, enemyComp: EnemyCompositionProfile): number[] {
  const base = champion === 'Talon' ? [...TALON_DEFAULT] : [...AD_ASSASSIN_DEFAULT];
  if (enemyComp.tanks + enemyComp.bruisers >= 3 && !base.includes(ITEM.blackCleaver)) base.splice(3, 0, ITEM.blackCleaver);
  if (enemyComp.healingShielding >= 40 && !base.includes(ITEM.mortalReminder)) base.splice(4, 0, ITEM.mortalReminder);
  if (enemyComp.ccLevel >= 55 && !base.includes(ITEM.edgeOfNight)) base.splice(2, 0, ITEM.edgeOfNight);
  return [...new Set(base)].slice(0, 6);
}

function situationalIds(enemyComp: EnemyCompositionProfile): number[] {
  const ids = [];
  if (enemyComp.tanks + enemyComp.bruisers >= 2) ids.push(ITEM.serylda, ITEM.blackCleaver);
  if (enemyComp.healingShielding >= 40) ids.push(ITEM.mortalReminder, ITEM.executioners);
  if (enemyComp.ccLevel >= 55 || enemyComp.burstThreat >= 55) ids.push(ITEM.edgeOfNight, ITEM.guardianAngel);
  if (enemyComp.magicThreat >= 55) ids.push(ITEM.maw, ITEM.mercs);
  if (enemyComp.physicalThreat >= 70) ids.push(ITEM.deathsDance, ITEM.platedSteelcaps);
  if (enemyComp.squishies >= 3) ids.push(ITEM.opportunity, ITEM.youmuu, ITEM.axiomArc);
  return [...new Set(ids)];
}

function buildAggregateFromFallback(ids: number[], refs: SimilarMatchReference[], catalog: ItemCatalog): BuildAggregateItem[] {
  return ids.map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    iconUrl: itemIcon(itemId, catalog),
    pickRate: 0,
    winRate: 0,
    averageOrder: index + 1,
    games: 0,
    tags: itemTags(itemId, catalog),
  }));
}

function buildEntries(ids: number[], catalog: ItemCatalog): ItemBuildEntry[] {
  return ids.map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    iconUrl: itemIcon(itemId, catalog),
    slot: index,
    tags: itemTags(itemId, catalog),
    status: 'unknown',
  }));
}

function championBaselinePreset(champion: string, catalog: ItemCatalog): {
  core: ItemBuildEntry[];
  situational: ItemBuildEntry[];
  boots: ItemBuildEntry[];
  finalBuild: ItemBuildEntry[];
} | null {
  const preset = CHAMPION_BASELINE_REFERENCE[champion];
  if (!preset) return null;
  const core = buildEntries(preset.core, catalog);
  const situational = buildEntries(preset.situational, catalog);
  const boots = buildEntries(preset.boots || [], catalog);
  const finalBuild = buildEntries([...new Set(preset.core)].slice(0, 6), catalog);
  return { core, situational, boots, finalBuild };
}

function itemOrder(items: ItemBuildEntry[], itemId: number): number {
  const index = items.findIndex(item => item.itemId === itemId);
  return index < 0 ? Number.POSITIVE_INFINITY : index + 1;
}

type ChampionProfile = {
  role: 'top' | 'jungle' | 'mid' | 'adc' | 'support';
  primaryDamageType: 'AD' | 'AP' | 'mixed' | 'true';
  scalingType: 'AD' | 'AP' | 'attackSpeed' | 'tank' | 'enchanter' | 'lethality' | 'crit' | 'onHit' | 'bruiser';
  validItemClasses: string[];
  forbiddenItemClasses: string[];
};

const CHAMPION_GUARDRAILS: Record<string, Partial<ChampionProfile>> = {
  Talon: { primaryDamageType: 'AD', scalingType: 'lethality', validItemClasses: ['lethality', 'ad_bruiser', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'crit', 'enchanter', 'support_income'] },
  Zed: { primaryDamageType: 'AD', scalingType: 'lethality', validItemClasses: ['lethality', 'ad_bruiser', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'enchanter', 'support_income'] },
  Qiyana: { primaryDamageType: 'AD', scalingType: 'lethality', validItemClasses: ['lethality', 'ad_bruiser', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'crit'] },
  KhaZix: { primaryDamageType: 'AD', scalingType: 'lethality', validItemClasses: ['lethality', 'ad_bruiser', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'crit'] },
  Ahri: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'ad_bruiser', 'armor_pen'] },
  Syndra: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'ad_bruiser', 'armor_pen'] },
  Orianna: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Viktor: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Jinx: { primaryDamageType: 'AD', scalingType: 'crit', validItemClasses: ['crit', 'attack_speed', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'lethality', 'enchanter'] },
  Caitlyn: { primaryDamageType: 'AD', scalingType: 'crit', validItemClasses: ['crit', 'attack_speed', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'enchanter'] },
  Ashe: { primaryDamageType: 'AD', scalingType: 'attackSpeed', validItemClasses: ['attack_speed', 'crit', 'armor_pen', 'defensive'], forbiddenItemClasses: ['ap_burst', 'magic_pen', 'enchanter'] },
  Yuumi: { primaryDamageType: 'AP', scalingType: 'enchanter', validItemClasses: ['enchanter', 'ap_burst', 'support_income', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'ad_bruiser'] },
  Lulu: { primaryDamageType: 'AP', scalingType: 'enchanter', validItemClasses: ['enchanter', 'support_income', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Soraka: { primaryDamageType: 'AP', scalingType: 'enchanter', validItemClasses: ['enchanter', 'support_income', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Mordekaiser: { primaryDamageType: 'AP', scalingType: 'bruiser', validItemClasses: ['ap_burst', 'defensive', 'magic_pen'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Gwen: { primaryDamageType: 'AP', scalingType: 'bruiser', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Diana: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Brand: { primaryDamageType: 'AP', scalingType: 'AP', validItemClasses: ['ap_burst', 'magic_pen', 'support_income'], forbiddenItemClasses: ['lethality', 'crit', 'armor_pen'] },
  Kaisa: { primaryDamageType: 'mixed', scalingType: 'onHit', validItemClasses: ['on_hit', 'crit', 'attack_speed', 'ap_burst', 'magic_pen', 'armor_pen', 'defensive'], forbiddenItemClasses: ['enchanter', 'support_income'] },
  Kayle: { primaryDamageType: 'mixed', scalingType: 'onHit', validItemClasses: ['on_hit', 'attack_speed', 'ap_burst', 'magic_pen', 'defensive'], forbiddenItemClasses: ['support_income'] },
};

function normalizeRole(role: string | undefined): ChampionProfile['role'] {
  const normalized = String(role || '').toUpperCase();
  if (normalized === 'TOP') return 'top';
  if (normalized === 'JUNGLE') return 'jungle';
  if (normalized === 'MIDDLE' || normalized === 'MID') return 'mid';
  if (normalized === 'BOTTOM' || normalized === 'ADC') return 'adc';
  return 'support';
}

function championProfile(champion: string, role: string): ChampionProfile {
  const normalizedRole = normalizeRole(role);
  const defaults: ChampionProfile = normalizedRole === 'support'
    ? {
      role: normalizedRole,
      primaryDamageType: 'AP',
      scalingType: 'enchanter',
      validItemClasses: ['enchanter', 'support_income', 'defensive'],
      forbiddenItemClasses: ['lethality', 'crit'],
    }
    : {
      role: normalizedRole,
      primaryDamageType: MAGIC.has(champion) ? 'AP' : 'AD',
      scalingType: MAGIC.has(champion) ? 'AP' : 'bruiser',
      validItemClasses: MAGIC.has(champion)
        ? ['ap_burst', 'magic_pen', 'defensive']
        : ['ad_bruiser', 'lethality', 'armor_pen', 'crit', 'attack_speed', 'defensive'],
      forbiddenItemClasses: MAGIC.has(champion) ? ['lethality', 'crit', 'armor_pen'] : ['enchanter', 'support_income'],
    };
  const specific = CHAMPION_GUARDRAILS[champion];
  return {
    ...defaults,
    ...specific,
    validItemClasses: specific?.validItemClasses || defaults.validItemClasses,
    forbiddenItemClasses: specific?.forbiddenItemClasses || defaults.forbiddenItemClasses,
  };
}

function itemClass(item: ItemBuildEntry, catalog: ItemCatalog): string {
  const tags = new Set((item.tags || itemTags(item.itemId, catalog)).map(tag => String(tag)));
  const name = String(item.name || itemName(item.itemId, catalog));
  const lower = name.toLowerCase();
  if (lower.includes('world atlas') || lower.includes('bloodsong') || lower.includes('runic compass') || lower.includes('celestial opposition') || lower.includes('solstice sleigh') || lower.includes('dream maker') || lower.includes('zaz')) return 'support_income';
  if (lower.includes('scorchclaw') || lower.includes('mosstomper') || lower.includes('gustwalker')) return 'jungle_only';
  if (tags.has('Boots')) return 'boots';
  if (tags.has('CriticalStrike') || lower.includes('infinity edge') || lower.includes('navori')) return 'crit';
  if (tags.has('OnHit') || lower.includes('guinsoo') || lower.includes('nashor')) return 'on_hit';
  if (tags.has('AttackSpeed')) return 'attack_speed';
  if (tags.has('SpellDamage') || lower.includes('liandry') || lower.includes('luden') || lower.includes('blackfire') || lower.includes('rabadon') || lower.includes('shadowflame') || lower.includes('stormsurge')) return 'ap_burst';
  if (lower.includes('void staff') || lower.includes('cryptbloom') || lower.includes('abyssal')) return 'magic_pen';
  if (tags.has('ArmorPenetration') || lower.includes('serylda') || lower.includes('mortal reminder') || lower.includes('black cleaver') || lower.includes('lord dominik')) return 'armor_pen';
  if (lower.includes('youmuu') || lower.includes('opportunity') || lower.includes('axiom') || lower.includes('serpent') || lower.includes('hubris') || lower.includes('umbral') || lower.includes('edge of night')) return 'lethality';
  if (tags.has('Armor') || tags.has('SpellBlock') || tags.has('Health') || lower.includes('guardian angel') || lower.includes('maw') || lower.includes('death')) return 'defensive';
  if (tags.has('Support')) return 'enchanter';
  if (tags.has('Damage')) return 'ad_bruiser';
  return 'unknown';
}

function guardrailReason(args: {
  profile: ChampionProfile;
  item: ItemBuildEntry;
  itemClassName: string;
  enemyComp: EnemyCompositionProfile;
}): string | null {
  const { profile, item, itemClassName, enemyComp } = args;
  if (profile.role !== 'support' && itemClassName === 'support_income') return 'Support income item is invalid outside support role.';
  if (profile.role !== 'jungle' && itemClassName === 'jungle_only') return 'Jungle-only starter item is invalid outside jungle role.';
  if (profile.primaryDamageType === 'AP' && itemClassName === 'lethality') return 'AP champion cannot convert lethality efficiently.';
  if (profile.primaryDamageType === 'AP' && itemClassName === 'armor_pen') return 'AP champion should use magic penetration, not armor penetration.';
  if (profile.primaryDamageType === 'AD' && (itemClassName === 'ap_burst' || itemClassName === 'magic_pen')) return 'AD champion should not buy AP/magic-pen itemization.';
  if (profile.primaryDamageType === 'AD' && enemyComp.tanks + enemyComp.bruisers >= 3 && itemClassName === 'magic_pen') return 'Enemy frontline is tanky; AD champion needs armor penetration, not magic penetration.';
  if (profile.primaryDamageType === 'AP' && enemyComp.tanks + enemyComp.bruisers >= 3 && itemClassName === 'armor_pen') return 'Enemy frontline is tanky; AP champion needs magic penetration.';
  if (profile.forbiddenItemClasses.includes(itemClassName)) return `${item.name} does not match ${profile.scalingType} scaling profile.`;
  if (profile.validItemClasses.length > 0 && !profile.validItemClasses.includes(itemClassName) && !['boots', 'defensive', 'unknown'].includes(itemClassName)) {
    return `${item.name} does not fit champion identity (${profile.primaryDamageType}/${profile.scalingType}).`;
  }
  return null;
}

function compatibilityScore(args: {
  profile: ChampionProfile;
  item: ItemBuildEntry;
  itemClassName: string;
  enemyComp: EnemyCompositionProfile;
  games?: number;
  pickRate?: number;
  winRate?: number;
}): number {
  const { profile, itemClassName, enemyComp, games = 0, pickRate = 0, winRate = 0 } = args;
  let score = 0;
  if (['boots', 'defensive', 'unknown'].includes(itemClassName)) score += 20;
  if (profile.validItemClasses.includes(itemClassName)) score += 35;
  if (profile.forbiddenItemClasses.includes(itemClassName)) score -= 60;
  if (profile.role === 'support' && itemClassName === 'support_income') score += 30;
  if (profile.role !== 'support' && itemClassName === 'support_income') score -= 40;
  if (profile.role === 'jungle' && itemClassName === 'jungle_only') score += 30;
  if (profile.role !== 'jungle' && itemClassName === 'jungle_only') score -= 40;

  if (profile.primaryDamageType === 'AP' && ['ap_burst', 'magic_pen'].includes(itemClassName)) score += 20;
  if (profile.primaryDamageType === 'AD' && ['lethality', 'ad_bruiser', 'armor_pen', 'crit', 'attack_speed'].includes(itemClassName)) score += 20;
  if (profile.primaryDamageType === 'mixed' && ['on_hit', 'attack_speed', 'ap_burst', 'crit', 'armor_pen', 'magic_pen'].includes(itemClassName)) score += 15;

  if (enemyComp.tanks + enemyComp.bruisers >= 3) {
    if (profile.primaryDamageType === 'AD' && itemClassName === 'armor_pen') score += 20;
    if (profile.primaryDamageType === 'AP' && itemClassName === 'magic_pen') score += 20;
  }
  if (enemyComp.squishies >= 3 && itemClassName === 'lethality') score += 12;

  score += Math.min(15, Math.round(games / 2));
  score += Math.round(pickRate * 10);
  score += Math.round(Math.max(0, (winRate - 0.5) * 40));
  return score;
}

function filterBuildEntries(items: ItemBuildEntry[], profile: ChampionProfile, enemyComp: EnemyCompositionProfile, catalog: ItemCatalog) {
  const invalidSuggestionsRemoved: Array<{ item: string; reason: string }> = [];
  const filtered = items.filter(item => {
    const cls = itemClass(item, catalog);
    const reason = guardrailReason({ profile, item, itemClassName: cls, enemyComp });
    const score = compatibilityScore({ profile, item, itemClassName: cls, enemyComp });
    if (!reason && (cls === 'boots' || score >= 25)) return true;
    if (!reason && score < 25) {
      invalidSuggestionsRemoved.push({ item: item.name, reason: `Low compatibility score (${score}) for ${profile.primaryDamageType}/${profile.scalingType} profile.` });
      return false;
    }
    invalidSuggestionsRemoved.push({ item: item.name, reason });
    return false;
  });
  return { filtered, invalidSuggestionsRemoved };
}

function filterAggregateItems(items: BuildAggregateItem[], profile: ChampionProfile, enemyComp: EnemyCompositionProfile, catalog: ItemCatalog) {
  const invalidSuggestionsRemoved: Array<{ item: string; reason: string }> = [];
  const filtered = items.filter(item => {
    const probe: ItemBuildEntry = { itemId: item.itemId, name: item.name, tags: item.tags, iconUrl: item.iconUrl };
    const cls = itemClass(probe, catalog);
    const reason = guardrailReason({ profile, item: probe, itemClassName: cls, enemyComp });
    const score = compatibilityScore({
      profile,
      item: probe,
      itemClassName: cls,
      enemyComp,
      games: item.games,
      pickRate: item.pickRate,
      winRate: item.winRate,
    });
    if (!reason && (cls === 'boots' || score >= 30)) return true;
    if (!reason && score < 30) {
      invalidSuggestionsRemoved.push({ item: item.name, reason: `Low compatibility score (${score}) for current champion/role context.` });
      return false;
    }
    invalidSuggestionsRemoved.push({ item: item.name, reason });
    return false;
  });
  return { filtered, invalidSuggestionsRemoved };
}

function dedupeInvalidSuggestions(rows: Array<{ item: string; reason: string }>): Array<{ item: string; reason: string }> {
  const seen = new Set<string>();
  const deduped: Array<{ item: string; reason: string }> = [];
  for (const row of rows) {
    const key = `${row.item}:${row.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  return deduped;
}

function dedupeRecommendations(recommendations: BuildRecommendation[]): BuildRecommendation[] {
  const seen = new Set<string>();
  const deduped: BuildRecommendation[] = [];
  for (const rec of recommendations) {
    const key = `${rec.type}:${rec.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(rec);
  }
  return deduped;
}

function dedupeItems<T extends { itemId: number }>(items: T[]): T[] {
  const seen = new Set<number>();
  return items.filter(item => {
    if (seen.has(item.itemId)) return false;
    seen.add(item.itemId);
    return true;
  });
}

function majorPurchaseTimeline(
  purchases: ItemBuildEntry[],
  playerBuild: ItemBuildEntry[],
  optimalBuild: ItemBuildEntry[],
  catalog: ItemCatalog
): ItemBuildEntry[] {
  const meaningfulIds = new Set([...playerBuild, ...optimalBuild].map(item => item.itemId));
  const rows = purchases
    .filter(item => meaningfulIds.has(item.itemId) || isMajorItem(item, catalog))
    .filter(item => !isLowSignalComponent(item.itemId, item.name, catalog))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  return dedupeItems(rows);
}

function evaluateBuild(args: {
  playerBuild: ItemBuildEntry[];
  purchaseTimeline: ItemBuildEntry[];
  coreItems: BuildAggregateItem[];
  situationalItems: BuildAggregateItem[];
  enemyComp: EnemyCompositionProfile;
  catalog: ItemCatalog;
  champion: string;
  role: string;
  highEloReliable: boolean;
}): { buildScore: number; mistakes: BuildMistake[]; recommendations: BuildRecommendation[] } {
  const { playerBuild, purchaseTimeline, coreItems, situationalItems, enemyComp, catalog, champion, role, highEloReliable } = args;
  const playerIds = new Set(playerBuild.map(item => item.itemId));
  const mistakes: BuildMistake[] = [];
  const recommendations: BuildRecommendation[] = [];
  let score = 86;

  for (const [index, core] of coreItems.slice(0, 3).entries()) {
    if (!playerIds.has(core.itemId)) {
      score -= 13;
      mistakes.push({
        type: 'missing_core',
        item: core.name,
        message: `Missing high-value core item: ${core.name}.`,
        impact: index === 0 || (highEloReliable && core.pickRate >= 0.65) ? 'high' : 'medium',
      });
      recommendations.push({
        type: 'core',
        message: `Add ${core.name} to the core build.`,
        reasoning: highEloReliable && core.games > 0
          ? `In similar high-elo samples this item appears in ${Math.round(core.pickRate * 100)}% of builds with ${Math.round(core.winRate * 100)}% win rate. It matches the champion's main spike pattern.`
          : `${core.name} is part of ${champion} ${role}'s champion-baseline spike because it supports the champion's damage profile, wave tempo, and first roam window. Low data confidence: no fake pick rate is shown.`,
        impact: index === 0 || (highEloReliable && core.pickRate >= 0.65) ? 'high' : 'medium',
        tags: [highEloReliable && core.games > 0 ? 'High-elo data' : 'Champion baseline'],
      });
    }
  }

  const firstCore = coreItems[0];
  const firstCoreOrder = firstCore ? itemOrder(playerBuild, firstCore.itemId) : Number.POSITIVE_INFINITY;
  if (firstCore && Number.isFinite(firstCoreOrder) && firstCoreOrder > 2) {
    score -= 10;
    const minute = purchaseTimeline.find(item => item.itemId === firstCore.itemId)?.minute;
    mistakes.push({
      type: 'delayed_power_spike',
      item: firstCore.name,
      minute,
      message: `${firstCore.name} was delayed compared with the recommended first two-item spike.`,
      impact: 'high',
    });
    recommendations.push({
      type: 'order',
      message: `Move ${firstCore.name} earlier in the build order.`,
      reasoning: `The first core item drives ${champion}'s level 9-13 kill-pressure window. Delaying it weakens wave clear, roams, and skirmish conversion.`,
      impact: 'high',
      tags: ['Mistake'],
    });
  }

  const hasArmorPen = [ITEM.serylda, ITEM.blackCleaver, ITEM.mortalReminder].some(id => playerIds.has(id));
  if (enemyComp.tanks + enemyComp.bruisers >= 3 && !hasArmorPen) {
    score -= 14;
    mistakes.push({
      type: 'wrong_situational',
      item: 'armor penetration',
      message: 'Enemy frontline was durable, but the build lacked enough armor penetration.',
      impact: 'high',
    });
    recommendations.push({
      type: 'situational',
      message: `Prioritize ${itemName(ITEM.serylda, catalog)} or ${itemName(ITEM.blackCleaver, catalog)} before extra flat lethality.`,
      reasoning: `Enemy team has ${enemyComp.tanks + enemyComp.bruisers} tanks/bruisers, so armor penetration gives more reliable damage than stacking only lethality.`,
      impact: 'high',
      tags: ['Situational adjustment'],
    });
  }

  if (enemyComp.healingShielding >= 40 && ![ITEM.mortalReminder, ITEM.executioners].some(id => playerIds.has(id))) {
    score -= 8;
    recommendations.push({
      type: 'situational',
      message: `Add anti-heal when the sustain champions are hard to burst.`,
      reasoning: `Enemy composition has strong healing/shielding signals. Anti-heal is not always mandatory for Talon, but it becomes valuable if your team lacks Grievous Wounds.`,
      impact: 'medium',
      tags: ['Situational adjustment'],
    });
  }

  if (enemyComp.ccLevel >= 55 && !playerIds.has(ITEM.edgeOfNight)) {
    score -= 10;
    recommendations.push({
      type: 'situational',
      message: `Build ${itemName(ITEM.edgeOfNight, catalog)} against this CC profile.`,
      reasoning: `High-CC enemy comps punish direct assassin entries. A spell shield increases the chance that your first combo actually lands.`,
      impact: 'high',
      tags: ['Situational adjustment'],
    });
  }

  if (enemyComp.squishies >= 3 && ![ITEM.opportunity, ITEM.youmuu].some(id => playerIds.has(id))) {
    score -= 8;
    recommendations.push({
      type: 'core',
      message: `Use a lethality spike such as ${itemName(ITEM.opportunity, catalog)} or ${itemName(ITEM.youmuu, catalog)} earlier.`,
      reasoning: `Enemy team is squishy-heavy, so early lethality and movement speed increase pick pressure before defensive items come online.`,
      impact: 'medium',
      tags: ['Composition heuristic'],
    });
  }

  const situationalNames = situationalItems.slice(0, 3).map(item => item.name).join(', ');
  if (situationalNames) {
    recommendations.push({
      type: 'situational',
      message: `Best situational pool for this game: ${situationalNames}.`,
      reasoning: highEloReliable
        ? `These items scored highest after combining similar-match frequency with this enemy composition profile.`
        : `These are champion-compatible situational answers to the enemy comp; stats are hidden because sample confidence is low.`,
      impact: 'medium',
      tags: ['Situational adjustment'],
    });
  }

  return {
    buildScore: Math.round(clamp(score, 0, 100)),
    mistakes,
    recommendations: dedupeRecommendations(recommendations).slice(0, 6),
  };
}

function buildPromptInput(args: {
  participant: any;
  opponent: any;
  enemyComp: EnemyCompositionProfile;
  playerBuild: ItemBuildEntry[];
  coreItems: BuildAggregateItem[];
  situationalItems: BuildAggregateItem[];
  mistakes: BuildMistake[];
  refs: SimilarMatchReference[];
  confidence: number;
  dataSource: 'high-elo data' | 'fallback heuristic';
  patch?: string;
  rank?: string;
}): Record<string, any> {
  return {
    champion: args.participant?.championName,
    role: args.participant?.teamPosition || args.participant?.individualPosition,
    rank: args.rank || 'unknown',
    patch: args.patch,
    matchup: args.opponent?.championName,
    enemyTeamComp: args.enemyComp,
    playerBuild: args.playerBuild.map(item => ({ item: item.name, minute: item.minute })),
    highEloAggregatedBuildData: {
      sampleSize: args.refs.length,
      confidence: args.confidence,
      dataSource: args.dataSource,
      warning: args.dataSource === 'fallback heuristic' ? 'Low data confidence - use champion baseline logic and do not cite pick rates or win rates.' : undefined,
      topSimilarMatches: args.refs.slice(0, 5).map(ref => ({
        matchId: ref.matchId,
        similarityScore: ref.similarityScore,
        laneOpponent: ref.laneOpponent,
        win: ref.win,
        build: ref.items.map(item => item.name),
      })),
      coreItems: args.coreItems,
      situationalItems: args.situationalItems.slice(0, 5),
    },
    detectedMistakes: args.mistakes,
    instruction: 'You are a high-elo League coach. Champion identity overrides stats. Never cite pick rates when dataSource is fallback heuristic. Never recommend items that contradict champion role, damage profile, scaling, or valid item classes.',
  };
}

export function analyzeItemBuild(args: {
  match: any;
  timeline: any | null;
  targetPuuid: string;
  itemCatalog?: ItemCatalog;
  highEloReferences?: SimilarMatchReference[];
  rank?: string;
}): ItemBuildReview {
  const ctx = buildTimelineContext(args.match, args.timeline, args.targetPuuid);
  const participant = ctx.target;
  const catalog = args.itemCatalog || {};
  const opponent = laneOpponent(args.match, participant);
  const enemyComp = analyzeEnemyComposition(args.match, participant.teamId);
  const patch = patchOf(args.match);
  const role = participant?.teamPosition || participant?.individualPosition || 'UNKNOWN';
  const profile = championProfile(participant?.championName || 'Unknown', role);
  const currentMatch = {
    champion: participant?.championName || 'Unknown',
    role,
    laneOpponent: opponent?.championName,
    enemyComp,
    patch,
    rankBracket: args.rank || 'unknown',
  };
  const similarRefs = topSimilarReferences(currentMatch, args.highEloReferences || [], 12);
  const averageSimilarity = similarRefs.length
    ? similarRefs.reduce((sum, ref) => sum + (ref.similarityScore || 0), 0) / similarRefs.length
    : 0;
  const confidence = round(clamp((similarRefs.length / 12) * 0.7 + averageSimilarity * 0.3, 0, 0.95), 2);
  const highEloReliable = similarRefs.length >= MIN_HIGH_ELO_MATCHES && confidence >= MIN_HIGH_ELO_CONFIDENCE;
  const dataSource: 'high-elo data' | 'fallback heuristic' = highEloReliable ? 'high-elo data' : 'fallback heuristic';
  const sourceRefs = highEloReliable ? similarRefs : [];
  const baselinePreset = championBaselinePreset(currentMatch.champion, catalog);
  const aggregation = aggregateItems(sourceRefs, catalog);
  const fallbackIds = baselinePreset?.core.map(item => item.itemId) || fallbackCoreIds(currentMatch.champion, enemyComp);
  let coreItems = aggregation.coreItems.length >= 2
    ? aggregation.coreItems
    : buildAggregateFromFallback(fallbackIds, sourceRefs, catalog);
  let situationalItems = aggregation.situationalItems.length > 0
    ? aggregation.situationalItems
    : buildAggregateFromFallback(situationalIds(enemyComp), sourceRefs, catalog);
  let optimalIds = aggregation.optimalIds.length >= 3 ? aggregation.optimalIds : coreItems.map(item => item.itemId);
  const purchaseTimeline = extractItemPurchaseTimeline(ctx, participant.participantId, catalog);
  const playerBuild = completedBuild(participant, purchaseTimeline, catalog);
  let optimalBuild = buildEntries(optimalIds.slice(0, 6), catalog);
  const coreGuardrail = filterAggregateItems(coreItems, profile, enemyComp, catalog);
  const situationalGuardrail = filterAggregateItems(situationalItems, profile, enemyComp, catalog);
  const optimalGuardrail = filterBuildEntries(optimalBuild, profile, enemyComp, catalog);
  let invalidSuggestionsRemoved = [
    ...coreGuardrail.invalidSuggestionsRemoved,
    ...situationalGuardrail.invalidSuggestionsRemoved,
    ...optimalGuardrail.invalidSuggestionsRemoved,
  ];
  coreItems = coreGuardrail.filtered;
  situationalItems = situationalGuardrail.filtered;
  optimalBuild = optimalGuardrail.filtered.length > 0 ? optimalGuardrail.filtered : buildEntries(fallbackIds.slice(0, 6), catalog);
  if ((!highEloReliable || coreItems.length < 3 || optimalBuild.length < 4) && baselinePreset) {
    const baselineCoreGuardrail = filterBuildEntries(baselinePreset.core, profile, enemyComp, catalog);
    const baselineSituationalGuardrail = filterBuildEntries(baselinePreset.situational, profile, enemyComp, catalog);
    const baselineFinalGuardrail = filterBuildEntries(baselinePreset.finalBuild, profile, enemyComp, catalog);
    if (baselineCoreGuardrail.filtered.length >= 3) {
      coreItems = baselineCoreGuardrail.filtered.map((item, idx) => ({
        itemId: item.itemId,
        name: item.name,
        iconUrl: item.iconUrl,
        pickRate: 0,
        winRate: 0,
        averageOrder: idx + 1,
        games: 0,
        tags: item.tags || [],
      }));
    }
    if (baselineSituationalGuardrail.filtered.length > 0) {
      situationalItems = baselineSituationalGuardrail.filtered.map((item, idx) => ({
        itemId: item.itemId,
        name: item.name,
        iconUrl: item.iconUrl,
        pickRate: 0,
        winRate: 0,
        averageOrder: idx + 3,
        games: 0,
        tags: item.tags || [],
      }));
    }
    if (baselineFinalGuardrail.filtered.length >= 4) {
      optimalBuild = baselineFinalGuardrail.filtered.slice(0, 6);
    }
    invalidSuggestionsRemoved.push(
      ...baselineCoreGuardrail.invalidSuggestionsRemoved,
      ...baselineSituationalGuardrail.invalidSuggestionsRemoved,
      ...baselineFinalGuardrail.invalidSuggestionsRemoved
    );
  }
  invalidSuggestionsRemoved = dedupeInvalidSuggestions(invalidSuggestionsRemoved);
  optimalIds = optimalBuild.map(item => item.itemId);
  const evaluation = evaluateBuild({
    playerBuild,
    purchaseTimeline,
    coreItems,
    situationalItems,
    enemyComp,
    catalog,
    champion: currentMatch.champion,
    role,
    highEloReliable,
  });
  const source = highEloReliable ? 'riot_high_elo' : 'local_fallback';
  const notes = [];
  if (!highEloReliable) notes.push('Low data confidence - using champion baseline logic. Pick rates, win rates, and high-elo labels are hidden.');
  if (similarRefs.length > 0 && !highEloReliable) notes.push(`${similarRefs.length} similar games found, below confidence threshold for statistical claims.`);
  if (baselinePreset && !highEloReliable) notes.push('Using internal champion baseline reference due to limited reliable high-elo sample.');
  if (invalidSuggestionsRemoved.length > 0) notes.push(`Guardrails removed ${invalidSuggestionsRemoved.length} incompatible item suggestions.`);
  const antiHealSuggestion = profile.primaryDamageType === 'AP'
    ? 'Use AP anti-heal (Oblivion Orb path) when healing becomes fight-deciding.'
    : profile.primaryDamageType === 'AD'
      ? 'Use AD anti-heal (Executioner path) when healing becomes fight-deciding.'
      : 'Pick anti-heal based on your active damage profile in this match.';
  const baselineBoots = baselinePreset
    ? filterBuildEntries(baselinePreset.boots, profile, enemyComp, catalog).filtered.slice(0, 1)
    : [];
  const recommendedBoots = dedupeItems([
    ...optimalBuild.filter(item => isBootItem(item.itemId, item.name, catalog)),
    ...baselineBoots,
  ]).slice(0, 1);
  const recommendedBuild = {
    core: optimalBuild.slice(0, 3),
    boots: recommendedBoots,
    situational: situationalItems.slice(0, 3).map(item => ({ itemId: item.itemId, name: item.name, iconUrl: item.iconUrl, tags: item.tags })),
    finalBuildExample: optimalBuild.slice(0, 6),
  };
  const currentBuildIssues = evaluation.mistakes.map(m => ({
    item: m.item || 'Build path',
    issue: m.message,
    impact: m.impact,
  }));
  const matchupLogic = opponent?.championName
    ? `Lane opponent is ${opponent.championName}. Build path prioritizes ${profile.primaryDamageType === 'AP' ? 'AP burst windows with magic penetration' : 'AD spikes with armor penetration where needed'}.`
    : 'Lane opponent was unavailable; build path uses role and enemy-comp logic.';
  const coachExplanation = `${profile.primaryDamageType}/${profile.scalingType} profile with ${enemyComp.tanks + enemyComp.bruisers} frontline targets. ${antiHealSuggestion}`;
  const sourceTag = highEloReliable ? 'High-elo data' : 'Champion baseline';
  const corePath = optimalBuild.slice(0, 5);
  const situationalPool = recommendedBuild.situational.filter(item => !corePath.some(core => core.itemId === item.itemId));
  const antiTankItems = dedupeItems([
    ...corePath.filter(item => itemClass(item, catalog) === 'armor_pen' || itemClass(item, catalog) === 'magic_pen'),
    ...situationalPool.filter(item => itemClass(item, catalog) === 'armor_pen' || itemClass(item, catalog) === 'ad_bruiser'),
  ]);
  const antiHealItems = situationalPool.filter(item => item.name.toLowerCase().includes('executioner') || item.name.toLowerCase().includes('mortal') || item.name.toLowerCase().includes('oblivion') || item.name.toLowerCase().includes('morello'));
  const defensiveItems = situationalPool.filter(item => itemClass(item, catalog) === 'defensive');
  const alternativeBuilds = [
    {
      name: 'snowball',
      items: dedupeItems([...corePath.slice(0, 4), ...situationalPool.filter(item => itemClass(item, catalog) === 'lethality').slice(0, 1)]).slice(0, 5),
      reasoning: `Use when ${currentMatch.champion} is ahead and can convert wave tempo into fog pressure and picks.`,
      tags: [sourceTag],
    },
    {
      name: 'behind',
      items: dedupeItems([...corePath.slice(0, 2), ...defensiveItems, ...corePath.slice(2)]).slice(0, 5),
      reasoning: 'Use when enemy burst or pick tools mean surviving the first CC chain is more valuable than one extra damage component.',
      tags: ['Situational adjustment'],
    },
    {
      name: 'anti-tank',
      items: dedupeItems([...corePath.slice(0, 2), ...antiTankItems, ...corePath.slice(2)]).slice(0, 5),
      reasoning: 'Use when frontline durability blocks your normal burst pattern and penetration becomes the highest-value damage conversion.',
      tags: ['Situational adjustment'],
    },
    {
      name: 'anti-heal',
      items: dedupeItems([...corePath.slice(0, 2), ...antiHealItems, ...corePath.slice(2)]).slice(0, 5),
      reasoning: 'Use when healing or shielding is deciding fights and your team does not already have reliable Grievous Wounds.',
      tags: ['Situational adjustment'],
    },
  ].filter(path => path.items.length > 0 && (path.name !== 'anti-heal' || antiHealItems.length > 0));
  const filteredTimeline = majorPurchaseTimeline(purchaseTimeline, playerBuild, optimalBuild, catalog);

  return {
    buildScore: evaluation.buildScore,
    invalidSuggestionsRemoved,
    currentBuildIssues,
    playerBuild,
    optimalBuild,
    coreItems,
    situationalItems,
    recommendedBuild,
    alternativeBuilds,
    mistakes: evaluation.mistakes,
    recommendations: evaluation.recommendations,
    enemyComp,
    matchup: {
      champion: currentMatch.champion,
      role,
      laneOpponent: opponent?.championName,
      patch,
      rankBracket: args.rank,
    },
    reasoning: {
      championIdentity: `${currentMatch.champion} is treated as ${profile.primaryDamageType} ${profile.scalingType} (${profile.role}). Allowed item classes: ${profile.validItemClasses.join(', ')}. Forbidden item classes: ${profile.forbiddenItemClasses.join(', ')}.`,
      enemyCompRead: `Enemy comp has ${enemyComp.tanks} tanks, ${enemyComp.bruisers} bruisers, ${enemyComp.squishies} squishies with CC ${enemyComp.ccLevel}/100.`,
      matchupLogic,
      highEloCoachExplanation: highEloReliable ? coachExplanation : `Low data confidence - using champion baseline logic. ${coachExplanation}`,
    },
    nextGameRule: `Never buy items outside ${profile.primaryDamageType}/${profile.scalingType} classes unless a specific matchup condition justifies it.`,
    highElo: {
      sampleSize: similarRefs.length,
      source,
      topSimilarMatches: similarRefs.slice(0, 5),
      aggregationConfidence: confidence,
      notes,
    },
    issues: currentBuildIssues,
    confidence,
    dataSource,
    explanation: {
      championIdentity: `${currentMatch.champion} is ${profile.primaryDamageType} ${profile.scalingType}; incompatible item classes are hard-blocked before recommendation.`,
      enemyCompLogic: `Enemy comp: ${enemyComp.tanks + enemyComp.bruisers} frontline, ${enemyComp.squishies} squishies, CC ${enemyComp.ccLevel}/100, sustain ${enemyComp.healingShielding}/100.`,
      highEloCoachExplanation: highEloReliable ? coachExplanation : `Low data confidence - using champion baseline logic. ${coachExplanation}`,
    },
    itemPurchaseTimeline: filteredTimeline.map(item => ({
      ...item,
      name: `${item.name}${item.minute != null ? ` (${formatTimestamp((item.timestamp || 0))})` : ''}`,
    })),
    aiPromptInput: buildPromptInput({
      participant,
      opponent,
      enemyComp,
      playerBuild,
      coreItems,
      situationalItems,
      mistakes: evaluation.mistakes,
      refs: similarRefs,
      confidence,
      dataSource,
      patch,
      rank: args.rank,
    }),
  };
}
