# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Journal App** - A full-stack personal journaling PWA with a guided 4-section entry flow (Professional, Personal, Learning, Gratitude), voice dictation transcribed by a self-hosted whisper, and server-side encryption at rest. Built with React 19, Node.js/Express, PostgreSQL. There is no LLM/AI provider: the "insights" are a curated static library (`client/src/data/insights.ts`).

**History**: the original B-MAD planning documents (PRD, architecture, UX spec, epics, January 2026) are archived in `docs/archive/bmad-output/`. They describe the first plan (Supabase, AI coaching) and are no longer authoritative: this file and the code are.

## Repository Structure

```
.
├── client/              # React 19 frontend (Vite + Tailwind)
├── server/              # Node.js backend (Express + Better Auth + Drizzle ORM)
├── scripts/             # Infrastructure validation (Deployment scripts)
├── examples/week/       # A small front-end on the public API, served by the sandbox
├── docs/                # Self-hosting guide, API guide, mirror, archive format, incident notes, archived B-MAD planning docs
├── docker-compose.yml   # Dictation: whisper (what our Coolify deploys as a compose app: any change restarts it)
├── docker-compose.app.yml # Postgres + API + client: self-hosting, local runs and CI
├── docker-compose.image.yml # Published images instead of a build (used when server/Dockerfile is not there)
├── docker-compose.caddy.yml # HTTPS (setup.sh --with-https)
└── package.json         # Root workspace configuration
```

## Common Commands

### Root Level
```bash
npm install                    # Install all dependencies (client + server + root)
npm run test:all              # Run all tests (infrastructure + client + server)
npm run test:server           # Run server tests only
npm run test:client           # Run client tests only
npm run test:infra            # Run infrastructure validation script
npm run lint:client           # Lint client code
npm run sandbox               # The app and its API with made-up data, in memory (docs/build-a-front-end.md)
npm run docs:generate         # After a change in server/src/v1 or docs/api.md: OpenAPI file, JS client, llms.txt
```

### Client (`client/`)
```bash
npm run dev                   # Start Vite dev server (http://localhost:5173)
npm run build                 # Build for production
npm run preview              # Preview production build locally
npm run lint                 # Run ESLint
npm test                     # Run Vitest (jsdom)
```

### Server (`server/`)
```bash
npm run dev                  # Start Express dev server with tsx watch
npm run build                # Compile TypeScript to dist/
npm start                    # Run compiled server
npm test                     # Run Vitest test suite
npm run db:migrate           # Apply the versioned migrations (server/drizzle), as the container does at boot
npm run db:rls               # Apply Row-Level Security policies to database
npm run db:generate          # After editing schema.ts: write the next migration in server/drizzle (commit it)
npm run user -- create <email>  # Create an account without email, prints its password (or reset-password)
npm run db:check-backup      # Check a restored backup (run by scripts/check-backup.sh)
npm run test:rls             # Test RLS policies
```

### Docker
```bash
sh scripts/setup.sh              # Write .env with fresh secrets (never overwrites one)
docker compose up -d --build     # The whole app on http://localhost:8080 (docker-compose.app.yml)
docker compose down              # Stop all services
bash scripts/self-host-check.sh  # What CI runs: docs/self-hosting.md from the release archive, in an empty folder
sh scripts/check-backup.sh <f>   # Restore a dump into a throwaway database and check it
```

## Setup Instructions

Hot-reload development: [CONTRIBUTING.md](CONTRIBUTING.md). Running the app: [docs/self-hosting.md](docs/self-hosting.md).

## Architecture

### Application Flow
1. **Frontend** - React router in `client/src/App.jsx` manages: LoginView → HomeView ↔ EntryCreationView
2. **Backend** - Express server with Better Auth and RLS-protected database queries
3. **Database** - PostgreSQL with Row-Level Security policies enforcing data isolation

### Key Patterns

**Frontend Architecture**
- **React Context** for auth state (useAuth hook from AuthContext)
- **View-based components** for full-page flows (LoginView, HomeView, EntryCreationView)
- **Service layer** in `src/services/` abstracts all API calls to backend
- **Card-stack UI** for 4-section entry creation with Framer Motion animations

**Backend Architecture**
- **Better Auth** for authentication (email/password signup/signin)
- **Drizzle ORM** for type-safe database queries
- **Row-Level Security (RLS)** on PostgreSQL tables enforces user data isolation
- **Express middleware** for CORS, error handling, and auth verification

**Database Design**
- **entries** - Journal entries with 4 text sections + metadata
  - Unique constraint on `(user_id, entry_date)` - one entry per day max
  - Auto-saves use upsert pattern via `saveEntry()` service
  - RLS policies: Users can only read/write their own entries

### Database Schema

**Key Tables:**
- `entries` - Journal entries with 4 sections (professional_recap, personal_recap, learning_reflections, gratitude)
- `entry_audio` - Voice notes, one row per (user, day, section)
- `deleted_entries`, `deleted_audio` - The trash: deleted days, 30 days
- `activity`, `entry_versions` - What was done with tokens, and the texts replaced, 90 days
- `external_access`, `apikey` - Whether tokens are allowed, and the tokens (hashed, better-auth)
- `milestones` - Not used by the app today, but exported and imported
- `user`, `session`, `account`, `verification` - Better Auth

