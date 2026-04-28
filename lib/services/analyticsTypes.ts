export type TeamId = 100 | 200 | number;

export type ShiftClassification =
  | 'good play'
  | 'mistake'
  | 'neutral trade'
  | 'game-losing mistake'
  | 'game-winning play';

export type DeathClassification =
  | 'acceptable death'
  | 'bad death'
  | 'high-impact death'
  | 'game-losing death';

export type TradeClassification = 'positive' | 'neutral' | 'negative';

export type Role = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY' | string;

export interface AnalyticsInput {
  match: any;
  timeline: any | null;
  targetPuuid: string;
  platform?: string;
  rank?: string;
}

export interface PlayerRef {
  puuid: string;
  participantId: number;
  teamId: TeamId;
  name: string;
  champion: string;
  role: Role;
}

export interface TimelineContext {
  match: any;
  timeline: any | null;
  frames: any[];
  events: any[];
  participants: any[];
  participantById: Record<number, any>;
  participantByPuuid: Record<string, any>;
  target: any;
  targetTeamId: TeamId;
  enemyTeamId: TeamId;
  targetPuuid: string;
  durationMs: number;
  objectiveEvents: any[];
  killEvents: any[];
}

export interface MinuteFeatures {
  minute: number;
  goldDiff: number;
  xpDiff: number;
  killDiff: number;
  towerDiff: number;
  dragonDiff: number;
  baronActiveDiff: number;
  elderActiveDiff: number;
  heraldDiff: number;
  plateDiff: number;
  csDiff: number;
  visionDiff: number;
  shutdownGoldDiff: number;
  objectiveTimerPressure: number;
  durationProgress: number;
}

export interface WinProbabilityPoint {
  minute: number;
  time: string;
  probability: number;
  rawScore: number;
  features: MinuteFeatures;
}

export interface SwingWindow {
  startMinute: number;
  endMinute: number;
  startProbability: number;
  endProbability: number;
  delta: number;
  events: string[];
  classification?: ShiftClassification;
  reason?: string;
}

export interface DeathImpact {
  id: string;
  time: string;
  minute: number;
  timestamp: number;
  victim: PlayerRef;
  killer: PlayerRef | null;
  assistants: PlayerRef[];
  goldBounty: number;
  shutdownValue: number;
  objectiveWithin90s: boolean;
  causedObjectiveLoss: boolean;
  causedTowerLoss: boolean;
  deathContext: 'alone' | 'teamfight' | 'split-pushing' | 'skirmish';
  summonerSpellState: 'unknown_from_timeline';
  ultimateState: 'unknown_from_timeline';
  mapLocation: string;
  waveState: string;
  impactScore: number;
  classification: DeathClassification;
  explanation: string;
  targetInvolved: boolean;
}

export interface ObjectiveTrade {
  id: string;
  time: string;
  timestamp: number;
  primaryObjective: string;
  teamId: TeamId;
  tradedFor: string[];
  score: number;
  classification: TradeClassification;
  explanation: string;
  relatedEvents: string[];
}

export interface LanePhaseAnalysis {
  laneScore: number;
  laneOpponent: PlayerRef | null;
  csPerMin14: number;
  goldDiffAt5: number;
  goldDiffAt10: number;
  goldDiffAt14: number;
  xpDiffAt5: number;
  xpDiffAt10: number;
  xpDiffAt14: number;
  deathsBefore14: number;
  soloKillsBefore14: number;
  jungleGanksReceived: number;
  recallProxyCount: number;
  platesGained: number;
  platesLost: number;
  feedback: string[];
}

export interface VisionQualityAnalysis {
  visionQualityScore: number;
  wardsPlaced: number;
  wardsNearUpcomingObjectives: number;
  controlWardPurchases: number;
  sweeperUsage: number;
  wardsCleared: number;
  deepWards: number;
  defensiveWards: number;
  uselessWards: number;
  visionBeforeDragonBaron: number;
  advice: string[];
}

export interface TeamfightAnalysis {
  id: string;
  startTime: string;
  endTime: string;
  startTimestamp: number;
  endTimestamp: number;
  participants: PlayerRef[];
  location: string;
  objectiveContext: string | null;
  killsFor: number;
  killsAgainst: number;
  deaths: PlayerRef[];
  killParticipation: boolean;
  targetFocus: string;
  outcome: 'won' | 'lost' | 'even';
  playerContributionScore: number;
  explanation: string;
  damageSource: 'final_match_proxy' | 'unavailable';
}

export interface RolePerformanceScore {
  role: Role;
  score: number;
  label: string;
  components: Record<string, number>;
  feedback: string[];
}

export interface GoldEfficiencyAnalysis {
  score: number;
  label: string;
  goldEarned: number;
  damagePer1000Gold: number;
  damageTakenPer1000Gold: number;
  killParticipation: number;
  objectiveParticipation: number;
  itemTimingSummary: string[];
  verdict: string;
}

export interface ItemBuildEntry {
  itemId: number;
  name: string;
  iconUrl?: string;
  minute?: number;
  timestamp?: number;
  slot?: number;
  tags?: string[];
  status?: 'kept' | 'sold' | 'final' | 'unknown';
}

