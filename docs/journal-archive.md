# The journal archive

What "Export my journal" (Settings, "Your data") gives you: one ZIP file with your whole journal. It is **not encrypted**: keep it somewhere safe.

| In the archive | What it is |
|---|---|
| `entries/YYYY-MM-DD.md` | One page per day, readable in any text editor |
| `audio/YYYY-MM-DD-section.webm` (or `.m4a`, `.ogg`…) | Your recordings, playable in any media player |
| `journal.json` | Everything, exactly: this is what an import reads |
| `README.txt` | The same explanations, for whoever opens the file without this page |

Unzip, edit and zip again if you like: only `journal.json` and the recordings it names are read by an import. The Markdown pages are a copy for reading, changing them changes nothing.

## journal.json

Described by [`journal-archive.schema.json`](journal-archive.schema.json).

```json
{
  "format": "journal-export",
  "version": 1,
  "exportedAt": "2026-12-29T18:00:00.000Z",
  "appVersion": "1a2b3c4",
  "days": [
    {
      "date": "2026-12-28",
      "entry": {
        "completed": true,
        "createdAt": "2026-12-28T20:01:02.003Z",
        "updatedAt": "2026-12-28T20:05:06.007Z",
        "professionalRecap": "<div>Shipped it.</div>",
        "personalRecap": null,
        "learningReflections": null,
        "gratitude": "Coffee",
        "aiFeedback": null,
        "aiCitedEntries": null
      },
      "recordings": [
        { "section": "gratitude", "file": "audio/2026-12-28-gratitude.webm", "mimeType": "audio/webm;codecs=opus", "size": 48213 }
      ]
    }
  ],
  "milestones": [],
  "unreadable": []
}
```

- `date` is the day in your time zone. Every other time is UTC.
- Texts are HTML, as the editor writes them. A program that shows them must clean them first.
- `entry` is `null` for a day that only has recordings.
- `unreadable` lists what the server could not decrypt. Those texts are `null` and those recordings are absent.
- `recordingsNotIncluded` is only in a `journal.json` written without the recordings, by the [mirror](mirror.md): it lists the ones left out.

## Importing

- The app checks the whole file before it adds anything. A damaged, incomplete or foreign file changes nothing.
- Days that already have an entry or a recording are left as they are, and listed. Importing the same file twice adds nothing the second time.
- Days are added one by one, each complete. If the connection drops, import the same file again: the missing days are added.
- A `journal.json` alone can be imported too, for the texts. Import a ZIP first if you have one: days already there are skipped.
- Limits: 3 MB per recording (as in the app) and 32 MB per day.

## Compatibility

A newer app always reads older archives. `version` changes only when an older app would misread the file; new optional fields can appear without a new version, so ignore what you do not know.
