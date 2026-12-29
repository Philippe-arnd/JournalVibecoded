# Host your own Journal

You need a machine with Docker (with Compose), Git and OpenSSL, and about 1 GB of memory; 3 GB with dictation. No account anywhere else.

## Install

```bash
git clone https://github.com/Philippe-arnd/JournalVibecoded.git journal && cd journal
sh scripts/setup.sh              # writes .env, with fresh secrets
docker compose up -d --build     # http://localhost:8080
```

**Copy `ENTRY_ENCRYPTION_KEY` from `.env` to a place outside this server now**, a password manager for example. It encrypts the entries and recordings. Without it nobody can read them again, not even from a backup.

## Create your account

Without email set up, sign-up is closed and accounts are created here:

```bash
docker compose exec server ./node_modules/.bin/tsx src/scripts/user.ts create you@example.com
docker compose exec server ./node_modules/.bin/tsx src/scripts/user.ts reset-password you@example.com
```

Each prints a password. Change it in the settings after signing in.

To let people sign up by themselves, fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM` in `.env`, then run `docker compose up -d`. Any email provider that offers SMTP works. Anyone who can reach the app can then create an account.

## Open it to other devices

The app only listens on the machine itself. Put a reverse proxy that handles HTTPS (Caddy, nginx, Traefik…) in front of `127.0.0.1:8080`, and set the address in `.env`:

```bash
APP_URL=https://journal.example.org
```

Then `docker compose up -d`. The proxy must set `X-Forwarded-For` to the visitor's address, replacing what the visitor sent: sign-in attempts are limited per address. Browsers allow the microphone and the installed app only over HTTPS or on `localhost`.

## Dictation (optional)

Without it the journal works, and voice notes can still be recorded and played. To have them transcribed on your server, in `.env`:

```bash
COMPOSE_FILE=docker-compose.app.yml:docker-compose.yml
WHISPER_URL=http://whisper:9000
```

Then `docker compose up -d`. The first start downloads a model of about 500 MB.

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
docker compose up -d --build
```

This replaces what is in the database.

## Upgrade

Back up first, then:

```bash
git pull && docker compose up -d --build
```

The database is updated at start. Read the [release notes](https://github.com/Philippe-arnd/JournalVibecoded/releases) first. A new major version of Postgres cannot open the files of the previous one: back up before, restore after.

## Move in, or out

Settings → Your data → Export my journal gives one ZIP with every entry and recording. Import it on the other instance, in the same place. It works both ways, with any account. (What was deleted, the activity log and the tokens stay behind.) The [format](journal-archive.md) is documented.

## If you change the code

The licence is the [GNU AGPL-3.0](../LICENSE): people who use your version over a network must be offered its source. Set `VITE_SOURCE_URL` in `.env` to where it is, and the links in the app follow.
