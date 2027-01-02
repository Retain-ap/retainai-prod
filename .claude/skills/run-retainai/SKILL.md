---
name: run-retainai
description: Run RetainAI locally, start the app, sign in and screenshot it. Starts the Flask backend and the Vite frontend from a fresh clone with a seeded fictional workspace, then captures the main screens at phone, tablet and desktop sizes.
---

# Run RetainAI locally

RetainAI is a CRM for small businesses: a Flask backend (`backend/`) and a
React frontend built with Vite (`frontend/`). This skill starts both on this
machine with one fictional business owner and fictional clients, so you can
look at the signed-in app without touching production or any real account.

Everything is in this folder. No repository file is edited.
| File | What it does |
| --- | --- |
| `setup.sh` | Installs the backend into a Python venv and the frontend's `node_modules`. The only heavy step. |
| `start.sh` | Runs `setup.sh` if needed, seeds a throwaway data folder, starts both servers, waits for them, prints the address. |
| `seed.py` | Writes the fictional owner, 12 clients, 22 appointments, 4 notifications and 2 paused automations. |
| `screens.cjs` | Signs in through the login form and saves screenshots. Exits non-zero if a screen is wrong. |
| `stop.sh` | Stops the two servers by pid. `--purge` also deletes the throwaway data. |

## What you need

- Python 3.12, which CI uses. The scripts also accept 3.11; the repository's
  notes say not to use 3.13.
- Node in the range `frontend/package.json` asks for (24.19 or newer, below 25).
  `/opt/node24/bin/node` is used when it exists, otherwise `node` on your PATH.
  The scripts look for tools only in the absolute folders of your PATH. The
  `bash` and `node` you type in the steps below are found by your own shell.
- For screenshots: the `playwright` package with Chromium. Claude cloud
  containers have it; do not run `playwright install` there.
- Network access to the Python and npm package registries, for the first setup only.

The scripts stop with a plain message when one of these is missing.

## Only for checkouts you trust

