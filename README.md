# Potreka: flipbooks and photo galleries for self-photo studios

Staff create a session, upload the camera photos and/or a **video take**, which is turned into **flipbook pages** in
the browser (the video is never uploaded), pick a **page design + cover**, and print the flipbook from a ready-made
**PDF**. They can also put photos into a frame. The customer scans a QR code to watch their flipbook, **save it as a
video or GIF**, and download the photos, in a gallery that carries the **studio's own logo and colour**. Links expire
after 10 days (each studio can change that). Every screen is in **Indonesian** (all text in `src/lib/text.ts`); the look is
Potreka brand B (cobalt, tomato, Figtree + Bricolage Grotesque, subtle gradients on coloured surfaces; tokens and gradient
utilities in `src/index.css`). The logo mark on its own (favicon, 404 page, phone header) carries a "p" on its front page.
The login, session list, session page and gallery screens follow the approved mockups in the brand file (kept outside the
repo); the session list shows a search box only once a studio has 12 or more sessions.

```
Vite + React (admin + public gallery)  ──►  /api/*  (Vercel Function → server/app.ts)
                │                                    │
                └──► Supabase: auth + DB ◄───────────┤
                     Cloudflare R2 (files) ◄─────────┘   (or Supabase Storage: STORAGE_PROVIDER)
```

- **React app** (`src/`): admin at `/admin`, customer gallery at `/s/:slug`.
- **API** (`server/app.ts`, served by `api/index.ts` on Vercel): the only thing that touches the private file storage.
  Serves photos only while a session is valid, handles uploads, and a daily Vercel Cron deletes expired sessions' files.
- **Supabase**: admin login and tables, from `supabase/schema.sql`.
- **Files** (photos, pages, videos, frame overlays): **Cloudflare R2**, a private bucket (`server/storage.ts`). Supabase
  Storage (private bucket `photos`) still works as the other option, picked with `STORAGE_PROVIDER`.
- Image resizing, video frame extraction, compositing, MP4/GIF encoding and PDF layout all happen **in the browser**, so no
  server media processing is needed.

> Working on this with an AI agent? See [`AGENTS.md`](AGENTS.md) for the full architecture and conventions.

## Requirements

