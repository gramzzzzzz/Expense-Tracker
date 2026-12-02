# Expense Tracker ("Ledger")

Offline-first web app that replaces the "Expenses" Google Sheet. Design: *Expense Tracker — Design Document*
(Google Doc). This README covers running, testing and what is built so far.

## Run

```sh
docker compose up -d --build        # builds, runs every test; the app listens on 8001 in the container
# cloudflared ingress: ledger.<domain> → http://expense-tracker:8001 (or localhost:8001 with ports enabled)
scripts/check_cloudflare.sh https://ledger.<domain>   # design doc 12.1 checklist
```

Open the address and set a password (the default category list is created; accounts and means are yours to add,
either in Settings or straight from the entry form). On the phone use **Add to Home Screen / Install**.

## Importing the old Google Sheet (one time)

Download the sheet (File → Download → Microsoft Excel), then on the server machine:

```sh
pip install openpyxl            # only dependency of the script
python scripts/import_sheet.py Expenses.xlsx --url http://localhost:8001   # needs the port published, or run inside the Docker network
```

It shows a totals check against the sheet, asks for a date for each undated row, which spelling variants to merge
and what to call each trip-style section (it becomes a tag), lists accounts it will create, and writes nothing
until you confirm. `--dry-run` only shows what would happen. Running it again only adds rows that aren't in the
app yet. It sets no categories: the app learns them from what you enter. Use the local address, not the Cloudflare
one, if Cloudflare Access is in front of the app. On macOS with Colima, bind-mounted data must live under `$HOME`.


## Configuration

Set in `docker-compose.yml` under `environment:`.

| Variable | Default | What it does |
|---|---|---|
| `TZ` | `Asia/Kolkata` | Container clock: log times and the date in backup file names. Entry dates are unaffected. |
| `ET_COOKIE_SECURE` | `true` | Login cookie only sent over HTTPS. Use `false` only when opening the app over plain `http://`. |
| `ET_SESSION_DAYS` | `90` | Days a device stays signed in; each use extends it. |
| `ET_FX_ONLINE` | `true` | Allow fetching exchange rates (only when a non-INR amount is entered). `false` = type rates by hand. |
| `ET_BACKUPS` | `true` | Nightly database backups (below). `false` turns them off. |
| `ET_SECRET_KEY` | unset | Session-signing key. If unset, one is created in `data/secret.key`. |
| `ET_DATA_DIR` | `/data` | Data folder inside the container (mounted from `./data`). |
| `PUID` / `PGID` | `10001` | User/group the app runs as; `data/` is given to them at start. Use your server user's `id -u` / `id -g` to own the files yourself. |

## Ports

The app listens on **8001** inside the container (`--port 8001` in the Dockerfile's `CMD`, also used by the
`HEALTHCHECK`; `EXPOSE 8001` is only a label). `docker-compose.yml` publishes no port: cloudflared reaches the
container directly, e.g. over a shared Docker network at `http://expense-tracker:8001`. To reach it from the host
instead, uncomment `ports: - "8001:8001"` (add `127.0.0.1:` in front to keep it local to the server). To change
the port, edit `CMD`, `HEALTHCHECK`, `EXPOSE` and the mapping together.

## Backups

* **Nightly database copy**: shortly after start, then checked hourly, at most one per day:
  `data/backups/app-YYYY-MM-DD.db`, a complete copy of `app.db`. The last 30 are kept.
  To go back to a day, see "Restoring a nightly backup" below.
* These copies are on the same disk as `app.db`. Also copy the whole `data/` folder to another machine or a
  cloud drive now and then.
* **Moving to another server**: `docker compose down`, copy `data/` next to `docker-compose.yml`, start. Nothing to
  reconcile.
* Separately, each device can keep a **backup file of unsynced changes** (Settings → Offline safety).

### Restoring a nightly backup

Stop the app and put the backup in place (`sudo`: the files belong to user 10001; ownership is fixed again on start):

```sh
docker compose down
sudo cp data/app.db data/app.db.before-restore
sudo rm -f data/app.db-wal data/app.db-shm
sudo cp data/backups/app-YYYY-MM-DD.db data/app.db
```

**Why devices need attention.** Every change on the server gets the next number, and each device remembers the
last number it has seen ("up to 510") and the database's ID. A backup is a plain copy, so it has the same ID and an
older counter (say 500). After restoring, devices see the same ID, ask for changes after 510, get nothing, and
have nothing queued (their newer changes were already confirmed). So nothing happens: devices still show the
newer data, the server doesn't have it, and it is never re-sent. Pick one of these before starting the app:

* **A. The server lost data or the database was damaged** (you want the newer data back from your devices).
  Give the restored database a new ID; on their next sync, devices see an unknown ID and re-send everything:
  ```sh
  docker compose run --rm --entrypoint python expense-tracker -c \
   "import sqlite3,uuid; c=sqlite3.connect('/data/app.db'); c.execute(\"UPDATE kv SET value=? WHERE key='db_id'\",(uuid.uuid4().hex,)); c.commit()"
  docker compose up -d
  ```
  Then open the app on every device once.
* **B. You are undoing a mistake** (the newer data is what you want gone). Keep the ID, `docker compose up -d`,
  then on every device clear the site's data in the browser (iPhone: also remove and re-add the Home Screen icon),
  open the app and sign in: it downloads the restored state. Changes a device had not synced are lost, unless they
  are in its backup file of unsynced changes.

## Behind Authelia (or another login proxy)

