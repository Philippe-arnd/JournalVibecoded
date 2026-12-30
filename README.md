# <img src="client/public/favicon.svg" width="40" height="40" alt="Journal Logo" style="vertical-align: bottom;" /> Journal App (Vibe Coding Project)

[![CI](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/ci.yml/badge.svg)](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/ci.yml)
[![Docker Validation](https://img.shields.io/github/actions/workflow/status/Philippe-arnd/JournalVibecoded/weekly-full-pipeline.yml?job=%F0%9F%90%B3+Docker+Validation&label=Docker+Validation)](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/weekly-full-pipeline.yml)
[![Latest Release](https://img.shields.io/github/v/tag/Philippe-arnd/JournalVibecoded?label=release&color=blue)](https://github.com/Philippe-arnd/JournalVibecoded/releases)

A personal journaling PWA that makes daily reflection an easy habit: a guided 4-section flow (Professional, Personal, Learning, Gratitude), voice dictation transcribed by a self-hosted whisper, and entries encrypted at rest on the server. Live at [journal.philapps.com](https://journal.philapps.com).

## ✨ Features

-   **Guided 4-step flow**, one card per section, auto-saved.
-   **Voice dictation**: the text appears a few seconds after you stop; the recording is kept with the entry and downloaded only when played. As an option (beta), it appears while you speak, recognized on your own device.
-   **Private**: transcription runs on our own server (no third-party AI); text and audio are encrypted at rest (AES-256-GCM) with a key the server holds, which protects a stolen copy and is not end-to-end encryption; usage statistics are anonymous, without cookies, and never include content.
-   **Timeline, calendar and streaks**, with an encrypted local cache so the timeline shows at once.
-   **Yours to take away**: export the whole journal, recordings included, as a ZIP readable without the app, and import it into any instance ([format](docs/journal-archive.md)). Delete your account and all its data from the settings.
-   **Open to your own tools, if you want**: a documented [API](docs/api.md), an MCP server that claude.ai and other AI assistants connect to in a few clicks, and a [script that copies your text](docs/mirror.md) to your own folder every day. Off by default; everything they do is listed and can be undone.
-   **Nothing lost by mistake**: a deleted day can be brought back for 30 days.
-   **Installable PWA** with an offline app shell.

## 🚫 What it does not do

-   **No AI coach.** The "Insights" are a fixed library of short texts. The app analyses nothing you write.
-   **No end-to-end encryption.** The server holds the key, and needs the audio to transcribe it.
-   **No sharing, no offline writing, no reminders.**

## 🤝 What the maintainer commits to

-   One person maintains this in their free time: help is given when possible, without a guaranteed delay.
-   Flaws that expose people's data come before everything else ([how to report one](SECURITY.md)).
-   On [journal.philapps.com](https://journal.philapps.com), nobody uses the encryption key to read what people write. Its [privacy page](https://journal.philapps.com/privacy) says what is stored.
-   You can always leave with everything, and run the app yourself.

## 🏠 Host your own

With Docker, nothing to build:

```bash
mkdir journal && cd journal
curl -fsSL https://github.com/Philippe-arnd/JournalVibecoded/releases/latest/download/journal-selfhost.tar.gz | tar -xz
sh scripts/setup.sh
docker compose up -d             # http://localhost:8080
```

No outside account is needed: email and dictation are optional, and HTTPS can come with it. [The guide](docs/self-hosting.md) covers accounts, HTTPS, backups, restore and upgrades, and [hosting platforms or your own Postgres](docs/self-hosting.md#on-a-platform-or-with-your-own-postgres); CI follows it in an empty folder.

## 🛠 Change it

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to run, test and propose a change.

## 📚 Docs

-   [`CLAUDE.md`](CLAUDE.md): architecture, encryption, zero-downtime rules, how our own instance is deployed. The reference for contributors and agents.
-   [`docs/self-hosting.md`](docs/self-hosting.md): install (Docker Compose, a platform, a managed Postgres), back up, restore, upgrade.
-   [`docs/api.md`](docs/api.md): the API and MCP, with tokens. [`docs/build-a-front-end.md`](docs/build-a-front-end.md): your own interface, from a sandbox.
-   [`docs/mirror.md`](docs/mirror.md): keep a copy of the text, automatically.
-   [`docs/journal-archive.md`](docs/journal-archive.md): the export format, for people and programs that want to read it.
-   [`docs/`](docs/): incident notes and progress log; [`docs/archive/bmad-output/`](docs/archive/bmad-output/) holds the original B-MAD planning documents (January 2026, no longer up to date).

## 🚀 Tech Stack

-   **Frontend**: React 19, Vite, Tailwind CSS 4.0, Framer Motion
-   **Backend**: Node.js (Express), Better Auth, Drizzle ORM
-   **Database**: PostgreSQL 19
-   **Speech-to-text**: self-hosted whisper (faster-whisper, CPU); live, in the browser: [TinyASR](https://github.com/dkaraush/tinyasr) (WebAssembly)
-   **Tools**: Docker, Vitest, VS Code

## 📄 License

[GNU AGPL-3.0](LICENSE). You can run, change and share it. If you offer a changed version over a network, you must offer its source too: set `VITE_SOURCE_URL` so that the links in the app point to it. The speech engine and its language packs are third-party files under their own licences: [client/speech/NOTICE](client/speech/NOTICE). Releases before 2026-12-29 were published under the MIT licence and stay available under it.
