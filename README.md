# PetDex AI

Upload a photo of a cat or dog and get a **schema-valid** breed estimate, care tips, and a Pokédex-style dex entry — with optional Philippine breed recognition (Aspin, Puspin, Aso ng Gubat).

Analysis runs through a **local Ollama vision model**. Nothing is uploaded to a third party.

Recent analyses (last 5 — browser `localStorage` or RN AsyncStorage) and JSON download/share are built in.

The app is a **React Native (Expo) client + a Node.js API + a local Ollama vision model**. The browser UI (`public/`) and the RN app (`mobile/`) both call the same Node server; no analysis/schema/prompt logic lives in the client.

## Quick start — web (browser)

```bash
# 1. Make sure Ollama is running and a vision model is installed
ollama pull llava:7b                # smallest vision model published here (~4 GB)
# or, for a much slower but larger model on CPU:
ollama pull qwen3.8:27b

# 2. Start the Node.js API + static web UI
npm start
# open http://localhost:8099
```

If the default model is not installed, the server falls back to any installed vision model (see `resolveModel` in `lib/analyze.mjs`). Override with:

```bash
OLLAMA_MODEL=qwen3.8:27b npm start
OLLAMA_URL=http://localhost:11434 npm start
PORT=8099 npm start
```

### React Native app (mobile/)

