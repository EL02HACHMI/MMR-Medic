import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeItemBuild } from '../lib/services/itemBuildAnalyzer';
import { processMatchAnalysis } from '../lib/services/matchProcessor';

function participant(participantId: number, teamId: number, championName: string, role: string, puuid = `p${participantId}`) {
  const win = teamId === 100;
  return {
    participantId,
    puuid,
    teamId,
    riotIdGameName: participantId === 1 ? 'Tester' : `Player${participantId}`,
    riotIdTagline: 'TST',
    summonerName: `Player${participantId}`,
    championName,
    teamPosition: role,
    individualPosition: role,
    win,
    kills: participantId === 1 ? 8 : win ? 4 : 2,
    deaths: participantId === 1 ? 3 : win ? 4 : 7,
    assists: participantId === 1 ? 6 : 5,
    goldEarned: participantId === 1 ? 13000 : win ? 11500 : 9800,
    totalDamageDealtToChampions: participantId === 1 ? 28000 : win ? 17000 : 14000,
    totalDamageTaken: participantId === 1 ? 22000 : 18000,
    totalMinionsKilled: role === 'UTILITY' ? 25 : 190,
    neutralMinionsKilled: role === 'JUNGLE' ? 120 : 8,
    champExperience: participantId === 1 ? 18000 : win ? 16000 : 14500,
    champLevel: participantId === 1 ? 16 : 15,
    visionScore: participantId === 1 ? 34 : 22,
    damageDealtToObjectives: participantId === 1 ? 9000 : 3000,
    damageDealtToTurrets: participantId === 1 ? 5200 : 1200,
    item0: 6692,
    item1: 3142,
    item2: 3158,
    item3: 3814,
    item4: 6694,
    item5: 0,
    item6: 3364,
  };
}

function frame(minute: number, blueGoldLead: number) {
  const participantFrames: Record<string, any> = {};
  for (let id = 1; id <= 10; id += 1) {
    const blue = id <= 5;
    const baseGold = 500 + minute * 350 + (blue ? blueGoldLead / 5 : 0);
    participantFrames[String(id)] = {
      participantId: id,
      totalGold: Math.round(baseGold),
      currentGold: 300,
      xp: Math.round(300 + minute * 520 + (blue ? 120 : 0)),
      level: Math.min(18, 1 + Math.floor(minute / 2)),
      minionsKilled: minute * (id === 5 || id === 10 ? 1 : 6),
      jungleMinionsKilled: id === 2 || id === 7 ? minute * 4 : 0,
      position: { x: 6000 + id * 250, y: 6000 + id * 180 },
    };
  }
  return { timestamp: minute * 60000, participantFrames, events: [] };
}

const participants = [
  participant(1, 100, 'Talon', 'MIDDLE', 'target-puuid'),
  participant(2, 100, 'Diana', 'JUNGLE'),
  participant(3, 100, 'KSante', 'TOP'),
  participant(4, 100, 'Caitlyn', 'BOTTOM'),
  participant(5, 100, 'Janna', 'UTILITY'),
  participant(6, 200, 'Ahri', 'MIDDLE'),
  participant(7, 200, 'Warwick', 'JUNGLE'),
  participant(8, 200, 'Yone', 'TOP'),
  participant(9, 200, 'Tristana', 'BOTTOM'),
  participant(10, 200, 'Velkoz', 'UTILITY'),
];

const match = {
  metadata: { matchId: 'EUW1_TEST', participants: participants.map(p => p.puuid) },
  info: {
    gameDuration: 1900,
    gameEndTimestamp: 123456789,
    platformId: 'EUW1',
    participants,
  },
};

