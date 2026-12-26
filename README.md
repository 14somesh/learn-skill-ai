# Learn Skill AI

Practise sales calls out loud with an AI buyer, in Hindi, Marathi and English.
Built with Sarvam AI.

**Live link:** https://learn-skill-ai-web.vercel.app
*(Work in progress. Live calls are not switched on yet.)*

## Built with
- **Sarvam AI:** Saaras v4, Sarvam 105B, Bulbul v4-flash
- **Frontend:** Next.js
- **Backend:** Python, FastAPI
- **Hosting:** Vercel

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
