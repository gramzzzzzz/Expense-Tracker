# Expense Tracker ("Ledger")

Offline-first web app that replaces the "Expenses" Google Sheet. Design: *Expense Tracker — Design Document*
(Google Doc). This README covers running, testing and what is built so far.

## Run

```sh
docker compose up -d --build        # builds, runs every test, serves on 127.0.0.1:8001
# cloudflared ingress: ledger.<domain> → http://localhost:8001
scripts/check_cloudflare.sh https://ledger.<domain>   # design doc 12.1 checklist
```

Open the address and set a password (the default category list is created; accounts and means are yours to add,
either in Settings or straight from the entry form). On the phone use **Add to Home Screen / Install**.

## Importing the old Google Sheet (one time)

Download the sheet (File → Download → Microsoft Excel), then on the server machine:

```sh
pip install openpyxl            # only dependency of the script
python scripts/import_sheet.py Expenses.xlsx --url http://localhost:8001
```

It shows a totals check against the sheet, asks for a date for each undated row, which spelling variants to merge
and what to call each trip-style section (it becomes a tag), lists accounts it will create, and writes nothing
until you confirm. `--dry-run` only shows what would happen. Running it again only adds rows that aren't in the
app yet. It sets no categories: the app learns them from what you enter. Use the local address, not the Cloudflare
one, if Cloudflare Access is in front of the app. On macOS with Colima, bind-mounted data must live under `$HOME`.

Environment: `ET_DATA_DIR` (/data), `ET_COOKIE_SECURE` (true behind HTTPS), `ET_SESSION_DAYS` (90),
`ET_SECRET_KEY` (optional; otherwise `data/secret.key`), `ET_FX_ONLINE`, `PUID`/`PGID`.

## Develop

```sh
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r backend/requirements-dev.txt
cd backend && PYTHONPATH=. ../.venv/bin/python -m pytest -q          # sync merge, convergence property test, API
cd frontend && npm ci && npx vitest run && npm run build              # unit tests + build
ET_DATA_DIR=/tmp/et ET_STATIC_DIR=$PWD/frontend/dist PYTHONPATH=backend .venv/bin/uvicorn app.main:app --port 8001
node frontend/e2e/offline.e2e.cjs     # needs a fresh data dir; PLAYWRIGHT=<path to playwright> BASE=...
```

`npm run dev` proxies `/api` to port 8001.

## Status

All six milestones of the design doc are built:

* **Foundation**: auth, offline-first sync (outbox, per-field clocks, conflict log, refused changes kept for retry),
  PWA shell, nightly server backups (`data/backups`, 30 kept).
* **Import**: one-time script `scripts/import_sheet.py` (see above).
* **Entry**: Spent / Received / Transfer, autocomplete with inline completion, autofill with Undo, strict accounts,
  means list, optional category (never on transfers), currencies with on-demand rates (Frankfurter, cached per
  currency and date; "Rate needed" offline, filled in later), breakdown lines, tags, split / expect money back,
  settling expected money, search (`#tag`, `>1000`), month/year picker, month notes.
* **Tags**: create/edit, pin (top of Tags, sidebar, one-tap chip in the entry form), apply only when picked / between dates / always, defaults (currency, fixed rate, means,
  account, category), tag page (net cost, months, where it went, paid to, still expected), add past entries.
* **Expected money**: both directions, optional date, partial settlement, one payment settling several items,
  write-off.
* **Notifications** (in the app only, no push), backup file of unsynced changes with chosen location + restore,
  .xlsx export in the sheet's layout, insights, settings for accounts / means / categories / notifications.

Not built: the desktop spreadsheet-style inline entry row (the desktop uses the same entry dialog, opened with N).

Tests use made-up data only. `pytest` (30, including the import script and export on a generated sample sheet:
`backend/tests/sample_sheet.py`), `vitest` (25), end-to-end `frontend/e2e/{offline,features}.e2e.cjs` (`features`
needs full Chromium: Playwright's headless shell crashes on File System Access writes).

## Implementation notes that refine the design doc

* **One `records` table** (entity, id, data JSON, clocks JSON, seq) instead of one SQL table per entity.
  Sync, merge and pull are one code path; validation lives in `backend/app/domain/entities.py`.
* **Record-level rules are checked on each op's own values, not on the merged state.** The convergence
  property test showed that rejecting an op because of the merged state makes the result depend on the order
  ops arrive in. Field values are always validated; full creates also get record rules (required fields,
  transfer has no category and two different accounts). Incomplete records are kept and simply not counted.
* The backup file's handle is kept in its own IndexedDB database (`ledger-handles`), not in the synced one; if the
  browser can't store it, the app keeps it in memory and asks to choose the location again after a restart.
* Field clocks are stored as `[hlc, seq, device]`; a replaced value is logged as a conflict only when the two
  devices had not seen each other's change.