- Node 22+ and **pnpm** (this repo uses pnpm only; don't use npm/npx)
- A Supabase project (free tier), a Cloudflare account with R2 (free tier; Cloudflare asks for a card to turn R2 on).
  A Vercel account to deploy (local dev needs no Vercel CLI).

## Setup

1. **Install**: `pnpm install`
2. **Supabase**
   - SQL Editor → run `supabase/schema.sql` (creates tables, access rules **and** the storage bucket; safe to re-run).
     **Re-run it whenever it changes** (e.g. after pulling the flipbook update, which added the `takes` table).
   - Authentication → Sign In / Providers → **turn off "Allow new users to sign up"**.
     Logins are made together with their studio, so this matters.
   - Studios and their logins are made in the **platform admin** (`/platform`), by a login listed in `PLATFORM_ADMIN_EMAILS`.
     The first platform admin login itself is made once in Supabase → Authentication → Add user (auto-confirm).
     A login without a studio sees a "No studio" notice.
3. **Env**: fill in `.env` (copy of `.env.example`). One file serves both the browser build and the API in dev.
   Use the new `sb_publishable_…` / `sb_secret_…` keys, not the legacy anon/service_role JWTs (retired in 2027):

   | Key | Where to find it | Used by |
   | --- | --- | --- |
   | `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` (ref is in the dashboard URL, or click **Connect**) | browser |
   | `VITE_SUPABASE_ANON_KEY` | Settings → **API Keys** → Publishable key (`sb_publishable_…`) | browser |
   | `VITE_PUBLIC_URL` | optional: the address for gallery links / QR codes (e.g. the live domain). Empty = the address you're on. Production only | browser |
   | `SUPABASE_URL` | same URL again | API |
   | `SUPABASE_SERVICE_ROLE_KEY` | Settings → **API Keys** → Secret keys (`sb_secret_…`, click the eye to reveal) | API only, never exposed |
   | `PLATFORM_ADMIN_EMAILS` | comma-separated Potreka staff logins (no studio; may run the cleanup) | API |
   | `CRON_SECRET` | any random 16+ letters/digits; only needed on Vercel | API (daily cleanup) |
   | `PURGE_GRACE_DAYS` | optional, days after expiry before files are deleted (default 3) | API |
   | `STORAGE_PROVIDER` | `r2` or `supabase` (default `supabase`) | API |
   | `R2_ACCOUNT_ID` | Cloudflare → **R2** → Overview, "Account ID" | API (when `r2`) |
   | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 → **Manage API tokens** → Create: *Object Read & Write*, this bucket only | API only, never exposed |
   | `R2_BUCKET` | your bucket name, e.g. `flipbook-photos` (keep public access **off**) | API (when `r2`) |

4. `pnpm dev` → open the printed URL + `/admin`. `/api/*` runs inside the Vite dev server.
   `GET /api/health` reports whether the API's env is complete and which storage it uses (`"storage": "r2"`).

**While Potreka v1.1 is being built** (since 2026-12-28, plan in `docs/potreka-v1.1-plan.md`): on the maintainer's Mac, `.env`
points at the new Supabase project `potreka` and R2 bucket `potreka`, filled with made-up data only. The live keys (current
project, `flipbook-photos`) are kept in `.env.live.local`. Anything run with `.env` (`pnpm dev`, `pnpm migrate:r2`) therefore
works on the new project, not on the live site.
Two extra keys exist only in that local `.env`, never on Vercel: `ISOLATION_TEST_PROJECT` (marks the project as a test
project) and `DATABASE_URL` (its Postgres session-pooler string, to run `schema.sql` from the Mac). Demo logins:
`.demo-logins.local`.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Vite dev server, including `/api/*` |
| `pnpm build` | Typecheck everything, then build the SPA into `dist/` |
| `pnpm typecheck` | `tsc -b` over app, API and Vite config |
| `pnpm test:plans` | The plan rules (account status from dates, limits, deals, prices, payment periods; 34 checks, no network) |
| `pnpm test:isolation` | Prove studios can't see each other's data and the plans are enforced (database, every admin route, studio settings, platform admin, passwords, plan statuses and limits; 194 checks). Test projects only: needs `ISOLATION_TEST_PROJECT` in `.env`; makes and deletes its own studios and logins |
| `pnpm copy:potreka` | Move one studio's data between the v1.0 and v1.1 projects and buckets, keeping ids and file names (`--from <env file> --to <env file> --studio <id>`; `--check` = report only; never deletes) |
| `pnpm migrate:r2` | Copy all files in use from Supabase Storage to R2 (skips what's already there; `--check` = report only) |
| `pnpm lint` | oxlint |
| `pnpm preview` | Serve the production build locally (static only, no `/api`) |

## Using it

1. **Frames**: add a frame PNG/SVG at print size with **transparent photo holes**
   (e.g. 1200×1800 for 4R, 600×1800 for a 2×6 strip). Holes are detected automatically; fine-tune numbers if needed.
   Every studio also gets the Potreka frames (sources in `public/sample-frames/`): **Classic strip** (2×6, 4 photos),
   **Film 35mm** (4R, 3 photos) and **Pastel party** (4R, 6 photos).
   **Flipbook page designs** live on the same page (type "Flipbook page design"): 3:2, e.g. 1800×1200 (3×2 in at
   600 DPI), exactly **one** transparent 16:9 hole, left 0.5 in kept free for the staples. Samples: **Flipbook classic**,
   **pastel**, **film** (dark film strip), **retro** (70s stripes) and **comic** (halftone + burst). Designs are applied on top of the pages; the stored pages never change.
2. **Sessions → Create** → drop **photos** (JPEG/PNG) and/or a **video** (MP4/MOV) into the upload area.
   - **Video → flipbook**: the app reads the video's frame rate and takes every Nth frame to get close to the chosen
     pages per second (default **12**: 24 fps → every 2nd frame, 60 fps → every 5th, 30 fps → every 3rd = 10/s). A 6 s take
     at 12/s = **72 pages**. Trim start/end if needed. Choose **upload all automatically** or **review and pick pages**
     (remembered per computer). Max 240 pages per take. Videos are read with the browser's video decoder (WebCodecs), so
     iPhone clips (HEVC, HDR, portrait) work too, also when uploading from Safari on the phone. If a browser can't decode a
     file, record in **H.264 (8-bit)** (iPhone: Settings → Camera → Formats → **Most Compatible**).
     The importer also asks for a **page design** and whether to add a **cover** (session name + date); right after
     upload the studio PC renders the customer **video (MP4)** and stores it with the take.
   - **Flipbook take card**: change the design / cover text → **Simpan desain dan buat ulang video**. **Unduh video**,
     **Unduh GIF** (720 px wide, made on the spot, ~5–10 s).
     **Cetak PDF** (A4: 10 pages per sheet, Letter: 8, **4R: 4**) → print at **100% / Actual size**, cut on the grey lines,
     stack with the cover on top, staple on the left (page numbers sit in the binding margin). 4R (6×4 in photo paper) is
     edge to edge with no margins, so print it **borderless** and cut through the middle both ways.
   - **Frames**: pick a frame, tap a slot, tap a photo. Tap a filled slot to **drag the photo** inside it and **Perbesar**
     (slider, or the mouse wheel; **Atur ulang** re-centres) → **Simpan foto berbingkai**.
   - Everything above also works **on a phone** (e.g. uploading a take straight from an iPhone in Safari).
3. Show the QR ("Tampilkan QR") or copy the link. The customer sees their **flipbook video playing** with
   **Simpan video** (share sheet → Photos on phones, a download on computers) and **Simpan GIF** (built on their phone from the
   page thumbnails in a few seconds, 600 px, ~2–5 MB, same design and cover), the framed results and all shots, with
   "Simpan semua foto" (share sheet) or a .zip on desktop. In the photo viewer, **Simpan foto** on a phone opens the share
   sheet too, so "Save Image" puts it in Photos (computers get a normal download).
4. Expired links show "Galeri ini sudah ditutup" with a **Chat studio di WhatsApp** button (if the studio set a number).
   **+30 hari** extends (e.g. after the customer pays).
5. **Studio** (`/admin/studio`): logo, name, colour, WhatsApp number and how many days new links last, with a live preview
   of the customer gallery; plus a password change (signs out the studio's other devices).
6. **Platform admin** (`/platform`, Potreka staff only): every studio with its login and usage. **Studio baru** makes a studio
   and its login with a temporary password and shows a WhatsApp message to send; on its first sign-in the studio must choose
   its own password before anything else. **Atur ulang sandi** on a studio's page gives a new temporary password (forgotten
   password) and signs that studio out everywhere.
7. **Plans** (v1.1 phase 5): packages and limits live in `src/lib/plans.ts`. Every studio starts with a 14-day trial of the
   Studio plan. The studio sees its plan under **Paket** (no prices). On a studio's platform page: **Catat pembayaran** moves the
   paid date, **Ubah paket**, **Penawaran khusus** (e.g. a founder price), **Jeda** (14–90 days, paid days kept), **Tangguhkan**
   and **Tutup akun**. Status follows the dates: 7 days after the paid date the studio becomes view only (galleries keep working).
   The list shows who to remind this week, with a WhatsApp link.
   `PURGE_GRACE_DAYS` (default 3) after expiry, the daily cron deletes the files from storage.

## Deploy (Vercel)

Everything is configured in `vercel.json` (build output `dist/`, `/api/*` → `api/index.ts`, SPA fallback, daily cron).

1. Import the GitHub repo in Vercel. Leave the build settings as they are; `vercel.json` overrides them.
2. Project → Settings → **Environment Variables**: add every key from the table above (Production, and Preview if you use it).
   `VITE_*` values are baked in at build time, so **redeploy after changing them**.
3. Push to `main` → Vercel builds and deploys. Check `https://<your-app>.vercel.app/api/health` → `{"ok":true}`.
4. Optional: Settings → Functions → **Function Region**: pick the one closest to your Supabase region
   (Supabase → Settings → General). Each API call talks to Supabase several times, so this makes it noticeably faster.

The cron (`/api/cron/purge`, daily ~03:00 UTC) only runs on the production deployment. On the Hobby plan it can fire
anytime within that hour.

## Troubleshooting

- **"Failed to fetch dynamically imported module"** in dev: stop and restart `pnpm dev`. Deps used only by lazy admin
  routes must be listed in `optimizeDeps.include` in `vite.config.ts`; add new ones there. In production the app reloads
  itself once when this happens (e.g. right after a deploy).
- **Gallery or admin shows network errors**: the Supabase free project may have paused after a week idle. Resume it in the dashboard.
- **"This browser can't read this video"**: the browser has no decoder for that codec (e.g. HEVC on some Windows PCs).
  Record in H.264, or use Chrome/Edge/Safari on a Mac.
- **"This browser can't make MP4 videos"**: use Chrome or Edge on the studio PC (needs the WebCodecs video encoder).
- **Upload fails with 413**: Vercel functions accept at most 4.5 MB per request. Browser-resized photos are ~0.5–2 MB, so
  this only happens with unusual files.
- **Vercel shows NOT_FOUND on every page**: the deployment isn't using `vercel.json` (check it's committed), or
  the Output Directory was overridden to something other than `dist`.

## Moving files from Supabase Storage to R2

1. Cloudflare → **R2** → create a bucket (e.g. `flipbook-photos`, public access off), then **Manage API tokens** →
   create one with *Object Read & Write* on that bucket. Put the four `R2_*` values in `.env` (keep `STORAGE_PROVIDER=supabase`).
2. `pnpm migrate:r2`: copies every file the database points at (old leftovers are skipped). Nothing is deleted.
3. Set `STORAGE_PROVIDER=r2` in `.env`, run `pnpm dev`, open a session and the gallery: photos should load.
4. Vercel → Settings → Environment Variables: add `STORAGE_PROVIDER=r2` and the four `R2_*` keys → **Redeploy**.
   Check `https://<your-site>/api/health` says `"storage":"r2"`.
5. Run `pnpm migrate:r2` once more: it copies anything uploaded between step 2 and the redeploy.
6. After a few days of everything working, empty the Supabase `photos` bucket (Storage → photos) to free that space.

The live project finished this on 2026-12-11: R2 holds the only copy of the files now.

## Free-tier limits to keep in mind

- **Cloudflare R2** free: **10 GB** files, no egress fees, 1M writes + 10M reads a month. At ~20 MB per session that's
  ~500 live sessions.
- **Vercel Hobby** is for non-commercial use only and includes 10 GB a month through functions. Staying on it for now
  (2026-12-12); the alternatives are compared in `AGENTS.md` §1.
- Files are still downloaded **through the Vercel function**, so Vercel Hobby's monthly bandwidth is the next limit
  (much larger than Supabase's 5 GB).
- **Supabase** free (DB + login): the project **pauses after ~1 week idle**. If you stay on Supabase Storage: **1 GB**
  files and **~5 GB/month** egress (every gallery view counts), ~40–50 live sessions.

## Not built yet (on purpose)

- Printing framed photos (frames already render at 300 DPI print size, so it's just a print step after "Save framed photo")
- Auto-import from the camera folder (File System Access API watching the tether folder)
- Payment for extensions (manual +30 days button for now)
