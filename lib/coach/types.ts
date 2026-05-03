// Coach Intelligence Types — inputs and outputs for the DR Coach analysis layer

// ─── Raw inputs ───────────────────────────────────────────────────────────────

export interface MatchStatInput {
  matchId: string;
  timestamp: number;
  champion: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  csPerMin: number;
  visionScore: number;
  damageShare: number;   // 0-1 fraction of team damage
  damageDealt: number;   // total damage dealt to champions
  goldPerMin: number;    // gold earned per minute
  objDamage: number;
  durationMin: number;
  role: string;          // TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY
  lane: string;
}

export interface ChampPoolInput {
  champion: string;
  games: number;
  wins: number;
  winrate: number;
  avgKda: number;
  avgCsPerMin: number;
}

export interface SoloEntryInput {
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
}

// ─── Primitive slices ─────────────────────────────────────────────────────────

/** Normalized per-minute rates across all games */
export interface NormalizedStats {
  deathsPerMin: number;
  damagePerMin: number;
  goldPerMin: number;
  visionPerMin: number;
  /** damageDealt / goldEarned — how efficiently gold is converted to damage */
  goldToDamageRatio: number;
  goldToDamageClass:
    | 'Excellent'    // > 1.1 (carry roles) — gold → damage efficiently
    | 'Good'         // 0.85-1.1
    | 'Below average'// 0.65-0.85
    | 'Poor'         // < 0.65 — gold not converting to damage
    | 'Support-expected'; // support role, low ratio is expected
}

/** Snapshot of aggregate stats for a game subset (e.g. best 25%, short games) */
export interface GameSnapshot {
  count: number;
  avgKDA: number;
  avgDeaths: number;
  avgCsPerMin: number;
  avgVisionScore: number;
  avgDamageShare: number;
  avgGoldToDamage: number;
  winRate: number;
}

/** Best games vs worst games comparison */
export interface BestWorstComparison {
  bestGames: GameSnapshot;   // top 25% by composite score
  worstGames: GameSnapshot;  // bottom 25% by composite score
  kdaGap: number;
  deathsGap: number;
  csGap: number;
  visionGap: number;
  damageGap: number;
  interpretation: string;
}

// ─── Sub-profiles ─────────────────────────────────────────────────────────────

export interface RoleStats {
  role: string;
  games: number;
  wins: number;
  winRate: number | null;
  avgKDA: number;
  avgDeaths: number;
  avgCsPerMin: number;
  avgVisionScore: number;
  avgVisionPerMin: number;
  avgDamageShare: number;
  avgGoldToDamage: number;
  performanceScore: number;
  lowSample: boolean;
}

export interface RoleProfile {
  primaryRole: string;
  bestRole: string;
  worstRole: string;
  roleStabilityScore: number;
  rolesPlayed: number;
  roleTable: RoleStats[];
  interpretation: string;
}

export type ChampionStatus = 'CORE' | 'TEST' | 'LEARN' | 'DROP';

export interface ChampionStats {
  champion: string;
  games: number;
  wins: number;
  winRate: number | null;
  avgKDA: number;
  avgDeaths: number;
  avgCsPerMin: number;
  avgVisionScore: number;
  avgDamageShare: number;
  kdaStdDev: number;      // volatility indicator
  deathsStdDev: number;   // consistency indicator
  isVolatile: boolean;    // true if kdaStdDev > 2
  primaryRole: string;
  performanceScore: number;
  status: ChampionStatus;
  statusReason: string;
  lowSample: boolean;
}

export interface ChampionProfile {
  coreChampions: ChampionStats[];
  testChampions: ChampionStats[];
  learnChampions: ChampionStats[];
  dropChampions: ChampionStats[];
  allChampions: ChampionStats[];
  poolSizeRecommendation: number;
  interpretation: string;
}

export type PhaseClassification =
  | 'Lane Bully'
  | 'Stable Farmer'
  | 'Volatile Fighter'
  | 'Passive Scaler'
  | 'Early Liability'
  | 'Strong Converter'
  | 'Objective-Aware'
  | 'Fight-First Player'
  | 'Overchaser'
  | 'Side-Lane Thrower'
  | 'Reliable Closer'
  | 'High-Risk Carry'
  | 'Late-Game Throw Risk'
  | 'Low Impact Closer'
  | 'Unknown';

export interface PhaseProfile {
  classification: PhaseClassification;
  winRate: number | null;
  avgDeaths: number;
  avgKDA: number;
  avgDamageShare: number;
  avgCsPerMin: number;
  gameCount: number;
  evidence: string[];
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
}

/**
 * A specific phase-level leak, detected with confidence from available proxies.
 * Phase boundaries (approximate, no timeline data):
 *   Early  → games that ended < 20 min (lane-phase decisive)
 *   Mid    → games that ended 20–29 min (mid-game decisive)
 *   Late   → games that ended ≥ 30 min (late-game decisive)
 */
