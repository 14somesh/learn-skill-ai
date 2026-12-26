# Learn Skill AI backend

Pravin owns the FastAPI backend. Somesh owns the frontend. The app lets sales reps practise voice calls with an AI buyer powered by Sarvam AI in Hindi (`hi-IN`), Marathi (`mr-IN`) and English (`en-IN`).

- Finish features by the night of 28 December 2026 IST.
- Submit by the end of 29 December 2026 IST.
- The [live backend](https://learn-skill-ai.vercel.app) runs on Vercel with a 300-second connection limit. Keep the server stateless. The browser holds the conversation history and can send it again on reconnect.
- If time runs short, keep the live call, trust scoring and report.

## Task checklist

Work in order, one task at a time. Keep this checklist current. When Pravin says **continue**, read this file and do the first unchecked task.

- [x] 1. Read the current backend and save the full brief and checklist in `docs/BACKEND.md`.
- [x] 2. Implement `GET /scenarios`. Support any new scenario JSON file in `backend/scenarios/` without code changes.
- [x] 3. Implement `POST /report` using `sarvam-105b`. Validate the model's JSON against the report contract before returning it.
- [ ] 4. Score trust in the background using Sarvam Prism (`client.decisions.create`, model `sarvam-prism`). Never delay the buyer's reply. Low trust can make the buyer hang up.
- [ ] 5. Replace batch transcription with Saaras streaming transcription in `codemix` mode.
- [ ] 6. Stream the buyer's reply and speak it sentence by sentence using `bulbul:v4-flash`.
- [ ] 7. Add timeouts, one retry, clear error messages and tests covering all of the above.

## Working agreement

- Work only in this repository. Edit only `backend/` and `docs/BACKEND.md`. Leave Somesh's `frontend/` untouched.
- Never read, print or commit environment files (`.env`) or API keys. Make no Sarvam API calls until Pravin explicitly says **go**. Use fakes as in `backend/test_call_flow.py`.
- Read the current code first. Before implementing a Sarvam feature, check both [Sarvam documentation](https://docs.sarvam.ai/) and the installed `sarvamai==0.1.52` package. Verify method names and signatures.
- Ask Pravin when anything is unclear. Only implement listed features. Tell Pravin before changing the shared contract below. Somesh has the same contract.
- After each task, update this file, run tests, run `git pull --rebase`, then show `git status`. Wait for Pravin's **yes** before committing and pushing. Approval to commit and push is separate from permission to call Sarvam.

## Shared contract

Never send the scenario's `hidden_facts` to the browser. The report exposes counts only.

### WebSocket `/ws`

The browser sends JSON control messages and binary audio frames.

| Browser message | Payload |
| --- | --- |
| `start` | `{type:"start", scenario, language, difficulty, history?, trust?}` |
| Binary audio | 16 kHz, 16-bit, mono PCM |
| `user_done` | `{type:"user_done"}` |
| `end` | `{type:"end"}` |

Trust starts at **40**. If the browser supplies history, send only `ready` in response to `start`. Skip the opening line.

| Server message type | Fields in addition to `type` |
| --- | --- |
| `ready` | None |
| `transcript` | `final`, `text` |
| `buyer_text` | `text` |
| `buyer_audio` | `format`, `audio` (base64) |
| `state` | `history: [{role, content}]` |
| `trust` | `value` (0–100), `delta`, `reason` |
| `hangup` | None |
| `error` | `message` |

### `GET /scenarios`

Return an array of public scenario objects with exactly these fields.

```text
[{id, title, product, rep_goal, buyer: {name, role, situation}, languages}]
```

Add a UTF-8 JSON file following `backend/scenarios/tabletap_cold_call.json` and restart or redeploy the backend. Files load at startup in filename order. Use a unique `id` for each scenario. If omitted, the filename without `.json` supplies the ID. Use the returned ID as `scenario` in the WebSocket start message.

`product` contains `name`, `what_it_does` and `price`. The `languages` array lists language codes with both a voice and an opening line, in voice order.

### `POST /report`

The browser sends `{scenario, language, difficulty, history}`. Return a JSON object with the following fields.

| Field | Contract |
| --- | --- |
| `score` | 0–100 |
| `outcome` | One of `demo_booked`, `not_booked`, `hung_up`. Use `demo_booked` when the rep met the scenario goal. |
| `stages` | Array of `{name, score, feedback}` for Opening, Discovery, Pitch, Objections and Close. Each score is 0–10. |
| `moments` | Array of `{turn_index, problem, better_line}`. Each `turn_index` is the position in the supplied history. |
| `hidden_facts_found` | Count of hidden facts the rep discovered |
| `hidden_facts_total` | Total count of hidden facts in the scenario |
| `summary` | Summary of the call |

Send the full, nonempty `history` from the browser. Each turn has a `role` (`user` for the rep or `assistant` for the buyer) and nonblank `content`. A moment's `turn_index` starts at zero and counts both speakers, including the opening line.

The backend requests [structured JSON from Sarvam](https://docs.sarvam.ai/api/token-factory/chat-completions#structured-outputs-with-json_schema) and checks the response locally. It checks stage order, integer scores, outcome, turn bounds and discovery counts against the scenario. It rejects extra fields and direct copies of private facts in feedback. These checks do not verify the model's judgment or reliably detect paraphrases.

| HTTP status | Meaning |
| --- | --- |
| 404 | Unknown scenario |
| 422 | Invalid request, unsupported language or difficulty |
| 502 | Provider failure, incomplete reply or invalid report |
| 503 | Report generation is not configured |

Run `.\.venv\Scripts\python.exe test_report.py -v` from `backend/` to exercise the endpoint with fake model responses. The tests cover the three languages, invalid inputs, malformed reports and provider errors. Live scoring has not been tested.
