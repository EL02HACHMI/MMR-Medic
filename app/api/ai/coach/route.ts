import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { analyzePlayerForCoach } from '@/lib/coach/analyzePlayerForCoach';
import { DR_COACH_SYSTEM_PROMPT, buildCoachUserPrompt } from '@/lib/coach/prompts';
import type { DrCoachReport } from '@/lib/coach/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

function stripFences(text: string): string {
  text = text.trim();
  if (text.startsWith('```')) {
    const firstNewline = text.indexOf('\n');
    text = firstNewline !== -1 ? text.slice(firstNewline + 1) : text.slice(3);
    if (text.endsWith('```')) text = text.slice(0, -3);
  }
  return text.trim();
}

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json({ error: 'ANTHROPIC_API_KEY_MISSING', message: 'Add ANTHROPIC_API_KEY to .env.local' }, 500);
  }

  let body: any = {};
  try { body = await request.json(); } catch { /* empty body */ }

  const { puuid, profile } = body;
  if (!puuid || !profile) {
    return json({ error: 'MISSING_FIELDS', message: 'puuid and profile are required' }, 400);
  }

  const matchStats = Array.isArray(profile.matchStats) ? profile.matchStats : [];
  if (matchStats.length < 3) {
    return json({ error: 'INSUFFICIENT_DATA', message: 'Need at least 3 matches for DR Coach analysis.' }, 422);
  }

  const champPool = Array.isArray(profile.champPool) ? profile.champPool : [];
  const soloEntry = profile.soloEntry ?? null;
  const mmr = profile.mmr ?? null;
  const gameName: string = profile.account?.gameName ?? profile.gameName ?? 'Player';
  const tagLine: string = profile.account?.tagLine ?? profile.tagLine ?? 'NA1';

  // Build the enriched coaching context
  const coachContext = analyzePlayerForCoach(matchStats, champPool, soloEntry, mmr);

  // Build Claude prompt
  const userPrompt = buildCoachUserPrompt(coachContext, gameName, tagLine);

  try {
    const client = new Anthropic({ apiKey });

    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8192,
      system: DR_COACH_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const rawText = (message.content[0] as any)?.text ?? '';
    const cleaned = stripFences(rawText);

    let report: DrCoachReport;
    try {
      report = JSON.parse(cleaned);
    } catch {
      return json({
        error: 'PARSE_FAILED',
        message: 'Claude returned malformed JSON',
        raw: rawText.slice(0, 600),
        coachContext,
      }, 500);
    }

    return json({ report, coachContext, model: 'claude-sonnet-4-6' });

  } catch (err: any) {
    const msg = err?.message ?? String(err);
    if (msg.includes('authentication') || msg.includes('401')) {
      return json({ error: 'ANTHROPIC_KEY_INVALID', message: 'Anthropic API key is invalid. Regenerate at console.anthropic.com' }, 403);
    }
    if (msg.includes('overloaded') || msg.includes('529')) {
      return json({ error: 'ANTHROPIC_OVERLOADED', message: 'Claude is overloaded. Retry in a moment.', retryable: true }, 503);
    }
    return json({ error: 'CLAUDE_FAILED', message: msg }, 500);
  }
}
