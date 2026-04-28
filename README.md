# MMR-Medic

MMR-Medic is a Next.js app that diagnoses a League of Legends player's ranked solo performance from Riot API data, computes a deterministic MMR health score, and can generate an AI coaching prescription.

## Requirements

- Node.js 18+
- npm
- Python 3, only for the AI coach endpoint
- MongoDB connection string
- Riot developer API key

## Setup

```bash
npm install
cp .env.example .env.local
```

Fill `.env.local` with your local credentials:

```bash
RIOT_API_KEY=RGAPI-your-dev-key
EMERGENT_LLM_KEY=your-emergent-llm-key
MONGO_URL=mongodb://localhost:27017
DB_NAME=mmr_medic
```

Install Python dependencies if you use `/api/coach`:

```bash
pip install -r requirements.txt
```

## Scripts

```bash
npm run dev
npm run build
npm run start
```

## API

- `POST /api/analyze` with `{ "gameName": "...", "tagLine": "...", "cluster": "americas|europe|asia|sea" }`
- `POST /api/coach` with `{ "puuid": "..." }`
- `GET /api/profile/:puuid`
- `GET /api/regions`
- `GET /api/health`

