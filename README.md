# mylife — your life in weeks

A tiny, fully-local memory app. Every box is one week of your life.
Mark the weeks that mattered — first date, first freelance money, a staycation video —
and look back at them later.

## Run it

```
node server.js
```

Then open http://localhost:4321. No login, no account, no dependencies.

## Where your stuff lives

Everything is stored in the `data/` folder next to the app:

```
data/
├── me.json                  your name, birth date, settings + profile list
└── profiles/<id>/           one self-contained folder per profile
    ├── db.json              that profile's memories (plain JSON)
    ├── media/               its photos & videos, as plain files
    └── archive/<stamp>/     archived snapshots (db.json + media/)
```

**Backup = copy the `data/` folder.** A single profile folder is also a
complete, portable thing on its own.

### Archiving & deleting

- `settings → profiles → archive` moves a profile's memories + media into its
  own `archive/<timestamp>/` folder. The profile stays, empty.
- `settings → profiles → delete` archives first, then removes the profile from
  the list. Its folder and archives remain on disk — nothing is ever deleted.
- To restore an archive: copy its `media/*` back into the profile's `media/`
  and its memories back into the profile's `db.json`.

## How to use

- Click any week → see its days and memories, or add a new one
- A memory has a date (day-precise), emoji, title, optional note, optional end date
  (nice for multi-day trips), and any number of photos/videos
- Weeks with memories show up as labeled pills on the grid; birthdays are added automatically
- `settings` lets you change your name / birth date

## Notes

- Videos stream with range support, so seeking works
- HEIC photos (iPhone default) may not render in Chrome — export as JPEG from
  Photos, or use Safari