export interface EnemyCompositionProfile {
  tanks: number;
  bruisers: number;
  squishies: number;
  ccLevel: number;
  mobilityLevel: number;
  healingShielding: number;
  burstThreat: number;
  magicThreat: number;
  physicalThreat: number;
  scalingLevel: number;
  compType: string[];
}

export interface SimilarMatchReference {
  matchId: string;
  platform?: string;
  patch?: string;
  rankBracket: string;
  champion: string;
  role: string;
  laneOpponent?: string;
  enemyComp: EnemyCompositionProfile;
  similarityScore: number;
  win: boolean;
  items: ItemBuildEntry[];
  finalItemIds: number[];
  source: 'riot_high_elo' | 'cached_match' | 'local_fallback';
}

export interface BuildAggregateItem {
  itemId: number;
  name: string;
  iconUrl?: string;
  pickRate: number;
  winRate: number;
  averageOrder: number;
  games: number;
  tags: string[];
}

export interface BuildRecommendation {
  type: 'core' | 'situational' | 'order';
  message: string;
  reasoning: string;
  impact: 'low' | 'medium' | 'high';
  tags: string[];
}

export interface BuildMistake {
  type: 'missing_core' | 'wrong_situational' | 'suboptimal_order' | 'delayed_power_spike';
  item?: string;
  minute?: number;
  message: string;
  impact: 'low' | 'medium' | 'high';
}

export interface ItemBuildReview {
  buildScore: number;
  invalidSuggestionsRemoved: Array<{
    item: string;
    reason: string;
  }>;
  currentBuildIssues: Array<{
    item: string;
    issue: string;
    impact: 'low' | 'medium' | 'high';
  }>;
  playerBuild: ItemBuildEntry[];
  optimalBuild: ItemBuildEntry[];
  coreItems: BuildAggregateItem[];
  situationalItems: BuildAggregateItem[];
  recommendedBuild: {
    core: ItemBuildEntry[];
    boots: ItemBuildEntry[];
    situational: ItemBuildEntry[];
    finalBuildExample: ItemBuildEntry[];
  };
  alternativeBuilds: Array<{
    name: string;
    items: ItemBuildEntry[];
    reasoning: string;
    tags: string[];
  }>;
  mistakes: BuildMistake[];
  recommendations: BuildRecommendation[];
  enemyComp: EnemyCompositionProfile;
  matchup: {
    champion: string;
    role: string;
    laneOpponent?: string;
    patch?: string;
    rankBracket?: string;
  };
  reasoning: {
    championIdentity: string;
    enemyCompRead: string;
    matchupLogic: string;
    highEloCoachExplanation: string;
  };
  nextGameRule: string;
  highElo: {
    sampleSize: number;
    source: 'riot_high_elo' | 'cached_match' | 'local_fallback' | 'mixed';
    topSimilarMatches: SimilarMatchReference[];
    aggregationConfidence: number;
    notes: string[];
  };
  itemPurchaseTimeline: ItemBuildEntry[];
  aiPromptInput: Record<string, any>;
}

export interface PrioritizedMistake {
  id: string;
  time: string;
  title: string;
  impactScore: number;
  source: 'death' | 'objective' | 'momentum' | 'teamfight' | 'vision' | 'lane';
  evidence: string;
  practicalFix: string;
}

export interface AiCoachStructuredInput {
  matchOverview: Record<string, any>;
  playerIdentity: Record<string, any>;
  laneMatchup: Record<string, any>;
  finalStats: Record<string, any>;
  timelineSummary: Record<string, any>;
  keyFights: any[];
  keyDeaths: any[];
  objectiveTrades: any[];
  winProbabilitySwings: any[];
  roleBasedScore: any;
  recurringWeaknesses: string[];
}

export interface AiCoachSummary {
  mainDiagnosis: string;
  top3Mistakes: Array<{
    time: string;
    mistake: string;
    whatShouldHaveBeenDone: string;
  }>;
  nextGameFocus: string[];
  championSpecificDrills: string[];
  roleSpecificAdvice: string[];
}

export interface AdvancedMatchAnalysis {
  version: string;
  source: 'riot_match_v5_timeline_rule_engine';
  generatedAt: string;
  player: PlayerRef;
  performanceScore: number;
  playerPerformanceScores: Record<string, RolePerformanceScore>;
  winProbabilityByMinute: WinProbabilityPoint[];
  biggestPositiveSwings: SwingWindow[];
  biggestNegativeSwings: SwingWindow[];
  comebackWindows: SwingWindow[];
  throwWindows: SwingWindow[];
  momentumShifts: SwingWindow[];
  deathReview: {
    allDeaths: DeathImpact[];
    targetDeaths: DeathImpact[];
  };
  lanePhase: LanePhaseAnalysis;
  visionReview: VisionQualityAnalysis;
  objectiveReview: {
    trades: ObjectiveTrade[];
    summary: string;
  };
  teamfightReview: {
    fights: TeamfightAnalysis[];
    summary: string;
  };
  goldEfficiency: GoldEfficiencyAnalysis;
  itemBuildReview?: ItemBuildReview;
  topMistakes: PrioritizedMistake[];
  recurringWeaknesses: string[];
  aiCoachInput: AiCoachStructuredInput;
  aiCoachSummary: AiCoachSummary;
  fallbackNotes: string[];
}
