# AGENTS.md

Everything an AI agent needs to work on this repo. `README.md` is the short developer
guide; this file is the detailed one. **Keep both up to date** (see [Docs rule](#docs-rule)).

---

## 1. Product context

**Flipbook** is a prototype (MVP) for a **walk-in self-photo studio that also prints**. The client's main product is a
**printed video flipbook**: a short video take becomes ~60–80 pages that are printed, cut and bound, so flipping them plays the clip.

Real-world flow at the studio:
1. Customer shoots in the booth with a **mirrorless camera**: photos and/or **~6 s video takes**.
2. Staff create a **session** and **upload photos manually** and/or drop a **video**, which the browser turns into flipbook
   pages (only the chosen frames are uploaded; the video never leaves the studio PC). Auto-import is deferred.
3. Staff (or customer at the station) pick a **frame template** and place photos into its slots.
4. Customer gets a **QR code / public link** → gallery with the framed result + all raw shots.
5. Link is valid **10 days**. Staff can extend (**+30 days**), intended for after a payment.
6. Files are deleted from storage **3 days after expiry** by a cron.

Deliberately **out of scope for now** (user decisions, 2026-11-07). Don't build them unless asked:
- **Printing** (flipbook and framed photos): print size and printer model are undecided. Frames already render at full template
  resolution (designed at 300 DPI), so printing will be a step after compositing.
- **Camera-folder auto-import**: later via the File System Access API (`showDirectoryPicker`) polling the tether folder.
- **Payment gateway** for extensions: manual "+30 days" button instead (Midtrans/Xendit later, QRIS context: Indonesia).
- **Full customer-side photo editor** (filters, stickers, crop). Rejected as too big for an MVP.

Constraint: everything must run on **free tiers**: Supabase free (DB, auth) + Cloudflare R2 free (files) + Vercel Hobby (hosting + API + cron).
Hosting decision (2026-11-08): the user deploys on **Vercel**. The API was first a Cloudflare Worker and was ported to a
Vercel Function (Cloudflare is now used only for R2 file storage).
Hosting review (2026-12-12): the user chose to **stay on Vercel Hobby for now**. Known limits: Hobby is for non-commercial use
only, and includes 10 GB/month of traffic through functions (every photo passes through one; a 319-photo session is 134 MB
per full download). If that changes: **Cloudflare Workers Paid** ($5/month, no traffic charge) is the first choice; Netlify
Free ($0, client work allowed) is the fallback, but 300 credits/month ≈ 5 GB plus deploys, then the whole site pauses.
Workers *Free* is not suitable: 10 ms CPU per request is too tight for uploads (measured in local workerd: ~3.5 ms for
0.3 MB, ~9 ms for 4 MB on a fast Mac), and its 50 subrequests per request would break `purgeExpired` at ~10 sessions.
Storage decision (2026-11-08): the user chose **Supabase Storage over Cloudflare R2** to avoid extra setup for the
prototype, accepting the 1 GB / ~5 GB egress limits.
**Moved to Cloudflare R2 (2026-12-09, user decision)** at 280 MB / 27 % of the Supabase quota, for 10 GB and free egress.
Production switched the same day; on 2026-12-11 the Supabase `photos` bucket was **emptied** (2,073 files: the 1,787 copied
to R2 + 286 orphans, checked file by file first). R2 is now the only copy: going back to `supabase` would need the files
copied back first.
Both backends stay behind `server/storage.ts`, picked by the explicit `STORAGE_PROVIDER` (`r2` | `supabase`): an implicit
"R2 if keys exist" switch would silently fall back to an empty Supabase store if a key went missing on Vercel. Files still
go through the API (expiry check, same-origin for canvas); direct presigned R2 URLs are the next step only if Vercel
bandwidth ever becomes the limit (needs R2 CORS for the in-browser GIF/compose fetches).

Flipbook output decisions (2026-11-10): **customers get an MP4** (best for phones/sharing; GIF is 5–10× bigger and
banded), rendered **once on the studio PC** and stored with the take (works on any phone, small egress); **the studio gets
a print-ready PDF**; zip downloads were removed. **GIF export added on request (2026-11-10)**: staff "Download GIF" and customer
"Save GIF", both generated in the browser on demand and **never stored** (GIF is 2–10 MB and 256-colour, so the MP4 stays the
main "Save video" output; GIF is for places that need an auto-looping image). Page = **3×2 in landscape, 0.5 in binding margin on the left**. Designs
are **non-destructive** (overlay + optional cover drawn on top; stored pages never change).
Flipbook decisions (2026-11-10): default **12 pages per second** (user's client asked for ~11; 12 lands exactly on 24/60 fps
frames). Staff choose per import between **auto** (upload all) and **pick** (review grid). PNG photos are accepted and
stored as JPEG like everything else (user: keep that).
Frame composer (2026-12-09, on request): staff can **drag and zoom each photo inside its slot** (was centre-crop only).
Gallery (2026-12-09): on phones a **single photo's Save opens the share sheet** (→ Photos), not a download (→ Files on iPhone).

---

## 2. Stack

| Layer | Tech | Notes |
| --- | --- | --- |
| Frontend | Vite 8, React 19 + **React Compiler**, TypeScript 7 (`tsc -b`), Tailwind v4, react-router v8 | SPA |
| API | **Vercel Function** `api/index.ts` → host-agnostic `server/app.ts` (Web `Request`→`Response`) | In dev, a Vite middleware runs the same handler |
| Storage | **Cloudflare R2**, private bucket (JPEG, PNG, MP4), or Supabase Storage bucket `photos` (`STORAGE_PROVIDER`) | Accessed only by the API (`server/storage.ts`; R2 via its S3 API signed with **aws4fetch**) |
| Media | **mediabunny** (MP4 via WebCodecs `VideoEncoder`), **pdf-lib** (print PDF), **gifenc** (GIF, no types: `src/lib/gifenc.d.ts`) | Lazy-loaded chunks; gifenc also loads in the gallery |
| DB + auth | **Supabase** (Postgres + email/password auth) | `supabase/schema.sql` |
| Lint | oxlint | `.oxlintrc.json` |
| Hosting | **Vercel** (`vercel.json`) | SPA from `dist/`, `/api/*` rewrite to the function, daily cron |
| Package manager | **pnpm only** | Never use npm / npx / yarn. Use `pnpm <script>`, `pnpm exec`, `pnpm dlx` |

Other deps: `@supabase/supabase-js`, `qrcode` (QR images), `fflate` (zip in browser).

---

## 3. Architecture

```
Browser (React SPA, static from dist/)
 ├─ /admin/*  ── supabase-js (RLS, a studio's login) ──► Supabase: own studio's rows (read; session name/expiry write)
 │           └─ fetch /api/admin/* (Bearer <supabase access token>) ──► API
 └─ /s/:slug  ── fetch /api/public/* (no auth) ──► API
API = handleApi() in server/app.ts
 ├─ prod: vercel.json rewrites /api/:path* → /api?__path=:path* → api/index.ts restores the path → handleApi
 ├─ dev:  server/storage.ts          Storage interface (put, remove, list(prefix), get(key, range) → Response|null) + r2Storage
                           and supabaseStorage, createStorage(env), storageConfigError. Imports npm packages only,
                           so Node can run it directly (the migration script does)
scripts/copy-to-potreka.ts `pnpm copy:potreka --from <env> --to <env> --studio <id> [--check]`: moves one studio's sessions,
                           takes, photos and own frames between v1.0 and v1.1 projects + buckets, keeping ids and file names.
                           Only columns both sides have (read from each project's REST schema); `--studio` = the target studio
                           (v1.0 → v1.1) or the source studio (the way back). Upserts by id, skips files already there, never
                           deletes; ends by comparing every row and every file size (exit 1 on any difference)
server/devApi.ts (Vite middleware) → ssrLoadModule('/server/app.ts') → handleApi, env from .env
 ├─ Supabase service-role client (bypasses RLS)
 └─ File storage (server/storage.ts): Cloudflare R2 over the S3 API (aws4fetch), or Supabase Storage bucket "photos"
Vercel Cron (daily ~03:00 UTC, prod only) ──► GET /api/cron/purge (Bearer CRON_SECRET) → purgeExpired()
```

Key design decisions (and why):
- **API in front of storage**: the bucket is private with **no storage policies**; only the API (service role)
  reads/writes it, so photos are only served while the session is not expired (checked server-side). Proxying also keeps
  image URLs same-origin, which canvas compositing needs. Don't switch to public buckets or signed URLs without
  handling expiry and canvas CORS (`crossOrigin`).
- **Uploads go through the API** (multipart POST), not signed upload URLs, so the DB row and the files are written
  together. **Vercel caps request and response bodies at 4.5 MB**, so `MAX_UPLOAD_BYTES` is 4 MB per file and full + thumb
  must fit in one request. Browser resizing (2400px, q0.88) keeps photos ~0.5–2 MB. If you raise `RAW_MAX_EDGE` or quality,
  check this limit, or switch to signed upload URLs straight to Supabase.
- **One function for the whole API** (Vercel's recommendation for Fluid compute): don't add more files in `api/`; add routes to
  the table in `server/app.ts`. Files in `api/` become functions, so shared code lives in `server/`.
- **`server/app.ts` must stay host-agnostic**: Web `Request`/`Response` only, env passed in as `ServerEnv`. No `process.env`
  reads inside it (the Vercel entry and the dev middleware pass env in).
- **All image processing is in the browser** (canvas): resize before upload, frame compositing, hole detection.
  No server image processing, which keeps it free and simple.
- **Photo rows are written only by the API** (service role), together with the file upload, so DB and storage stay consistent.
  The admin client only creates sessions and changes a session's name/expiry directly (RLS + column grants).
- **Studios are kept apart by two locks (v1.1, 2026-12-28)**: (1) RLS: every policy is "this login's studio", through
  `my_studio_id()` (security definer, reads `studio_logins`); (2) the API: admin routes declare which item they work on
  (`owns`), and the router loads it **with the login's own token** (`asLogin`, publishable key + Bearer) before the handler
  runs → 404 if the database doesn't show it to them, then the handler writes with the service role. The check lives in the
  router so a new route can't forget it. 404, not 403, so another studio's IDs reveal nothing. Two triggers hold even for
  the service role: a session never changes studio, and a photo/take can't use another studio's frame. `pnpm test:isolation`
  proves it (120 checks since phase 4; removing the router check made 15 of the first 66 fail, verified).
- **Logins without email (v1.1 phase 4)**: Supabase's built-in mail only reaches our own team, so the platform admin creates
  each studio's login with a **temporary password** and sends it on WhatsApp. `studio_logins.must_change_password` (true for
  a new login and after a reset) makes `loginStudio()` refuse **every studio route** with 403 "Choose your own password first",
  so the first-sign-in screen isn't only a screen rule. Every password change and reset goes through the API, which then calls
  `sign_out_everywhere(uid)` (security definer, deletes the user's `auth.sessions`; service role only): old refresh tokens
  stop working, so a reset locks out a former employee's devices. The client signs straight back in with the new password.
- **Plans (v1.1 phase 5, `src/lib/plans.ts`)**: three packages (Starter / Studio / Pro: sessions a month, own frames, link
  days, flipbook, own colour, hiding "Dibuat dengan Potreka"), a custom deal on top (`overrides`: only those switches + price,
  label, end date), and an **account status worked out from dates, never stored**: trial (14 days of Studio) → active (paid)
  → due (7 days after the paid date, all still works) → view only; plus paused, suspended, closed set by the platform admin.
  Date changes land at **04:00 Jakarta** (`at4am`), never during opening hours, so no daily job is needed. **The API enforces,
  the screens explain**: studio routes that create something declare `needs` (`create | session | flipbook | frame`) in the
  route table and the router runs `requireAllowed()` before the handler, like `owns`. View only / paused may look, download,
  extend (+30) and delete. Going over the session limit never stops work: a note at 80 %, an upgrade line at 100 %, and new
  sessions stop only at 2× (`SESSION_BLOCK_AT`). Closed and suspended studios can't use their login (403 on every studio route,
  `/api/me` → `blocked`; deleting a closed studio's data after 30 days is **manual for now**, see the plan's open items). **Billing never reaches customers**: galleries keep working until their own date in every status
  except **suspended** (the emergency brake for abuse/legal), which closes them. A downgrade deletes nothing: the saved colour
  stays saved (the gallery just doesn't use it), extra frames stay, old flipbooks still play. Pausing keeps paid days: the
  paid date moves by the pause length at once and the unused part is taken back on an early resume. Errors carry a `code`
  (`view_only`, `paused`, `closed`, `suspended`, `session_limit`, `no_flipbook`, `frame_limit`, `no_accent`, `link_days`,
  `password_first`) that the app turns into Indonesian (`t.common.codes`). `pnpm test:plans` (34 checks, no network) covers
  every status, limits, deals and dates; `pnpm test:isolation` checks the API side.
- **Public gallery never talks to Supabase directly**; it goes through the API, which enforces expiry.
- **Lazy-only deps must be pre-bundled**: anything imported only from lazy admin routes goes in `optimizeDeps.include`
  (`vite.config.ts`). Otherwise Vite discovers it on first visit, re-optimizes, and the chunk import fails
  ("Failed to fetch dynamically imported module"). Currently: `@supabase/supabase-js`, `qrcode`, `fflate`, `mediabunny`,
  `pdf-lib`, `gifenc`.
- **Video never leaves the browser** (`src/lib/video.ts`). `openVideo(file, url)` returns a `VideoReader` from one of two engines:
  - **decoder** (preferred, 2026-11-10): mediabunny `Input(BlobSource)` + WebCodecs. Frame rate =
    `computeFrameRateMetrics().bestGuessFrameRate` (from frame timestamps), frames from `CanvasSink.canvasesAtTimestamps`
    (decoded at output size, file rotation applied, timestamps offset by `getFirstTimestamp()`). ~4× faster than seeking
    (72 pages ≈ 0.7 s). **Why it exists:** iPhone Safari ignores `preload` and loads no picture for a hidden `<video>`, so
    uploading from the phone timed out on `loadeddata`. Used when `VideoDecoder` exists and `track.canDecode()`.
  - **element** (fallback: no WebCodecs, or a codec the decoder can't handle): hidden `<video>`, waits for
    `loadedmetadata`, then a muted `play()` if no picture is loaded yet (the iOS rule), `detectFps()` measures the real rate
    from `requestVideoFrameCallback` timestamps (½ s of muted playback, smallest gap), one seek per frame.
  Both snap the rate to the *closest* standard rate (24 vs 23.976 is only 0.1%) and pick **identical frames** (verified, §10).
  `planFrames()` picks every Nth source frame whose rate is closest to the target and aims at the **middle** of each frame
  `(f + 0.5) / fps` so a lookup never lands on a neighbour; without a known fps it samples by time (`start + k/target + 1ms`). Frames are drawn to canvas → JPEG (≤1920px, q0.85)
  + 480px thumb, then uploaded as photos with `kind: 'frame'`. Verified with frame-numbered ffmpeg videos (§10).
- **Flipbook outputs are made on the studio PC**: `makeFlipbookVideo` (H.264 MP4, long edge ≤1280, QUALITY_MEDIUM, retried at
  LOW if over 4 MB; timeline = 1 s cover + one page per 1/fps + ½ s hold on the last page) is uploaded to the take and
  served to customers; `makeFlipbookPdf` is generated on demand for staff and never stored. Both import their libraries
  with `await import(...)` so the session page chunk stays ~65 KB.
- **GIFs are made where they're downloaded** (`makeFlipbookGif`, gifenc): staff from full pages at 720 px, customers on their
  phone from the 480 px thumbs at 600 px (480 without a design). Same timing as the MP4 (cover 1 s, ½ s end hold, delays
  rounded on a running clock in 1/100 s), one 256-colour palette per page picked from ¼ of the pixels (halves the time, same look).
- **Pages are downloaded ahead** (`prefetch()`, 6 at a time) for every video/PDF/GIF job. Fetching one by one (~0.4 s each
  through the API) made a 48-page GIF take 25–40 s; with read-ahead it's ~4–7 s.
- **Gallery bundle is kept small**: admin routes are lazy-loaded and `src/lib/publicApi.ts` has no Supabase import.
  Don't import `supabase.ts` / `api.ts` from `pages/Gallery.tsx` or anything it imports.

---

## 4. Repo map

```
server/app.ts              API: handleApi(req, env, url?), ServerEnv, router table, handlers, auth check,
                           storage helpers, purgeExpired (+ /api/cron/purge)
server/devApi.ts           Vite plugin: serves /api/* in `pnpm dev` with handleApi (Node req → Web Request)
api/index.ts               Vercel Function entry (`export default { fetch }`); restores the path from `__path`
vercel.json                framework vite, pnpm install/build, outputDirectory dist, rewrites, crons
supabase/schema.sql        Tables, indexes, RLS, triggers, storage bucket. Idempotent; v1.1 is a fresh setup (needs a project
                           without sessions). Run in the Supabase SQL editor, or with DATABASE_URL (see §9)
scripts/test-plans.ts      `pnpm test:plans`: the rules in plans.ts (statuses, limits, deals, prices, 04:00 dates, payment periods)
scripts/test-isolation.ts  `pnpm test:isolation`: temp studios A/B + logins (A, B, platform admin, no studio), checks the
                           database rules, triggers and every admin route against the other studio, then deletes it all.
                           Loads server/app.ts through Vite (`ssrLoadModule`, same as dev); refuses without ISOLATION_TEST_PROJECT
.env / .env.example        All env: VITE_* for the browser build, the rest for the API (dev reads .env via loadEnv)

src/main.tsx               Entry: RouterProvider
src/App.tsx                Route table: root route has errorElement + hydrateFallbackElement; admin routes lazy-loaded
src/admin.tsx              AdminRoot = RequireAuth + gate on `useMe`: platform admin → /platform, temporary password →
                           FirstPassword, else AdminLayout (lazy chunk boundary)
src/platform.tsx           PlatformRoot = RequireAuth + platform-only gate (others → /admin) + PlatformLayout. Its own lazy
                           chunk, so studios and customers never download the platform pages
src/index.css              Tailwind import, brand B tokens (`@theme`: colours cobalt/tomato/ink/paper/…, fonts Figtree +
                           Bricolage Grotesque), `p { text-wrap-style: pretty }` (not the `text-wrap`
                           shorthand: unlayered, it reset the wrap mode and broke Tailwind's `truncate`), .checker background

src/lib/shared.ts          Types + constants shared by app AND API (Studio, Session, Photo, Template, Slot,
                           PublicSession, PublicStudio, DEFAULT_ACCENT, isHexColor, normalizeWhatsapp, studioLogoUrl,
                           Me, PlatformStudio, PASSWORD_MIN (8),
                           EXTEND_DAYS (30), SESSION_NAME_MAX, randomSlug (10 chars, no look-alikes; slugs and temporary
                           passwords),
                           LOGO_MAX_EDGE, SESSION_DAYS_RANGE, SESSION_DAYS, PURGE_GRACE_DAYS (3, the API's env overrides it), RAW_MAX_EDGE, THUMB_MAX_EDGE, MAX_UPLOAD_BYTES, STORAGE_BUCKET, storageKeys, isExpired)
src/lib/supabase.ts        Browser supabase client + isSupabaseConfigured (placeholder-aware)
src/lib/publicApi.ts       ApiError, apiError (Indonesian text for 401/403/404/410/413/415/503, else the server's message)
                           + public endpoints (NO supabase import)
src/lib/api.ts             Authed request() + meApi (me, changePassword: API, then signs in again) + platformApi (studios,
                           studio, createStudio, renameStudio, resetPassword) + adminApi (uploads, deletes, photoBlob /
                           photoUrl caches, emptied when the signed-in user changes); re-exports publicApi
src/lib/image.ts           decode, loadImage, resizeToJpeg, prepareUpload, drawCover, composeFrame, detectSlots, toBlob,
                           Crop / CENTER_CROP / MAX_ZOOM / panCrop (per-slot position + zoom)
src/lib/video.ts           openVideo → VideoReader (engine 'decoder' | 'element': width, height, duration, fps, extract,
                           dispose), planFrames, VideoReadError (browser-only)
src/lib/zip.ts             zipFiles([{name, blob}]) via fflate (level 0), used by the gallery's desktop "Download all"
src/lib/flipbook.ts        Page rendering shared by preview/MP4/PDF: loadDesign (cached overlay), renderPage, renderCover
                           (title/subtitle over a gradient in the photo hole), renderPrintPage (900×600 = 3×2 in @300 DPI;
                           without a design: built-in white page, binding margin + staple guide), defaultCover
src/lib/flipbookVideo.ts   makeFlipbookVideo → MP4 Blob (mediabunny CanvasSource, codec avc)
src/lib/flipbookGif.ts     makeFlipbookGif → GIF Blob (gifenc; used by TakeCard AND the gallery, so no Supabase import)
src/lib/gifenc.d.ts        Types for the parts of gifenc we use
src/lib/prefetch.ts        prefetch(tasks, limit=6): start downloads in order, N at a time, one promise per task
src/lib/flipbookPdf.ts     makeFlipbookPdf → PDF Blob. Sheet layouts in PAPER: A4 2×5 / Letter 2×4 cells of 3×2 in with
                           0.5 in margins, crop marks, header + instructions footer; 4R = 6×4 in landscape, 2×2 cells edge
                           to edge, no margins/marks/text (borderless photo print). All: grey cut lines, vertical page
                           numbers in the binding margin, Latin-1 text only
src/lib/download.ts        downloadBlob(blob, filename)
src/lib/share.ts           canShareFiles, shareSingles (touch device that can share files): gallery AND session page saves
src/lib/format.ts          formatRupiah ("Rp200.000"), DAY_MS, formatDate, formatDayMonth, formatDayShort ("25 Des"), formatDateTime (all id-ID), daysLeft, publicLink,
                           appLink(path) (same base as gallery links: the login address in the WhatsApp message)
                           (VITE_PUBLIC_URL, else the open address)
src/lib/text.ts            **Every word on screen**, in Indonesian, grouped by screen (`t.sessions.create`, `t.gallery.saveBefore(…)`).
                           No imports, so the gallery can use it. Also PDF header/instructions and the video/image errors
src/lib/color.ts           contrast, gradientStops(hex) (brand stops for cobalt, else HSL lightness ±), textOn(accent) (white or
                           ink, checked on the gradient's worst end), accentText, accentVars(accent|null) (gallery CSS variables)
src/lib/frames.ts          isPotreka, ownFirst (studio's frames first), FRAME_GROUPS ("Bingkai kamu" / "Bingkai Potreka")
src/lib/plans.ts           Shared by app AND API (in tsconfig.server.json; no imports): PLANS, PLAN_IDS, TRIAL_DAYS, DUE_DAYS,
                           PAUSE_DAYS, SESSION_NOTE_AT, SESSION_BLOCK_AT, PAYMENT_METHODS, Deal, Subscription, AccountStatus,
                           accountStatus, canCreate, canSignIn, dealActive, planLimits, currentPrice, jakartaDay, at4am,
                           addMonths, isDay, monthStart, paymentPeriod, daysBetween, PlanSummary/planSummary, Payment,
                           SubscriptionEvent, PlatformStudio

src/components/ui.tsx      Button (primary|secondary|ghost|danger, size md 48 px | sm 40 px, pill), Spinner, Card, Field
                           (label + hint), ErrorText, Badge (active|soon|expired)
src/components/styles.ts   Class strings: field, fieldSm, label, link
src/components/Logo.tsx    Mark (three fanned pages with gradients, ids from useId; `onColor` for cobalt backgrounds; `p` = the
                           outlined "p" on the front page, for every use without the wordmark) + Logo (mark + wordmark "potreka")
src/components/useStudio.ts useStudio(): the login's studio + setStudio + plan (PlanSummary) + reloadPlan, from AdminLayout's
                           Outlet context; useAllowed() → {create, flipbook, frame, session} for screens that explain the plan
src/components/PlanBanner.tsx  One line under the admin header: paused / view only / due / trial ending (5 days) / sessions at
                           80 % or over the limit
src/components/statusTone.ts   Badge colour per account status
src/components/SubscriptionPanel.tsx  Platform: plan line + Catat pembayaran, Ubah paket, Penawaran khusus, Jeda/Lanjutkan,
                           Perpanjang masa coba, Tangguhkan, Tutup akun (each an inline form), note, payments, history
src/components/useMedia.ts useMedia(query): live matchMedia (sessions page picks its placeholder by width)
src/components/useAuth.ts  Supabase session hook (undefined = loading, null = logged out)
src/components/RequireAuth.tsx, SetupNotice.tsx
src/components/useMe.ts    useMe(userId) → [{me, error} | null, reload]: GET /api/me per login
src/components/PlatformLayout.tsx  Same header as the studio screens with "Platform" for the studio name; Studio + Keluar
src/components/LoginMessage.tsx    Ready-to-paste WhatsApp message with a login + temporary password, Salin pesan; shown once
src/components/AdminLayout.tsx  Full-width header (68 px): logo, studio name, Sesi / Bingkai / Studio / Keluar ("Sesi" also
                                active on a session's page). Phones: `<Mark p />` + studio name + one "Menu" button (four
                                links don't fit 390 px; the mockup had two).
                                Loads the studio row (RLS returns only the login's own) and passes it down as Outlet
                                context; "Login ini belum punya studio" page when there is none
src/components/DesignOptions.tsx  <option>s for flipbook design selects, in optgroups when the studio has own designs
src/components/AdminImage.tsx   <img> for admin-only photos (adminApi.photoUrl: blob with auth header → object URL);
                                `lazy` waits until it is near the screen (session list thumbnails)
src/components/Uploader.tsx     Drag/drop + picker: images → resize + upload (concurrency 2); a video → onVideo(file)
src/components/VideoImporter.tsx  Video → pages: preview, fps detection, pages/s select, trim, page design + cover
                                (`flipbook:design`, `flipbook:cover`), auto/pick mode (`flipbook:rate`, `flipbook:mode`),
                                extract, review grid, createTake + upload (concurrency 4), then updateTake + MP4 from the
                                in-memory frames + uploadTakeVideo
src/components/FlipbookPlayer.tsx Animated page player (preloads, tap = play/pause, slider = flip; `behind` draws e.g. the
                                tilted page behind the pages only). No Supabase import (gallery uses it)
src/components/TakeCard.tsx     Admin take, laid out like the mockup: designed preview (from thumbs) with a tilted tomato page
                                on the left; on the right "n halaman · fps", "Desain: … · sampul: …" + an **Ubah** link that
                                opens design select, cover toggle/title/subtitle and "Simpan desain dan buat ulang video"
                                (Batal resets), the video status line, then Cetak PDF (A4/Letter/4R, main action), Buat/Unduh video, Unduh GIF (
                                `flipbook:paper`; 4R shows a "print borderless" hint), delete. `pageLoader()` prefetches full pages per job
src/components/Composer.tsx     Frame picker, slot assignment, drag/zoom per slot, live canvas preview, full-res render + upload
src/components/RouteError.tsx  App error page; auto-reloads once (sessionStorage flag) when a lazy chunk fails to load
src/components/QrCode.tsx, SessionStatus.tsx

src/pages/Plan.tsx         /admin/paket: plan, status badge, paid/trial/pause date, deal label, sessions bar, own frames, link
          days, flipbook / colour / brand ("Ada di Paket Studio" when not included). No prices (the login is shared)
src/pages/FirstPassword.tsx  First sign-in / after a reset: new + repeat password, login-page look, Keluar
src/pages/PlatformStudios.tsx  /platform: studios (login email, sessions this month, open galleries, last session, "Menunggu
          sandi baru" badge) + Studio baru form (name, email, temporary password from randomSlug(10), Buat acak)
src/pages/PlatformStudio.tsx   /platform/studios/:id: login (last sign-in, waiting for password), Atur ulang sandi (new
          temporary password + message), usage numbers, Ganti nama
src/pages/Login.tsx, Sessions.tsx (list with a thumbnail per session + create, link days from the studio), SessionDetail.tsx (mockup layout: back
          link with quiet Ganti nama / Hapus sesi, "Dibuat … · galeri terbuka sampai …", link card (tap the QR = big QR, tap
          the link = open the gallery, Salin tautan, +30 hari), then plain h2 sections: Foto dan video, Flipbook, Bingkai
          (composer in a card), Foto berbingkai),
          Templates.tsx (frames per kind, split into the studio's own and Potreka frames; new frame with auto slot
          detection; Delete only on own frames), Studio.tsx (studio settings + live gallery preview + password),
          Gallery.tsx (public, in the studio's look), NotFound.tsx

public/sample-frames/      Sources of the 8 Potreka frames (SVG, transparent holes). Not offered in the app any more (v1.1:
                           they're Potreka frames every studio already has):
                           classic-strip.svg 600×1800 (4 slots), film-35mm.svg 1200×1800 (3), pastel-party.svg 1200×1800 (6);
                           flipbook designs (kind 'flipbook', 1800×1200, one 16:9 hole, left 300 px = binding margin):
                           flipbook-classic.svg, flipbook-pastel.svg, flipbook-film.svg (dark, opaque sprockets),
                           flipbook-retro.svg (smaller 1248×702 hole inside 70s stripes), flipbook-comic.svg (halftone, burst)
                           The three photo frames were installed into the Supabase project on 2026-11-08, the five
                           flipbook designs on 2026-11-10 (service key: PNG to templates/{id}.png + templates row).
                           SVG rules: width/height attrs, holes cut with a <mask>, decorations that look like holes
                           (e.g. film sprockets) must be opaque, system fonts only (web fonts don't load in <img> SVGs)
```

---

## 5. Data model (Supabase)

```
studios       id uuid PK, name, logo_key, accent, whatsapp, session_days int (default 10, 1–90), created_at
studio_logins user_id PK → auth.users ON DELETE CASCADE, studio_id UNIQUE → studios ON DELETE CASCADE,
              must_change_password bool (default true), created_at        (one login per studio; platform admin has none)
sessions  id uuid PK, studio_id → studios ON DELETE RESTRICT (default my_studio_id()), slug text UNIQUE, name text,
          created_at, expires_at (default now()+10d), purged_at nullable
templates id uuid PK, studio_id → studios ON DELETE CASCADE | null (= Potreka frame, every studio can use it),
          kind 'photo'|'flipbook', name, width int, height int, overlay_key text, slots jsonb [{x,y,w,h}], created_at
takes     id uuid PK, session_id → sessions ON DELETE CASCADE, fps numeric (actual pages/s), source_name,
          design_template_id → templates ON DELETE SET NULL, cover jsonb {enabled,title,subtitle} | null,
          video_key text | null (rendered MP4), created_at
photos    id uuid PK, session_id → sessions ON DELETE CASCADE, kind 'raw'|'framed'|'frame', storage_key, thumb_key,
          width, height, template_id → templates ON DELETE SET NULL,
          take_id → takes ON DELETE CASCADE + frame_index (page order, 0-based): only for kind 'frame', created_at
subscriptions  studio_id PK → studios ON DELETE CASCADE, plan 'starter'|'studio'|'pro', cycle 'month'|'year', price_idr
          (saved per studio), trial_ends_at, paid_until, paused_at, pause_until, suspended_at, cancelled_at,
          overrides jsonb (Deal), note, created_at        (made by trigger `studios_start_trial`: 14-day trial, 04:00 Jakarta)
payments  id, studio_id, amount_idr, method 'qris'|'transfer'|'cash'|'other', reference, period_from, period_to, paid_at,
          recorded_by (platform admin email)
subscription_events  id, studio_id, action (update|payment|pause|resume|suspend|unsuspend|close|reopen), details jsonb,
          actor, created_at
```

Session state is derived, not stored: **expired** = `purged_at IS NOT NULL OR expires_at <= now()` (`isExpired()`).
`purged_at` set = files are gone; UI disables extend/upload.

**Access (v1.1)**: table rights are revoked from `anon`/`authenticated`, then `authenticated` gets only `select` on the six
app tables (since phase 5 sessions are created, renamed and extended through the API too, so the plan applies; before that
logins could insert/update a session's name and expiry). The three plan tables get **no rights and no policies**: a studio
could otherwise raise its own plan; it sees a summary from `GET /api/admin/plan`. Policies narrow reads to the login's studio:
`studios`/`sessions` by id, `studio_logins` by `auth.uid()`, `templates` = own + Potreka (and nothing for a login without
a studio), `photos`/`takes` through their session. The platform admin and stray logins see nothing. Everything else is
written by the API (service role) after the router's ownership check. **Public sign-ups must stay off**: logins are
created with their `studio_logins` row by the platform admin (`POST /api/platform/studios`, all or nothing: the login and
studio are deleted again if a step fails).
Functions (service role only): `sign_out_everywhere(uid)` and `studio_usage(since)` (per studio: sessions total / since /
open, last session, own frames; one query instead of reading rows, which the API caps at 1000). **Re-run `schema.sql`** on any
project set up before 2026-12-29.
Triggers: `keep_session_studio` (studio_id can't change), `check_frame_studio` on photos/takes (frame must be Potreka or
the session's studio).

Schema changes: edit `supabase/schema.sql` keeping it **idempotent** (`if not exists`, `drop policy if exists`),
update types in `src/lib/shared.ts`, and note in both docs that the SQL must be re-run.

### Storage layout (bucket `photos`, `storageKeys` in shared.ts)
```
sessions/{sessionId}/{raw|framed|frame}/{photoId}.jpg
sessions/{sessionId}/{raw|framed|frame}/{photoId}_thumb.jpg
templates/{templateId}.png
studios/{studioId}/logo-{8 random chars}.png     (studio logo: a new name per upload so caches never show the old one;
                                                  the old file is deleted after the row points at the new one)
sessions/{sessionId}/frame/{takeId}.mp4          (rendered flipbook video, overwritten on re-render)
```
Same keys in R2 and Supabase. Deleting a session = `store.list('sessions/{id}/')` (all kinds, recursive: R2 lists by
prefix, the Supabase backend walks its one-level `list()`) + `store.remove()`. Supabase bucket limits: 25 MB per file.
An older schema had `photos.r2_key`; `schema.sql` renames it to `storage_key` if present.

---

## 6. API (`server/app.ts`)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | none | `{ok, error?}`; 503 if env missing |
| GET | `/api/public/sessions/:slug` | none | `PublicSession`: `{status:'ok', name, expires_at, studio: {name, accent, whatsapp, logo (URL)|null}, photos[] (incl. take_id, frame_index), takes: PublicTake[] ({id, fps, cover, design: {id,width,height,slots}|null, has_video})}` or `{status:'expired', name, expires_at, studio}`; 404 unknown |
| GET | `/api/public/photos/:id/:variant(full\|thumb)[?download=1]` | none | Streams from storage; **410 if expired** |
| GET | `/api/templates/:id/overlay` | none | Frame PNG (needed same-origin for canvas) |
| GET | `/api/admin/photos/:id/:variant` | staff | Same as public but ignores expiry |
| POST | `/api/admin/sessions/:id/photos` | staff | multipart `full`, `thumb` (image/jpeg), `kind`, `width`, `height`, `template_id?`; for `kind=frame` also `take_id` (must belong to the session) + `frame_index` (0…239) → photo row |
| POST | `/api/admin/sessions/:id/takes` | staff | JSON `{fps (1–60), source_name}` → take row |
| DELETE | `/api/admin/takes/:id` | staff | All its frame files + video, then the take (frame rows cascade) |
| PATCH | `/api/admin/takes/:id` | staff | JSON `{design_template_id?: uuid|null (must be kind 'flipbook'), cover?: {enabled,title≤80,subtitle≤80}|null}`; **deletes the old video** (`video_key` → null) because it no longer matches |
| POST | `/api/admin/takes/:id/video` | staff | multipart `video` (video/mp4, ≤4 MB) → upsert at the take's key, sets `video_key` |
| GET | `/api/admin/takes/:id/video` | staff | The MP4 (ignores expiry) |
| GET | `/api/public/takes/:id/video[?download=1]` | none | The MP4; **410 if expired**, 404 if not rendered; supports `Range` (206) |
| DELETE | `/api/admin/photos/:id` | staff | Files + row |
| DELETE | `/api/admin/sessions/:id` | staff | Session folders + row (photos cascade) |
| POST | `/api/admin/templates` | staff | multipart `overlay` (image/png), `name`, `width`, `height`, `slots` (JSON, 1–20) |
| DELETE | `/api/admin/templates/:id` | staff | Overlay file + row (framed photos keep, `template_id` → null) |
| PATCH | `/api/admin/studio` | staff | JSON `{name? (1–60), accent?: '#rrggbb'|null, whatsapp? ('' = none, 08… → 628…), session_days? (1–90)}` → studio row. Always the login's own studio: there's no id in the path and an `id` in the body is ignored |
| PUT | `/api/admin/studio/logo` | staff | multipart `logo` (image/png, made in the browser) → studio row; old logo file deleted |
| DELETE | `/api/admin/studio/logo` | staff | Logo file + `logo_key` → null → studio row |
| GET | `/api/public/studios/:id/logo[?v=…]` | none | The studio logo (also on expired galleries); 404 without one. `v` is only for cache busting |
| POST | `/api/admin/sessions` | staff, needs `session` | JSON `{name}` (≤120, may be empty) → 201 session; slug made by the server; link = min(studio's `session_days`, plan's link days) |
| PATCH | `/api/admin/sessions/:id` | staff | JSON `{name?, extend?: true}` → session; extend = `max(now, expires_at) + 30 days`, 410 if purged. Allowed in view only |
| GET | `/api/admin/plan` | staff | `PlanSummary` (plan, status, trial/paid/pause dates, deal label + end, limits, usage this month). No prices |
| GET | `/api/me` | login | `Me` `{email, platform, studio_id, must_change_password, blocked: 'closed'|'suspended'|null}` for any signed-in login |
| POST | `/api/me/password` | login | JSON `{password}` (8–72) → own password; clears `must_change_password`; signs out every device |
| GET | `/api/platform/studios` | platform | `PlatformStudio[]`: studio + login `{email, last_sign_in_at, must_change_password}` + usage (`sessions_month` = since the 1st in Jakarta time) |
| POST | `/api/platform/studios` | platform | JSON `{name, email, password}` → 201 `PlatformStudio`; creates the confirmed login + studio + `studio_logins` (must change); 409 if the email exists |
| GET | `/api/platform/studios/:id` | platform | One `PlatformStudio`; 404 unknown |
| PATCH | `/api/platform/studios/:id` | platform | JSON `{name}` → `PlatformStudio` |
| POST | `/api/platform/studios/:id/password` | platform | JSON `{password}` = new temporary one; sets `must_change_password`, signs the studio out everywhere; 404 without a login |
| PATCH | `/api/platform/studios/:id/subscription` | platform | JSON `{plan?, cycle?, price_idr?, overrides? (Deal; until as YYYY-MM-DD; {} clears), trial_ends_at? (YYYY-MM-DD|null), note?}`; a new plan/cycle without `price_idr` takes that plan's price. Logged |
| POST | `/api/platform/studios/:id/payments` | platform | JSON `{amount_idr, method, reference?, periods? (1–12)}` → payment row, `paid_until` = `paymentPeriod()` end. Logged |
| POST | `/api/platform/studios/:id/pause` | platform | JSON `{until: YYYY-MM-DD}`; only when active (409 in trial/due); 14–90 days; ≤ 90 days in 12 months (from the history); paid date moves by the pause |
| POST | `/api/platform/studios/:id/(resume\|suspend\|unsuspend\|close\|reopen)` | platform | Resume gives unused pause days back. 409 when it doesn't apply. Logged |
| POST | `/api/admin/purge` | platform | Run cleanup now (all studios) → `{purged}` |
| GET | `/api/cron/purge` | `Authorization: Bearer $CRON_SECRET` | Vercel Cron entry → `{purged}`; 401 if the secret is missing or wrong |

Conventions:
- Routes are a table of `[method, regex, access, handler, owns?, needs?]` (`needs`: the plan check, see §3). Add new routes there; IDs match `([0-9a-f-]{36})`.
  `access`: `public`, `login` (any signed-in login, its own account only; handler gets `user`), `studio` (a studio login
  that chose its own password; handler gets `studioId` and `asUser`) or `platform` (`PLATFORM_ADMIN_EMAILS`). A studio route that takes an id in the path **must** set `owns` (`sessions` | `takes` |
  `photos` | `templates`): the router checks it with the login's token, 404 otherwise. Ids in the body (frames) are
  checked with `checkFrame(asUser, …)`: own or Potreka, right kind. Potreka frames can't be deleted (403).
- Throw `new HttpError(status, message)` for expected errors; anything else → 500 with the message. Responses are JSON `{error}`.
- "staff" in the table = a **studio login**: valid Supabase access token in `Authorization: Bearer …` (`auth.getUser`)
  with a `studio_logins` row (403 "not linked to a studio" otherwise; the platform admin gets 403 on studio routes too) and
  no temporary password (403 "Choose your own password first").
- Every `/api` route except `/api/health` returns 503 with a clear message if Supabase env is missing/placeholder.
- When writing files + DB together, remove the uploaded files if anything fails (see `uploadPhoto`, `createTemplate`).
- Storage: handlers get `store: Storage` (from `createStorage(env, sb, STORAGE_BUCKET)`) next to `sb`; all file access goes
  through it. `serveObject` adds `cache-control`, `accept-ranges` and `content-disposition` to `store.get()`'s Response.
  R2 details: PUT bodies are buffered (≤ 4 MB) so the payload hash is signed; **DeleteObjects** (1000 keys/request) needs a
  `Content-MD5` (from `node:crypto`; Web Crypto has no MD5); `ListObjectsV2` pages via `continuation-token`; GET forwards the
  `Range` header so R2 answers 206/416 itself and the body streams through **`pipeThrough(new TransformStream())`**: handing
  `res.body` straight to a new Response broke ~1 in 8 parallel downloads, because Node's fetch cancels the body of a
  garbage-collected Response whose stream nobody has locked yet ("Body is unusable"). Piping locks it immediately. `/api/health` reports `storage` and, with
  `STORAGE_PROVIDER=r2`, names any missing `R2_*` key (503 on every route, like missing Supabase env).
- Cron: `purgeExpired()` is idempotent (Vercel may skip or repeat runs) and handles ≤50 sessions per run whose `expires_at < now - PURGE_GRACE_DAYS`, deletes the session's files and
  photo rows and takes, sets `purged_at`. The session row is kept so the gallery can still say "expired".
- `serveObject` answers `Range: bytes=…` with 206 + `content-range` (iOS Safari won't play `<video>` otherwise).
- `createTemplate` takes `kind`; a `flipbook` design must have exactly one slot (400 otherwise).
- Images are served with `cache-control: private, max-age=3600`. After expiry a cached copy can live up to 1 h on the device. Acceptable.

---

## 7. Frontend flows

### Upload (`Uploader.tsx` → `prepareUpload` → `adminApi.uploadPhoto`)
Camera JPEG → `createImageBitmap(file, {imageOrientation:'from-image'})` (respects EXIF rotation) →
full JPEG at **long edge 2400px, q0.88** + thumb **480px, q0.8** → multipart POST. Concurrency 2, per-file errors listed.

### Video → flipbook (`VideoImporter.tsx`, `lib/video.ts`)
Drop a video (MP4/MOV/WebM; `.mov` with an empty MIME type is detected by extension) → importer opens under the drop zone.
It shows the source fps + duration, a pages-per-second select (8/10/**12**/15/24), start/end trim ("use video time"
copies the preview's current time), and a summary like "every 2nd frame → 12 pages/s → 72 pages". More than
`MAX_TAKE_FRAMES` (240) is blocked. **Auto**: extract → `createTake` → upload all. **Pick**: extract → review grid (tap to
exclude, animated preview of the selection) → upload chosen. `frame_index` is the position among the *uploaded* pages
(contiguous 0…n-1). Partial upload failures keep the take with the pages that made it, and list the failures.
Undecodable files → `VideoReadError` with the H.264 hint (also on a load timeout). Extraction: decoder ≈ 10 ms/frame
(72 pages < 1 s), element fallback ≈ 50 ms/frame. iPhone Camera files (HEVC, 10-bit HDR, portrait rotation) work through
the decoder, including from Safari on the phone itself.

### Flipbook design, video and print (`TakeCard.tsx`, `lib/flipbook*.ts`)
- Preview: thumbs → `renderPage` / `renderCover` at 480 px, debounced 150 ms, so changes show before saving.
- **Save design & remake video**: `updateTake` (server drops the old MP4) → fetch full pages → `makeFlipbookVideo` →
  `uploadTakeVideo`. "Make video" re-renders without changing the design (e.g. after a failed auto-render).
- **Print PDF**: full pages → `renderPrintPage` (900×600 JPEG q0.9) → 3×2 in cells. 72 pages + cover = 8 A4 sheets, ~4 MB,
  <1 s. **4R** (added 2026-11-10 on request): 6×4 in photo paper = exactly 4 pages, so no margins: meant for borderless
  photo printers (dye-sub/inkjet "borderless"); if a printer enlarges borderless prints, the outer ~1 mm can be lost
  (designs keep decorations off the edges). 48 pages + cover = 13 sheets (verified: 6.00×4.00 in, cover/1/2/3 on sheet 1). Fonts on the cover use the page's loaded web fonts (Bricolage Grotesque 800 title / Figtree 600 subtitle since phase 3,
  was Fraunces/Inter; `document.fonts.load` first).
- **Download GIF**: same pages/design/cover as the video, 720 px, not stored. 48 pages + cover ≈ 2.8 MB in ~5 s.
- With a design, the video shows the whole printed page (incl. the binding margin), so it looks like the physical page.

### Frames / templates (`Templates.tsx`)
Upload PNG/SVG/WebP → rasterised to PNG at natural size → `detectSlots()` finds connected **transparent**
regions (alpha < 32) on a ≤600px downscale, drops regions < 0.5% of area, pads boxes by one sample, sorts in
reading order → admin can edit x/y/w/h or remove slots → `adminApi.createTemplate`.
SVG frames **must have `width`/`height` attributes**. Frames should be designed at print size (300 DPI).
v1.1: a new frame belongs to the studio. The page lists **Your frames** and **Potreka frames** (studio_id null, read-only)
per kind. Composer and design selects show the studio's own first (default choice), labelled only when it has some.

### Compose (`Composer.tsx`)
`slots` = one photo id (or null) per template slot. Click a slot to select it, click a photo to assign it (it then jumps to the next empty slot).
Preview: `composeFrame()` from **thumbnails** at `PREVIEW_HEIGHT` scale (fast). Save: re-composes from **full**
images at template resolution, JPEG q0.92 + thumb, uploads as `kind:'framed'` with `template_id`.
Draw order: white background → photos (cover-cropped into slots, empty slots grey) → overlay on top.
**Move/zoom**: `crops` = one `Crop {x, y, zoom}` per slot. x/y are where the visible window sits in the spare image
(0…1, 0.5 = centred, like `object-position`), zoom 1…`MAX_ZOOM` (3) on top of cover. Because they're relative, a crop set
on the 480 px thumbnail gives the same framing on the full photo (verified on the saved file). The *selected filled* slot
can be dragged (pointer capture; `touch-none` only on that slot so the page still scrolls elsewhere on a phone); the
**Zoom** slider, the mouse wheel (native non-passive listener: React's wheel handlers are passive) and **Reset** sit under
the preview. A newly placed photo starts centred. The preview is a `<canvas>` redrawn from cached decoded thumbnails on
every change (cheap at 560 px), so dragging is live. Crops are not stored: only the rendered framed JPEG is.
The preview is sized by **width** (`min(560 px tall equivalent, 100%)`) and the grid is `grid-cols-1` on phones, so a
1200×1800 frame no longer sticks out at 390 px.
The photo picker's **scroll box wraps the grid** (`max-h` on an outer div, the grid inside has no height limit): with
`max-h` + `overflow` on the grid itself, iPhone Safari (WebKit, so Chrome on iPhone too) squeezed the `aspect-square` rows to
fit and the photos piled on top of each other (reported by the studio 2026-12-30, reproduced in desktop Safari). After a save
the frame is emptied for the next one, so the composer says where the photo went (`t.composer.saved`) and the button no
longer reads "(4 kosong)".

### Admin images
`<img>` can't send auth headers, so admin photos are fetched via `adminApi.photoBlob()` (promise cache) and shown as
object URLs (`adminApi.photoUrl`, `AdminImage`). Both caches are emptied (URLs revoked) as soon as the signed-in user
changes (`onAuthStateChange`), so a logout or another login on a shared studio PC can't show the previous studio's photos
(verified: an old blob URL no longer loads after logout). Full-size blobs are only fetched when needed (compose / Save button).
Never pre-load full images for grids.
A photo's **Simpan** on the session page uses the share sheet on phones (`shareSingles`), so "Save Image" puts it in Photos
(the studio's complaint 2026-12-30: a download lands in Files on iPhone). It fetches the full photo on the tap and calls
`navigator.share` straight away; if fetching took too long and the tap expired (`NotAllowedError`), the button turns into
**Ketuk untuk simpan** and the next tap shares. Computers keep **Unduh** (a download).

### Public gallery (`Gallery.tsx`)
**The studio's brand, not Potreka's** (v1.1 phase 3): the studio logo (or its name in its colour), its accent on the main
buttons and on the tilted page behind the flipbook, and only a small "Dibuat dengan Potreka" footer. `Shell` sets the CSS
variables from `accentVars()`: `--accent-from/-to` (the colour's gradient), `--on-accent` (`textOn`: dark text when the
gradient is too light), `--accent-text` and `--page-from/-to`; no accent = Potreka cobalt (+ tomato page). The studio
settings preview uses the same function, so it matches the gallery. Order: studio, session name, "Simpan foto dan videonya sebelum 7 Januari", flipbooks, framed,
all photos, **Simpan semua foto** at the bottom (as in the approved mockup). Expired: "Galeri ini sudah ditutup" + a
**Chat studio di WhatsApp** button (`wa.me/<number>?text=…`) when the studio set a number.
States: loading / 404 "Tautan tidak ditemukan" / error / expired / empty ("Fotonya sedang disiapkan") / ok.
Flipbook takes come first: the stored **MP4** (`<video autoplay loop muted playsinline>`) + **Save video** (phones: fetch, then a
second tap opens the share sheet; computers: `?download=1`). If no video was rendered yet: `FlipbookPlayer` over the
plain thumbs, without a save button. **Save GIF** (always shown) builds the GIF on the device from the thumbs + the take's
design/cover ("Making GIF n/N…"), then the same share-sheet second tap, or a plain download where sharing files isn't
supported. Mac Chrome also supports file sharing, so it gets the share sheet too. Frames are **excluded** from the lightbox, "All shots" and "Save all".
Framed first (served **full size**: few and the hero, thumbs look soft on phones), then raw grid (thumbs); lightbox with keyboard + tap zones.
Lightbox save: on **touch devices that can share files** (`shareSingles` = `canShare` + `pointer: coarse`) the photo is
fetched as soon as it shows (already in the HTTP cache from the `<img>`), so **Save photo** calls `navigator.share` straight
from the tap (one tap; "Save Image" → Photos). A `?download=1` link would land in Files on iPhone. Computers, and phones if
that fetch fails, get the **Download** link (`?download=1`).
"Save all": on devices that can share files → fetch all, then a **second tap** opens `navigator.share({files})`
(share needs a fresh user gesture); otherwise zip with `fflate.zipSync(level 0)` and download.

### Sessions
Create goes through `adminApi.createSession(name)` (the API makes the slug and caps the link by the plan), then `reloadPlan()`
for the usage numbers. The form is disabled with a note when the plan doesn't allow a new session (view only/paused, or 2× the
monthly limit). Rename and +30 days on the session page go through `PATCH /api/admin/sessions/:id`. A view-only or paused
studio sees a note instead of the uploader and the frame composer; a plan without flipbooks turns a dropped video into the
"Flipbook ada di Paket Studio" message. The frames page hides the upload button at the own-frame limit and disables the
flipbook-design option without flipbooks. Studio settings disable the colour fields without the plan's colour (the saved one is
kept and not sent) and cap link days at the plan's maximum; the preview hides the Potreka footer on Pro.
The list shows the first raw photo of each session (`first:photos(id)` with a referenced-table limit), loaded lazily.
Layout from the mockups (2026-12-29): desktop = create form in a card + one list card, rows "28 Des 2026 · 8 foto · 1 flipbook"
(`takes(count)`) with the status badge, an ended session adds "file dihapus <expiry + PURGE_GRACE_DAYS>"; phones = input +
full-width button with no card, rows as separate cards with "8 foto · 1 flipbook · 9 hari lagi" and no badge. The search box
appears only from `SEARCH_FROM` (12) sessions: the mockups have none and a short list doesn't need it.

### Studio settings (`Studio.tsx`, `/admin/studio`)
Logo (PNG/JPEG/WebP → PNG ≤ 512 px in the browser, uploaded at once; Hapus logo), name, colour (picker + `#rrggbb`, empty =
Potreka cobalt), WhatsApp (08… stored as 628…, `normalizeWhatsapp` on both sides), link days (1–90, for new sessions), and a
password change (`meApi.changePassword`: through the API so the studio's other devices are signed out). The preview on the right is a small copy of the gallery that follows the fields
while typing. Saved through the API (`PATCH /api/admin/studio`), never directly: logins have no write rights on `studios`.
Extend: `max(now, expires_at) + 30 days`. Rename via `window.prompt`. Delete via the API.

### Platform admin (`/platform`, v1.1 phase 4)
Only for logins in `PLATFORM_ADMIN_EMAILS` (they have no studio; `/admin` sends them here, and studio logins opening
`/platform` go back to `/admin`). Built in the brand style without a FigCraft mockup. **Studio baru**: name, email, temporary
password (10 characters from the slug alphabet, editable, **Buat acak**) → the list gains the studio with a "Menunggu sandi
baru" badge and a WhatsApp message (`t.platform.message`, login address from `appLink('/login')`) with **Salin pesan**; the
password isn't stored or shown again. Studio page: **Atur ulang sandi** (confirm → new temporary password + message), **Ganti
nama** (`window.prompt`), usage.
Phase 5: the list shows plan, status badge, paid/trial date and "36 dari 150 sesi", and above it **Perlu dibayar minggu ini**
(paid date within 7 days or due, trial ending within 7 days) with a **Kirim pengingat** WhatsApp link (`wa.me/<studio number>`
with a ready message; "Studio belum mengisi nomor WhatsApp" otherwise). The studio page adds `SubscriptionPanel`: record a
payment (periods select shows the period it covers; amount = price now × periods), change plan/cycle/price, custom deal (label,
price, sessions, own frames or unlimited, link days, three feature selects "Ikut paket / Ya / Tidak", end date; Hapus
penawaran), pause (date input limited to 14–90 days, rules shown; only when active), resume, extend trial, suspend / close (with
confirms), an internal note, payments and history.

---

## 8. Conventions

- **pnpm only.** Scripts: `pnpm dev | build | typecheck | lint | preview | test:plans | test:isolation`. Deploys happen by pushing to `main` (Vercel Git integration).
  Adding deps: `pnpm add` / `pnpm add -D`. If a new dep needs a build script, approve it with
  `pnpm approve-builds <pkg> -y` (writes `allowBuilds` in `pnpm-workspace.yaml`).
- **React Compiler is on**: don't add `useMemo`/`useCallback`/`memo` for performance. Plain `useState` + `useEffect`
  data loading; no global state library. Keep effects cancel-safe (`let alive = true` pattern).
- **Look: brand B "Lembar demi Lembar"** (approved 2026-12-28; design file `ArtCraft/Agents/FigCraft/Potreka/Potreka-Brand.figcraft`,
  outside the repo). Tokens in `index.css`: `cobalt` #2140B8 (actions, links), `tomato` #E4472B (shapes only, never small text),
  `ink`, `paper` #F6F6F3 (page), `muted` #5A5A5A (secondary text), `line`, `field` (input borders), `cobalt-tint`, `quiet`,
  `danger`, `hover` #EEF1FB. Fonts: **Figtree** body, **Bricolage Grotesque** (`font-display`, 700/800) headings.
  **Gradients** (2026-12-29, on request): every coloured surface and the logo pages get a subtle gradient, lighter top-left,
  darker bottom-right (cobalt #2E4FD0→#1A33A3, tomato #EC5634→#D53A20, ink #2E2E2E→#0B0B0B, light page #FFFFFF→#E4E4DE):
  utilities `bg-cobalt-gradient(-dark)`, `bg-tomato-gradient`, `bg-accent-gradient`, `bg-page-gradient` in `index.css`.
  Text, links, thin lines and progress bars stay flat. A studio's colour gets the same treatment (`accentVars`).
  **Hover on white surfaces uses `hover`, never `paper`**: paper is the page colour, so a hovered row or white button melted
  into the page. **The mark without the wordmark always carries the "p"** (`<Mark p />`, `public/favicon.svg`); next to the
  word "potreka" (header logo, "Dibuat dengan Potreka" footer) it doesn't. Pill buttons, cards radius 12
  with a 1 px `line` ring, inputs 48 px. One tilted page (`rotate-3`, i.e. clockwise as in the mockups, tomato or the studio
  colour) behind the main card of a screen, no more.
  **The approved FigCraft mockups are the reference for layout** (Login · phone, Sessions · desktop/phone, Session detail ·
  desktop, Gallery · phone, Gallery · expired): Wahyu said the first build didn't look like them (2026-12-29), so each
  screen was rebuilt from the mockup's own measurements and compared side by side (see §10). No kickers above headings, no icon tiles, no exclamation marks.
- **Text**: every word on screen comes from `src/lib/text.ts` (Indonesian, "kamu" to customers, short staff commands).
  Never hard-code a label in a component. Server error messages stay English; `apiError` swaps in Indonesian for the
  statuses people can actually hit.
- **impeccable** (design anti-pattern checker, 2026-12-28: 0 findings on 8 pages): run it on the *rendered* pages, it only
  regex-matches TSX source. Public pages: `DO_NOT_TRACK=1 IMPECCABLE_OFFLINE=1 IMPECCABLE_NO_UPDATE_CHECK=1 pnpm dlx
  impeccable@4.13.21 detect --json --viewport 390x900 http://localhost:5199/s/<slug>`; admin pages: log in in a headless
  Chrome with a debugging port and use `--cdp <port>` on each page.
- **Styling**: Tailwind utility classes with the tokens above. Reuse `ui.tsx` / `styles.ts` before writing new button,
  card or field styles. The gallery is **mobile-first**. The admin is laid out for the studio PC but
  **must also work on a phone** (staff upload straight from an iPhone; 2026-11-10). Rules:
  - Check new admin UI at **390 px**: nothing may stick out (iOS then zooms the whole page out). Grid/flex children that
    hold inputs or button rows need `min-w-0`; fixed sizes need a phone variant (e.g. `w-16 sm:w-20`).
  - No hover-only controls: pair `group-hover:` with `pointer-coarse:` (photo Save/Delete buttons).
  - Form fields are 16 px on touch screens (`index.css`, `@media (pointer: coarse)`), otherwise iPhone Safari zooms in on focus.
  - Touch wording via `pointer-coarse:` ("Ketuk untuk memilih…" instead of "Taruh … atau klik").
- **Types shared with the API go in `src/lib/shared.ts`** (it's included in `tsconfig.server.json`). It must stay
  free of DOM/browser APIs and imports.
- `tsconfig` is split: `tsconfig.app.json` (src), `tsconfig.server.json` (server/app.ts, api/, shared.ts),
  `tsconfig.node.json` (vite.config.ts + server/devApi.ts, `nodenext`: relative imports need the `.ts` extension).
- **Relative imports in `server/` and `api/` use `.js` extensions** (`'../server/app.js'`, `'../src/lib/shared.js'`). The project
  is ESM (`"type": "module"`) and Vercel compiles each TS file separately, so extensionless imports would fail at runtime.
- Component files should only export components (oxlint `only-export-components`); put hooks/helpers in their own files.
- Destructive admin actions use `window.confirm` (prototype-level UX is fine).
- Code comments explain *why*, briefly. No dead code; no placeholder TODO files.

---

## 9. Env & config

**Production (since 2026-12-30): Supabase project `potreka` (org Crelog Studios, Singapore `ap-southeast-1`) + R2 bucket
`potreka`, at `https://studio.potreka.com`** (Vercel project `potreka-studio`, function region `sin1`, so the server and the
database sit together; `VITE_PUBLIC_URL=https://studio.potreka.com` on Production). `flipbook-prototype-pearl.vercel.app` stays
attached so old QR codes keep working. The launch first used a project `potreka` in **Tokyo**; one request makes several
database round trips (~70 ms each Singapore↔Tokyo), so on 2026-12-30 the whole database (logins with their password hashes,
every table, same ids) was copied to a new Singapore project, also named `potreka`, with a one-off Postgres-to-Postgres script and compared table by table, then
Production **and Preview** were switched and redeployed (files didn't move: same bucket). Supabase can't change a project's
region. The Tokyo project was **deleted** the same day, so **never roll Vercel back to a deploy from before 2026-12-30 01:30**
(it would point at a database that no longer exists). The old v1.0 project was deleted too (its files are still in the
R2 bucket `flipbook-photos`). There is no test project now: set one up before running test scripts.
**Launched 2026-12-29 (v1.1.0, tag `v1.1.0`, merged to `main`).** The new project and the R2 bucket `potreka` became
**production**: Vercel Production was switched with `vercel env update` (values replaced in
place, secrets kept as secrets) and `PLATFORM_ADMIN_EMAILS` added. The live studio is **Dilangit Studio** (Pro with every
feature, `paid_until` 2099-12-31 = no end date, managed by hand; deal label "harga founder", price saved Rp200.000; the Potreka
line kept with `removeBrand: false`). Its 18 sessions / 299 photos / 598 files were copied with `pnpm copy:potreka` and checked
against the old database and bucket on the live site (18/18 galleries, 246/246 files byte-identical). Before the copy, a JSON
backup of the old project went to `~/Documents/Devs/potreka-backups/` (outside the repo).
The local `.env` points at **production** (Singapore `potreka`): it has no `ISOLATION_TEST_PROJECT` and its `DATABASE_URL` is commented
out, so the isolation test and the schema runner refuse. Never run test scripts until a test pair is set up (plan §8). **Vercel
Preview points at production too** (it must never pair another database with the `potreka` bucket: deleting a session there would
delete real files), so don't push experiments to other branches. A Vercel rollback to the previous production
deploy goes back to v1.0.0 on the old pair (deploys keep the env they were built with); data made in v1.1 after launch would
then need copying back.

`.env` (gitignored) holds everything. Vite exposes only `VITE_*` to the browser bundle; the dev middleware reads **all** keys
with `loadEnv(mode, root, '')` on every request. On Vercel, the same keys are set in Project → Settings → Environment
Variables (`VITE_*` are read at **build** time, so changing them needs a redeploy; the rest are read at runtime via `process.env`).

| Key | Side | Notes |
| --- | --- | --- |
| `VITE_PUBLIC_URL` | browser | Optional. Address in gallery links and QR codes (e.g. the live domain), so links made on a preview or old address still point at the live site. Unset = the address the admin is open on. Set it on **Production only** (build time) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | browser | URL `https://<project-ref>.supabase.co`. Key = **publishable** key `sb_publishable_…` (Settings → API Keys). Placeholders (`YOUR-PROJECT`, `your-…`) are treated as "not configured" → `SetupNotice` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | API | Key = **secret** key `sb_secret_…` (Settings → API Keys). **Never** prefix with `VITE_` |
| `PLATFORM_ADMIN_EMAILS` | API | Comma-separated platform admin logins (Potreka staff, no studio). Replaces v1.0's `ADMIN_EMAILS` |
| `VITE_SUPABASE_ANON_KEY` | API too | The API also uses the publishable key, with a login's token, so RLS applies to its ownership checks (503 if missing) |
| `DATABASE_URL` | scripts only | Postgres **session pooler** string of the *test-marked* project (e.g. `aws-1-ap-southeast-1.pooler.supabase.com`, user `postgres.<ref>`; the direct `db.<ref>` host is IPv6-only and doesn't resolve here). Runs `schema.sql` from the Mac. **Never on Vercel, never `VITE_`** |
| `ISOLATION_TEST_PROJECT` | scripts only | Project ref of a test project; `pnpm test:isolation` refuses unless it matches `SUPABASE_URL`. Never on Vercel |
| `CRON_SECRET` | API | Random 16+ letters/digits. Vercel Cron sends `Authorization: Bearer <it>`; without it `/api/cron/purge` always returns 401 |
| `PURGE_GRACE_DAYS` | API | Optional, default 3 |
| `STORAGE_PROVIDER` | API | `r2` or `supabase` (default). Production uses `r2` (files moved from Supabase on 2026-12-09/11; the one-off `migrate-to-r2` script was removed on 2026-12-30) |
| `R2_ACCOUNT_ID` | API | Cloudflare → R2 → Overview |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | API | R2 API token, *Object Read & Write* on the bucket only. **Never** prefix with `VITE_` |
| `R2_BUCKET` | API | Bucket name (public access off); `.env` has `flipbook-photos` |

`vercel.json`: `outputDirectory: dist` (without it Vercel 404s everything), rewrites `/api/:path*` → `/api?__path=:path*`
(Vercel also appends `path=`; `api/index.ts` strips both) and everything else → `/index.html` (static files are served first,
so this is the SPA fallback that makes `/admin/...` and `/s/:slug` deep links work). Cron `0 3 * * *` (Hobby: once a day,
anytime in that hour, production only).

Vercel's builder picks the pnpm major from the lockfile (it chose pnpm 9 in a local `vercel build`). Fine so far; if installs
ever break on Vercel, pin `packageManager` in package.json and enable corepack (`ENABLE_EXPERIMENTAL_COREPACK=1`).

Use the new Supabase key format (`sb_publishable_…` / `sb_secret_…`); legacy anon/service_role JWT keys are retired in early 2027.
The env var *names* still say `ANON_KEY` / `SERVICE_ROLE_KEY`; they hold the new keys.

Changing the session length: `SESSION_DAYS` in `shared.ts` **and** the column default in `schema.sql`.

---

## 10. Verifying changes

Always run before saying a change is done:
```bash
pnpm typecheck && pnpm lint && pnpm build
```
After any change to `schema.sql`, `server/app.ts` routes or auth: `pnpm test:isolation` (test project only, ~1 min).
Phase 1 browser check (2026-12-28, 14 checks at 390 px): log in as each demo studio through the form, own sessions only,
photos load, new session lands in the login's studio, B can't open A's session by URL, a login without a studio gets the
notice. Demo logins of the test project are in `.demo-logins.local` (git-ignored). Since the launch rehearsals (2026-12-29)
the project holds only the made-up "Studio Satu (gladi)", its login and the platform admin; demo studios A and B are gone.
Launch rehearsals (2026-12-29, twice): reset the new project (keeps the Potreka frames), `schema.sql`, studio #1, then
`pnpm copy:potreka` from live: 18 sessions, 299 photo rows, 598 files / 79.5 MB in ~80 s, `--check` clean; all 18 galleries
answer the same on the live site and on a dev server on the new project, 125/125 photos byte-identical, old `/s/<slug>` links
work, studio #1's login must choose a password, the platform admin sees its 18 sessions. The real data was wiped again after.
Phase 2 browser check (2026-12-28, 14 checks at 390 px, dev server with `--mode` + a temp `.env.<mode>.local` holding
VITE_PUBLIC_URL): header name per studio, frames split with Delete only on own, own frame chosen first in the composer,
grouped design select, link uses VITE_PUBLIC_URL, a blob URL stops loading after logout, B doesn't see A's frames.
Demo studio A has its own frame "Strip Studio A" and design "Halaman Studio A".
Phase 5 (2026-12-29): `pnpm test:plans` 34 checks; `pnpm test:isolation` 194 (+74: logins can't write sessions or read/write the
plan tables, a new studio's trial, sessions through the API with the plan's link cap, view only / paused / due / Starter / deal /
session limit at 2× / Pro / suspended / closed, the gallery's colour and footer by plan, payments, pause rules incl. the
90-days-a-year limit, plan and deal changes). Removing the router's `needs` check makes 8 fail (verified); since then the
test's cleanup also deletes every session of its studios, so a broken API can't leave studios behind.
Phase 4 (2026-12-29): `pnpm test:isolation` gained 39 checks (every platform route refuses studio, no-studio and anonymous
callers; create, 409, all-or-nothing, temporary password blocks studio routes, own password, old token signed out, reset,
rename, 404s). Removing the temporary-password rule in `loginStudio()` makes 2 of them fail (verified). Browser check, 23
checks at 390 px + 1280: platform admin lands on /platform, create a studio → message with the temporary password, the new
login gets only the password step, mismatch refused, then the studio screens; settings password change keeps this device
signed in; reset → password step again; /admin ↔ /platform redirects. The demo platform admin is `platform@example.com`.
Phase 3 browser check (2026-12-28, 32 checks at 390 px + screenshots at 390/1280, script in the scratchpad): Indonesian on
every screen, brand fonts load, paper background, phone menu, lazy row thumbnails, every page fits 390 px, studio settings
preview follows the colour (dark text on #f5d000), save + logo upload, the gallery shows the logo and the studio colour, the
expired gallery's WhatsApp link (`wa.me/628…`), unknown link; demo studio A is put back afterwards. `pnpm test:isolation`
gained 15 checks for studio settings (own studio only, body `id` ignored, validation, logo file under `studios/{id}/`,
each gallery shows its own studio, logo removal deletes the file).
Gradient + "p" check (2026-12-29, 10 checks): cobalt gradient on the main button, hovered session row differs from the page,
header mark uses its gradient without a "p", the 404 mark has the "p", preview with #f5d000 → yellow gradient + dark text and
#0e7c66 → white text, gallery button + tomato page gradients, footer mark without "p"; phase 3 check still 32/32, impeccable 0.
Mockup match (2026-12-29): export each mockup frame from FigCraft at 1×, screenshot the same page at the same size (DPR 1,
demo studio A) and put them side by side; read positions from the mockup layers (`get_node`) and measure rows with PIL where
it matters (login logo/title now within 1 px). After it: phase 3 check 32/32 (two checks updated for intended changes: no
subtitle on the phone list, "Simpan semua foto" is outlined), gradient check 11/11 (+ the phone header mark has the "p"),
impeccable 0 on all 7 pages.
Smoke test the API: `pnpm dev`, then `curl localhost:<port>/api/health` (`{"ok":true}`, or 503 "Missing env" without keys),
`/api/nope` (404 JSON), `/api/cron/purge` without the secret (401). `/s/anything` must return the SPA HTML.

Verifying the Vercel build without deploying (done 2026-11-08): write a placeholder `.vercel/project.json`
(`{"projectId":"prj_local_test","orgId":"team_local_test","settings":{"framework":"vite","outputDirectory":"dist"}}`), run
`pnpm dlx vercel@latest build --yes`, inspect `.vercel/output/config.json` (routes, crons) and
`.vercel/output/functions/api/index.func/`, then import `api/index.js` from there with Node and call
`default.fetch(new Request('https://x/api?__path=health'))`. **Delete `.vercel/` afterwards.**

Browser-only code (`src/lib/image.ts`) can't run in Node (no canvas). To test it, serve a temporary HTML page from
`public/` that imports `/src/lib/image.ts`, open it in headless Chrome via the DevTools protocol (`--dump-dom` dumps
before async module code finishes, so poll with `Runtime.evaluate`), then **delete the temp page**. Video extraction test (2026-11-10): ffmpeg makes 6 s 1080p H.264
videos where frame N has a white bar at x = N·5 (`geq=lum='if(between(X,N*5,N*5+4),235,16)'`, at 24, 24000/1001, 30, 60 fps)
plus a random-bytes `broken.mp4`; a temp page in `public/` extracts them and reads the bar position back. Expected at 12/s:
24 → frames 0,2,4…142 (72 pages), 23.976 → same, 30 → 0,3,6…177 (60 pages, 10/s), 60 → 0,5…355 (72), broken →
VideoReadError. Run it through **both** engines (`openVideo(file, url, 'decoder' | 'element')`): the frame lists must
match (they did on 2026-11-10, plus trims and the time-based fallback). iPhone-style files: `libx265` hvc1 8-bit, 10-bit HLG
(`-pix_fmt yuv420p10le`, bt2020/arib-std-b67) and the same with `-display_rotation 90` (→ 1080×1920 pages); a UI run
uploaded the portrait HDR one end to end. iOS Safari itself can't be automated here (no Xcode simulator).
Headless Chrome needs `--autoplay-policy=no-user-gesture-required` for `detectFps`. Expected results on the
samples: classic-strip → 4 slots ≈ `{33,33,534,378}`…; film-35mm → 3 ≈ `{147,57,906,492}`…;
pastel-party → 6 ≈ `{57,237,531,456}`… (detected boxes are ~3px larger than the holes on purpose).

End-to-end against the real project (2026-11-08: 46 checks; 2026-11-10 with flipbook: 79; with design/video/PDF:
**102 checks** = setup 8, API 15, admin+gallery UI 14, flipbook API 16, design+video API 21, flipbook UI 19, lifecycle 9).
The design/video API phase creates a 1-hole 900×600 flipbook design PNG and keeps its id in the state file so the UI phase
can pick it; cleanup deletes it. The UI phase uses CDP `Page.setDownloadBehavior` to capture the PDF/MP4 downloads and
ffprobes the MP4 (cover + 72 pages = 73 frames, 7.5 s).
GIF test (2026-11-10, 17 checks + a no-share run, read-only on the owner's session with a temp staff user): gallery Save GIF
→ "Tap to save GIF" (headless Chrome on macOS supports file sharing) → stub `navigator.share` to capture the File → ffprobe
(frames = pages + cover, duration = 1 + pages/fps + 0.5, 600×400 with a design); the download path is tested by deleting
`Navigator.prototype.canShare/share` in `Page.addScriptToEvaluateOnNewDocument`; staff Download GIF → 720×480; Print PDF
still works with prefetching. Method, if you repeat it:
- Use a **temporary staff user** created with the service key (`auth.admin.createUser`, `email_confirm: true`) and sign in
  with the publishable key. Never ask for or use the owner's password. **Delete the user and all test rows/files after.**
- Test scripts and fixtures live in the scratchpad, not the repo. Run Node scripts that need `@supabase/supabase-js` from the
  repo root (copy in as a dotfile, run with `node --env-file=.env`, then delete). Real JPEGs: generate PNGs, convert with `sips`.
- API phase: every route, 401/415/404/410 paths, RLS (anon can't read tables, staff can't insert photos, bucket is private),
  expiry → extend → purge → deletes. Browser phase (Chrome via DevTools protocol): log in through the form (React inputs
  need the native value setter + `input` event), Auto-fill + Save framed photo, check composited pixel colours, and the
  gallery at 390px width (images load, no horizontal scroll, lightbox, unknown slug).
- Storage refactor test (2026-12-09): `r2Storage` against an in-memory S3 mock that replaces `globalThis.fetch` (checks the
  SigV4 `Authorization` header, Content-MD5 on DeleteObjects, 3-key list pages, ranges 206/416, escaped keys, error codes:
  16 checks; Node imports `server/storage.ts` directly), plus the whole file API on the Supabase backend through `pnpm dev`
  (upload, serve, download header, video ranges, overwrite, delete photo/session/template, purge: 17 checks), plus a local
  `vercel build` (function bundles `server/storage.js` + aws4fetch; health names missing `R2_*` keys).
  **Real R2 (same day)**: connection probe (put/get/range/list/delete), `pnpm migrate:r2` copied **1787 files / 272 MB in
  3 min 40 s** (286 orphan files of a deleted Nov-10 test take were skipped), 38 random files identical by SHA-256 + content
  type, 360/360 parallel reads with forced GC (`node --expose-gc`) after the pipe fix, the API suite on R2 (18 checks), and
  all 920 files of the 11 live sessions served through `pnpm dev` from R2 (6 at a time like a browser: firing hundreds at
  once makes the dev server refuse connections, which is the test, not the app).
- Composer move/zoom test (2026-12-09, 22 checks): seed a session with the service key using a 1200×1600 JPEG in three
  horizontal bands (red/green/blue, made with ffmpeg `vstack`), restore the temp user's session by putting it in
  `localStorage` (`sb-<ref>-auth-token`) instead of the login form, then read preview-canvas colours inside slot 1:
  centred → green, mouse drag down → red, drag up → blue, zoom 3 → near-top also blue, wheel zooms out, Reset → green;
  phone (390 px, `Emulation.setTouchEmulationEnabled`): Pastel fits, touch drag works and doesn't scroll the page. The
  saved full-size framed JPEG is sampled with ffmpeg (`crop=2:2`: 1×1 fails on 4:2:0 JPEGs). Gallery: stub
  `Navigator.prototype.share/canShare` and check one tap on **Save photo** shares one JPEG (raw + framed); desktop shows
  the Download link. In CDP waits, return booleans (`!!el`): DOM nodes can't be returned by value.
- Run your own dev server on a separate port (`pnpm dev --port 5199 --strictPort`) as a tracked background task and stop
  it by task/PID. **Never `pkill` vite or delete `node_modules/.vite`**: the user may have their own dev server running.
- The installed frames are in the project, so the composer opens on "Classic strip"; a UI test must click its own test frame first.
- Flipbook UI test: feed videos with CDP `DOM.setFileInputFiles` on the uploader's `input[type=file]` (a realistic
  `testsrc2` 1080p 24p `.mov` for auto mode, the frame-numbered MP4 for pick mode), then decode the bar positions of the
  uploaded pages to prove order (pick mode leaving out pages 1–2 must give source frames 4, 6, 8…142).
- **Props that seed edit state**: `TakeCard` copies the saved design/cover into local edit state; the importer saves them
  *after* the card mounts, so the card resets its edits when the saved values change (state-from-previous-render
  pattern, `syncedKey`). Without it the card showed stale "unsaved changes" and hid the video status.
- **Object URLs in effects**: create and revoke them in the *same* effect. React's dev double-mount once revoked a URL
  created in `useState` and the importer reported "can't read this video" for a perfectly fine file.

---

## 11. Gotchas

- **Supabase free projects pause after ~1 week of inactivity.** A paused project looks like network errors.
- **Cloudflare R2 free**: **10 GB** files, free egress, 1M Class A (writes/lists) + 10M Class B (reads) a month. ~20 MB per
  session → ~500 live sessions. Downloads still pass through the Vercel function, so Vercel Hobby bandwidth is the next
  limit. Browser resizing keeps photos ~0.3–1 MB (measured 2026-12-09: 872 raw photos = 257 MB); never store camera originals.
- **Supabase Storage free** (if `STORAGE_PROVIDER=supabase`): **1 GB** files, **~5 GB/month egress** shared with DB traffic.
- `createImageBitmap` on 40+ MP JPEGs uses a lot of memory. Upload concurrency is capped at 2 and bitmaps are `.close()`d.
- Canvas reads (compose, detect) need **same-origin** images. That's why overlays are served through `/api/templates/:id/overlay`.
  Don't switch to public bucket URLs without adding CORS handling + `crossOrigin`.
- `navigator.share` must be called directly from a tap. Hence the two-step "Save all" on phones.
- HEIC isn't decodable in Chrome; the camera shoots JPEG, so uploads accept JPEG/PNG/WebP only.
- New lazy-route dependency? Add it to `optimizeDeps.include` (see §3). (`mediabunny`, `pdf-lib` are there.)
- MP4 encoding needs WebCodecs `VideoEncoder` + H.264 (Chrome/Edge; Safari 17+). Headless Chrome on macOS encodes fine.
- GIFs are big by nature (60 pages ≈ 5 MB at 600 px, ≈ 6.5–10 MB at 720 px; photo-heavy plain pages are the largest) and
  gradients band (256 colours). That's why they are never stored or uploaded (Vercel's 4.5 MB limit would also block them).
- pdf-lib's standard Helvetica is Latin-1 only: `latin1()` strips other characters from titles (emoji etc.).
- **Vercel function region** defaults to US East. Each API call makes several Supabase round trips, so set the function region
  next to the Supabase region (Vercel → Settings → Functions).
- `pnpm preview` serves only static files: `/api` doesn't work there. Use `pnpm dev` for anything that needs the API.
- TypeScript is v7 (`tsc` native). Use `tsc -b` via `pnpm typecheck`.

---

## 12. Roadmap hints (when the user asks)

- **Flipbook printing** is built (print PDF). Possible next steps: other page sizes (ask the client), duplex/back
  pages, choosing the cover image (now: first page), customer-chosen designs.
- **Printing framed photos**: after compositing, print the framed canvas: a print-only page sized to the paper with `@page { size: 4in 6in; margin: 0 }`,
  run the station Chrome with `--kiosk-printing` to skip the dialog. Add the QR code onto the print (the slug exists before compositing).
  Printing must not wait for uploads: compose locally → print → upload in background.
- **Auto-import**: File System Access API on the station PC, poll the tether folder, feed new files into `Uploader`'s pipeline.
- **Customer frame switching** on the gallery: reuse `composeFrame` + public overlay endpoint with the session's raw photos.
- **Payments**: Midtrans/Xendit (QRIS) webhook → a new route in `server/app.ts` → extend `expires_at`.

---

## Docs rule

`README.md` (developer quick start) and `AGENTS.md` (this file) are the two docs to maintain. When you change
behaviour, routes, schema, env keys, scripts, constants or scope, update **both** in the same change. README stays short and
practical; AGENTS.md gets the details and the reasons behind them.

`CLAUDE.md` only contains `@AGENTS.md` (so Claude Code loads this file automatically). Don't add content to it;
put everything here instead.
