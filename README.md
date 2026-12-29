# <img src="client/public/favicon.svg" width="40" height="40" alt="Journal Logo" style="vertical-align: bottom;" /> Journal App (Vibe Coding Project)

[![CI](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/ci.yml/badge.svg)](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/ci.yml)
[![Docker Validation](https://img.shields.io/github/actions/workflow/status/Philippe-arnd/JournalVibecoded/weekly-full-pipeline.yml?job=%F0%9F%90%B3+Docker+Validation&label=Docker+Validation)](https://github.com/Philippe-arnd/JournalVibecoded/actions/workflows/weekly-full-pipeline.yml)
[![Latest Release](https://img.shields.io/github/v/tag/Philippe-arnd/JournalVibecoded?label=release&color=blue)](https://github.com/Philippe-arnd/JournalVibecoded/releases)

A personal journaling PWA that makes daily reflection an easy habit: a guided 4-section flow (Professional, Personal, Learning, Gratitude), voice dictation transcribed by a self-hosted whisper, and entries encrypted at rest on the server. Live at [journal.philapps.com](https://journal.philapps.com).

## ✨ Features

-   **Guided 4-step flow**, one card per section, auto-saved.
-   **Voice dictation**: the text appears a few seconds after you stop; the recording is kept with the entry and downloaded only when played.
-   **Private**: transcription runs on our own server (no third-party AI); text and audio are encrypted at rest (AES-256-GCM) with a key the server holds, which protects a stolen copy and is not end-to-end encryption; usage statistics are anonymous, without cookies, and never include content.
-   **Timeline, calendar and streaks**, with an encrypted local cache so the timeline shows at once.
-   **Yours to take away**: export the whole journal, recordings included, as a ZIP readable without the app, and import it into any instance ([format](docs/journal-archive.md)).
-   **Installable PWA** with an offline app shell.

## 📚 Docs

-   [`CLAUDE.md`](CLAUDE.md): architecture, deployment (Coolify, zero-downtime rules), encryption, backups. The reference for contributors and agents.
-   [`docs/journal-archive.md`](docs/journal-archive.md): the export format, for people and programs that want to read it.
-   [`docs/`](docs/): incident notes and progress log; [`docs/archive/bmad-output/`](docs/archive/bmad-output/) holds the original B-MAD planning documents (January 2026, no longer up to date).

## 🚀 Tech Stack

-   **Frontend**: React 19, Vite, Tailwind CSS 4.0, Framer Motion
-   **Backend**: Node.js (Express), Better Auth, Drizzle ORM
-   **Database**: PostgreSQL 17
-   **Speech-to-text**: self-hosted whisper (faster-whisper, CPU)
-   **Tools**: Docker, Vitest, VS Code

## 🛠 Setup



To run the application locally:



1.  Clone the repo.

2.  Install root dependencies:

    ```bash

    npm install

    ```

3.  Configure your `.env` file (see `.env.example`). **Important**: Use two database variables:

    -   `DATABASE_URL`: For the restricted application user (subject to RLS).

    -   `DATABASE_ADMIN_URL`: For the superuser (migrations and admin tasks).

4.  Create a `docker-compose.override.yml` for local port mapping:

    ```yaml

    services:

      server:

        ports: ["3000:3000"]

      client:

        ports: ["5173:80"]

    ```

5.  Launch the environment:

    ```bash

    docker-compose up -d --build

    ```

6.  Apply RLS policies and migrations:

    ```bash

    npm run --prefix server db:migrate

    npm run --prefix server db:rls

    ```

7.  Run tests:

    ```bash

    npm run test:all

    ```



Access the app at [http://localhost:5173](http://localhost:5173).