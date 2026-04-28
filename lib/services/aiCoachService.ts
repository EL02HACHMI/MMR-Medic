import type {
  AdvancedMatchAnalysis,
  AiCoachStructuredInput,
  AiCoachSummary,
  LanePhaseAnalysis,
  PrioritizedMistake,
  RolePerformanceScore,
  TeamfightAnalysis,
  TimelineContext,
} from './analyticsTypes';
import { participantName, roleLabel } from './timelineProcessor';

export function buildAiCoachInput(args: {
  ctx: TimelineContext;
  lanePhase: LanePhaseAnalysis;
  fights: TeamfightAnalysis[];
  topMistakes: PrioritizedMistake[];
  roleScore: RolePerformanceScore;
  analysis: Partial<AdvancedMatchAnalysis>;
  rank?: string;
}): AiCoachStructuredInput {
  const { ctx, lanePhase, fights, topMistakes, roleScore, analysis, rank } = args;
  const p = ctx.target;
  const opponent = lanePhase.laneOpponent;
  return {
    matchOverview: {
      matchId: ctx.match?.metadata?.matchId,
      durationMinutes: Math.round(ctx.durationMs / 60000),
      result: p.win ? 'win' : 'loss',
      platform: ctx.match?.info?.platformId,
    },
    playerIdentity: {
      name: participantName(p),
      champion: p.championName,
      role: roleLabel(p.teamPosition || p.individualPosition),
      rank: rank || 'unknown',
    },
    laneMatchup: {
      opponent: opponent ? `${opponent.champion} (${opponent.name})` : 'unknown',
      laneScore: lanePhase.laneScore,
      goldDiffAt14: lanePhase.goldDiffAt14,
      xpDiffAt14: lanePhase.xpDiffAt14,
      deathsBefore14: lanePhase.deathsBefore14,
      soloKillsBefore14: lanePhase.soloKillsBefore14,
    },
    finalStats: {
      kda: `${p.kills}/${p.deaths}/${p.assists}`,
      gold: p.goldEarned,
      damage: p.totalDamageDealtToChampions,
      damageTaken: p.totalDamageTaken,
      cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
      visionScore: p.visionScore,
    },
    timelineSummary: {
      biggestPositiveSwings: analysis.biggestPositiveSwings?.slice(0, 3),
      biggestNegativeSwings: analysis.biggestNegativeSwings?.slice(0, 3),
      comebackWindows: analysis.comebackWindows,
      throwWindows: analysis.throwWindows,
    },
    keyFights: fights.slice(0, 4).map(f => ({
      time: f.startTime,
      outcome: f.outcome,
      location: f.location,
      contribution: f.playerContributionScore,
      objectiveContext: f.objectiveContext,
      explanation: f.explanation,
    })),
    keyDeaths: analysis.deathReview?.targetDeaths?.slice(0, 5).map(d => ({
      time: d.time,
      classification: d.classification,
      impactScore: d.impactScore,
      context: d.deathContext,
      objectiveLoss: d.causedObjectiveLoss,
      explanation: d.explanation,
    })) || [],
    objectiveTrades: analysis.objectiveReview?.trades?.slice(0, 5) || [],
    winProbabilitySwings: analysis.momentumShifts?.slice(0, 5) || [],
    roleBasedScore: roleScore,
    recurringWeaknesses: analysis.recurringWeaknesses || [],
  };
}

export function buildAiCoachSummary(input: AiCoachStructuredInput): AiCoachSummary {
  const mistakes = input.recurringWeaknesses.length
    ? input.recurringWeaknesses
    : ['conversion after pressure', 'objective setup discipline', 'death timing'];
  const top3 = (input.keyDeaths.length ? input.keyDeaths : input.winProbabilitySwings).slice(0, 3);
  const champion = input.playerIdentity.champion;
  const role = input.playerIdentity.role;

  return {
    mainDiagnosis: `${champion} ${role} review: your biggest improvement path is ${mistakes.slice(0, 2).join(' and ')}. The score profile says to prioritize fewer high-impact deaths over chasing more fights.`,
    top3Mistakes: top3.map((item: any, index: number) => ({
      time: item.time || `${item.startMinute}-${item.endMinute}m`,
      mistake: item.explanation || item.reason || mistakes[index] || 'low-value decision',
      whatShouldHaveBeenDone: index === 0
        ? 'Slow the play down, check objective timer and enemy positions, then only commit with a clear exit.'
        : index === 1
          ? 'Trade waves or vision first; force the enemy to answer pressure before starting the fight.'
          : 'Review the cooldown/resource state before entering and choose the guaranteed map value.',
    })),
    nextGameFocus: [
      'No avoidable death in the 90 seconds before dragon, Baron, or tower siege.',
      'After pushing side lane, disappear into fog instead of showing for one extra wave.',
      'Convert every won fight into a named reward: tower, dragon, Baron, plates, camps, or deep vision.',
    ],
    championSpecificDrills: [
      `On ${champion}, practice a 3-step review: engage condition, escape route, objective reward.`,
      `Replay only deaths and ask whether ${champion} could have created pressure from fog instead.`,
    ],
    roleSpecificAdvice: [
      `${role}: measure success by pressure converted, not by fight count.`,
      'Ping objective setup 75 seconds early and move with vision before your team starts flipping.',
    ],
  };
}
