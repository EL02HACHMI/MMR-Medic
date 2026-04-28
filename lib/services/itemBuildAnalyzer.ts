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

type ItemCatalog = Record<number, string | { name?: string; tags?: string[]; gold?: any }>;

const TRINKETS = new Set([3340, 3363, 3364, 3513]);
const CONSUMABLES = new Set([2003, 2010, 2031, 2033, 2055, 2138, 2139, 2140, 2141, 2142]);
const BOOTS = new Set([3006, 3009, 3020, 3047, 3111, 3117, 3158]);
const BOOT_NAMES = new Set([
  'Berserker\'s Greaves',
  'Boots of Swiftness',
  'Sorcerer\'s Shoes',
  'Plated Steelcaps',
  'Mercury\'s Treads',
  'Mobility Boots',
  'Ionian Boots of Lucidity',
]);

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
      minute: Math.floor((e.timestamp || 0) / 60000),
      timestamp: e.timestamp || 0,
      tags: itemTags(e.itemId, catalog),
      status: 'unknown' as const,
    }));
  if (purchases.length > 0) return purchases;

  return finalItemIds(ctx.participantById[participantId]).map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    slot: index,
    tags: itemTags(itemId, catalog),
    status: 'final' as const,
  }));
}

function completedBuild(participant: any, timeline: ItemBuildEntry[], catalog: ItemCatalog): ItemBuildEntry[] {
  const finalSet = new Set(finalItemIds(participant));
  const byId = new Map<number, ItemBuildEntry>();
  for (const item of timeline) {
    if (finalSet.has(item.itemId) || BOOTS.has(item.itemId) || BOOT_NAMES.has(item.name)) {
      if (!byId.has(item.itemId)) byId.set(item.itemId, { ...item, status: finalSet.has(item.itemId) ? 'kept' : item.status });
    }
  }
  for (const [slot, itemId] of finalItemIds(participant).entries()) {
    if (!byId.has(itemId)) {
      byId.set(itemId, {
        itemId,
        name: itemName(itemId, catalog),
        slot,
        tags: itemTags(itemId, catalog),
        status: 'final',
      });
    }
  }
  return [...byId.values()].filter(item => isRelevantItem(item.itemId, catalog));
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
    .filter(ref => ref.champion === current.champion && ref.role === current.role)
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
  const confidence = refs.length > 0 ? 0.45 : 0.2;
  return ids.map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    pickRate: round(Math.max(confidence, 0.72 - index * 0.08), 3),
    winRate: refs.length ? round(0.5 + Math.max(0, 0.08 - index * 0.01), 3) : 0.5,
    averageOrder: index + 1,
    games: refs.length,
    tags: itemTags(itemId, catalog),
  }));
}

function buildEntries(ids: number[], catalog: ItemCatalog): ItemBuildEntry[] {
  return ids.map((itemId, index) => ({
    itemId,
    name: itemName(itemId, catalog),
    slot: index,
    tags: itemTags(itemId, catalog),
    status: 'unknown',
  }));
}

function itemOrder(items: ItemBuildEntry[], itemId: number): number {
  const index = items.findIndex(item => item.itemId === itemId);
  return index < 0 ? Number.POSITIVE_INFINITY : index + 1;
}

