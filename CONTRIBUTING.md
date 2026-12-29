# Contributing

Bug reports, ideas and code are welcome. For a flaw that could put users at risk, read [SECURITY.md](SECURITY.md) first.

## Propose a change

1. For anything larger than a fix, open an issue first, so that nobody builds something that will not be merged.
2. Branch from `main`, and open a **draft** pull request. A green pull request that is not a draft is merged and deployed automatically.
3. Every check must pass. `gate` sums them up.

## Just the interface, or your own

```bash
npm ci && npm ci --prefix client && npm ci --prefix server
npm run build --prefix client
npm run sandbox             # the app and its API with made-up data, in memory: no Docker, no database
```

It prints the address, an account and a token. [Build your own front-end](docs/build-a-front-end.md) starts from there.

## Run it

To use the app, follow [docs/self-hosting.md](docs/self-hosting.md). To change it with hot reload, with Node.js 24 or later:

```bash
npm ci && npm ci --prefix client && npm ci --prefix server
sh scripts/setup.sh
printf 'services:\n  db:\n    ports: ["127.0.0.1:5432:5432"]\n' > docker-compose.override.yml
docker compose -f docker-compose.app.yml -f docker-compose.override.yml up -d db
```

In `server/.env`, set `DATABASE_URL` (user `app_user`) and `DATABASE_ADMIN_URL` (user `postgres`) to `localhost:5432/journal` with the passwords of `.env`, and copy `ENTRY_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`. Then:

```bash
cd server && npm run db:migrate && npm run db:rls && npm run user -- create you@example.com
npm run dev                 # API on http://localhost:3000
npm run dev --prefix ../client    # in another terminal: http://localhost:5173
```

## Test it

```bash
npm run test:all            # infrastructure, client and server; no database to install
npm run lint:client
npm run build --prefix client && npm run build --prefix server
```

CI also checks row level security on a real Postgres, and follows the self-hosting guide in an empty folder (`scripts/self-host-check.sh`).

## Conventions

- The public API (`/api/v1`) only grows: other people's programs call it. After changing `server/src/v1/` or `docs/api.md`, run `npm run docs:generate` and commit the result. CI refuses a breaking change.
- Server in TypeScript, client in JSX.
- Schema changes: edit `server/src/db/schema.ts`, run `npm run --prefix server db:generate`, commit the SQL. Migrations only add: the previous version is still running while a new one starts.
- Never log, report or show what people write or record. Counts only.
- What is collected about usage and what the privacy page says change together.

[CLAUDE.md](CLAUDE.md) holds the detailed notes on the architecture. It is written for coding agents and useful to people too.

## Licence

The project is under the [GNU AGPL-3.0](LICENSE). By contributing, you agree that your contribution is published under the same licence.
