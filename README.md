# Learn Skill AI

Practise sales calls out loud with an AI buyer, in Hindi, Marathi and English.
Built with Sarvam AI.

**Live link:** https://learn-skill-ai-web.vercel.app
*(Work in progress. Live calls are not switched on yet.)*

## The problem

New salespeople learn on real customers, so every mistake costs a lead. Practising with a
colleague is hard to arrange, and written scripts don't teach you to handle a busy, doubtful
person who interrupts.

## How it works

1. **Pick a call.** Choose the situation, the language and the buyer's mood (friendly, busy or tough).
2. **Read the brief.** What you are selling, who you are calling and what counts as success.
3. **Talk.** Speak normally. The buyer answers out loud, raises objections, can be interrupted,
   and hangs up if you push.
4. **Read the report.** A score, feedback on Opening, Discovery, Pitch, Objections and Close,
   and the moments to fix with a better line to say.
5. **Retry from here.** Go back to the moment you got wrong, say it differently and compare.

The first situation is a cold call to Rajesh Patil, who owns two restaurants in Pune and is in
the middle of lunch rush. He has problems he won't mention unless you ask the right question.

The call screen also has a trust meter. It works in mock mode; the backend does not send trust
values yet.

For long or unreliable calls: the app moves to a fresh connection before the host's time limit,
a dropped call can be resumed, and hold to talk helps in noisy rooms.

## Built with

- **Sarvam AI:** Saaras v4 (speech to text), Sarvam 105B (buyer and report), Bulbul v4-flash (voice)
- **Frontend:** Next.js
- **Backend:** Python, FastAPI
- **Hosting:** Vercel

```
Browser --mic audio over WebSocket--> FastAPI --> Saaras --> Sarvam 105B --> Bulbul
Browser <--------- buyer's voice and transcript ------------------------------+
Browser --transcript over HTTP-----> FastAPI --> Sarvam 105B --> coaching report
```

## Run it locally

Backend (Windows PowerShell):
```
cd backend
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env
.venv\Scripts\python -m uvicorn main:app --port 8000
```
Add your Sarvam API key in `.env`.

Frontend (second terminal):
```
cd frontend
npm install
npm run dev
```
Open http://localhost:3000

### Without a key or backend

Mock mode fakes the buyer and the report, and uses no credits. The buyer's voice is a beep and
your words are scripted.
```
cd frontend
$env:NEXT_PUBLIC_MOCK="1"; npm run dev
```

## Add a situation

Add a JSON file to `backend/scenarios/`, following `tabletap_cold_call.json`, and restart the backend.
