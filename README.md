# PitchMate

Practise sales calls out loud with an AI buyer, in Hindi, Marathi and English.
Built with Sarvam AI.

**Try it:** https://learn-skill-ai-web.vercel.app (calls need an access code, because they use Sarvam credits)

## The problem

New salespeople learn on real customers, so every mistake costs a lead. Practising with a
colleague is hard to arrange, and written scripts don't teach you to handle a busy, doubtful
person who interrupts.

## How it works

1. **Pick a call.** Choose the situation, the language and the buyer's mood (friendly, busy or tough).
2. **Read the brief.** What you are selling, who you are calling and what counts as success.
3. **Talk.** Speak normally. The buyer answers out loud, raises objections, can be interrupted,
   and hangs up if you push.
4. **Read the report.** A score, what you did right and up to three things to fix, with better lines to say.
5. **Retry from here.** Go back to the moment you got wrong, say it differently and compare.

There are four situations: cold calls to a restaurant owner and a coaching class owner, a solar
follow-up with a housing society, and a customer who wants to cancel. Each buyer has problems they
won't mention unless you ask the right question.

The call screen also has a trust meter that moves with what you say.

For long or unreliable calls: the app moves to a fresh connection before the host's time limit,
a dropped call can be resumed, and hold to talk helps in noisy rooms.

## Built with

- **Sarvam AI:** Saaras v4 (speech to text), Sarvam 105B (buyer and coaching),
  Bulbul v4-flash (voice), Prism (trust meter and scoring)
- **Frontend:** Next.js
- **Backend:** Python, FastAPI
- **Hosting:** Vercel

```
Browser --mic audio over WebSocket--> FastAPI --> Saaras --> Sarvam 105B --> Bulbul
Browser <--------- buyer's voice and transcript ------------------------------+
Browser --transcript over HTTP-----> FastAPI --> Prism (score) --> Sarvam 105B --> coaching report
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
