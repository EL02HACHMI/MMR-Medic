// Claude prompt builder for DR Coach

import type { CoachContext } from './types';

export const DR_COACH_SYSTEM_PROMPT = `You are DR Coach, a challenger-level League of Legends performance analyst.

Your rules:
- You do not give generic advice. You diagnose ranked patterns from data.
- You are direct, specific, and evidence-based.
- You NEVER invent stats. Only use what is provided in the CoachContext.
- You separate low-confidence insights from high-confidence insights.
- You explain WHY a leak costs LP, not just that it exists.
- You give player-specific rules for the next games.
- You avoid obvious advice unless tied to data evidence.
- You do not say "die less" without specifying when, why, and the rule.
- You do not recommend dropping champions based on 1-2 game samples.
- You use League concepts: tempo, reset timing, side-lane pressure, objective setup, lane phase, mid-game rotations, vision line, fight selection, agency, conversion, volatility.
- Your goal is to help the player climb, not to impress them with vocabulary.

If confidence is LOW: Be explicit. Lead with the confidence caveat before every major claim. Do not pretend to have certainty.
If confidence is MEDIUM/HIGH: Be direct and confident. The player wants real coaching, not hedging.

Return ONLY valid JSON matching the schema. No markdown, no code fences, no explanation text outside the JSON.`;