const timeline = {
  info: {
    frames: [
      frame(0, 0),
      frame(5, 300),
      {
        ...frame(10, 1000),
        events: [
          {
            type: 'CHAMPION_KILL',
            timestamp: 9 * 60000,
            killerId: 1,
            victimId: 6,
            assistingParticipantIds: [],
            bounty: 300,
            shutdownBounty: 0,
            position: { x: 7200, y: 7200 },
          },
          {
            type: 'TURRET_PLATE_DESTROYED',
            timestamp: 10 * 60000,
            teamId: 200,
            position: { x: 7600, y: 7600 },
          },
        ],
      },
      {
        ...frame(15, 1800),
        events: [
          {
            type: 'ITEM_PURCHASED',
            timestamp: 10 * 60000,
            participantId: 1,
            itemId: 3142,
          },
          {
            type: 'ITEM_PURCHASED',
            timestamp: 12 * 60000,
            participantId: 1,
            itemId: 3814,
          },
          {
            type: 'WARD_PLACED',
            timestamp: 13 * 60000,
            creatorId: 1,
            wardType: 'YELLOW_TRINKET',
            position: { x: 9800, y: 4600 },
          },
          {
            type: 'ELITE_MONSTER_KILL',
            timestamp: 14 * 60000,
            killerId: 2,
            monsterType: 'DRAGON',
            monsterSubType: 'FIRE_DRAGON',
            position: { x: 9800, y: 4400 },
          },
        ],
      },
      {
        ...frame(22, -800),
        events: [
          {
            type: 'CHAMPION_KILL',
            timestamp: 21 * 60000,
            killerId: 9,
            victimId: 1,
            assistingParticipantIds: [],
            bounty: 300,
            shutdownBounty: 450,
            position: { x: 10400, y: 4200 },
          },
          {
            type: 'ELITE_MONSTER_KILL',
            timestamp: 22 * 60000,
            killerId: 7,
            monsterType: 'BARON_NASHOR',
            position: { x: 5000, y: 10400 },
          },
        ],
      },
      frame(31, 2400),
    ],
  },
};

test('processMatchAnalysis returns advanced analytics blocks', () => {
  const analysis = processMatchAnalysis({
    match,
    timeline,
    targetPuuid: 'target-puuid',
    platform: 'EUW1',
    rank: 'GOLD I 35LP',
  });

  assert.equal(analysis.source, 'riot_match_v5_timeline_rule_engine');
  assert.ok(analysis.winProbabilityByMinute.length >= 30);
  assert.ok(analysis.performanceScore >= 0 && analysis.performanceScore <= 100);
  assert.ok(analysis.lanePhase.laneScore >= 0 && analysis.lanePhase.laneScore <= 100);
  assert.ok(analysis.visionReview.visionQualityScore >= 0 && analysis.visionReview.visionQualityScore <= 100);
  assert.ok(analysis.deathReview.targetDeaths.length >= 1);
  assert.ok(analysis.objectiveReview.trades.length >= 1);
  assert.ok(analysis.aiCoachInput.matchOverview.matchId === 'EUW1_TEST');
  assert.ok(analysis.insights.decisionAccuracy >= 0 && analysis.insights.decisionAccuracy <= 100);
  assert.ok(analysis.playerProfile.playstyle);
  assert.ok(Array.isArray(analysis.recurringPatterns));
  assert.ok(analysis.encounterSegments.length >= 1);
  assert.ok(analysis.topMistakes[0]?.decisionContext?.simulations?.length >= 1);
  assert.ok(Array.isArray(analysis.topMistakes[0]?.decisionContext?.xai));
  assert.ok(analysis.aiCoachSummary.top3Mistakes[0]?.actionSimulations?.length >= 1);
});

test('top mistakes are capped to three and sorted by impact', () => {
  const analysis = processMatchAnalysis({ match, timeline, targetPuuid: 'target-puuid' });

  assert.ok(analysis.topMistakes.length <= 3);
  for (let i = 1; i < analysis.topMistakes.length; i += 1) {
    assert.ok(analysis.topMistakes[i - 1].impactScore >= analysis.topMistakes[i].impactScore);
  }
});

test('item build analyzer returns structured recommendations', () => {
  const itemCatalog = {
    6698: 'Profane Hydra',
    3142: 'Youmuu\'s Ghostblade',
    6701: 'Opportunity',
    3814: 'Edge of Night',
    6694: 'Serylda\'s Grudge',
    3071: 'Black Cleaver',
    3033: 'Mortal Reminder',
  };
  const review = analyzeItemBuild({
    match,
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog,
    highEloReferences: [],
    rank: 'GOLD I 35LP',
  });

  assert.ok(review.buildScore >= 0 && review.buildScore <= 100);
  assert.ok(review.playerBuild.length > 0);
  assert.ok(review.optimalBuild.length > 0);
  assert.ok(review.coreItems.length > 0);
  assert.ok(review.recommendations.length > 0);
  assert.ok(review.aiPromptInput.enemyTeamComp);
  assert.equal(review.mistakes.some(m => m.type === 'delayed_power_spike' && m.item === 'Profane Hydra'), false);
  assert.equal(review.coreItems.some(item => item.games > 0), false);
  assert.equal(new Set(review.invalidSuggestionsRemoved.map(row => `${row.item}:${row.reason}`)).size, review.invalidSuggestionsRemoved.length);
});

