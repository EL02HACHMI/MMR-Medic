// Quick live test for netero#6124 EUW
// Run with: node --import=./tests/mock-mongodb.mjs tests/live-test.mjs

import { readFileSync } from 'fs';
try {
  const raw = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  for (const line of raw.split('\n')) {
    if (line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx < 1) continue;
    const key = line.slice(0, idx).replace(/﻿/g, '').trim();
    const val = line.slice(idx + 1).trim();
    if (key) process.env[key] = val;
  }
} catch {}

// Inline stub for mongodb module so riot-api.js doesn't fail on import
const { register } = await import('node:module');
const { pathToFileURL } = await import('url');

// Patch: monkey-patch the module loader to intercept mongodb.js
// Use createRequire-style stub via custom loader written to tmp
import { writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

const stubDir = path.join(tmpdir(), 'mmr-stubs');
mkdirSync(stubDir, { recursive: true });

// Write a stub that exports a no-op getDb
writeFileSync(path.join(stubDir, 'mongodb-stub.mjs'), `
export async function getDb() { throw new Error('NO_MONGO'); }
export default { getDb };
`);

// We can't easily intercept ESM imports at runtime without a custom loader.
// Instead, use the approach of running the riot API functions via fetch directly.

const RIOT_KEY = process.env.RIOT_API_KEY;
const GAME_NAME = 'netero';
const TAG_LINE = '6124';
const PLATFORM = 'EUW1';

async function riotFetch(url) {
  const res = await fetch(url, { headers: { 'X-Riot-Token': RIOT_KEY } });
  if (!res.ok) throw new Error(`Riot API ${res.status}: ${url}`);
  return res.json();
}

async function run() {
  console.log(`\n=== ${GAME_NAME}#${TAG_LINE} on ${PLATFORM} ===\n`);

  // 1. Get PUUID
  const account = await riotFetch(
    `https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(GAME_NAME)}/${TAG_LINE}`
  );
  const puuid = account.puuid;
  console.log(`PUUID: ${puuid}`);

  // 2. Get rank (v4 entries by puuid — no summoner lookup needed)
  const leagueEntries = await riotFetch(
    `https://euw1.api.riotgames.com/lol/league/v4/entries/by-puuid/${puuid}`
  );
  const solo = leagueEntries.find(e => e.queueType === 'RANKED_SOLO_5x5');
  const rank = solo ? `${solo.tier} ${solo.rank}` : 'UNRANKED';
  console.log(`Rank: ${rank}  (${solo?.leaguePoints ?? 0} LP)`);

  // 3. Get last ranked match
  const matchIds = await riotFetch(
    `https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&start=0&count=1`
  );
  if (!matchIds.length) { console.log('No ranked matches.'); return; }
  const matchId = matchIds[0];
  console.log(`Last match: ${matchId}`);

  // 4. Fetch match + timeline in parallel
  const [match, timeline] = await Promise.all([
    riotFetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${matchId}`),
    riotFetch(`https://europe.api.riotgames.com/lol/match/v5/matches/${matchId}/timeline`),
  ]);

  const p = match.info.participants.find(x => x.puuid === puuid);
  const dur = Math.round(match.info.gameDuration / 60);
  console.log(`\nChampion : ${p.championName}   Role: ${p.teamPosition}`);
  console.log(`KDA      : ${p.kills}/${p.deaths}/${p.assists}   CS: ${p.totalMinionsKilled + p.neutralMinionsKilled}`);
  console.log(`Result   : ${p.win ? 'WIN' : 'LOSS'}   Duration: ${dur}m`);

  // 5. Run the analysis pipeline
  console.log('\n--- Running processMatchAnalysis ---');
  const { processMatchAnalysis } = await import('../lib/services/matchProcessor.js');
  const analysis = processMatchAnalysis({ match, timeline, targetPuuid: puuid, platform: PLATFORM, rank });

  console.log('\n=== ROLE SCORE ===');
  const rs = analysis.roleBasedScore;
  console.log(`  Overall : ${rs?.score ?? 'n/a'}`);
  if (rs?.breakdown) Object.entries(rs.breakdown).forEach(([k,v]) => console.log(`  ${k.padEnd(20)} ${v}`));

  console.log('\n=== TOP MISTAKES ===');
  analysis.topMistakes.slice(0, 3).forEach((m, i) => {
    console.log(`[${i+1}] ${m.time}  ${m.title}  (impact ${m.impactScore}, ${m.source})`);
    if (m.winProbabilityBefore != null) console.log(`     WP: ${m.winProbabilityBefore} → ${m.winProbabilityAfter}`);
  });

  console.log('\n=== AI COACH SUMMARY ===');
  console.log('Diagnosis:\n ', analysis.aiCoachSummary.mainDiagnosis);
  analysis.aiCoachSummary.top3Mistakes.forEach((m, i) => {
    console.log(`\n[${i+1}] ${m.time}`);
    console.log(`  Context: ${m.context}`);
    console.log(`  Issue  : ${m.biggestMistake}`);
    console.log(`  Fix    : ${m.whatToDoInstead}`);
    console.log(`  Apply  : ${m.whenToApplyNextGame}`);
  });
  console.log('\nNext game focus:');
  analysis.aiCoachSummary.nextGameFocus.forEach(f => console.log(' -', f));

  if (analysis.insights) {
    console.log('\n=== INSIGHTS ===');
    console.log(`  Decision accuracy : ${analysis.insights.decisionAccuracy}`);
    console.log(`  Playstyle         : ${analysis.insights.playstyle}`);
    const sr = analysis.insights.skillRating;
    if (sr) console.log(`  Skill rating      : ${sr.label} (${sr.rating})  conf=${sr.confidence}`);
  }

  if (analysis.playerProfile) {
    console.log('\n=== PLAYER PROFILE ===');
    const pp = analysis.playerProfile;
    console.log(`  Playstyle   : ${pp.playstyle}`);
    console.log(`  Aggression  : ${pp.aggressionScore}   Greed: ${pp.greedScore}`);
    console.log(`  Obj Disc    : ${pp.objectiveDisciplineScore}   Vision: ${pp.visionDisciplineScore}`);
    console.log(`  Weaknesses  : ${pp.roleWeaknesses?.join(', ')}`);
  }

  if (analysis.recurringPatterns?.length) {
    console.log('\n=== RECURRING PATTERNS ===');
    analysis.recurringPatterns.forEach(p => {
      console.log(`  [x${p.frequency}] ${p.pattern}  avg_impact=${p.averageImpact}  conf=${p.confidence}`);
    });
  }

  console.log('\n=== DONE ===');
}

run().catch(err => {
  console.error('\nFATAL:', err.message || err);
  console.error(err.stack);
  process.exit(1);
});