export interface PhaseLeakInfo {
  phase: 'early' | 'mid' | 'late';
  leakType:
    | 'Early Lane Deaths'
    | 'Mid-Game Rotation Deaths'
    | 'Late Shutdown Deaths'
    | 'Repeated Death Clusters'
    | 'Early CS Deficit'
    | 'Late Teamfight Liability'
    | 'Mid Vision Collapse';
  severity: number;    // 0-10
  confidence: number;  // 0-1
  gameCount: number;   // games in this phase bucket
  avgDeaths: number;
  winRate: number | null;
  evidence: string[];
}

export type DeathPattern =
  | 'Early Lane Deaths'
  | 'Mid-Game Rotation Deaths'
  | 'Late Shutdown Deaths'
  | 'Repeated Death Clusters'
  | 'Tilt Chain Deaths'
  | 'Vision-Blind Deaths'
  | 'Overextension'
  | 'Poor Reset Discipline'
  | 'Teamfight Positioning'
  | 'Unknown';

export interface DeathClusterInfo {
  clustered: boolean;
  clusterGames: number;   // games with 7+ deaths
  clusterFraction: number; // 0-1
  maxDeathsInSingleGame: number;
  deathStdDev: number;    // standard deviation of deaths per game
}

export interface DeathProfile {
  avgDeaths: number;
  deathsInWins: number;
  deathsInLosses: number;
  winLossDelta: number;          // deathsInLosses - deathsInWins
  highDeathGames: number;
  mostDangerousPhase: 'early' | 'mid' | 'late' | 'unknown';
  phaseDeaths: {
    early: number;   // avg deaths in games < 20 min
    mid: number;     // avg deaths in games 20-29 min
    late: number;    // avg deaths in games >= 30 min
  };
  mainDeathPattern: DeathPattern;
  clusterInfo: DeathClusterInfo;
  deathsByRole: Record<string, number>;
  deathsByChampion: Record<string, number>;
  severity: 'low' | 'medium' | 'high' | 'critical';
  evidence: string[];
  correction: string;
}

export interface EconomyProfile {
  avgCsPerMin: number;
  avgGoldPerMin: number;
  csInWins: number;
  csInLosses: number;
  goldInWins: number;
  goldInLosses: number;
  goldToDamageRatio: number;     // damageDealt / goldEarned — conversion efficiency
  goldToDamageClass: string;
  byRole: Record<string, { avgCsPerMin: number; target: number; gap: number }>;
  classification:
    | 'Efficient Carry'
    | 'Kill-Reliant'
    | 'Farm-Neglecting Fighter'
    | 'Low-Income Utility'
    | 'Poor Conversion'
    | 'Good Scaling Profile';
  evidence: string[];
}

export interface VisionProfile {
  avgVisionScore: number;
  avgVisionPerMin: number;
  visionInWins: number;
  visionInLosses: number;
  visionWinLossDelta: number;
  /** Control ward behavior proxy: non-support visionPerMin >= 0.85 = likely buying control wards */
  controlWardProxy: 'Active buyer' | 'Inconsistent' | 'Not buying' | 'Support-expected';
  byRole: Record<string, number>;
  byRolePerMin: Record<string, number>;
  classification:
    | 'Vision Neglect'
    | 'Support-Inflated'
    | 'Objective-Blind'
    | 'Good Baseline'
    | 'Strong Map Control'
    | 'Role-Appropriate';
  evidence: string[];
}

export interface CombatProfile {
  avgKDA: number;
  avgKills: number;
  avgAssists: number;
  avgDeaths: number;
  avgDamageShare: number;
  avgObjDamage: number;
  goldToDamageRatio: number;
  carryGames: number;
  lowImpactGames: number;
  kdaInWins: number;
  kdaInLosses: number;
  classification:
    | 'Mechanical Carry'
    | 'Skirmish-Heavy'
    | 'Teamfight Contributor'
    | 'Cleanup Player'
    | 'Low Impact'
    | 'Coinflip Fighter';
  evidence: string[];
}

export interface ConsistencyProfile {
  consistencyScore: number;
  volatilityScore: number;
  floorKDA: number;
  ceilingKDA: number;
  floorCsPerMin: number;
  ceilingCsPerMin: number;
  floorDeaths: number;
  ceilingDeaths: number;
  floorVision: number;
  ceilingVision: number;
  worstGameDeaths: number;
  bestGameDeaths: number;
  interpretation: string;
}

export interface TiltRiskProfile {
  tiltScore: number;
  highDeathFrequency: number;
  deathVariance: number;
  streakVulnerability: boolean;
  maxConsecutiveLosses: number;
  evidence: string[];
}

export type PlayerArchetype =
  | 'Mechanical Coinflip Carry'
  | 'Stable Scaling Farmer'
  | 'Low-Econ Utility Player'
  | 'Vision-Blind Fighter'
  | 'Role-Hopping Generalist'
  | 'Objective-Minded Climber'
  | 'High-Ceiling Low-Floor Player'
  | 'Lane-Focused Snowballer'
  | 'Teamfight-First Player'
  | 'Tilt-Prone Skirmisher';

