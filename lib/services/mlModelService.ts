import type {
  DecisionSimulation,
  MinuteFeatures,
  ModelMetadata,
  PrioritizedMistake,
  XaiFeatureContribution,
} from './analyticsTypes';
import { clamp, round, sigmoid } from './timelineProcessor';

export const WIN_PROBABILITY_MODEL_METADATA: ModelMetadata = {
  family: 'interpretable_logistic_baseline',
  trainingStatus: 'rule_based_baseline',
  confidence: 0.62,
  upgradePath: ['logistic regression', 'random forest', 'XGBoost', 'LightGBM', 'neural network'],
  notes: [
    'Uses Riot Match-V5 and timeline-derived features as the source of truth.',
    'Weights are deterministic coach heuristics until trained model artifacts are available.',
  ],
};

export const DECISION_MODEL_METADATA: ModelMetadata = {
  family: 'monte_carlo_counterfactual_baseline',
  trainingStatus: 'rule_based_baseline',
  confidence: 0.58,
  upgradePath: ['behavior cloning', 'fight outcome model', 'Monte Carlo tree search', 'reinforcement learning policy'],
  notes: [
    'Simulates fight/reset/push/roam/objective choices from the extracted game state with deterministic Monte Carlo-style counterfactuals.',
    'Confidence drops when Match-V5 does not expose cooldowns, exact waves, or full vision state.',
  ],
};

export const PLAYER_MODEL_METADATA: ModelMetadata = {
  family: 'bayesian_pattern_profile',
  trainingStatus: 'rule_based_baseline',
  confidence: 0.56,
  upgradePath: ['Bayesian player model', 'sequence mining', 'association rules', 'longitudinal clustering'],
  notes: [
    'Current game patterns are merged into a compact player profile.',
    'Historical persistence can increase confidence as more match analyses are stored.',
  ],
};

export const ITEM_RECOMMENDATION_MODEL_METADATA: ModelMetadata = {
  family: 'validated_knn_build_recommender',
  trainingStatus: 'rule_based_baseline',
  confidence: 0.6,
  upgradePath: ['k-NN collaborative filtering', 'matrix factorization', 'gradient boosted build ranker'],
  notes: [
    'Champion identity guardrails hard-block incompatible items before scoring.',
    'High-elo statistics are hidden unless sample size and similarity confidence pass threshold.',
  ],
};

function featureComponents(features: MinuteFeatures): Array<{
  feature: keyof MinuteFeatures;
  value: number;
  score: number;
  explanation: string;
}> {
  return [
    {
      feature: 'goldDiff',
      value: features.goldDiff,
      score: features.goldDiff / 4500 * 1.12,
      explanation: 'gold lead changes the buy/timing advantage for the next fight',
    },
    {
      feature: 'xpDiff',
      value: features.xpDiff,
      score: features.xpDiff / 5000 * 0.44,
      explanation: 'XP lead affects levels, base stats, and ultimate breakpoints',
    },
    {
      feature: 'killDiff',
      value: features.killDiff,
      score: features.killDiff * 0.065,
      explanation: 'kill lead signals tempo and death timer pressure',
    },
    {
      feature: 'towerDiff',
      value: features.towerDiff,
      score: features.towerDiff * 0.13,
      explanation: 'tower difference changes map access and objective setup',
    },
    {
      feature: 'dragonDiff',
      value: features.dragonDiff,
      score: features.dragonDiff * 0.075,
      explanation: 'dragon stacking increases the value of the next river setup',
    },
    {
      feature: 'baronActiveDiff',
      value: features.baronActiveDiff,
      score: features.baronActiveDiff * 0.20,
      explanation: 'Baron buff changes siege pressure and wave control',
    },
    {
      feature: 'elderActiveDiff',
      value: features.elderActiveDiff,
      score: features.elderActiveDiff * 0.34,
      explanation: 'Elder buff heavily changes fight lethality',
    },
    {
      feature: 'csDiff',
      value: features.csDiff,
      score: features.csDiff / 90 * 0.10,
      explanation: 'CS gap reflects stable income and item timing',
    },
    {
      feature: 'visionDiff',
      value: features.visionDiff,
      score: features.visionDiff / 24 * 0.035,
      explanation: 'vision edge changes who can start fights from fog',
    },
    {
      feature: 'objectiveTimerPressure',
      value: features.objectiveTimerPressure,
      score: features.objectiveTimerPressure * 0.055,
      explanation: 'nearby neutral objectives increase the cost of dying or resetting late',
    },
  ];
}

