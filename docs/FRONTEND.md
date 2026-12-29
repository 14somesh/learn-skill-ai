# Frontend brief and checklist

Owner: Somesh (frontend). Teammate: Pravin (backend).
When told "continue": read this file and do the next unchecked task.

## Project

A web app to practise sales calls by voice with an AI buyer (Sarvam AI), in Hindi, Marathi and English.

- **Deadline:** 29 Dec 2026, end of day IST. Features finished by 28 Dec night.
- **Live frontend:** https://learn-skill-ai-web.vercel.app
- **Live backend:** https://learn-skill-ai.vercel.app

## Rules

- Work only inside this repo. Edit only `frontend/`, `docs/FRONTEND.md` and `README.md`. `backend/` belongs to Pravin.
- Never read, print or commit `.env` files or API keys. No Sarvam API calls until Somesh says "go".
- Read the current code and `frontend/AGENTS.md` before writing anything.
- One task at a time. After each: build, say how to check it, `git pull --rebase`, show `git status`, and wait for "yes" before commit and push.
- Ask when something is unclear. Don't add features that aren't listed.

## Shared contract

Don't change without telling Somesh; Pravin has the same one.

### WebSocket `/ws`

Browser sends:

- `{type:"start", scenario, language, difficulty, history?, trust?}`
- binary 16 kHz 16-bit mono PCM
- `{type:"turn", over}` before the audio of a turn; `over` means it began while the buyer was talking or thinking
- `{type:"user_done", heard?}`; `heard` is how many sentences of the buyer's last reply were played, left out when all were
- `{type:"end"}`

Server sends:

- `ready`
- `transcript {final, text}`
- `buyer_text {text, n}` (`n` counts the sentences of one reply from 1)
- `buyer_audio {format, audio}` (audio is base64)
- `state {history: [{role, content}]}`
- `trust {value: 0-100, delta, reason}`
- `hangup`
- `limit` (sent in place of `hangup` when the call reaches its longest length)
- `error {message}`
- `ping` (every 3 s, so the browser can tell a slow reply from a dead connection)

Trust starts at 40. If history is sent, the server sends only `ready` (no opening line).

### `GET /scenarios`

`[{id, title, product, rep_goal, buyer: {name, role, situation}, languages}]`

### `POST /report`

Request: `{scenario, language, difficulty, history, ended_by: "buyer" | "rep"}`

Response:

```
{
  score: 0-100,
  outcome: "demo_booked" | "not_booked" | "hung_up",
  skills: [{id, score: 0-10 | null}],                 // null when there was no chance to show it
  checks: [{id, turn_index | null, quality: "clear" | "weak" | null}],   // null means missed
  strengths: [{text, turn_index}],                    // up to 3
  points: [{skill, mistake, fix, try_saying | null, turn_index | null}],   // up to 3, worst first
  summary
}
```

`demo_booked` means the scenario goal was met. `turn_index` is the position in history.

## Tasks, in order

If time runs short, never drop the live call, trust meter, report or retry.

- [x] 1. Save this brief and a task checklist in `docs/FRONTEND.md`. Keep it updated.
- [x] 2. Mock mode (`NEXT_PUBLIC_MOCK=1`): fake call, scenarios and report following the contract, so everything works without the backend or credits.
- [x] 3. Design system and landing page: distinctive, clean, works on mobile.
- [x] 4. Situation picker (with language and difficulty) and pre-call brief.
- [x] 5. Live call screen: buyer, call status, transcript, timer, trust meter, hang-up, end call.
- [x] 6. Report screen.
- [x] 7. "Retry from here": start again with history cut before that turn and the trust value at that point, then show before and after.
- [x] 8. Reconnect at about 4 minutes, between turns, sending history and trust. Start listening after `ready` when history was sent. Add a push-to-talk backup.
- [x] 9. Error states: mic blocked, backend down, connection lost.
- [x] 10. README and a demo video script.

## Where the code stands (27 Dec 2026)

- `frontend/app/page.tsx`: landing page. `app/practice/page.tsx`: situation picker and pre-call brief. `components/CallScreen.tsx`: live call screen (buyer, status, timer, trust meter, transcript, hang-up). `components/ReportScreen.tsx`: report after the call.
- Design system: tokens and `.display`, `.btn`, `.btn-primary`, `.on-ink` in `app/globals.css` (yellow `sign`, navy `ink`, `go`/`stop` for trust and call actions). Font: Anek Devanagari. Light theme only.
- `frontend/lib/callClient.ts`: mic, speech detection, WebSocket and buyer audio. It handles `ready`, `trust` and `hangup`, and sends `history` and `trust` on retry and on the 4-minute reconnect (`RECONNECT_MS`). Hold to talk is the backup for noisy rooms. A dropped or silent connection (`SILENT_MS`) is replaced automatically and unanswered turns are sent again. Resume call appears only after every try in `RECOVER_MS` fails.
- `frontend/lib/api.ts`: `getScenarios()`, `getReport()`, `BACKEND_WS` and the `MOCK` flag. Screens should use these.
- `frontend/lib/mock.ts`: fake `/ws`, scenarios and report. Buyer audio is a beep, your transcript is scripted. The 6th turn triggers `hangup`.
- `frontend/public/pcm-worklet.js`: 16 kHz PCM capture in roughly 100 ms chunks.
- Run mock mode (PowerShell, in `frontend/`): `$env:NEXT_PUBLIC_MOCK="1"; npm run dev`
- Backend (Pravin): `/scenarios`, `/report` and `history` in `start` exist. `trust` is sent and read too.

## Demo video script (about 2.5 minutes)

**Before recording**

- Sarvam key set on the backend: https://learn-skill-ai.vercel.app/health must show `"key_set": true`.
- One full rehearsal call, then one call that runs past 4 minutes to check the reconnect.
- Record the live app, not mock mode. Use headphones so the mic doesn't pick up the buyer.
- Mood: Busy. Language: Hindi.

| Time | On screen | Say |
|---|---|---|
| 0:00 | Landing page | "New salespeople practise on real customers. Every mistake costs a lead. Learn Skill AI lets you practise the call first, out loud, in Hindi, Marathi or English." |
| 0:15 | Pick the call, then the brief | "I'm calling Rajesh Patil. He owns two restaurants in Pune, it's lunch rush, and my goal is to book a demo." |
| 0:30 | Live call, weak opening (line 1) | Let the buyer answer in full. "He sounds like a real busy owner, and he pushes back." |
| 0:55 | Lines 2 and 3 | "I quoted the price too early, and his trust drops." |
| 1:15 | End call, See your report | "The report gives a score and up to four things to fix, each with a better line." |
| 1:40 | Retry from here on the price moment, say line 4 | "I don't start over. I go back to that moment and try again." |
| 2:05 | Report, Before and after | "Same moment, better question." |
| 2:20 | Language buttons on the picker | "Built on Sarvam: Saaras hears you, Sarvam 105B plays the buyer and coaches you, Bulbul speaks. Learn Skill AI." |

**Lines to say on the call**

1. "हेलो, मैं TableTap से। हमारा सॉफ्टवेयर बहुत अच्छा है।"
2. "इसमें बिलिंग, ऑनलाइन ऑर्डर और स्टॉक सब है।"
3. "सिर्फ़ 1,499 रुपये महीना है, ले लीजिए।"
4. "सर, आपके यहाँ खाने की बर्बादी का हिसाब कैसे रखते हैं?"

The buyer is a live model, so answers differ each take. Show whatever score comes out, and only say
"better" if it did improve.