* **Session expiry:** when the proxy's session ends, sync requests get its redirect or 401 instead of the app. The
  app recognises both and shows "Your login session expired · Sign in again", which opens `/api/reauth`.
  A plain reload would be answered by the service worker from the device cache and never reach the proxy (that was
  the old bug; on phones there is no Ctrl+Shift+R). The service worker never handles `/api/`, so this load goes to the
  network, Authelia redirects to its sign-in page, then back to `/api/reauth`, which redirects to `/`. Keep `/api`
  protected by Authelia (don't bypass it), or the button has nothing to trigger. Entries stay queued on the device meanwhile. The app's own login (90 days) is separate.
* **Set in Authelia for this site:** a long `remember_me` session and a generous `inactivity`, so trips aren't
  interrupted. Defaults are short.
* **Installing:** the manifest is requested with cookies (`crossorigin="use-credentials"`). If installing still fails,
  add an Authelia `bypass` rule for `/manifest.webmanifest`, `/icon.svg`, `/icon-192.png`, `/icon-512.png`
  (public, nothing sensitive). Keep `/api` protected.
* **iPhone Home Screen app:** it has its own cookies, so sign in to Authelia once inside it; check that sync works
  afterwards.
* **Unaffected:** offline use, opening the app (served from the device), export (a normal page load).
  Exchange-rate fetches and update checks simply wait until you're signed in again.
* **Scripts:** run `import_sheet.py` against the local address (not through Authelia). `check_cloudflare.sh` sees
  Authelia's login page; use it with a temporary bypass.

## Develop

```sh
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r backend/requirements-dev.txt
cd backend && PYTHONPATH=. ../.venv/bin/python -m pytest -q          # sync merge, convergence property test, API
cd frontend && npm ci && npx vitest run && npm run build              # unit tests + build
ET_DATA_DIR=/tmp/et ET_STATIC_DIR=$PWD/frontend/dist PYTHONPATH=backend .venv/bin/uvicorn app.main:app --port 8001
node frontend/e2e/offline.e2e.cjs     # needs a fresh data dir; PLAYWRIGHT=<path to playwright> BASE=...
node frontend/e2e/expected.e2e.cjs    # fresh data dir: splits and expected money end to end, checked against the server
node frontend/e2e/insights.e2e.cjs    # fresh data dir: Insights numbers vs the server data, drill-down, at 1440 and 390 px
node frontend/e2e/reauth.e2e.cjs      # fake Authelia in front: python frontend/e2e/fake_authelia.py 8098 8099 /tmp/authelia-expired; BASE=http://127.0.0.1:8098
node frontend/e2e/names.e2e.cjs       # fresh data dir: picking a name that exists only in Expected in a new entry, at 390 and 1440 px
```

`npm run dev` proxies `/api` to port 8001.

## Status

All six milestones of the design doc are built:

* **Foundation**: auth, offline-first sync (outbox, per-field clocks, conflict log, refused changes kept for retry),
  PWA shell, nightly server backups (`data/backups`, 30 kept).
* **Import**: one-time script `scripts/import_sheet.py` (see above).
* **Names**: the To/From box, split people and the Expected form share one live name list (all entries and expected items in the app) and the same plain string matching, so typing the same text gives the same suggestions everywhere; "me"/"myself" are never suggested.
* **Entry**: Spent / Received / Transfer, autocomplete with inline completion, autofill with Undo, strict accounts,
  means list, optional category (never on transfers), searchable currency picker (every ISO currency, by code or name) with on-demand rates (Frankfurter, cached per
  currency and date; "Rate needed" offline, filled in later), breakdown lines, tags, split with people (add people from past splits or by name; split equally with or without you, or type each amount; "expected back by" date; editable later; deleting the expense removes its unpaid items), settling expected money with part payments,
  settling expected money, search (`#tag`, `>1000`), month/year picker, month notes.
* **All entries** page: search and the same filters (type, tag, category, account) across every month.
* **Tags**: create/edit/delete (no archive, no tag kinds), pin (top of Tags, sidebar, one-tap chip in the entry form), apply only when picked / between dates / always, defaults (currency, fixed rate, means,
  account, category), tag page (net cost, months, where it went, paid to, still expected), add past entries.
* **Expected money**: both directions, optional date, partial settlement, one payment settling several items,
  write-off.
* **Notifications** (in the app only, no push), backup file of unsynced changes with chosen location + restore,
  .xlsx export in the sheet's layout, insights (6 / 12 months, this year, all time or a custom date range from a calendar picker with quick ranges such as last month and financial year; tap the month or year in any calendar to jump straight to it; tap a category to see its entries, and an entry to see its details beside the list; month chart with exact figures per month, every category with share and monthly average, investments kept separate from expenses), exact amount on hover/tap wherever amounts are rounded, settings for categories (editor with type, counts as expense/investment, icon, colour, archive), accounts, means (rename, merge), notifications. Expected page: totals by person with "Received all", an item detail with every payment (unlink), the source expense and the whole split.

Desktop: months and All entries show a table with a side panel (entry details, or the entry form docked there).
Not built: typing entries directly into a table row; the docked form is used instead (key N).

Tests use made-up data only. `pytest` (30, including the import script and export on a generated sample sheet:
`backend/tests/sample_sheet.py`), `vitest` (41), end-to-end `frontend/e2e/{offline,features,expected,insights}.e2e.cjs` (`expected` walks splits, paybacks, edits, deletes, write-offs, offline and the export, and checks the month summary layout at 360 / 390 / 1440 px), and `ui-audit.e2e.cjs` (every page and dialog at 360 / 390 / 1440 px: no sideways scrolling, nothing past the right edge, no native browser controls or dialogs; screenshots in /tmp/audit) (`features`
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
