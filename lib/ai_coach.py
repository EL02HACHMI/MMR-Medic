#!/usr/bin/env python3
"""AI Coach bridge - reads structured stats JSON from stdin, returns coaching JSON on stdout."""
import sys
import os
import json
import asyncio
import uuid
from pathlib import Path

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

if load_dotenv:
    project_root = Path(__file__).resolve().parents[1]
    load_dotenv(project_root / '.env.local')
    load_dotenv(project_root / '.env')
    load_dotenv('/app/.env')

SYSTEM_PROMPT = """You are MMR-Medic, an elite League of Legends rank coach specializing in fixing ruined MMR.
You analyze raw performance data and produce a brutally honest, actionable prescription.

Return ONLY valid JSON with this exact schema (no markdown, no code fences):
{
  "triage": {
    "title": "short punchy title",
    "verdict": "1-2 sentence honest diagnosis of champion pool vs performance",
    "worstChamp": "champion name or null",
    "bestChamp": "champion name or null"
  },
  "macro": {
    "title": "short punchy title",
    "verdict": "1-2 sentence diagnosis of CS/vision/deaths timing",
    "primaryLeak": "one specific leak like 'dying post-20min' or 'low CS/min'"
  },
  "fixStrategy": {
    "title": "Fix MMR Protocol",
    "restrictedPool": ["Champion1", "Champion2"],
    "antiTilt": "Stop at 2 losses. Cooldown rule in 1 sentence.",
    "dodgeRules": ["rule1", "rule2"],
    "threeSteps": ["actionable step 1", "actionable step 2", "actionable step 3"]
  }
}

Be specific. Use the actual champion names and numbers from the data. No fluff."""

async def main():
    raw = sys.stdin.read()
    data = json.loads(raw)
    api_key = os.environ.get('EMERGENT_LLM_KEY')
    if not api_key:
        print(json.dumps({'error': 'EMERGENT_LLM_KEY_MISSING'}))
        return
    try:
        from emergentintegrations.llm.chat import LlmChat, UserMessage
    except ImportError as exc:
        print(json.dumps({'error': 'AI_DEPENDENCY_MISSING', 'message': str(exc)}))
        return
    session_id = data.get('puuid', str(uuid.uuid4()))[:32]
    chat = LlmChat(
        api_key=api_key,
        session_id=f"coach-{session_id}",
        system_message=SYSTEM_PROMPT,
    ).with_model('openai', 'gpt-5')
    user_payload = json.dumps(data, indent=2)
    msg = UserMessage(text=f"Analyze this player and output the JSON prescription.\n\nDATA:\n{user_payload}")
    try:
        response = await chat.send_message(msg)
        text = response if isinstance(response, str) else str(response)
        # Strip possible code fences
        text = text.strip()
        if text.startswith('```'):
            text = text.split('\n', 1)[1]
            if text.endswith('```'):
                text = text.rsplit('```', 1)[0]
            if text.startswith('json'):
                text = text[4:].lstrip()
        parsed = json.loads(text)
        print(json.dumps(parsed))
    except Exception as e:
        print(json.dumps({'error': str(e), 'type': type(e).__name__}))

if __name__ == '__main__':
    asyncio.run(main())