function buildMatchForChampion(championName: string, role = 'MIDDLE') {
  const players = [
    participant(1, 100, championName, role, 'target-puuid'),
    participant(2, 100, 'Diana', 'JUNGLE'),
    participant(3, 100, 'KSante', 'TOP'),
    participant(4, 100, 'Caitlyn', 'BOTTOM'),
    participant(5, 100, 'Janna', 'UTILITY'),
    participant(6, 200, 'Ahri', 'MIDDLE'),
    participant(7, 200, 'Warwick', 'JUNGLE'),
    participant(8, 200, 'Yone', 'TOP'),
    participant(9, 200, 'Tristana', 'BOTTOM'),
    participant(10, 200, 'Velkoz', 'UTILITY'),
  ];
  return {
    metadata: { matchId: `TEST_${championName}_${role}`, participants: players.map(p => p.puuid) },
    info: {
      gameDuration: 1900,
      gameEndTimestamp: 123456789,
      platformId: 'EUW1',
      participants: players,
    },
  };
}

test('guardrail blocks incompatible item classes by champion identity', () => {
  const guardrailCatalog = {
    3142: { name: 'Youmuu\'s Ghostblade', tags: ['Damage'] },
    6694: { name: 'Serylda\'s Grudge', tags: ['ArmorPenetration'] },
    3031: { name: 'Infinity Edge', tags: ['CriticalStrike'] },
    3135: { name: 'Void Staff', tags: ['SpellDamage'] },
    6655: { name: 'Luden\'s Companion', tags: ['SpellDamage'] },
    4005: { name: 'Imperial Mandate', tags: ['SpellDamage', 'Support'] },
  };
  const highEloReferences = [
    {
      matchId: 'x1',
      rankBracket: 'CHALLENGER',
      champion: 'Ahri',
      role: 'MIDDLE',
      enemyComp: { tanks: 1, bruisers: 1, squishies: 3, ccLevel: 60, mobilityLevel: 40, healingShielding: 20, burstThreat: 50, magicThreat: 40, physicalThreat: 60, scalingLevel: 40, compType: [] },
      similarityScore: 0.9,
      win: true,
      items: [{ itemId: 3142, name: 'Youmuu\'s Ghostblade' }, { itemId: 6655, name: 'Luden\'s Companion' }],
      finalItemIds: [3142, 6655],
      source: 'riot_high_elo',
    },
    {
      matchId: 'x2',
      rankBracket: 'CHALLENGER',
      champion: 'Syndra',
      role: 'MIDDLE',
      enemyComp: { tanks: 1, bruisers: 1, squishies: 3, ccLevel: 60, mobilityLevel: 40, healingShielding: 20, burstThreat: 50, magicThreat: 40, physicalThreat: 60, scalingLevel: 40, compType: [] },
      similarityScore: 0.9,
      win: true,
      items: [{ itemId: 3031, name: 'Infinity Edge' }, { itemId: 6655, name: 'Luden\'s Companion' }],
      finalItemIds: [3031, 6655],
      source: 'riot_high_elo',
    },
    {
      matchId: 'x3',
      rankBracket: 'CHALLENGER',
      champion: 'Talon',
      role: 'MIDDLE',
      enemyComp: { tanks: 3, bruisers: 1, squishies: 1, ccLevel: 60, mobilityLevel: 40, healingShielding: 20, burstThreat: 50, magicThreat: 40, physicalThreat: 60, scalingLevel: 40, compType: [] },
      similarityScore: 0.9,
      win: true,
      items: [{ itemId: 3135, name: 'Void Staff' }, { itemId: 6694, name: 'Serylda\'s Grudge' }],
      finalItemIds: [3135, 6694],
      source: 'riot_high_elo',
    },
  ] as any;

  const ahriReview = analyzeItemBuild({
    match: buildMatchForChampion('Ahri', 'MIDDLE'),
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog: guardrailCatalog as any,
    highEloReferences,
  });
  assert.equal(ahriReview.optimalBuild.some(item => item.name.includes('Youmuu')), false);

  const syndraReview = analyzeItemBuild({
    match: buildMatchForChampion('Syndra', 'MIDDLE'),
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog: guardrailCatalog as any,
    highEloReferences,
  });
  assert.equal(syndraReview.optimalBuild.some(item => item.name.includes('Infinity Edge')), false);

  const talonReview = analyzeItemBuild({
    match: buildMatchForChampion('Talon', 'MIDDLE'),
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog: guardrailCatalog as any,
    highEloReferences,
  });
  assert.equal(talonReview.optimalBuild.some(item => item.name.includes('Void Staff')), false);
  assert.ok(talonReview.invalidSuggestionsRemoved.length > 0);
});