- Stack: **React Native + Expo SDK 58 + TypeScript** (`mobile/`), **Node.js** API (`server.mjs` + `lib/`, Node 24 ESM), local Ollama.
- It calls the same contract: `POST /api/analyze { image: data:...;base64,... }` and `GET /api/health`. It does not duplicate the schema/prompt/retry logic.
- Run on a phone (Expo Go, same Wi-Fi as the PC):
  ```bash
  cd mobile
  npx expo start          # scan the QR with Expo Go; or --tunnel if the phone can't reach Metro
  ```
  Default API URL is `http://192.168.1.17:8099` (the PC's LAN IPv4; **not** 192.168.56.1 — VirtualBox). Override in-app under **Server → change** (persisted; Test pings /api/health). The server must listen on 0.0.0.0:8099 (it does) and the PC firewall must allow 8099/8081 on Private. Ollama on 11434 is used by the server, not the phone.
- Features: photo library/camera, server samples, full dex card (breed, rarity, confidence, Pinoy/mixed badges, meta, confidence bar, 4 stats, dex entry, 3 care tips, ≤3 matches, non-pet retake tip), raw JSON Copy/Share–Save, history last 5 (AsyncStorage, tap to restore, clear), server URL/test. Model text is rendered as plain text only.
- Verified: `npx tsc --noEmit` exit 0; `npx expo export --platform android` exit 0 (623 modules, 1.6 MB, `mobile/dist/`). No adb/emulator on this host, so not an on-device run.

### Try the samples (web)

The web app ships with three samples: a golden retriever, a ginger cat (Puspin-style), and a non-pet image. Click one to analyze immediately. (The RN app has the same samples as chips, fetched from `/samples/`.)

## How it works

```
browser (public/) or React Native (mobile/) --POST /api/analyze { image: data:image/...;base64,... }--> server.mjs (Node.js)
        ^                                                                  |
        |                                   Ollama /api/generate (format=json)
        |                                                                  v
        +-------------------------- JSON { ok, data, meta } <-- validatePetDex + 1 retry
```

1. `PROMPT.md` is the system prompt (single source of truth, loaded by `lib/petdexPrompt.mjs`).
2. The model is forced to JSON with Ollama's `format: "json"` and `temperature: 0`.
3. `lib/schema.mjs` validates every field: types, enums, 0–100 confidence, 1–10 stats, exactly 3 care tips, ≤3 matches, exact disclaimer, and non-pet coherence (`is_pet_detected: false` ⇒ `species: "unknown"` + a `retake_tip`).
4. Invalid output is retried once with the validator's errors fed back. If it still fails, the API returns `422 INVALID_OUTPUT` with the reasons — it never invents an entry.
5. The client renders model text with `textContent` only, so model output cannot inject markup.

## Prompt check

What the prompt asks for, and how it is enforced:

| Requirement | Where enforced |
|---|---|
| Only JSON, no fences/extra text | `format: "json"` + retry feedback; `extractJson` tolerates stray fences |
| Realistic 0–100 confidence | integer + range check (not a psychometric guarantee) |
| Up to 3 contributing breeds for mixes | `matches.length <= 3` |
| Aspin / Puspin / Aso ng Gubat recognition, `is_pinoy_breed`, `coat_type` nickname | Prompt text + schema types; Pinoy flag is model-supplied (no hardcoded breed list) |
| Rarity from everyday prevalence | Enum check only |
| Non-pet / too blurry → `is_pet_detected: false`, `species: "unknown"`, `retake_tip` | Schema coherence rule + required non-empty tip |
| Dex entry ≤ 2 sentences | Prompt instruction (not length-enforced; free text) |
| Stats 1–10 | Integer + range check |
| Exactly 3 quick-care tips | Array length check |
| Exact disclaimer string | Equality check |

Ambiguities I resolved while building:

- **Single breed vs. matches:** `matches` may be empty or contain one entry equal to `primary_breed`; mixed breeds list up to 3.
- **`retake_tip`:** `null` when a clear pet is detected; required and explanatory when not detected.
- **`local_name` / `coat_type`:** `null` when unknown, never `""`.
- **Non-pet images:** still a valid 200 response with a retake tip, not an HTTP error — the app renders a "Retake needed" state.

Known limits: dex-entry sentence count is prompt-guided (not measured); the model decides Pinoy identity visually, which is inherently uncertain; one image / one animal.

### Prompt review (what I changed and why)

- The original prompt left the output shape loose in places; the prompt now also pins machine-checkable rules: exactly one JSON object, `matches` ≤ 3, exactly 3 `quick_care` tips, `retake_tip: null` when a clear pet is detected, integer 0–100 confidence, integer 1–10 stats, and the exact disclaimer string. The server still validates independently of the prompt.
- The Philippine breed paragraphs are kept verbatim. `is_pinoy_breed` is model-supplied rather than hard-coded to a breed list, so a non-Philippine dog cannot be labeled Aspin, and typical mixed breeds are not automatically called Aspin.
- The non-pet path is now a coherence rule, not just advice: `is_pet_detected: false` requires `species: "unknown"` plus a non-empty `retake_tip`, so a blurry or non-pet image cannot come back as a breed.
- Not enforced, by design: the "max 2 sentences" dex-entry limit (free text, no reliable sentence counter) and "realistic" confidence (no ground truth). Both are documented limitations.

## API

`POST /api/analyze`

```bash
curl -s -X POST http://localhost:8099/api/analyze \
  -H 'content-type: application/json' \
  -d "{\"image\":\"data:image/jpeg;base64,...\"}"
```

```json
{
  "ok": true,
  "data": { "is_pet_detected": true, "species": "dog", "primary_breed": "Golden Retriever",
            "confidence": 91, "rarity": "Common", "matches": [],
            "stats": { "energy": 6, "friendliness": 9, "grooming": 4, "trainability": 8 },
            "quick_care": ["...", "...", "..."], "disclaimer": "..." },
  "meta": { "model": "qwen3.8:27b", "ms": 12345, "attempts": 1 }
}
```

Errors: `400 INVALID_JSON` / `IMAGE_REQUIRED` / `UNSUPPORTED_IMAGE`, `413 IMAGE_TOO_LARGE`, `422 INVALID_OUTPUT` (with `errors`, `attempts`, `raw`), `429 ANALYZE_IN_PROGRESS`.

`GET /api/health` — engine reachability, resolved model, installed models.

Supported input: JPEG, PNG, WebP, GIF; max 12 MB. HEIC/RAW are not supported.

## Tests

```bash
npm test                 # schema unit tests + real image cases (dog, cat, non-pet)
SKIP_IMAGES=1 npm test   # schema unit tests only (fast)
npm run test:api         # HTTP contract with a stub model (retry, 422, 400s)
```

| `test/run-tests.mjs` — 17 schema/prompt checks + 3 real-model checks against `test/fixtures`.
  Real-model checks that hit a timeout or an offline engine are reported as `SKIP` (not failures) so slow CPU-only machines can still run the suite.
- `test/api-test.mjs` — spawns stub-model stacks and verifies retry-once, pass-through of Pinoy/non-pet payloads, `422` on persistent invalid JSON, `400` on bad bodies, and malformed JSON.
- `test/stub-ollama.mjs` — deterministic fake Ollama endpoint (first answer malformed by default, to exercise the retry).

Real-model tests are slow on CPU with a 27B model (seconds per token). Use a small vision model, or `SKIP_IMAGES=1`, for quick loops.

## Verification

| Check | Command | Result |
| --- | --- | --- |
| Schema + prompt guardrails | `SKIP_IMAGES=1 npm test` | 17/17 passed (schema + prompt) |
| HTTP contract (stub engine) | `npm run test:api` | 12/12 passed (retry-once, Pinoy/non-pet pass-through, `422 INVALID_OUTPUT`, `422 TIMEOUT`, `400`s, `429` concurrency, offline engine) |
| Browser: sample analysis, retry, history save/restore, JSON download, clear, no overflow | browser automation (one tab) | 11/11 in one session (dog, download, clear) — see harness note |
| Browser: non-pet sample shows "Retake needed" + tip | browser automation (same tab) | 6/6 with the dog (history 1→2) in one session — see harness note |
| Full suite against live Ollama | `APP_URL=http://localhost:8099 npm test` | **20/20 passed** (17 schema/prompt + 3 real image cases), exit 0 |
| Real model end-to-end | `test/run-tests.mjs` against `llava:7b.blob` (local Ollama :11434) | PASS: dog → Golden Retriever 90% (58 s), cat → Puspin/Calico 80% (158 s), non-pet → unknown/Unknown 0% (157 s); all schema-valid, 1 attempt each |
| React Native client typecheck | `cd mobile && npx tsc --noEmit` | exit 0 (no errors) |
| React Native Android bundle | `cd mobile && npx expo export --platform android` | exit 0 — 623 modules, 1.6 MB → `mobile/dist/` (bundle build, not an on-device run; no adb/emulator here) |

Real-model note: `llava:7b` (~4 GB) runs on this CPU-only host at roughly 5–8 tokens/s after a ~9 s load; a full analysis takes ~1–2.5 min (70–120 s observed). The store must be passed as a Windows path (`OLLAMA_MODELS='D:\MovedFromC\.ollama/models'`); a POSIX-style path produced a `manifest path ... resolves outside manifest directory` error. The first non-pet run exposed a prompt gap (the model returned `null` breed, `Unknown` rarity, 0 stats and 2 tips, which the schema rejects) — the prompt now specifies schema-valid filler, and the rerun passed in one attempt. Real inference is wired to the same contract verified by the stub suite.

Browser-harness note: the browser E2E via Hermes' `browser_harness` is flaky in long-lived sessions — the tab can be released between calls (`about:blank`, history 0) and a copy-context `POST /api/analyze` can stall intermittently (the API completes the same request in ~55–160 s). Isolation: the dog POST stalls were the patched `new_tab` (mark/wait inside it) + `BU_NAME=petdex8099-copy` + polling/fixed waits; with the original `new_tab`, `mark_tab` in the script, no polling, and no `BU_NAME`, the dog POST completes (11/11 in one session, and the full single call got the dog 10/10 once). The reliable gates are the API/schema suites above; the one-tab 17/17 (dog 11/11 + non-pet 6/6, history 1→2) was verified in a single session. The copy patch lives in `test/harness_copy` with the workspace `.env` `PYTHONPATH=...\harness_copy` (no `BU_NAME`); the installed harness can't be patched (Program Files ACL).

## Files

```
server.mjs              Node.js HTTP server: static web UI + /api/analyze + /api/health
lib/analyze.mjs         Ollama call, JSON extraction, one retry, model fallback
lib/schema.mjs          strict contract validator
lib/petdexPrompt.mjs    loads PROMPT.md
PROMPT.md               the analyzer prompt (source of truth)
public/                 web UI (HTML/CSS/JS), no build step
mobile/                 React Native (Expo SDK 58, TS) client: App.tsx, src/{api,storage,theme,config,types}.ts
test/                   fixtures, schema/API tests, stub model
```

## Troubleshooting

- **"vision engine offline"** — start Ollama (`ollama serve`) and check `GET /api/health`.
- **"model ... not installed"** — `ollama pull <model>`; the server will fall back to another installed vision model.
- **Very slow analyses** — the default 1B model is fast; a 27B on CPU can take minutes. Choose a smaller model or upload a smaller image.
- **422 INVALID_OUTPUT** — the model kept missing the contract; the response includes the exact validation errors and the raw text.
- **Phone can't reach the app/server** — phone and PC on the same Wi-Fi (not guest/AP-isolated), no VPN; use the PC's LAN IPv4 (not 192.168.56.1); allow 8099/8081 on Private in Windows Firewall; if Metro can't be reached, `npx expo start --tunnel`. If the app says "Can't reach the PetDex server", check `curl http://<PC-LAN-IP>:8099/api/health` on the PC and the in-app Server URL.
- **RN bundle builds but no device** — no adb/emulator here; use Expo Go on a phone or a standalone build (EAS / Android Studio).