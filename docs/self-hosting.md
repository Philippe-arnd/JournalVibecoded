# Host your own Journal

You need a machine with Docker (Compose 2.24 or later) and OpenSSL, and about 1 GB of memory; 3 GB with dictation. No account anywhere else, nothing to build.

No machine of your own, or a Postgres already? Go to [On a platform, or with your own Postgres](#on-a-platform-or-with-your-own-postgres).

## Install

```bash
mkdir journal && cd journal
curl -fsSL https://github.com/Philippe-arnd/JournalVibecoded/releases/latest/download/journal-selfhost.tar.gz | tar -xz
sh scripts/setup.sh              # writes .env, with fresh secrets
docker compose up -d             # http://localhost:8080
```

That is for this machine only. For a real address, give it to `setup.sh`, in one of these ways:

```bash
sh scripts/setup.sh https://journal.example.org --with-https   # nothing else uses ports 80 and 443
sh scripts/setup.sh https://journal.example.org                # you already have a reverse proxy
```

**Copy `ENTRY_ENCRYPTION_KEY` from `.env` to a place outside this server now**, a password manager for example. It encrypts the entries and recordings. Without it nobody can read them again, not even from a backup.

The images are `ghcr.io/philippe-arnd/journalvibecoded-server` and `-client`, for amd64 and arm64 (ARM servers, Raspberry Pi with a 64-bit system). To build them yourself instead, clone the repository, run the same `setup.sh` in it, then `docker compose up -d --build`.

## Create your account

Without email set up, sign-up is closed and accounts are created here:

```bash
docker compose exec server ./node_modules/.bin/tsx src/scripts/user.ts create you@example.com
docker compose exec server ./node_modules/.bin/tsx src/scripts/user.ts reset-password you@example.com
```

Each prints a password. Change it in the settings after signing in.

To let people sign up by themselves, fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM` in `.env`, then run `docker compose up -d`. Any email provider that offers SMTP works. Anyone who can reach the app can then create an account.

## Open it to other devices

**With `--with-https`**, there is nothing more to do: point the domain name at the machine and open ports 80 and 443. A Caddy container gets the certificate and renews it. To add it later, append `:docker-compose.caddy.yml` to `COMPOSE_FILE` in `.env`.

**With your own proxy**: the app only listens on the machine itself. Put a reverse proxy that handles HTTPS (Caddy, nginx, Traefik…) in front of `127.0.0.1:8080`, and set the address in `.env`:

```bash
APP_URL=https://journal.example.org
```

Then `docker compose up -d`. The proxy must set `X-Forwarded-For` to the visitor's address, replacing what the visitor sent: sign-in attempts are limited per address. Browsers allow the microphone and the installed app only over HTTPS or on `localhost`.

## On a platform, or with your own Postgres

Anything that runs containers will do: Coolify (what runs our own instance), Dokploy, CapRover, plain `docker run`… You need two containers on the same private network, and a Postgres. The containers keep nothing on their disk.

| | API | Web client |
|---|---|---|
| Image | `ghcr.io/philippe-arnd/journalvibecoded-server:latest` | `ghcr.io/philippe-arnd/journalvibecoded-client:latest` |
| Or build | the `Dockerfile` in `server/` | the `Dockerfile` in `client/` |
| Port | 3000, or `PORT` | 80, or `PORT` |
| Health check | `GET /health` | `GET /`; `GET /api/health` also checks the API |
| Time to stop | 30 seconds after `SIGTERM` | 20 seconds |
| Open to the internet | no | yes, over HTTPS |
| Copies | one (two during an update is fine) | as many as you like |

The web client forwards `/api` and `/mcp` to the API, so one address is enough. It looks for the API at `journal-api:3000`: give the API container that network name, or set `API_ADDRESS` (`host:port`) on the web client. If the platform puts the API on its own public address instead, build the client with `VITE_API_URL` set to it, and use it as `BETTER_AUTH_URL`.

Variables of the API, all required:

| Variable | Value |
|---|---|
| `DATABASE_URL` | `postgresql://app_user:<a new password>@<host>:5432/<database>`: the app's restricted role |
| `DATABASE_ADMIN_URL` | same host and database, with the role that owns the database: migrations |
| `CLIENT_URL` | the exact address people type, with `https://` |
| `BETTER_AUTH_URL` | the same address, unless the API has its own |
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32` |
| `ENTRY_ENCRYPTION_KEY` | `openssl rand -base64 32`. **Keep a copy elsewhere**: nothing can be read without it |

Set `WHISPER_URL` too: empty for no dictation, else the address of a [whisper-asr-webservice](https://github.com/ahmetoner/whisper-asr-webservice). Email uses the same variables as below.

You do not create the `app_user` role: the first start does, with the password in `DATABASE_URL`. If a setting is missing or wrong, the API stops at once and its log lists all of them.

**First account.** With a terminal in the API container, use the command above without `docker compose exec server`. Without one, set `FIRST_USER_EMAIL` and `FIRST_USER_PASSWORD` (8 characters or more), start, sign in, change the password, then remove both variables.

### A managed database

- Postgres 19 is what we test and run.
- The role in `DATABASE_ADMIN_URL` must own the database and be allowed to create roles. It does not need to be a superuser. If it cannot create roles, create `app_user` yourself (`LOGIN`, with a password), then start.
- Two different roles are needed: with the same one in both variables, nothing would separate one person's rows from another's, and the start is refused unless that role is a superuser.
- TLS: add `?sslmode=verify-full` to both addresses. If your provider signs with its own authority, put its certificate in the container and add `&sslrootcert=/path/to/ca.pem`.
- Use the direct address, not a connection pooler, in `DATABASE_ADMIN_URL`. Both must name the same host for the role to be created for you; otherwise, create it yourself.
- To check a backup, tell the script the name of the owner: `POSTGRES_USER=<owner> sh scripts/check-backup.sh <file>`.

## Dictation (optional)

Without it the journal works, and voice notes can still be recorded and played. To have them transcribed on your server, in `.env`:

1. add `:docker-compose.yml` at the end of the `COMPOSE_FILE` line;
2. set `WHISPER_URL=http://whisper:9000`.

Then `docker compose up -d`. The first start downloads a model of about 500 MB.

With or without it, each person can turn on live dictation in Settings (beta): speech is recognized in their own browser, in French, German, English, Spanish or Italian. The files come from your server, and nothing has to be set up.

## Connect your tools (optional)

Settings → External access gives tokens for the [API](api.md), for AI agents (MCP, at `<your address>/mcp`) and for a [daily copy of the text](mirror.md) on another machine. Each person decides for their own journal, and it is off until they turn it on.

## Back up

Two things, kept in two different places outside this server:

1. `ENTRY_ENCRYPTION_KEY`, once.
2. The database, every day:

```bash
docker compose exec -T db pg_dump -U postgres -Fc journal > journal-$(date +%F).dump
```

**Check that a backup can be restored**, once a month and before a major Postgres upgrade:

```bash
sh scripts/check-backup.sh journal-2026-12-29.dump
```

It asks for the encryption key: type the copy you keep elsewhere, since it is what you would have left after a disaster. It restores the file into a temporary database, decrypts every entry and recording, prints counts only, deletes the copy, and ends with `BACKUP OK`. Anything else means that the backup cannot be trusted.

## Restore

On a new machine, install as above but stop before `docker compose up`, and put your saved `ENTRY_ENCRYPTION_KEY` in `.env`. Then, on a new machine or the same one:

```bash
docker compose stop server       # nothing to stop on a new machine
docker compose up -d --wait db
docker compose exec -T db pg_restore -U postgres -d journal --clean --if-exists --no-owner --exit-on-error < journal-2026-12-29.dump
docker compose up -d
```

This replaces what is in the database. (In a clone, add `--build` to the last command.)

## Upgrade

Back up first, then:

```bash
docker compose pull && docker compose up -d
```

In a clone: `git pull && docker compose up -d --build`. To stay on a release, or go back to `latest`, change `JOURNAL_VERSION` in `.env`. If the release notes say that the Compose files changed, run the `curl` line of the installation again in the same folder: it leaves your `.env` alone.

The database is updated at start. Read the [release notes](https://github.com/Philippe-arnd/JournalVibecoded/releases) first. A new major version of Postgres cannot open the files of the previous one: back up before, restore after.

## Move in, or out

Settings → Your data → Export my journal gives one ZIP with every entry and recording. Import it on the other instance, in the same place. It works both ways, with any account. (What was deleted, the activity log and the tokens stay behind.) The [format](journal-archive.md) is documented.

## If you change the code

The licence is the [GNU AGPL-3.0](../LICENSE): people who use your version over a network must be offered its source. Set `VITE_SOURCE_URL` in `.env` to where it is, and the links in the app follow.