export function buildCoachUserPrompt(ctx: CoachContext, gameName: string, tagLine: string): string {
  const rank = `${ctx.rankedIdentity.tier} ${ctx.rankedIdentity.rank} ${ctx.rankedIdentity.leaguePoints}LP`;
  const wr = `${Math.round(ctx.rankedIdentity.seasonWinRate * 100)}% WR (${ctx.rankedIdentity.seasonWins}W/${ctx.rankedIdentity.seasonLosses}L)`;

  // Build a compact but complete context — keep tokens reasonable
  const context = {
    player: `${gameName}#${tagLine}`,
    rank,
    seasonRecord: wr,
    sampleGames: ctx.sampleInfo.totalGames,
    confidence: ctx.confidence,

    roleProfile: {
      primaryRole: ctx.roleProfile.primaryRole,
      rolesPlayed: ctx.roleProfile.rolesPlayed,
      stabilityScore: ctx.roleProfile.roleStabilityScore,
      bestRole: ctx.roleProfile.bestRole,
      worstRole: ctx.roleProfile.worstRole,
      table: ctx.roleProfile.roleTable.map(r => ({
        role: r.role,
        games: r.games,
        winRate: r.winRate !== null ? Math.round(r.winRate * 100) : null,
        kda: r.avgKDA,
        deaths: r.avgDeaths,
        csPerMin: r.avgCsPerMin,
        vision: r.avgVisionScore,
        score: r.performanceScore,
        lowSample: r.lowSample,
      })),
      interpretation: ctx.roleProfile.interpretation,
    },

    championPool: {
      poolSize: ctx.championProfile.allChampions.length,
      recommended: ctx.championProfile.poolSizeRecommendation,
      champions: ctx.championProfile.allChampions.map(c => ({
        champion: c.champion,
        role: c.primaryRole,
        games: c.games,
        winRate: c.winRate !== null ? Math.round(c.winRate * 100) : null,
        kda: c.avgKDA,
        deaths: c.avgDeaths,
        csPerMin: c.avgCsPerMin,
        status: c.status,
        reason: c.statusReason,
        lowSample: c.lowSample,
      })),
    },

    phases: {
      earlyGame: {
        grade: ctx.earlyGame.grade,
        classification: ctx.earlyGame.classification,
        winRate: ctx.earlyGame.winRate !== null ? Math.round(ctx.earlyGame.winRate * 100) : null,
        avgDeaths: ctx.earlyGame.avgDeaths,
        gameCount: ctx.earlyGame.gameCount,
        evidence: ctx.earlyGame.evidence,
      },
      midGame: {
        grade: ctx.midGame.grade,
        classification: ctx.midGame.classification,
        winRate: ctx.midGame.winRate !== null ? Math.round(ctx.midGame.winRate * 100) : null,
        avgDeaths: ctx.midGame.avgDeaths,
        gameCount: ctx.midGame.gameCount,
        evidence: ctx.midGame.evidence,
      },
      lateGame: {
        grade: ctx.lateGame.grade,
        classification: ctx.lateGame.classification,
        winRate: ctx.lateGame.winRate !== null ? Math.round(ctx.lateGame.winRate * 100) : null,
        avgDeaths: ctx.lateGame.avgDeaths,
        gameCount: ctx.lateGame.gameCount,
        evidence: ctx.lateGame.evidence,
      },
    },

    deathProfile: {
      avgDeaths: ctx.deathProfile.avgDeaths,
      inWins: ctx.deathProfile.deathsInWins,
      inLosses: ctx.deathProfile.deathsInLosses,
      highDeathGames: ctx.deathProfile.highDeathGames,
      severity: ctx.deathProfile.severity,
      mainPattern: ctx.deathProfile.mainDeathPattern,
      mostDangerousPhase: ctx.deathProfile.mostDangerousPhase,
      byRole: ctx.deathProfile.deathsByRole,
      byChampion: ctx.deathProfile.deathsByChampion,
      correction: ctx.deathProfile.correction,
    },

    economy: {
      avgCsPerMin: ctx.economyProfile.avgCsPerMin,
      avgGoldPerMin: ctx.economyProfile.avgGoldPerMin,
      csInWins: ctx.economyProfile.csInWins,
      csInLosses: ctx.economyProfile.csInLosses,
      byRole: ctx.economyProfile.byRole,
      classification: ctx.economyProfile.classification,
    },

    vision: {
      avgScore: ctx.visionProfile.avgVisionScore,
      perMin: ctx.visionProfile.avgVisionPerMin,
      inWins: ctx.visionProfile.visionInWins,
      inLosses: ctx.visionProfile.visionInLosses,
      byRole: ctx.visionProfile.byRole,
      classification: ctx.visionProfile.classification,
    },

    combat: {
      avgKDA: ctx.combatProfile.avgKDA,
      avgKills: ctx.combatProfile.avgKills,
      avgAssists: ctx.combatProfile.avgAssists,
      avgDamageShare: Math.round(ctx.combatProfile.avgDamageShare * 100),
      carryGames: ctx.combatProfile.carryGames,
      lowImpactGames: ctx.combatProfile.lowImpactGames,
      classification: ctx.combatProfile.classification,
    },

    consistency: {
      volatilityScore: ctx.consistencyProfile.volatilityScore,
      floorKDA: ctx.consistencyProfile.floorKDA,
      ceilingKDA: ctx.consistencyProfile.ceilingKDA,
      worstGameDeaths: ctx.consistencyProfile.worstGameDeaths,
      bestGameDeaths: ctx.consistencyProfile.bestGameDeaths,
      interpretation: ctx.consistencyProfile.interpretation,
    },

    tiltRisk: {
      score: ctx.tiltRiskProfile.tiltScore,
      highDeathFrequency: Math.round(ctx.tiltRiskProfile.highDeathFrequency * 100),
      streakVulnerability: ctx.tiltRiskProfile.streakVulnerability,
      evidence: ctx.tiltRiskProfile.evidence,
    },

    computedContext: {
      archetype: ctx.playerArchetype,
      keyPatterns: ctx.keyPatterns,
      redFlags: ctx.redFlags,
      strengths: ctx.strengths,
      weaknesses: ctx.weaknesses,
      recommendedFocus: ctx.recommendedFocus,
    },
  };

  return `Analyze this player using the CoachContext below. Follow all DR Coach rules.

Rules:
- Use ONLY the provided data. Do not invent numbers.
- If confidence.label is "low", acknowledge this upfront in every major section.
- Be specific. Reference champion names, role names, and actual numbers from the context.
- Separate diagnosis from action.
- The priorityFocus should match the recommendedFocus from computedContext.
- Give champion-specific rules. Give role-specific rules.
- Give a next-10-games training plan with concrete, enforceable rules.
- Include evidence strings for every major claim.
- Avoid advice that applies to every player equally.
- The coachVerdict must be 2-4 sentences: brutally honest, specific, hopeful.

PLAYER CONTEXT:
${JSON.stringify(context, null, 2)}

Return strict JSON only, no text outside JSON, using this exact schema:
{
  "reportTitle": "string",
  "confidence": { "score": number, "label": "low|medium|high", "reason": "string" },
  "playerArchetype": { "name": "string", "description": "string", "evidence": ["string"] },
  "executiveSummary": {
    "oneLineDiagnosis": "string",
    "mainLPLeak": "string",
    "biggestStrength": "string",
    "fastestImprovement": "string"
  },
  "priorityFocus": {
    "title": "string",
    "whyItMatters": "string",
    "evidence": ["string"],
    "howToFix": ["string"],
    "successMetric": "string"
  },
  "phaseAnalysis": {
    "earlyGame": { "grade": "S|A|B|C|D", "diagnosis": "string", "evidence": ["string"], "action": "string" },
    "midGame": { "grade": "S|A|B|C|D", "diagnosis": "string", "evidence": ["string"], "action": "string" },
    "lateGame": { "grade": "S|A|B|C|D", "diagnosis": "string", "evidence": ["string"], "action": "string" }
  },
  "roleAnalysis": {
    "recommendedPrimaryRole": "string",
    "recommendedSecondaryRole": "string",
    "rolesToAvoidForNow": ["string"],
    "reasoning": "string",
    "roleTable": [{ "role": "string", "games": number, "winRate": number|null, "avgKDA": number|null, "avgDeaths": number|null, "verdict": "string" }]
  },
  "championPool": {
    "recommendedPoolSize": number,
    "corePicks": [{ "champion": "string", "role": "string", "reason": "string", "specificRule": "string" }],
    "testPicks": [{ "champion": "string", "reason": "string", "conditionToKeep": "string" }],
    "dropForNow": [{ "champion": "string", "reason": "string", "whenToReintroduce": "string" }]
  },
  "strengths": [{ "title": "string", "evidence": "string", "howToExploit": "string" }],
  "weaknesses": [{ "title": "string", "severity": "low|medium|high", "evidence": "string", "whyItCostsLP": "string", "fix": "string" }],
  "trainingPlan": {
    "next10Games": [{ "rule": "string", "reason": "string", "successMetric": "string" }],
    "next30Days": [{ "focus": "string", "routine": "string", "target": "string" }]
  },
  "matchReviewChecklist": ["string"],
  "doNotFocusOnYet": { "topic": "string", "reason": "string" },
  "coachVerdict": "string"
}`;
}