test('guardrail blocks class mismatches for zed jinx yuumi mordekaiser brand kaisa', () => {
  const catalog = {
    3135: { name: 'Void Staff', tags: ['SpellDamage'] },
    6655: { name: 'Luden\'s Companion', tags: ['SpellDamage'] },
    3031: { name: 'Infinity Edge', tags: ['CriticalStrike'] },
    6692: { name: 'Eclipse', tags: ['Damage'] },
    4005: { name: 'Imperial Mandate', tags: ['Support', 'SpellDamage'] },
    6672: { name: 'Kraken Slayer', tags: ['AttackSpeed', 'CriticalStrike'] },
  };
  const refs = (champion: string, badItemId: number, badItemName: string) => ([
    {
      matchId: `r_${champion}`,
      rankBracket: 'CHALLENGER',
      champion,
      role: champion === 'Yuumi' || champion === 'Brand' ? 'UTILITY' : 'MIDDLE',
      enemyComp: { tanks: 2, bruisers: 1, squishies: 2, ccLevel: 55, mobilityLevel: 45, healingShielding: 35, burstThreat: 55, magicThreat: 45, physicalThreat: 55, scalingLevel: 45, compType: [] },
      similarityScore: 0.9,
      win: true,
      items: [{ itemId: badItemId, name: badItemName }, { itemId: 6672, name: 'Kraken Slayer' }],
      finalItemIds: [badItemId, 6672],
      source: 'riot_high_elo',
    },
  ]) as any;

  const cases = [
    { champion: 'Zed', role: 'MIDDLE', bad: 'Void Staff', id: 3135 },
    { champion: 'Jinx', role: 'BOTTOM', bad: 'Luden\'s Companion', id: 6655 },
    { champion: 'Yuumi', role: 'UTILITY', bad: 'Eclipse', id: 6692 },
    { champion: 'Mordekaiser', role: 'TOP', bad: 'Eclipse', id: 6692 },
    { champion: 'Brand', role: 'UTILITY', bad: 'Infinity Edge', id: 3031 },
  ];

  for (const c of cases) {
    const review = analyzeItemBuild({
      match: buildMatchForChampion(c.champion, c.role),
      timeline,
      targetPuuid: 'target-puuid',
      itemCatalog: catalog as any,
      highEloReferences: refs(c.champion, c.id, c.bad),
    });
    assert.equal(review.optimalBuild.some(item => item.name === c.bad), false);
    assert.ok(review.invalidSuggestionsRemoved.length >= 1);
  }

  const kaisaReview = analyzeItemBuild({
    match: buildMatchForChampion('Kaisa', 'BOTTOM'),
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog: catalog as any,
    highEloReferences: refs('Kaisa', 6655, 'Luden\'s Companion'),
  });
  assert.ok(kaisaReview.optimalBuild.some(item => ['Luden\'s Companion', 'Kraken Slayer'].includes(item.name)) || kaisaReview.optimalBuild.length > 0);
});

test('champion baseline fallback keeps champion identity when sample is low', () => {
  const itemCatalog = {
    6655: { name: 'Luden\'s Companion', tags: ['SpellDamage'] },
    4645: { name: 'Shadowflame', tags: ['SpellDamage'] },
    3089: { name: 'Rabadon\'s Deathcap', tags: ['SpellDamage'] },
    3135: { name: 'Void Staff', tags: ['SpellDamage'] },
    3020: { name: 'Sorcerer\'s Shoes', tags: ['Boots'] },
    3142: { name: 'Youmuu\'s Ghostblade', tags: ['Damage'] },
  };
  const review = analyzeItemBuild({
    match: buildMatchForChampion('Ahri', 'MIDDLE'),
    timeline,
    targetPuuid: 'target-puuid',
    itemCatalog: itemCatalog as any,
    highEloReferences: [],
  });
  assert.ok(review.optimalBuild.length >= 3);
  assert.equal(review.optimalBuild.some(item => item.name.includes('Youmuu')), false);
  assert.ok(review.highElo.notes.some(note => note.includes('internal champion baseline')));
  assert.equal(review.dataSource, 'fallback heuristic');
  assert.equal(review.coreItems.some(item => item.games > 0), false);
});