**Account deletion** (`account/deleteAccountData.ts`, better-auth's `/delete-user`, password always required): one transaction over every table of `schema.ts` with a `userId` column. A user-owned table must therefore have one; `account.test.ts` fails when a table referencing `user` keeps rows. An access token must never be able to call it.

**Critical Fields on entries:**
- `entry_date` (DATE) - ISO format `YYYY-MM-DD`, defaults to TODAY()
- `completed` (BOOLEAN) - True when all 4 sections filled
- `created_at`, `updated_at` (TIMESTAMP) - Auto-managed by database
- `user_id` (TEXT) - Foreign key to `user`, enforced by RLS

### Client Services Layer

**Auth** (`lib/auth.js`, `contexts/AuthContext.jsx`)
- `authClient` is the better-auth React client; `useAuth()` exposes the session user and sign-in/out.

**entryService.js**
- `syncEntries(userId, { onCached })` - Timeline from the local cache first, then only what changed (see below)
- `saveEntry(entryData, { keepalive })` - Only the sections given, by `entry_date`; `keepalive` lets the request survive the page closing
- `deleteEntry(date)` - Move a day and its recordings to the trash
- `services/api.js` is the generated client of the public API (`lib/journal-api.js`, never edited by hand). Every text operation goes through it: what the web app needs, the public API must offer.

**audioService.js** - `uploadSectionAudio`, `loadSectionAudio` (on play only), `unlockAudioElement` (iOS)

**Timeline cache** (`utils/entryCache.js`, `entryService.syncEntries()`)
- IndexedDB copy of the timeline (no audio), per user, encrypted with AES-GCM under a
  device key (a non-extractable WebCrypto `CryptoKey` kept in IndexedDB). The copy and the
  key are cleared on sign-out. On the first load the cached list is shown at once, then
  `GET /api/v1/sync?cursor=` brings only changed entries plus every date (deleted ones are
  dropped). The record has its own key: a bundle from before `/api/v1` cannot read it.
- This replaces pagination: the calendar, the streak and the insights all need the whole
  history, and without audio an entry is a few KB.

**transcriptionService.js**
- `transcribeAudio(blob)` - POST a raw recording to `/api/transcribe`, returns the text
- Live dictation, on the device: `src/speech/`, see *Voice Notes & Transcription*

### Server API Endpoints

**Authentication** (Better Auth)
- `POST /api/auth/sign-up` - Create account
- `POST /api/auth/sign-in` - Login
- `POST /api/auth/sign-out` - Logout

**Public API** - `/api/v1`, see *External access*

**Older entry routes** (kept for cached bundles from before 2026-12-30, same service behind)
- `GET /api/entries` - List user's entries
- `GET /api/entries/:id` - Get specific entry
- `POST /api/entries` - Create or update entry (upsert)
- `DELETE /api/entries/:id` - Delete entry

**Archive** (RLS-protected, see *Export and import*)
- `GET /api/archive/export` - The whole journal as a streamed ZIP
- `GET /api/archive/days` - Dates that already hold something
- `PUT /api/archive/days/:date` - Import one day, whole or not at all
- `POST /api/archive/milestones` - Import milestones

**Transcription** (auth-protected)
- `POST /api/transcribe` - Raw audio body (`audio/*`), returns `{ text }`

### Voice Notes & Transcription

Recording uses `MediaRecorder` (60s cap, 32kbps opus), and transcription runs on a
self-hosted whisper container — **not** the browser's Web Speech API, which is absent
on Firefox and unreliable on Chrome Android (see #209).

Flow: `VoiceInputButton` records → `POST /api/transcribe` → the Express route forwards
the audio to the `whisper` container over the internal Docker network → text is inserted
into the editor with a typewriter effect. The take itself is uploaded on its own, right away.

**Audio storage** (`entry_audio` table, `services/audioService.js`, `utils/audioFormat.js`):
- One row per (user, day, section), binary (`bytea`), keyed by date so a take can be saved
  before the entry row exists. Deleting an entry deletes that day's recordings.
- The client sends `[0][mimeLen][mime][bytes]` (`packAudio`); the server seals it with
  AES-256-GCM (see *Encryption at rest*) and serves it back in the same plain format.
- `PUT/GET /api/entries/audio/:date/:section`. The list (`GET /api/entries`) never ships audio:
  each entry carries `audioSections`, and a recording is downloaded only when play is pressed
  (iOS: the `<audio>` element is unlocked with a silent clip inside the tap, see
  `unlockAudioElement`).
- Legacy recordings (data URLs in `entries.*_audio`) are moved into `entry_audio` by the
  boot migration; `POST /api/entries` still accepts those fields from older bundles and moves
  them the same way.

- The whisper container has **no auth of its own** and is never exposed publicly. The
  authenticated `/api/transcribe` route is the only way in, and it rate-limits per user
  because transcription is CPU-bound.
- Audio reaches the server in clear over HTTPS (whisper needs it anyway) and is encrypted
  at rest by the server. Nothing leaves Phil's infra.
- The language comes from the client (`?language=`), validated server-side against a
  fixed allowlist (`fr`, `en`, `it`, `es`, `de`, plus `auto`). `auto` omits the parameter
  so whisper detects — offered but never the default, since detection reads only the
  first 30s window and code-switching flips it.
- The preference lives in Settings (`SettingsModal` in `HomeView.jsx`), not on the card:
  it is set once, not chosen per recording. `utils/transcriptionLanguage.js` owns the
  `localStorage` key, seeded from `navigator.language`. `VoiceInputButton` reads it at
  record time rather than caching it, so a change in Settings applies to the next
  recording with no plumbing between the two.
- `VoiceInputButton` renders into the format toolbar (`voiceSlot`). Idle, it is a
  discreet icon button at the end of the row; every other state claims a full wrapped
  line via `basis-full` (the toolbar is `flex-wrap`), because a player never fits beside
  four toolbar buttons on a phone. Playback uses a custom UI over a hidden `<audio>`
  element — the native `controls` widget is neither on-brand nor responsive. Re-recording
  replaces the take; there is deliberately no delete action.
- Touch targets are 44px minimum throughout, and the language `<select>` is 16px: Safari
  iOS auto-zooms the page when a smaller form control takes focus.
- Whisper hallucinates stock subtitle credits ("Sous-titres réalisés par la communauté
  d'Amara.org") on silence or noise, usually when the recording runs on after the speaker
  stops. Two layers: the VAD filter (`chunking_strategy=auto`) drops silence before decoding,
  and `stripHallucinatedTrailers()` in the route removes known phrases from the *end* of
  the text only. Add new phrases to `HALLUCINATED_TRAILERS` as they show up.
- A recording is transcribed in one go after "stop". Transcribing it by segments while recording
  was tried in 2026-12 and removed: every call costs ~3s whatever its length (measured in prod: 1.3s
  of audio in 3.4s), notes usually last ~30s, and cutting takes context away from whisper.
- The API calls whisper's OpenAI-compatible `/v1/audio/transcriptions`, never the legacy `/asr`:
  `/asr` takes its parameters in the query string and whisper's access log prints every URL, so
  the prompt (text already transcribed, no longer sent) landed in clear in the container logs (until 2026-12).
  Every parameter now goes in the multipart body; nothing transcript-related may go in a URL.
- Beam size stays at whisper's default (5): smaller is faster but less accurate (Phil's call,
  2026-12). `ASR_CPU_THREADS` matches the container's 3-CPU limit.
- The model (`WHISPER_MODEL`, default `small`) is a speed/quality trade-off on a CPU-only
  host. On 4 vCPU, `small` runs ~3x realtime: a 20s note transcribes in ~7s, a full 60s
  note in ~20s. `base` is ~2x faster with noticeably more errors in French; `medium` is
  ~3x slower and tight on RAM.
- First boot downloads the model (~500MB) into the `whisper_models` volume, hence the
  600s `start_period`. The API deliberately does **not** `depends_on` whisper: it boots
  immediately and `/api/transcribe` returns 502 until the model is ready.

**Live dictation** (`client/src/speech/`, `client/speech/`; beta, off by default, per device):
- Settings → Voice → "Live dictation" recognizes speech in the browser with TinyASR (WebAssembly,
  Apache-2.0) and writes the text while the user speaks. The recording is made, uploaded and kept
  exactly as without it.
- `engine.worker.js` downloads and runs the engine, `captureWorklet.js` turns the microphone into
  16 kHz audio, `liveDictation.js` is what the app calls, `packs.js` maps languages to packs
  (`fr-de`: fr, de; `en-es-it-pt`: en, es, it). Only the pack of the chosen language is downloaded
  (~35 MB with the engine). `auto` has none: the engine must be told the language.
- When the live part gives no text (pack not ready at "stop", no sound from the microphone, engine
  failed), the device transcribes the finished recording (`transcribeRecording`), then the server if
  that fails too. A line under the player and `voice_transcribed` (`engine`, `live`, `after`) say why:
  on 2026-12-30 every take of a real phone went to the server and nothing showed it. Once some text is in the entry the server is not asked: it
  would write it twice.
- In the editor, final words are only ever added before a `[data-dictation]` mark, which shows the
  words that may still change and is never saved (`getHtml`). So edits made while dictating are kept.
- Not a return of transcription by segments (above): one continuous stream, which the engine re-reads
  with context at each pause.
- The AudioContext is created once the microphone is open: created before, it got silence on a real
  Android phone. A take without sound makes the next one use a second microphone stream without the
  browser's processing (`MIC_KEY`); the recording's own stream never changes.
- One thread: more would need COOP/COEP headers on the whole app. Measured on the 4 vCPU Haswell
  server (2026-12): 1.3 to 1.7x realtime, ~95 MB of memory; phones are faster.
- Packs live in their own Cache Storage (`journal-speech-<version>`), which `sw.js` must not erase.
  Turning the option off erases them.
- `client/speech/fetch.mjs` downloads the packs at image build, from Hugging Face or GitHub, pinned by
  SHA-256; the engine itself is in the repository. To change a file: update the hash, then
  `SPEECH_VERSION` (`packs.js`) and the folder in `client/Dockerfile` (a test compares them).
- Locally: `node client/speech/fetch.mjs client/public/speech/tinyasr-10` (ignored by git). Without it
  the option says it could not start and the server is used.

### External access: API, tokens, MCP

`server/src/v1/`, `server/src/mcp.ts`, `server/src/entries/`. Guide: `docs/api.md`.

- `entries/service.ts` holds every rule about entries. The older routes, `/api/v1` and MCP only
  translate to it, inside `withRLS`. Never call `db` inside a `withRLS` transaction.
- `v1/operations.ts` lists the operations; the router and `docs/openapi.json` both come from it.
  The API only grows: `scripts/check-api-compat.mjs` (CI job `api-contract`) refuses the rest.
- A token (`jrn_…`, better-auth's api-key plugin, whose own routes are disabled) works on `/api/v1`
  and `/mcp` only: no recordings, no tokens, no account. Off by default per account; turning it
  off revokes every token. Any origin may call `/api/v1` with a token; cookies only from the app.
- A write by token keeps the replaced text (`entry_versions`) and is listed in `activity`; undo is
  for the signed-in person only. The web's own edits are kept only over a text a token wrote last.
- Deleting, from anywhere, moves the day to the trash. `entries/maintenance.ts` erases what is
  over 30 days (trash) or 90 days (activity, versions), at start and every day.
- MCP: `/mcp`, stateless, with a token or an OAuth access. What tools return is the person's text:
  say so in tool descriptions, and never add a tool that sends anything elsewhere.
- OAuth, for "Connect" in claude.ai: `oauth-config.ts` holds the better-auth plugins (`jwt`, `mcp`,
  `cimd`), `oauth.ts` the check and the connections, `views/ConnectView.jsx` the consent page. Clients
  are identified by their metadata document: no dynamic registration. An access opens `/mcp` only.
  It lives an hour, so the consent row is read on every request: deleting it revokes at once. OAuth
  needs `https` (or localhost); elsewhere it is off and tokens still work.
- The `oauth_*` and `jwks` tables are the plugin's (`@better-auth/oauth-provider`): compare the fields
  when updating better-auth, one that is missing breaks the connection.
- OpenLens gets `external_access_used` with channel and action, never who.
- `scripts/journal-mirror.mjs` is a client like any other: it has no dependency and stays one file.

### Encryption at rest

`server/src/crypto/entryCrypto.ts`. The browser sends and receives plaintext over HTTPS; the
server encrypts before writing and decrypts after reading, with `ENTRY_ENCRYPTION_KEY`
(32 bytes, base64, runtime env only — never a `VITE_` variable, which would ship in the bundle).
The server refuses to start without it. **Losing this key loses every entry**: keep a copy
outside the server.

- Text columns: a prefix + base64(iv | ciphertext | GCM tag). Audio: a first byte | iv | ct | tag.
  `jenc1:` / `0x81`: the key itself. `jenc2:` / `0x82`: a key per user, derived from it (HKDF), so
  a value placed in another user's row cannot be read. Every function that opens or seals takes
  the row's `userId`.
- `format.perUser` says which of the two is written: the second since 2026-12-29. No version
  before #360 can read it: never roll back further. **A new format takes two releases**: one that
  reads it, then one that writes it and converts. During a rolling deploy, and after a rollback,
  the previous version serves the same database and must be able to read it.
- Clients send plaintext only: `sealText` encrypts any text as typed, `sealAudio` takes the plain
  packed format and refuses the rest (400). The formats above and the older ones below are read
  from the database only, never from a request.
- Before 2026-12 the browser encrypted with CryptoJS under `VITE_ENCRYPTION_KEY`, a build-time
  constant that was in the public bundle. That key now lives only on the server as
  `LEGACY_ENCRYPTION_KEY` (compose maps it from `VITE_ENCRYPTION_KEY`), to read old values.
- `src/scripts/migrate-encryption.ts` runs at every boot (Dockerfile CMD, after RLS): it
  converts texts (entries, versions, trash) and recordings (also in the trash) to the format
  written, and moves legacy audio columns into `entry_audio`. Idempotent, locks each row, checks a round trip before each write, leaves `updatedAt` alone and logs
  `[migrate-encryption] done {...}`. Values it cannot read are left untouched and counted
  in `failures`. Database reads accept every legacy format, so nothing depends on it having run.

### Export and import

`server/src/archive/`, `server/src/routes/archive.ts`, `client/src/services/archiveService.js`,
`client/src/utils/zip.js`. Format: `docs/journal-archive.md` and its JSON Schema (checked by a test).

- The ZIP is written by our own small writer (no dependency) and streamed: one recording in memory
  at a time. `journal.json` and the list of files come last, so an export cut by a deploy is
  refused by the browser and by every ZIP tool. Values that cannot be decrypted are listed in
  `unreadable`: use `toPlaintext` there, never `openText`, which returns the ciphertext.
- The import runs in the browser: it checks the whole archive (sizes, checksums, every value), then
  sends one day per request. A day is one transaction, and a day that already holds anything is
  skipped, so an import cut short is finished by importing the same file again.
- `updatedAt` is set to the time of the import: devices only fetch what changed since their last
  sync. `createdAt` is kept.
- An archive can come from someone else: the server checks each value again, and entry HTML is
  sanitized wherever it is shown, the editor included.
- Whatever can be exported must be importable: when a limit changes on one side (recording size,
  `MAX_DAY_BYTES`), change the other.
- A new field or table with user content goes into the archive, its schema and the round-trip test
  (`archive.test.ts`). Older archives must stay readable: see the rule in `archive/format.ts`.

## Development Guidelines

### Creating Features

1. **Database changes**:
   - Modify schema in `server/src/db/schema.ts`
   - Run `npm run --prefix server db:generate` to write the next migration in `server/drizzle`;
     review and commit the SQL. The container applies it at boot (`src/scripts/migrate.ts`).
     Never edit an applied migration; keep changes expand/contract (see below).
   - `0000_baseline` is the schema as of 2026-12-19. Databases created earlier by
     `drizzle-kit push` (production included) have it recorded as applied, not run. Only if they
     have every table and column of the baseline: a database behind it makes boot fail (bring it
     up with `drizzle-kit push` as an admin first).
   - The image never generates migrations; PR Validation fails when `schema.ts` changed without
     its committed migration. Migration timestamps must increase (`migrations.test.ts`): after
     rebasing onto a branch that added one, delete yours and run `db:generate` again.
   - `apply-rls-prod.ts` fails the boot when it cannot apply the policies or grants (the
     previous container keeps serving during a rolling update).
   - `db:push` is for throwaway local databases only.
   - If new tables with user data: a `user_id` column, and add them to `RLS_TABLES` in `schema.ts` (policies, `test:rls` and
     the backup check follow it)

2. **Backend changes**:
   - Add endpoints to `server/src/server.ts` or create new route files
   - Wrap queries with `RLS()` helper to include `user_id` context
   - Test with RLS policies enabled: `npm run --prefix server test:rls`

3. **Frontend changes**:
   - Add service functions in `client/src/services/` first
   - Create components in `client/src/components/` or `views/`
   - Use `useAuth()` hook to access current user
   - Import services and call them from components

### Date Handling

`entry_date` is a calendar date `YYYY-MM-DD` in the user's **local** time zone. Use
`getLocalDateStr()` from `client/src/utils/date.js`; never `toISOString()`, which is UTC (a
late-night entry in France would land on the previous day).

### Auto-Save Pattern

Entry creation uses optimistic auto-save:
- Save triggers 2s after the last change, on section navigation, when the page is hidden
  (`keepalive`) and when the view goes away; a failed save shows a warning and is retried
- "Finish" and "Close" leave only once the save succeeded ("Close" asks when it did not)
- Late results belong to their section: a transcript arriving after a swipe or after closing is
  still added to the section it was recorded in. Each card registers its own editor handle: two
  cards are mounted during the swipe, so never share one ref between them
- `/create` loads the day's entry from the server before showing the editor. The navigation state
  only says which day: browsers keep it across reloads, so its text can be stale
- Uses `entryService.saveEntry()` with upsert logic
- No explicit "Save" button needed

### New version banner

`components/UpdateBanner.jsx` offers to reload when a new client is online (installed apps stay open
for days). It compares the hashed entry script of the page with the one in the current `index.html`,
when the app comes back to the front (once a minute at most) and every 30 min. It never reloads on
its own, is hidden on `/create`, and waits for `utils/pendingWork.js` before reloading: wrap in
`trackWork()` any request that must not be cut by it.

### RLS (Row-Level Security) Policy

All user data is protected by RLS:
- Tables have `user_id` column with foreign key to `user` table
- `ENABLE RLS` on all user-owned tables
- Policies: Users SELECT/UPDATE/DELETE only rows where `user_id = auth.uid()`
- Admin account (DATABASE_ADMIN_URL) bypasses RLS for migrations
- Test RLS: `npm run --prefix server test:rls`

### Testing

**Multi-layered Testing Strategy**:

```bash
npm run test:all              # Run infrastructure validation + client and server tests
npm run test:infra            # Infrastructure validation (validates deployment standards)
npm run --prefix server test  # Run the server's Vitest suite
npm run --prefix client test  # Run the client's Vitest suite
npm run --prefix server test:rls  # Test Row-Level Security policies
```

**Infrastructure Validation** (`scripts/validate-deployment.ts`):
- Verifies the compose files open no port to other machines and `docker-compose.yml` holds no app service
- Checks that `docker-compose.override.yml` is git-ignored
- Validates Service Worker correctly bypasses `/api` routes
- Ensures `.env.example` keys are consistent

**Server Testing** (Vitest + Supertest):
- Scope: Route protection (401 Unauthorized), health checks, API integrity
- Location: `server/src/__tests__/`; `helpers/instance.ts` starts the whole app on an in-memory
  Postgres (PGlite) with its own encryption key. `maxWorkers: 3`: each one holds a database in
  memory. RLS needs a real Postgres (`test:rls`, in CI)
- Framework: Vitest + Supertest for HTTP testing

**Client Testing** (Vitest + Testing Library, jsdom):
- Scope: nothing written or dictated is lost (saves, transcripts, reload of `/create`)
- Location: `client/src/__tests__/`; runs in PR Validation as part of the lint step

All tests must pass before merging to main.

### Release Process

Releases are created manually via the **Release workflow** (`.github/workflows/release.yml`).

**Tag format**: `YYYY.MM.DD` for the first release of the day, `YYYY.MM.DD-X` for subsequent ones (e.g. `2026.03.18`, `2026.03.18-2`)

**To create a release**:
1. Go to **Actions → 🚀 Release → Run workflow** on GitHub
2. Optionally add release notes in the input field
3. The workflow automatically:
   - Determines the next sequential tag for today
   - Generates a changelog from commits since the last release
   - Creates the git tag and GitHub release

**Local equivalent**:
```bash
# List existing release tags
git tag -l "release-*" | sort -V

# The workflow handles tag creation — do not create release tags manually
```

### Security & Performance Testing

**Automated Security & Performance Workflow** (`.github/workflows/security-performance.yml`):

Fast, parallel security and performance checks run on every PR. **Optimized execution: 20-30 seconds**.

**Workflow Jobs** (3 parallel checks + report):

1. **🔍 Secret Detection** - 5-10s
   - Scans git history for exposed credentials
   - Blocks PR on failure
   - Configuration: `.gitleaks.toml` (allowlist patterns)

2. **🛡️ Security Scan** - 15-20s
   - SAST scanning with 10 custom rules
   - Blocks on critical vulnerabilities only
   - Configuration: `.semgrep.yml`, `.semgrepignore`

3. **📦 Bundle Size** - 10-15s
   - Tracks client bundle size changes
   - Warns on >10% increase (non-blocking)
   - Baselines: JS 543 KB, CSS 43 KB

4. **📋 Report Generation** - 2-3s
   - Consolidated PR comment with results
   - Action items if issues found
   - Collapsible details for bundle changes

**Report Format:**
- ✅ **All Clear**: Compact success message
- ⚠️ **Warnings**: Recommendations shown
- ❌ **Issues Found**: Actionable checklist with links

**Local Testing:**

```bash
# Secret detection
docker run -v $(pwd):/path zricethezav/gitleaks:latest detect --source=/path --config=.gitleaks.toml

# SAST security scan
docker run --rm -v $(pwd):/src semgrep/semgrep semgrep --config=.semgrep.yml /src

# Bundle size check
cd client && npm run build
find dist/assets -name "*.js" -exec du -ch {} + | grep total
```

**Custom Security Rules** (10 rules in `.semgrep.yml`):
1. Weak encryption keys (client encryption)
2. RLS bypass risk (database queries without wrapper)
3. Missing auth middleware (unprotected API routes)
4. Hardcoded secrets (API keys, passwords)
5. Insecure cookies (missing secure flag)
6. SQL injection (string concatenation in queries)
7. XSS vulnerabilities (unsafe HTML rendering)
8. Missing input validation (API routes)
9. Insecure random (Math.random for security values)
10. Unencrypted storage (sensitive data in localStorage)

**Gitleaks Configuration** (`.gitleaks.toml`):
- Allowlist patterns for docs and test files
- Excludes example credentials (test-*, placeholder-*)
- Ignores workflow test values
- Path-based exclusions for `docs/archive/`, test directories

**Report Features**:
- Compact table format (easy to scan)
- Expandable bundle details (only when changed)
- Actionable checklist for failures
- Direct links to workflow logs
- Single comment (updates automatically)

**Updating Baselines**:
Edit `.github/workflows/security-performance.yml`:
- Update `JS_BASE=543` and `CSS_BASE=43` variables
- Document reason in PR description

### Styling System

**Frontend Styling** (Tailwind CSS 4.0)
- Custom color palette: `journal-50`, `journal-200`, `journal-500`, `journal-900`, `journal-accent`
- Fonts: system UI font (body), Fraunces (headings, bundled via `@fontsource-variable/fraunces`, no Google Fonts)
- Framer Motion for animations (card stack transitions, swipe gestures)

### Environment Variables

**Root `.env`**:
See `.env.example` for the full list. The essentials:
```
DATABASE_URL=postgresql://app_user:password@localhost:5432/journal
DATABASE_ADMIN_URL=postgresql://postgres:password@localhost:5432/journal
BETTER_AUTH_SECRET=your-secret-key-min-32-chars
ENTRY_ENCRYPTION_KEY=<32 bytes, base64>
RESEND_API_KEY=re_...
WHISPER_URL=http://whisper:9000
WHISPER_MODEL=small
WHISPER_LANGUAGE=fr
```

**Client `.env.local`** (for direct client testing):
```
VITE_API_URL=http://localhost:3000/api
```

**Important**: Always use `http://localhost:5173` (not `127.0.0.1`) for local development to avoid cookie/origin mismatch errors with Better Auth.

## Build Tools

- **Frontend**: Vite with @vitejs/plugin-react (Vite 8, bundled by Rolldown)
- **Backend**: TypeScript compiled to CommonJS
- **Database**: Drizzle ORM with PostgreSQL driver
- **Auth**: Better Auth (self-hosted, not Supabase in current version)
- **Encryption**: server-side AES-256-GCM at rest (see *Encryption at rest*)
- **Email**: SMTP when `SMTP_HOST` is set, else the Resend API (production). With neither, sign-up is refused and accounts are made with `src/scripts/user.ts`

## Deployment

The README and `docs/` stay generic: any Docker host. What follows is the maintainer's own instance, on Coolify, except this list:

- **Boot chain of the API** (`server/Dockerfile`): `check-config.ts` (a new required variable goes there), migrations, issuer backfill, `apply-rls-prod.ts`, `migrate-encryption.ts`, `first-user.ts` (`FIRST_USER_EMAIL` / `FIRST_USER_PASSWORD`), server.
- **Managed Postgres**: `apply-rls-prod.ts` creates the `DATABASE_URL` role when it is missing. When the admin role cannot bypass RLS, it lifts `FORCE` so that the owner sees every row, and refuses to start if both roles are the same. Tested by `test-managed-db.ts` (real Postgres, CI).
- **Web client**: `client/nginx.conf` is a template filled in at start with `PORT` and `API_ADDRESS` (`journal-api:3000`).
- **Releases** attach `journal-selfhost.tar.gz` (`scripts/bundle.sh`) and publish `ghcr.io/philippe-arnd/journalvibecoded-server` and `-client` (amd64, arm64, no analytics: `publish-images.yml`, which can be run again by hand for a tag). A change of the Compose files must be said in the release notes.

**Production Environment**: Self-hosted VPS using Coolify with automatic GitHub webhook integration.

**Domain Strategy**:
- **Production**:
  - Client: `https://journal.philapps.com`
  - API: `https://api.journal.philapps.com`
- **Preview (PR-based)**: off since the split into separate apps (a preview API would share the
  production database). Validate PRs in CI and locally instead.

**Client container** (`client/nginx.conf`, `client/security-headers.conf`): gzip, `/assets/` cached
for a year (`immutable`, hashed names), `index.html`/`sw.js`/`manifest.json` revalidated, and
security headers on every location (HSTS, nosniff, Referrer-Policy, X-Frame-Options, a minimal
CSP: frame-ancestors/base-uri/object-src/form-action only — the full policy waits for browser
tests in CI). The API sets its own headers (`server/src/server.ts`). `sw.js` caches the app shell
(assets cache-first, pages network-first with the cached shell as offline fallback).

**Critical Deployment Rules**:
1. **Port Mapping**: Never use fixed host port mappings (e.g., `3000:3000`) in `docker-compose.yml`. Coolify manages routing internally. Use `docker-compose.override.yml` (git-ignored) for local development only.
2. **HTTPS Enforcement**: All FQDNs in Coolify must start with `https://`. Better Auth requires HTTPS for secure session cookies.
3. **Proxy Trust**: Express is configured with `app.set('trust proxy', true)` to correctly detect HTTPS behind Coolify's reverse proxy.
4. **Service Worker**: `sw.js` bypasses all `/api` routes. Intercepting API calls breaks authentication, especially during SSL certificate updates.

**Deployment Workflow**:
- Push to `main` branch triggers GitHub webhook
- Webhook automatically deploys to VPS via Coolify
- Coolify handles containerization, build, and service restart
- Environment variables on VPS managed through Coolify dashboard

**Coolify layout** (project Journal: one database, three apps):
- **journal-postgres-19** (standalone PostgreSQL 19 resource since 2026-12-19, uuid
  `legueq40tq5bvjxwrd5eyllw`, not public; the 17 one, `journal-postgres`, was deleted the same day). Database `journal`; `postgres` is the admin (`DATABASE_ADMIN_URL`), `app_user` the
  restricted runtime role (`DATABASE_URL`, NOSUPERUSER/NOBYPASSRLS). Host = the resource uuid on
  the `coolify` network. App deploys never restart it. Moved out of the compose app 2026-12-19.
- **Compose app** (`docker-compose.yml`): whisper only. "Connect to predefined network" is on, so
  it also joins the shared `coolify` network as `whisper`; watch path `docker-compose.yml`. No
  domains. (Its old `db` volume is the pre-move copy, unused.)
- **journal-api** (Dockerfile, base directory `/server`, port 3000, health check `/health`,
  network alias `journal-api`, domain `https://api.journal.philapps.com`). `WHISPER_URL`
  defaults to `http://whisper:9000`. Caveat: that name is shared by every app on the `coolify`
  network; a new app exposing a `whisper` service there would make it ambiguous.
- **journal-web** (Dockerfile, base directory `/client`, port 80, health check `/`, domain
  `https://journal.philapps.com`). `VITE_*` variables are build-time.
- Health checks enabled on both apps = rolling updates: the new container must be healthy
  before Traefik moves traffic and the old one gets SIGTERM.
- PR previews are off: a preview API would run against the production database.
- Environment changes for the API or the client: update the Coolify app *and*
  `docker-compose.app.yml` (local/CI).
- Each app holds only the variables it reads. journal-web: `VITE_API_URL`,
  `VITE_OPENLENS_HOST`/`KEY`, `OPENLENS_SOURCEMAP_TOKEN`. journal-api: the server's runtime
  variables (`grep -rho "process.env.[A-Z_]*" server/src`), plus `VITE_ENCRYPTION_KEY`, which
  `LEGACY_ENCRYPTION_KEY=${VITE_ENCRYPTION_KEY}` expands. The compose keeps a copy of both
  encryption keys as a spare.
- "Include Source Commit in Build" is on for both Dockerfile apps: it passes `SOURCE_COMMIT`,
  which the OpenLens release tag needs. Never define `SOURCE_COMMIT` as a Coolify variable: an
  empty one overrides the real commit (after the split, client events were tagged with the build
  time instead of the commit until it was removed).
- Coolify clones share variable UUIDs with their source app, but deleting a variable through the
  API is scoped to the app in the URL (checked 2026-12-19).

**Before Merging to Main**:
- Ensure all tests pass: `npm run test:all`
- Run infrastructure validation: `npm run test:infra` (no fixed ports, infra-only docker-compose.yml)
- Test RLS policies: `npm run --prefix server test:rls`
- Code is automatically deployed to production on merge

## Deploys without downtime: compatibility rules

During a deploy the previous and the new version run side by side for a few seconds (rolling
update), the API and the web client deploy independently and in no set order, and phones keep
old bundles open (and cached by the service worker) for days. So:

- **API stays backward compatible for at least one release.** New fields are optional; never
  remove or rename a field, route or response shape that the previous client uses in the same
  change. Breaking changes go in two steps: ship the new path, then remove the old one later.
- **Schema changes are expand then contract.** Add a column (nullable or with a default) in one
  release, start using it, drop the old one in a later release. The old version keeps running
  against the new schema while the new one boots.
- **Both containers keep serving after the stop signal.** Coolify stops the old container once
  the new one is healthy, but Traefik routes to it until Docker reports it dead (~2s refresh):
  closing the listeners at SIGTERM drops those requests (measured on Kanban: a 502 and a hang
  per deploy, coollabsio/coolify#8627). The API (`src/server.ts`, `src/lifecycle.ts`) serves
  `SHUTDOWN_DRAIN_MS` (8s, capped at 9s, invalid values fall back to 8s) more with
  `Connection: close` (`/health` stays 200: uptime probes would count a 503 as downtime), then
  waits for open requests (transcriptions, up to 20s more; 28s total, under Coolify's 30s kill;
  CMD uses `exec` so node gets the signal) and exits. The listener stays open until the process
  exits: closing it earlier refuses requests Traefik still sends (502). `keepAliveTimeout` is
  95s, above Traefik's 90s idle timeout, so Traefik never reuses a socket Node just closed. The web container
  (`client/drain-entrypoint.sh`) keeps nginx up `SHUTDOWN_DRAIN_SECONDS` (8s), then sends it
  QUIT (graceful). Keep both.
- **Stale tabs** reload on `vite:preloadError` (missing hashed chunk after a deploy), at most
  once a minute (`main.jsx`).

## Code Quality Standards

- **Linting**: Must pass `npm run lint`. ESLint is configured to allow `motion` prefixes and handle Service Worker globals.
- **Testing**: All changes must pass `npm run test:all` before being merged.
- **Type Checking**: Server-side logic must adhere to TypeScript strict mode.
- **Commit Messages**: Every commit must include a short descriptive summary with bullet-point changelog explaining the "What/Why".

## Development Agent Mandate

Before proposing changes or merging code:
1. Proactively check for linting errors: `npm run lint:client`
2. Run full test suite: `npm run test:all`
3. Run local security checks if modifying sensitive areas (auth, encryption, database):
   - Secret detection: `docker run -v $(pwd):/path zricethezav/gitleaks:latest detect --source=/path`
   - SAST scan: `docker run --rm -v $(pwd):/src semgrep/semgrep semgrep --config=auto /src`
4. Verify Docker deployment impact and `docker-compose.yml` compliance
5. Ensure `.env.example` remains updated with any new variables
6. Maintain `app.set('trust proxy', true)` and Service Worker API bypass in any infrastructure changes
7. Check bundle size impact if adding new client dependencies: `cd client && npm run build`

## Product analytics (OpenLens)

The client reports usage to OpenLens (`client/src/openlens.js`, https://openlens.philapps.com). The whole app is under `data-openlens-mask`, so no decrypted text ever leaves the browser, and input values are never captured. Since OpenLens 0.15, clicks also send the `title` / `aria-label` of the clicked element (or a labelled ancestor) even under `data-openlens-mask`: keep these attributes static ("Delete task"), never user data such as entry text. If one must carry user data, put `data-openlens-mask="all"` on that element.

- When you add, rename or remove a user-facing feature, update `openlens.features.yaml` (entry points, success event) in the same change, and add `data-feature="<key>"` to its main control. Then run `openlens-cli features lint --src client/src`.
- Releases: `.github/workflows/openlens-release.yml` records each push to main in OpenLens (release = first 7 chars of the commit, as the SDKs send it). Do not remove it. After each deploy, read `release_report` through the OpenLens MCP server; when the verdict is `regressed`, read its evidence, fix the cause or roll back, say so in the change that follows, and do not ship further features on top of it.
- Flags: remove those the MCP tool `stale_flags` reports in `ready_to_remove`, both in OpenLens (`openlens-cli flags delete <key>`) and the `isEnabled` branch in the code (keep the path users now get when it is on for everyone, drop it when off).
- `openlens-cli verify` lists the release layers that are active; keep them all active.
- Statistics are anonymous for everyone (#352): `cookieless`, no replay, no `identify`, no user id from the server (`openlens-anonymous.test.ts`). Never send ids, names, emails or content. `PrivacyPolicyView.jsx` says what is collected: change both together.
- No admin page, script or log may show a user's content: counts only. The privacy page promises it.
- Build-time config: `VITE_OPENLENS_HOST` and `VITE_OPENLENS_KEY` (a public capture key). Without them the SDK is not loaded.
- The browser SDK is initialised by `client/src/openlens.js` itself (no `data-key`), so that its `traceparent` wrapper covers calls to the `VITE_API_URL` origin. The CORS still allows `x-openlens-session`, which older bundles send.
- Source maps: Vite builds them `hidden` (no `sourceMappingURL`); `client/Dockerfile` moves them to `/openlens-sourcemaps` (never served by nginx) with `RELEASE` and `HOST`, and `client/openlens-sourcemaps.sh` (nginx `/docker-entrypoint.d/`) uploads them at container start when `OPENLENS_SOURCEMAP_TOKEN` (OpenLens API token, write scope) is set in Coolify. Never serve the maps.
- Server side (`server/src/openlens.ts`, SDK `@openlens-obs/node` from npm, an ES module loaded through `require(esm)`): route stats, runtime health, outgoing calls per host (Resend, Whisper) and server errors. `OPENLENS_HOST` / `OPENLENS_KEY` at runtime, defaulting to the `VITE_` values; off under tests. A route that catches its own error and answers 5xx must call `lensCapture(error, req)`. Release = first 7 chars of `SOURCE_COMMIT`, as in the browser. To update the SDK, bump `@openlens-obs/node` (Renovate does it).

## Database backups (automatic)

Coolify backs up **journal-postgres-19** itself (Backups tab of the resource): database `journal`,
every night at 03:23 UTC, `pg_dump` custom format, last 14 kept on the server and a copy in the
Scaleway bucket (S3 storage `Backup_Scaleway`; Coolify shows no retention limit for it). Check the executions there; a healthy
dump is a few MB (4.8 MB on 2026-12-19, 86 entries with audio).

Dump as `postgres`: `app_user` is subject to RLS, so a dump made with it is empty.

**Check that a backup restores**, monthly and before a Postgres major: download the dump from Scaleway to a machine
with Docker and this repository, then `sh scripts/check-backup.sh <file>`, typing `ENTRY_ENCRYPTION_KEY` from the copy
kept outside the server (and `LEGACY_ENCRYPTION_KEY=... ` in front while it reports old formats). Never in GitHub
Actions: the repository is public, CI only runs it on fake data. Real restores done:

| Date | Source | Duration | Result |
|------|--------|----------|--------|
| none yet | | | |

Restore: create the `app_user` role first (the dumps carry grants to it), then
`pg_restore -U postgres -d journal --clean --if-exists <file>.dmp` into the resource (Coolify's
"Import backup" does the same). Entry text and audio are encrypted inside the dump; a restore
also needs the encryption key(s).

## Database Backup Safety

**CRITICAL: Always dump to the HOST filesystem, never inside the container.**

```bash
# CORRECT — dump redirected to host
docker exec <pg-container> pg_dump -U postgres journal > ~/journal_backup_$(date +%Y%m%d).sql

# WRONG — /tmp is ephemeral; file is lost when the container is removed
docker exec -it <pg-container> bash -c "pg_dump -U postgres journal > /tmp/backup.sql"
```

**Procedure for PostgreSQL major version upgrades:**

1. Dump to host: `docker exec <pg-container> pg_dump -U postgres journal > ~/journal_backup.sql`
2. Verify file exists and is non-empty on the **host**: `ls -lh ~/journal_backup.sql`
3. Stop stack and remove volume: `docker-compose down -v`
4. Deploy new PG version: `docker-compose up -d --build db` (locally; in production, see below)
5. Restore: `docker exec -i <new-pg-container> psql -U postgres journal < ~/journal_backup.sql`
6. Bring up remaining services: `docker-compose up -d`

**In production (done for 17 → 19 on 2026-12-19):** create a new Coolify PostgreSQL resource
with the new image and the same `postgres` password; create `app_user` with the `DATABASE_URL`
password; take a fresh backup of the old resource and "Import backup" it (server path); compare
row counts; point `DATABASE_URL` / `DATABASE_ADMIN_URL` at the new host and redeploy journal-api
(rolling); recreate the backup schedule; stop the old resource, delete it a few days later.
Boot used to run `drizzle-kit push`; on Postgres 19, drizzle-kit 0.31 asked to re-add
`entry_audio`'s unique constraint (which exists) and aborted, so schema changes would not have
applied. Hence the versioned migrations (`src/scripts/migrate.ts`, since 2026-12-19).

**Why container `/tmp` is dangerous**: It lives in the container's writable layer and is destroyed when the container is removed. It survives `docker stop` but not `docker rm` or a stack redeploy.

## Important Notes

- **One entry per day**: Database constraint prevents duplicate entries for same user/date
- **RLS is enforced**: Without proper RLS, authentication is worthless; always verify RLS policies are applied
- **Docker is recommended**: Local setup is complex; use Docker for consistent environment with automatic seeding
- **Admin URL for migrations**: `DATABASE_ADMIN_URL` (superuser) needed for schema changes; `DATABASE_URL` (restricted) used by app
- **Production is automatic**: Merging to main automatically deploys; always test thoroughly before pushing
- **Never modify docker-compose.yml port mappings**: Port mappings break Coolify routing. Use `docker-compose.override.yml` for local development only
- **Origin consistency matters**: Use `http://localhost:5173` to avoid Better Auth cookie/origin issues
- **Renovate runs npm `<12`** (`constraints` in `renovate.json`): npm 12 refuses registry tarballs with `bundleDependencies` (`@tailwindcss/oxide-wasm32-wasi`) in `--package-lock-only`, so Tailwind lockfile updates fail with `EALLOWREMOTE` (npm/cli#9800). Remove it once npm/cli#9819 ships; never use `allow-remote=all`.
- **`.trivyignore` is empty on purpose** (2026-12-19): add an entry only for a finding checked to be unexploitable, with the reason.
