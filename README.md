# PHI Field Diary

A lightweight, mobile-first, offline-capable PWA for a Sri Lankan Public Health Inspector (PHI) to log daily field work (dengue/larval surveys, food hygiene inspections, H-544 follow-ups, awareness programs) and EPI vaccine clinic totals, with a one-tap monthly summary for MOH returns.

**Stack:** Vanilla HTML/CSS/JS · Cloudflare Pages · Pages Functions (`/api/*`) · D1 (SQLite) · Cloudflare Zero Trust Access (email one-time PIN). Runs on the free tier.

> Aggregate data only. The app stores counts, places and notes — keep patient names and other personal identifiers out of the **Quick Note** field.

## Project structure

```text
phi-field-tracker/
├── public/                  # static frontend (Pages build output)
│   ├── index.html
│   ├── style.css
│   ├── app.js               # forms, offline queue, sync, monthly summary
│   ├── sw.js                # service worker (offline app shell)
│   ├── manifest.json
│   └── icons/               # PWA + iOS icons
├── functions/api/           # Pages Functions (backend)
│   ├── areas.js             # GET / POST covered GN divisions
│   ├── events.js            # GET / POST field events & inspections
│   └── vaccines.js          # GET / POST EPI clinic records
├── schema.sql               # D1 schema
├── wrangler.toml            # Pages + D1 binding config
└── .gitignore
```

## Deploy (about 15 minutes)

### 1. Create the D1 database

```bash
npm install -g wrangler        # or use `npx wrangler` everywhere below
wrangler login
wrangler d1 create phi-field-db
```

Copy the printed `database_id` and paste it into **`wrangler.toml`** (replace `REPLACE_WITH_YOUR_D1_DATABASE_ID`).

### 2. Create the tables in the cloud database

```bash
wrangler d1 execute phi-field-db --remote --file=./schema.sql
```

(`--remote` matters — without it the command only touches a local test copy.)

### 3. Push to GitHub

```bash
git init
git add .
git commit -m "PHI Field Diary"
git branch -M main
git remote add origin https://github.com/<you>/phi-field-tracker.git
git push -u origin main
```

Use a **private** repo.

### 4. Connect Cloudflare Pages

Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** → pick the repo.

| Setting | Value |
| :--- | :--- |
| Framework preset | None |
| Build command | *(leave empty)* |
| Build output directory | `public` |

Because `wrangler.toml` contains `pages_build_output_dir`, the D1 binding (`DB`) is read from that file — you do **not** add it in the dashboard (the dashboard binding settings become read-only).

If you rename the project, change `name` in `wrangler.toml` to match.

### 5. Lock it down with Zero Trust

Zero Trust → **Access → Applications → Add → Self-hosted**:

* Domains: `<project>.pages.dev` **and** `*.<project>.pages.dev` (the wildcard protects preview deployments)
* Policy: **Allow** → Emails → the PHI's email address (login method: One-time PIN)

Until this is done, anyone with the URL can read and write the data.

### 6. Install on the phone

Open the live URL in Chrome (Android) or Safari (iOS) → sign in with the email PIN → **Add to Home Screen**.

**First-time setup:** open the app once while online, go to the **Areas** tab and add the GN Division(s). After that, logging works fully offline.

## Local testing

```bash
wrangler d1 execute phi-field-db --local --file=./schema.sql
wrangler pages dev public
```

Open the printed `localhost` URL.

## How offline sync works

* Saving online writes straight to D1. Saving offline (or on a bad signal / expired login) puts the record in a queue on the phone, marked **Pending Sync** in Today's Diary.
* The queue is sent automatically when the phone reconnects, on app start, or via **Sync Now**.
* Every record has a unique ID created on the phone, so a retry can never create a duplicate.
* The monthly summary includes pending records, so totals are right even before sync.

## Updating the app

After changing any file in `public/`, bump `CACHE_NAME` in `public/sw.js` (`phi-diary-v2` → `v3`) so phones pick up the new version. Then `git push` — Pages redeploys automatically.

## Ideas for later

* Edit / delete a wrongly entered record
* CSV or PDF export of the monthly summary for the MOH office
* Verify the Cloudflare Access JWT inside the Functions as an extra safeguard