function evaluateBuild(args: {
  playerBuild: ItemBuildEntry[];
  purchaseTimeline: ItemBuildEntry[];
  coreItems: BuildAggregateItem[];
  situationalItems: BuildAggregateItem[];
  enemyComp: EnemyCompositionProfile;
  catalog: ItemCatalog;
}): { buildScore: number; mistakes: BuildMistake[]; recommendations: BuildRecommendation[] } {
  const { playerBuild, purchaseTimeline, coreItems, situationalItems, enemyComp, catalog } = args;
  const playerIds = new Set(playerBuild.map(item => item.itemId));
  const mistakes: BuildMistake[] = [];
  const recommendations: BuildRecommendation[] = [];
  let score = 86;

  for (const core of coreItems.slice(0, 3)) {
    if (!playerIds.has(core.itemId)) {
      score -= 13;
      mistakes.push({
        type: 'missing_core',
        item: core.name,
        message: `Missing high-value core item: ${core.name}.`,
        impact: core.pickRate >= 0.65 ? 'high' : 'medium',
      });
      recommendations.push({
        type: 'core',
        message: `Add ${core.name} to the core build.`,
        reasoning: core.games > 0
          ? `In similar high-elo samples this item appears in ${Math.round(core.pickRate * 100)}% of builds with ${Math.round(core.winRate * 100)}% win rate. It matches the champion's main spike pattern.`
          : `The high-elo sample was too small, but this item matches the champion's main spike pattern and this enemy composition profile.`,
        impact: core.pickRate >= 0.65 ? 'high' : 'medium',
        tags: [core.games > 0 ? 'High-elo standard' : 'Composition heuristic'],
      });
    }
  }

  const firstCore = coreItems[0];
  if (firstCore && itemOrder(playerBuild, firstCore.itemId) > 2) {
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
      reasoning: `The first core item drives the level 9-13 kill-pressure window. Delaying it usually weakens roams and skirmish conversion.`,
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
      reasoning: `These items scored highest after combining similar-match frequency with this enemy composition profile.`,
      impact: 'medium',
      tags: ['Situational adjustment'],
    });
  }

  return {
    buildScore: Math.round(clamp(score, 0, 100)),
    mistakes,
    recommendations: recommendations.slice(0, 6),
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
    instruction: 'Do not give generic advice. Tie each recommendation to enemy comp, matchup, timing, and aggregate build signals.',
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
  const currentMatch = {
    champion: participant?.championName || 'Unknown',
    role,
    laneOpponent: opponent?.championName,
    enemyComp,
    patch,
    rankBracket: args.rank || 'unknown',
  };
  const similarRefs = topSimilarReferences(currentMatch, args.highEloReferences || [], 12);
  const aggregation = aggregateItems(similarRefs, catalog);
  const fallbackIds = fallbackCoreIds(currentMatch.champion, enemyComp);
  const coreItems = aggregation.coreItems.length >= 2
    ? aggregation.coreItems
    : buildAggregateFromFallback(fallbackIds, similarRefs, catalog);
  const situationalItems = aggregation.situationalItems.length > 0
    ? aggregation.situationalItems
    : buildAggregateFromFallback(situationalIds(enemyComp), similarRefs, catalog);
  const optimalIds = aggregation.optimalIds.length >= 3 ? aggregation.optimalIds : coreItems.map(item => item.itemId);
  const purchaseTimeline = extractItemPurchaseTimeline(ctx, participant.participantId, catalog);
  const playerBuild = completedBuild(participant, purchaseTimeline, catalog);
  const optimalBuild = buildEntries(optimalIds.slice(0, 6), catalog);
  const evaluation = evaluateBuild({
    playerBuild,
    purchaseTimeline,
    coreItems,
    situationalItems,
    enemyComp,
    catalog,
  });
  const source = similarRefs.length > 0 ? (coreItems.some(item => item.games === 0) ? 'mixed' : 'riot_high_elo') : 'local_fallback';
  const confidence = round(clamp((similarRefs.length / 12) * 0.7 + (aggregation.coreItems.length >= 2 ? 0.3 : 0.1), 0.1, 0.95), 2);
  const notes = [];
  if (similarRefs.length === 0) notes.push('No high-elo sample was available in cache/API budget; using composition-aware item heuristics.');
  if (similarRefs.length > 0 && similarRefs.length < 5) notes.push('Small high-elo sample; recommendations blend aggregate data with matchup heuristics.');

  return {
    buildScore: evaluation.buildScore,
    playerBuild,
    optimalBuild,
    coreItems,
    situationalItems,
    alternativeBuilds: [
      {
        name: 'Snowball pick path',
        items: buildEntries([ITEM.youmuu, ITEM.opportunity, ITEM.profaneHydra, ITEM.edgeOfNight, ITEM.serylda], catalog),
        reasoning: 'Best when enemy carries are squishy and you are ahead enough to move first.',
        tags: [similarRefs.length > 0 ? 'High-elo standard' : 'Composition heuristic'],
      },
      {
        name: 'Frontline answer path',
        items: buildEntries([ITEM.profaneHydra, ITEM.youmuu, ITEM.blackCleaver, ITEM.serylda, ITEM.edgeOfNight], catalog),
        reasoning: 'Better when the enemy has multiple tanks/bruisers and flat lethality falls off.',
        tags: ['Situational adjustment'],
      },
      {
        name: 'Survive burst/CC path',
        items: buildEntries([ITEM.profaneHydra, ITEM.edgeOfNight, ITEM.youmuu, ITEM.serylda, ITEM.guardianAngel], catalog),
        reasoning: 'Use when point-and-click CC or burst prevents your first combo from landing.',
        tags: ['Situational adjustment'],
      },
    ],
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
    highElo: {
      sampleSize: similarRefs.length,
      source,
      topSimilarMatches: similarRefs.slice(0, 5),
      aggregationConfidence: confidence,
      notes,
    },
    itemPurchaseTimeline: purchaseTimeline.map(item => ({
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
      patch,
      rank: args.rank,
    }),
  };
}
