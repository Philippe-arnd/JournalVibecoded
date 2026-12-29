# Keep a copy of your journal, automatically

An export button only helps if someone clicked it in time. `scripts/journal-mirror.mjs` fetches the text of your journal on a schedule and writes it to a folder you control, one Markdown page per day, readable in Obsidian or any notes app.

Your machine fetches the copy. The server never stores the address or the keys of your storage.

## What you get

| File | Content |
| --- | --- |
| `entries/YYYY-MM-DD.md` | One page per day, with its sections |
| `journal.json` | All the text in one file. Import it in any instance: Settings, Your data, Import |
| `deleted/YYYY-MM-DD.md` | Pages of days you deleted in the app: moved aside, never erased |

- **Recordings are not included.** Each page says which sections have one. Only the export made in the app (Settings, Your data) holds them: make one from time to time.
- **No change, nothing written.** Two runs in a row leave the same files.
- **A failure keeps the previous copy**, says why, and exits with code 1. Files are replaced in one step, never half-written.
- **Your own notes are safe.** The script only replaces or moves pages that carry its mark (`source: journal-mirror` at the top). If you have a note of your own with the same name, it is left alone, and the run ends with an error that names it.
- **It goes one way.** Editing a page does not change your journal, and your edit is lost the next time that day changes.

**The files are not encrypted.** They are only readable by the user running the script, but anyone who gets the folder, or the service that syncs it, can read your journal. Protecting it is up to you: an encrypted disk, a private folder.

## Set it up

1. In the app: Settings, External access. Turn it on and create a token that can **read**.
2. Copy `scripts/journal-mirror.mjs` to your machine. It needs Node.js 20 or later and nothing else.
3. Put the token in a file that only you can read. Never pass it on the command line, where other users of the machine can see it.

```bash
mkdir -p ~/.config/journal && chmod 700 ~/.config/journal
(umask 077 && cat > ~/.config/journal/token)   # paste the token, Enter, then Ctrl-D
```

4. Try it. `JOURNAL_URL` is the address of the API (for the maintainer's instance, `https://api.journal.philapps.com`; on your own server, the address of the app):

```bash
JOURNAL_URL=https://journal.example.org \
JOURNAL_TOKEN_FILE=~/.config/journal/token \
JOURNAL_DIR=~/journal \
node journal-mirror.mjs
```

## Every day with cron

```cron
17 7 * * * JOURNAL_URL=https://journal.example.org JOURNAL_TOKEN_FILE=$HOME/.config/journal/token JOURNAL_DIR=$HOME/journal node $HOME/bin/journal-mirror.mjs >/dev/null
```

Errors go to the mail cron sends you, if your machine sends mail.

## Every day with systemd

`~/.config/systemd/user/journal-mirror.service`:

```ini
[Unit]
Description=Copy my journal

[Service]
Type=oneshot
Environment=JOURNAL_URL=https://journal.example.org
Environment=JOURNAL_TOKEN_FILE=%h/.config/journal/token
Environment=JOURNAL_DIR=%h/journal
ExecStart=/usr/bin/env node %h/bin/journal-mirror.mjs
```

`~/.config/systemd/user/journal-mirror.timer`:

```ini
[Unit]
Description=Copy my journal every day

[Timer]
OnCalendar=daily
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl --user enable --now journal-mirror.timer
systemctl --user list-units --failed     # shows it when the last run failed
```

A token with an expiry stops working on that day: the run then fails and says so. Create a new token and replace the file.

## Get your journal back

In any instance: Settings, Your data, Import, and choose `journal.json`. Days that already have an entry are skipped, nothing is replaced.