export function explainWinProbability(features: MinuteFeatures): {
  probability: number;
  xai: XaiFeatureContribution[];
  model: ModelMetadata;
} {
  const gamePhaseMultiplier = 0.68 + features.durationProgress * 0.52;
  const components = featureComponents(features).map(component => ({
    ...component,
    score: component.score * gamePhaseMultiplier,
  }));
  const rawScore = components.reduce((sum, component) => sum + component.score, 0);
  const probability = round(clamp(sigmoid(rawScore) * 100, 1, 99), 1);
  const xai = components
    .map(component => ({
      feature: String(component.feature),
      value: round(component.value, 1),
      contribution: round(component.score * 10, 1),
      direction: component.score > 0.02 ? 'positive' as const : component.score < -0.02 ? 'negative' as const : 'neutral' as const,
      explanation: component.explanation,
    }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, 5);
  return { probability, xai, model: WIN_PROBABILITY_MODEL_METADATA };
}

function normalizeAction(action: string): string {
  const value = action.toLowerCase();
  if (value.includes('reset')) return 'reset';
  if (value.includes('vision') || value.includes('fog') || value.includes('shadow')) return 'take vision';
  if (value.includes('objective') || value.includes('dragon') || value.includes('baron') || value.includes('herald')) return 'take objective';
  if (value.includes('roam') || value.includes('flank') || value.includes('collapse') || value.includes('invad')) return 'roam';
  if (value.includes('push') || value.includes('wave') || value.includes('crash')) return 'push';
  if (value.includes('fight') || value.includes('engage') || value.includes('dive') || value.includes('chase')) return 'fight';
  return action;
}

function actionAdjustment(args: {
  action: string;
  source: PrioritizedMistake['source'];
  gameState: Record<string, any>;
  features?: MinuteFeatures | null;
}): { adjustment: number; reasons: string[]; confidencePenalty: number } {
  const action = normalizeAction(args.action);
  const state = args.gameState;
  const goldDiff = Number(state.goldDiff || args.features?.goldDiff || 0);
  const objectiveSoon = !String(state.objectiveState || '').includes('no major objective');
  const enemyVision = String(state.visionState || '').includes('enemy');
  const sideLane = String(state.positionState || '').includes('top lane') || String(state.positionState || '').includes('bot lane');
  const cooldownUnknown = String(state.cooldownState || '').includes('unavailable');
  const reasons: string[] = [];
  let adjustment = 0;
  let confidencePenalty = cooldownUnknown ? 0.08 : 0;

  if (objectiveSoon) {
    if (action === 'reset' || action === 'take vision' || action === 'take objective') {
      adjustment += 7.5;
      reasons.push('objective is inside the decision window');
    } else if (action === 'fight') {
      adjustment -= args.source === 'death' ? 11 : 7;
      reasons.push('fighting before setup risks losing the objective timer');
    } else if (action === 'push') {
      adjustment -= 3;
      reasons.push('extra wave is lower value than arriving first');
    }
  }

  if (enemyVision) {
    if (action === 'take vision' || action === 'reset') {
      adjustment += 5.5;
      reasons.push('enemy vision tempo needs to be broken before fighting');
    } else if (action === 'fight') {
      adjustment -= 6;
      reasons.push('enemy vision makes the engage readable');
    }
  }

  if (sideLane) {
    if (action === 'roam' || action === 'reset' || action === 'take vision') {
      adjustment += 5;
      reasons.push('leaving side lane after the crash turns pressure into fog threat');
    } else if (action === 'push') {
      adjustment += 1;
      reasons.push('pushing is only good if it ends with disappearing');
    } else if (action === 'fight') {
      adjustment -= 5;
      reasons.push('visible side-lane fighting invites collapse');
    }
  }

  if (goldDiff <= -1500) {
    if (action === 'reset' || action === 'take vision' || action === 'push') {
      adjustment += 3.5;
      reasons.push('behind state rewards stabilization over coin-flips');
    } else if (action === 'fight') {
      adjustment -= 5;
      reasons.push('fighting from deficit lowers expected value');
    }
  } else if (goldDiff >= 1500) {
    if (action === 'take objective' || action === 'take vision' || action === 'push' || action === 'roam') {
      adjustment += 3.5;
      reasons.push('lead should be converted into map control');
    }
    if (action === 'fight' && args.source === 'death') {
      adjustment -= 4;
      reasons.push('dying while ahead donates shutdown and tempo');
    }
  }

  if (!reasons.length) reasons.push('estimated from tempo, objective, and position context');
  return { adjustment, reasons, confidencePenalty };
}

export function simulateDecisionOptions(args: {
  possibleActions: string[];
  playerAction: string;
  bestAction: string;
  winProbabilityBefore: number;
  source: PrioritizedMistake['source'];
  gameState: Record<string, any>;
  features?: MinuteFeatures | null;
}): {
  simulations: DecisionSimulation[];
  chosenActionEstimate: number;
  bestActionEstimate: number;
  model: ModelMetadata;
} {
  const normalized = new Map<string, string>();
  [...args.possibleActions, args.bestAction, args.playerAction].forEach(action => {
    const key = normalizeAction(action);
    if (key) normalized.set(key, action);
  });
  const actions = [...normalized.keys()].slice(0, 7);
  const playerKey = normalizeAction(args.playerAction);
  const playerAdjustment = actionAdjustment({
    action: playerKey,
    source: args.source,
    gameState: args.gameState,
    features: args.features,
  });
  const chosenActionEstimate = round(clamp(args.winProbabilityBefore + playerAdjustment.adjustment, 1, 99), 1);

  const simulations = actions.map(action => {
    const result = actionAdjustment({
      action,
      source: args.source,
      gameState: args.gameState,
      features: args.features,
    });
    const estimated = round(clamp(args.winProbabilityBefore + result.adjustment, 1, 99), 1);
    return {
      action,
      estimatedWinProbability: estimated,
      deltaVsPlayerAction: round(estimated - chosenActionEstimate, 1),
      confidence: round(clamp(DECISION_MODEL_METADATA.confidence - result.confidencePenalty, 0.35, 0.82), 2),
      reasoning: result.reasons.join('; '),
    };
  }).sort((a, b) => b.estimatedWinProbability - a.estimatedWinProbability);

  const bestActionEstimate = simulations[0]?.estimatedWinProbability ?? chosenActionEstimate;
  return {
    simulations,
    chosenActionEstimate,
    bestActionEstimate,
    model: DECISION_MODEL_METADATA,
  };
}