These scripts run the checkout's own code as you: the install code of every
package that `backend/requirements.txt` and `frontend/package-lock.json` bring
in, then the seed steps (the first one loads the backend's storage module), the
backend and the frontend's dev server. Each of those starts with an empty
environment plus a few named values: `PATH`, `HOME`, the language, what the
scripts set themselves, the time zone for the seed steps and the two servers,
and for the two installs the temp folder and the proxy, certificate,
package-index and settings-file settings. A token or key that your shell holds
for another tool is then not in that code's environment, its logs or its output.

It is not a sandbox. The scripts choose what that code is handed at the start;
it still runs with your account's rights. The installs get your proxy and
package-index settings and use the network; a password written inside one of
those addresses goes with them. The backend and the dev server get no proxy
settings, but nothing blocks their connections. So run these scripts only on a checkout
whose commits come from people and agents who already push to this
repository. For a commit from anyone else, do not run them: tell the person
you work for, and ask.

## Steps

Run these from the repository root.

1. Install (about 30 s the first time; skipped when already up to date):

   ```bash
   bash .claude/skills/run-retainai/setup.sh
   ```

   On a machine shared with other jobs, run this one command under that
   machine's lock. Do not put a lock around `start.sh`: the servers it leaves
   running would keep holding it.

2. Start (about 5 s once installed):

   ```bash
   bash .claude/skills/run-retainai/start.sh
   ```

   It prints the app address (`http://localhost:3000` by default), the sign-in
   email, the two pids and the log files. The password is new for every run
   and is not printed: read `owner_password` from the `run.json` it names.

3. Screenshot (about 2 minutes for everything):

   ```bash
   node .claude/skills/run-retainai/screens.cjs
   ```

   Then open the PNG files and look at them. A zero exit code means no screen
   showed a login page, an error or a blank page; it does not mean the design
   is right.

4. Stop when you are done:

   ```bash
   bash .claude/skills/run-retainai/stop.sh
   ```

## Options

- Ports: `start.sh --backend-port 5010 --frontend-port 3010` (defaults 5000 and
  3000). The script refuses to start on a port that is in use.
- Where things are kept: set `RETAINAI_LOCAL_DIR` to a folder outside the
  repository, with no `=` in its path (default `~/.cache/retainai-local`, or
  `retainai-local` in `$XDG_CACHE_HOME` when that is set). Use the same value
  for `setup.sh`, `start.sh`, `screens.cjs` and `stop.sh`. It holds `venv/`,
  `data/`, `logs/`, `screenshots/`, `seed-summary.json`, `run.pids` while the
  servers run, and `run.json` and `login.json`, which hold the generated
  password and are readable only by you.
- Which Python and Node: set `RETAINAI_PYTHON` or `RETAINAI_NODE` to a
  program's path, or to a name on your PATH, and the scripts try that one
  first. A Node path with `=` in it is refused.
- `start.sh --trial` seeds the owner on day 4 of the free trial, which shows
  the trial banner. `start.sh --keep-data` keeps the previous data and password.
  Kept data keeps its dates too: see "Things that go wrong".
- `screens.cjs --screens clients,calendar --viewports phone` limits the run.
  `--list` prints the names. `--out DIR` chooses the folder. `--max-frames N`
  sets how many screenfuls are saved per screen (default 4).
- After changing backend code, stop and start again: the backend runs with
  its reloader off.

## What the screenshots are

Sizes: phone 390x844, tablet 820x1180, desktop 1440x900, each at device scale
factor 2. Screens: `home` (public), `login`, `overview`, `my-day`, `clients`,
`calendar`, `appointments`, `insights`, `notifications`, `automations`,
`invoices`, `settings`.

Files are named `<size>/<number>-<screen>-<frame>.png`. The app scrolls inside
its own container (`#root`), on the public pages too, so a normal full-page
screenshot shows only the first screenful. The script scrolls that container
and saves one frame per screenful. `manifest.json` lists every file, what was
scrolled, and whether content remained below the last frame. Dates are seeded
relative to today in America/Toronto and the browser uses that timezone.

The run fails (exit 1) when a signed-in screen shows the login form, when
known error or loading text is visible, when a page has almost no text, when
the seeded names that belong on a screen are missing, or when the local
backend answers a request with a server error.

## What this cannot show

- The live site, or anything about production data.
- Invoices. They are read live from Stripe and there is nothing on disk to
  seed, so the Invoices screen shows its "Set up Stripe" prompt. Sign-up,
  checkout and the billing portal need Stripe as well.
- Real email, WhatsApp or SMS sending, Google sign-in and Google Calendar, and
  AI-written drafts. No provider key is configured, on purpose.
- Scheduled jobs. Automations are saved paused and the scheduler is off, so the
  Automations screen says automatic sending is paused.
- The production build and its prerendered public pages: this is the Vite
  development server. Use the commands in `PRODUCTION_CHECKLIST.md` for that.
- Push notifications and offline behaviour (the service worker is blocked in
  screenshots), the Owner Console, and real phones: these are desktop Chromium
  windows of a given size, with this machine's fonts.

## Things that go wrong

- The frontend calls the production API unless it is told otherwise.
  `start.sh` sets `REACT_APP_API_BASE` and `REACT_APP_API_URL` for the Vite
  server (the app reads both names, and a value set this way wins over a
  `frontend/.env` file); if you start Vite yourself, set both too.
- The data is dated the day it was seeded, in America/Toronto. After that day
  (servers left up past midnight, or `start.sh --keep-data` later) My day has
  other visits and the newest notification is no longer under "Today".
  `start.sh --keep-data` and `screens.cjs` then print one line saying so (also
  for data from before the seed recorded its date; `start.sh --keep-data` also
  says when Python found no time zone data to check the date). `screens.cjs` then checks
  My day for the new website request instead of today's visits, and a "seeded
  content is not visible" failure on My day or Notifications repeats the line.
  Stop and start again without `--keep-data` for current dates.
- Use `localhost`, not `127.0.0.1`. The backend is started trusting only the
  `http://localhost:<port>` origin for writes, and its session cookie is
  marked Secure.
- Do not set `FLASK_ENV=development`. Sign-in was tested only without it, and
  `start.sh` does not set it.
- The backend is started with an empty environment and `.env` loading turned
  off, so a provider key in your shell or in a `.env` file cannot reach it.
  Keep it that way: this workspace must never message or charge anyone. The
  frontend's dev server starts with an empty environment too; Vite still
  reads `frontend/.env` files, except for the three names `start.sh` sets.
- An install cannot reach its registry: your shell probably names the
  registry, a mirror or a certificate in a variable the installs are not
  handed. Add the name to `INSTALL_SETTINGS` in `lib.sh`, or put the setting
  in pip's or npm's settings file.
- One request fails locally by design: the WhatsApp template list answers 503
  on the Automations screen. `screens.cjs` names that one path and reports it
  without failing; any other server error fails the run.
- Requests to outside hosts are blocked in screenshots, so the Google sign-in
  button does not appear on the login page.
- A script that signs in over plain HTTP must send the session cookie itself:
  cookie libraries will not return a Secure cookie to an `http://` address.
  `seed.py` shows how. Browsers do keep it on `localhost`.
- `stop.sh` waits up to 10 s per server, then forces it. `kill -0 <pid>` can still
  succeed for a second or two after (exited, not yet collected): check the port.

## The seeded workspace

Owner `owner@example-studio.test` of "Example Lane Hair Studio", with invented
clients such as "Ava Example" (`example.test` addresses, 555-01xx numbers).
Edit the lists at the top of `seed.py` to seed something else; keep it fictional.
