# Learn Skill AI backend

Pravin owns the FastAPI backend. Somesh owns the frontend. The app lets sales reps practise voice calls with an AI buyer powered by Sarvam AI in Hindi (`hi-IN`), Marathi (`mr-IN`) and English (`en-IN`).

- Finish features by the night of 28 December 2026 IST.
- Submit by the end of 29 December 2026 IST.
- The [live backend](https://learn-skill-ai.vercel.app) runs on Vercel with a 300-second connection limit. Keep the server stateless. The browser holds the conversation history and can send it again on reconnect.
- If time runs short, keep the live call, trust scoring and report.

## Task checklist

Work in order, one task at a time. Keep this checklist current. Wait for Pravin's confirmation after each task. When Pravin says **continue**, read this file and do the first unchecked task.

- [x] 1. Read the current backend and save the full brief and checklist in `docs/BACKEND.md`.
- [x] 2. Implement `GET /scenarios`. Support any new scenario JSON file in `backend/scenarios/` without code changes.
- [x] 3. Implement `POST /report` using `sarvam-105b`. Validate the model's JSON against the report contract before returning it.
- [x] 4. Score trust in the background using Sarvam Prism (`client.decisions.create`, model `sarvam-prism`). Never delay the buyer's reply. Low trust can make the buyer hang up.
- [x] 5. Replace batch transcription with Saaras streaming transcription in `codemix` mode.
- [x] 6. Stream the buyer's reply and speak it sentence by sentence using `bulbul:v4-flash`.
- [x] 7. Add timeouts, one retry, clear error messages and tests covering all of the above.

## Working agreement

- Work only in this repository. Edit only `backend/` and `docs/BACKEND.md`. Leave Somesh's `frontend/` untouched.
- Never read, print or commit environment files (`.env`) or API keys. Make no Sarvam API calls until Pravin explicitly says **go**. Use fakes as in `backend/test_call_flow.py`.
- Read the current code first. Before implementing a Sarvam feature, check both [Sarvam documentation](https://docs.sarvam.ai/) and the installed `sarvamai==0.1.52` package. Verify method names and signatures.
- Ask Pravin when anything is unclear. Only implement listed features. Tell Pravin before changing the shared contract below. Somesh has the same contract.
- After each task, update this file, run tests, run `git pull --rebase`, then show `git status`. Keep the remaining work local. Do not commit or push. Confirmation to start the next task does not authorize a push or a live Sarvam call.

## Shared contract

Never send the scenario's `hidden_facts` to the browser. The report drops any text that repeats them.

### WebSocket `/ws`

The browser sends JSON control messages and binary audio frames.

| Browser message | Payload |
| --- | --- |
| `start` | `{type:"start", scenario, language, difficulty, history?, trust?, code?}` |
| Binary audio | 16 kHz, 16-bit, mono PCM |
| `turn` | `{type:"turn", over}` before a turn's audio. `over` means it began while the buyer was talking or thinking. |
| `user_done` | `{type:"user_done", heard?}`. `heard` is how many sentences of the last reply were played; left out when all were. |
| `end` | `{type:"end"}` |

Trust starts at **40**. If the browser supplies history, send only `ready` in response to `start`. Skip the opening line.

| Server message type | Fields in addition to `type` |
| --- | --- |
| `ready` | None |
| `transcript` | `final`, `text` |
| `buyer_text` | `text`, `n` (the sentence's number within one reply, from 1) |
| `buyer_audio` | `format`, `audio` (base64) |
| `state` | `history: [{role, content}]` |
| `trust` | `value` (0–100), `delta`, `reason` |
| `hangup` | None |
| `limit` | None. Sent in place of `hangup` when the call reaches 80 turns. |
| `error` | `message` |
| `ping` | None. Sent every 3 s, so the browser can tell a slow reply from a dead connection. |

#### Streaming transcription

The browser keeps sending raw 16 kHz, 16-bit mono PCM. The backend buffers the first 300 ms to ignore short clips, then opens one [Saaras Realtime](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming) session per turn. It sends the buffered samples and streams subsequent audio as it arrives. The session uses `saaras:v4`, `linear16`, manual turn boundaries and the call's language code.

- A `transcript` with `final: false` is a replaceable preview. The final transcript uses `verbatim` for Hindi and Marathi and `codemix` for English, so spelling or script may change.
- On `user_done`, the backend signals speech end and session end, then drains the response through `session.end`. Only nonempty final text enters history, buyer chat and Prism.
- The backend keeps listening while a reply is on its way. New words cancel the reply: sentences the caller did not hear are forgotten, and if none were heard the new words join the previous turn. A turn with no words changes nothing.
- A turn with `over` whose words are mostly the buyer's own is speaker echo and counts as no words.
- No keyterms are sent to Saaras. They make it hear those words in noise.
- Failed streams produce an `error` and discard the rest of that turn. The next turn starts a fresh session. Ending the call mid-turn closes the active stream.

Run `.\.venv\Scripts\python.exe test_transcription.py -v` and `.\.venv\Scripts\python.exe test_call_flow.py` from `backend/`. These tests exercise the installed SDK over an in-memory fake socket. Live recognition quality and latency remain untested.

#### Streaming buyer replies

The backend reads visible text from [Sarvam chat completion chunks](https://docs.sarvam.ai/api/token-factory/chat-completions) and sends each completed sentence to `bulbul:v4-flash` using the scenario voice. Synthesis can overlap with chat generation and other sentences. Playback stays in sentence order.

- The scripted opening sends one `buyer_text` for the entire line, then its audio clips.
- Generated replies send one `buyer_text` per sentence, followed by that sentence's base64 WAV `buyer_audio` clips. Queue the clips in arrival order.
- The final `state.history` contains one assistant turn for the whole reply. A buyer-requested `hangup` follows the last clip and state. The control marker and reasoning tokens stay out of speech and history.

Run `.\.venv\Scripts\python.exe test_buyer_stream.py -v` and `.\.venv\Scripts\python.exe test_call_flow.py` from `backend/`. These tests use fake chat and audio responses. Live synthesis quality and latency remain untested.

#### Trust scoring

On reconnect or retry, send the last known integer trust value with the history. The backend asks [Sarvam Prism](https://docs.sarvam.ai/api/token-factory/models/sarvam-prism) to classify each nonempty rep transcript using the conversation up to that turn. The buyer responds without waiting. Trust events arrive in rep turn order after the buyer's state message and can lag behind subsequent turns. Ending the call cancels outstanding judgments.

| Prism classification | Trust change |
| --- | ---: |
| Specific question or response to a concern | +10 |
| Respectful or relevant offer | +5 |
| Neutral | 0 |
| Generic pitch or missed cue | −5 |
| Pressure, ignored refusal or misleading claim | −15 |

The backend limits trust to 0–100 and sends the actual change as `delta` with a fixed explanation. A negative rating that leaves trust at **10 or below** triggers `hangup` after the buyer's reply. A failed or unrecognized decision leaves trust unchanged and the call continues. The weights are initial defaults.

Run `.\.venv\Scripts\python.exe test_trust.py -v` from `backend/`. Tests use fakes. Live Prism scoring has not been tested.

### `GET /scenarios`

Return an array of public scenario objects with exactly these fields.

```text
[{id, title, product, rep_goal, buyer: {name, role, situation}, languages}]
```

Add a UTF-8 JSON file following `backend/scenarios/tabletap_cold_call.json` and restart or redeploy the backend. Files load at startup in filename order. Use a unique `id` for each scenario. If omitted, the filename without `.json` supplies the ID. Use the returned ID as `scenario` in the WebSocket start message.

Each entry in `objections` and `hidden_facts`, each variant, and `buyer.knows` has a `when` list: word beginnings, in all three languages and both scripts. The buyer is told that entry only after the caller has used one of them, so it cannot bring the topic up first.

`product` contains `name`, `what_it_does` and `price`. The `languages` array lists language codes with both a voice and an opening line, in voice order.

### `POST /report`

The browser sends `{scenario, language, difficulty, history, ended_by}`. `ended_by` is `buyer` or `rep` (default). Return a JSON object with the following fields.

| Field | Contract |
| --- | --- |
| `score` | 0–100: the average mark of `checks` (clear 10, weak 5, missed 0) |
| `skills` | `{id, score}` for opening, needs, explaining, doubts and closing. 0–10, or null when there was no chance to show it. |
| `outcome` | `demo_booked` when the `won_goal` check was done, else `hung_up` when `ended_by` is `buyer`, else `not_booked` |
| `checks` | `{id, turn_index, quality}` for each sales step. `quality` is `clear`, `weak`, or null if missed. Prism judges each turn on its own. `answered_doubts` is left out when the buyer raised no doubt the rep could still answer. |
| `strengths` | Up to 3 of `{text, turn_index}` |
| `points` | 1 to 3 of `{skill, mistake, fix, try_saying, turn_index}`, worst first, one per skill. Prism checks each `try_saying` against the product facts; an untrue one is rewritten once, then null. `turn_index` is one of the rep's turns, or null. |
| `summary` | Summary of the call |

Send the full, nonempty `history` from the browser. Each turn has a `role` (`user` for the rep or `assistant` for the buyer) and nonblank `content`. A moment's `turn_index` starts at zero and counts both speakers, including the opening line.

The backend requests [structured JSON from Sarvam](https://docs.sarvam.ai/api/token-factory/chat-completions#structured-outputs-with-json_schema) and checks the response locally. It checks stage order, integer scores, outcome, turn bounds and discovery counts against the scenario. It rejects extra fields and direct copies of private facts in feedback. These checks do not verify the model's judgment or reliably detect paraphrases.

| HTTP status | Meaning |
| --- | --- |
| 404 | Unknown scenario |
| 422 | Invalid request, unsupported language or difficulty |
| 502 | Provider failure, incomplete reply or invalid report |
| 503 | Report generation is not configured |
| 504 | Report generation timed out. The browser can resubmit the same history. |

Run `.\.venv\Scripts\python.exe test_report.py -v` from `backend/` to exercise the endpoint with fake model responses. The tests cover the three languages, invalid inputs, malformed reports and provider errors. Live scoring has not been tested.

## Reliability and offline verification

The server waits up to 15 seconds for the WebSocket start message. Provider deadlines apply per attempt. The backend disables automatic SDK retries on HTTP requests and allows one retry for transient connection failures, timeouts, or HTTP 408, 429, 500, 502, 503 and 504. It waits 250 ms between attempts and honors numeric `Retry-After` values up to two seconds. Longer or unrecognized delays skip the retry. Cancellation and permanent failures propagate without retry.

| Operation | Deadline | Retry or recovery |
| --- | --- | --- |
| Saaras | 10 s each for setup, each audio send and finalization | Retry setup only. Once sending PCM starts, ask the rep to repeat a failed turn. |
| Buyer chat | 20 s | Retry before the first sentence enters the speech queue. Avoid duplicate playback afterward. |
| Bulbul | 10 s per sentence | Retry only the failed synthesis. |
| Prism | 3 s | Retry in the background. Keep trust unchanged if scoring fails. |
| Report | 10 s per turn for scoring with Prism, then 45 s for coaching with `sarvam-105b`, which starts from the score | Retry transient failures. Keep the usable parts of the model output. |

If a buyer reply fails, the server removes that turn and its pending trust decision. The browser can continue from the last successful state. Audio already played cannot be recalled.

Run the full suite in PowerShell from `backend/` with Python 3.12.

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -p 'test_*.py' -v
.\.venv\Scripts\python.exe -B -m pip check
```

All seven implementation tasks are complete locally. The suite uses fakes. Live Sarvam behavior, browser playback and Vercel deployment remain unverified.