// ─── Leak Scoring ─────────────────────────────────────────────────────────────

/**
 * A fully scored performance leak.
 * Every leak is scored across 4 axes and combined into a priorityScore.
 *
 * Formula: priorityScore = lpImpact × confidence × (1 + severity/10) × (1 + easeOfImprovement/20)
 */
export interface LeakScore {
  id: string;
  title: string;
  category: 'death' | 'economy' | 'vision' | 'role' | 'champion' | 'consistency' | 'tilt' | 'phase';
  /** How bad is this problem right now? 0-10 */
  severity: number;
  /** How certain are we this is real, given sample size? 0-1 */
  confidence: number;
  /** Estimated LP gained per 10 games if fixed. 0-10 */
  lpImpact: number;
  /** How quickly can this be improved with deliberate practice? 1=very hard, 10=very easy */
  easeOfImprovement: number;
  /** Composite score — use this for ranking */
  priorityScore: number;
  sampleSize: number;
  evidence: string[];
}

// ─── Confidence ───────────────────────────────────────────────────────────────

export interface CoachConfidence {
  score: number;
  label: 'low' | 'medium' | 'high';
  reason: string;
  sampleSize: number;
  limitingFactors: string[];
}

// ─── Main CoachContext ────────────────────────────────────────────────────────

export interface SampleInfo {
  totalGames: number;
  rankedGames: number;
  uniqueChampions: number;
  uniqueRoles: number;
  dateRangeMs: number;
  newestTimestamp: number;
  oldestTimestamp: number;
}

export interface RankedIdentity {
  tier: string;
  rank: string;
  leaguePoints: number;
  seasonWins: number;
  seasonLosses: number;
  seasonWinRate: number;
  mmrHealthScore: number | null;
  mmrLabel: string | null;
}

export interface CoachContext {
  sampleInfo: SampleInfo;
  rankedIdentity: RankedIdentity;
  normalizedStats: NormalizedStats;
  bestWorstComparison: BestWorstComparison;
  roleProfile: RoleProfile;
  championProfile: ChampionProfile;
  earlyGame: PhaseProfile;
  midGame: PhaseProfile;
  lateGame: PhaseProfile;
  phaseLeaks: PhaseLeakInfo[];
  combatProfile: CombatProfile;
  economyProfile: EconomyProfile;
  visionProfile: VisionProfile;
  deathProfile: DeathProfile;
  consistencyProfile: ConsistencyProfile;
  tiltRiskProfile: TiltRiskProfile;
  playerArchetype: PlayerArchetype;
  leakScores: LeakScore[];          // all leaks ranked by priorityScore desc
  primaryLeak: LeakScore | null;    // top-ranked leak
  keyPatterns: string[];
  redFlags: string[];
  strengths: string[];
  weaknesses: string[];
  recommendedFocus: string;
  confidence: CoachConfidence;
}

// ─── Coach Report (Claude output) ────────────────────────────────────────────

export interface DrCoachReport {
  reportTitle: string;
  confidence: {
    score: number;
    label: 'low' | 'medium' | 'high';
    reason: string;
  };
  playerArchetype: {
    name: string;
    description: string;
    evidence: string[];
  };
  executiveSummary: {
    oneLineDiagnosis: string;
    mainLPLeak: string;
    biggestStrength: string;
    fastestImprovement: string;
  };
  priorityFocus: {
    title: string;
    whyItMatters: string;
    evidence: string[];
    howToFix: string[];
    successMetric: string;
  };
  phaseAnalysis: {
    earlyGame: { grade: string; diagnosis: string; evidence: string[]; action: string };
    midGame:   { grade: string; diagnosis: string; evidence: string[]; action: string };
    lateGame:  { grade: string; diagnosis: string; evidence: string[]; action: string };
  };
  roleAnalysis: {
    recommendedPrimaryRole: string;
    recommendedSecondaryRole: string;
    rolesToAvoidForNow: string[];
    reasoning: string;
    roleTable: Array<{
      role: string;
      games: number;
      winRate: number | null;
      avgKDA: number | null;
      avgDeaths: number | null;
      verdict: string;
    }>;
  };
  championPool: {
    recommendedPoolSize: number;
    corePicks:  Array<{ champion: string; role: string; reason: string; specificRule: string }>;
    testPicks:  Array<{ champion: string; reason: string; conditionToKeep: string }>;
    dropForNow: Array<{ champion: string; reason: string; whenToReintroduce: string }>;
  };
  strengths: Array<{ title: string; evidence: string; howToExploit: string }>;
  weaknesses: Array<{
    title: string;
    severity: 'low' | 'medium' | 'high';
    evidence: string;
    whyItCostsLP: string;
    fix: string;
  }>;
  trainingPlan: {
    next10Games: Array<{ rule: string; reason: string; successMetric: string }>;
    next30Days:  Array<{ focus: string; routine: string; target: string }>;
  };
  matchReviewChecklist: string[];
  doNotFocusOnYet: { topic: string; reason: string };
  coachVerdict: string;
}
