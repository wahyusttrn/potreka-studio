# Potreka v1.1.0: plan

Status: **draft for review**. Written 2026-12-12, updated 2026-12-28. Branch: `v1.1`. No code has been changed yet.
`README.md` and `AGENTS.md` still describe the live app (`main`). They get updated as each phase is built.

| Version | What | Where |
| --- | --- | --- |
| **v1.0.0** | Today's app: one studio, one login | `main`, live at `flipbook-prototype-pearl.vercel.app` |
| **v1.1.0** | This plan: many studios, plans, pausing | Branch `v1.1` |

| Supabase project | Until launch day | From launch day |
| --- | --- | --- |
| Current one (v1.0.0 layout) | **Production**: the friend's studio uses it every day | Wiped of customer data after a calm week, then the **test** project |
| New `potreka` (org Crelog Studios) | Where v1.1 is **built**, with made-up data only | **Production**: wiped, set up fresh, real data copied in |

| R2 bucket | Until launch day | From launch day |
| --- | --- | --- |
| Current `flipbook-photos` | **Production**: every customer photo is here | Emptied of customer photos after a calm week, then the **test** bucket |
| New `potreka` | Where v1.1 is **built**, with test files only | **Production**: emptied, then every file copied in under the same names |

Both pairs are switched together: new database with new bucket, old database with old bucket.

### Decided so far
| Date | Decision |
| --- | --- |
| 2026-12-12 | Product name **Potreka** |
| 2026-12-12 | Stay on Vercel Hobby until a studio pays (see 6) |
| 2026-12-12 | Today's app is **v1.0.0**, this release **v1.1.0** |
| 2026-12-12 | The current studio (a friend) pays **Rp200,000 a month, flipbook included** |
| 2026-12-27 | Keeping v1.0.0 runnable matters **only for Instagram content** (a before and after). Rolling the live app back stays a safety net for launch day, nothing more |
| 2026-12-28 | **One studio, one login.** No roles, team page or invites |
| 2026-12-28 | Wahyu creates every studio and its login. No public sign-up |
| 2026-12-28 | **Indonesian only**, studio screens, platform admin and galleries, with all text kept in one file |
| 2026-12-28 | "Made with Potreka" on galleries, small; only Pro can remove it |
| 2026-12-28 | Packages Rp149,000 / 299,000 / 499,000 as a starting point, flipbook from Studio up, pausing free, prices not published yet |
| 2026-12-28 | **Plans, pausing, closing and payments are controlled only from the platform admin.** Studios see their status and message Wahyu |
| 2026-12-28 | The friend's Rp200,000 starts once hosting has moved, locked for 12 months |
| 2026-12-28 | The current login is retired: new logins for the friend's studio and for Wahyu, and everything goes to the friend's studio |
| 2026-12-28 | **Production moves to a new Supabase project, `potreka`, in Wahyu's organization Crelog Studios.** The current project stays live until launch day, then becomes the test project |
| 2026-12-28 | **Production files move to a new R2 bucket too.** The current bucket becomes the test bucket after launch, the same way |

Still open: the Potreka look (phase 3 mockups) and which email each new login uses (at launch). See 11.

---

## 1. Goal

Turn a one-studio app into **Potreka**, one app that serves many photo studios, each with its own login, sessions,
frames, look and plan.

**Done means:**
1. Two studios can work at the same time and neither can see, change or guess the other's data.
2. The current studio keeps everything: sessions, photos, login, and every QR code already handed out.
3. Wahyu can add a new studio in a few minutes, without touching the database.
4. Customers see the **studio's** name and logo, not ours.
5. Each studio is on a plan with clear limits that Wahyu controls, and can be paused without losing anything.

**Name:** Potreka = *potret* (portrait) + *reka* (to create). Still to check: trademark (PDKI, classes 9/41/42) and the
Instagram/TikTok handle.

### Not in v1.1
More than one login per studio (roles, team page, invites), English, public sign-up, **automatic** online payment (payments are
recorded by hand, see 6), customers paying a studio through Potreka, flipbook changes, direct printing, camera auto-import and
custom domains per studio. Each can come later without
redoing v1.1.

---

## 2. Who uses it

| Person | Can do |
| --- | --- |
| **Customer** (no login) | Open the gallery from a QR code, save photos and flipbooks |
| **Studio** (one login, shared by everyone at the studio) | Sessions, uploads, flipbooks, framing, extending and deleting, the studio's frames and settings. Sees its plan and status, can't change them |
| **Platform admin** (Wahyu) | Create studios and their logins, reset passwords, change plans, custom deals, pause, suspend and close studios, record payments, see usage |

- A login belongs to exactly one studio. Wahyu's platform admin login belongs to none.
- One shared password per studio is the simple choice. When someone leaves the studio, the password is changed (Wahyu can reset it).
- The platform admin **doesn't see customers' photos**: it shows studios, plans and numbers only. Help happens on a call or at the
  studio. This is easier to defend to clients, and safer if the admin login leaks.

---

## 3. What it will look like

### Two brands, kept apart

| Where | Whose brand | Look |
| --- | --- | --- |
| Login, studio screens, platform admin | **Potreka** | Neutral and quiet, so the photos are the only strong colour |
| Customer gallery | **The studio** | Studio logo, name and one accent colour. Small "Dibuat dengan Potreka" at the bottom |

Every screen is in **Indonesian**. All text lives in one file (`src/lib/text.ts`), so English can be added later without
searching through every screen. The sketches below show the Indonesian wording.

**Potreka look: brand B "Lembar demi Lembar"** (chosen and approved 2026-12-28, out of three directions mocked up in
FigCraft; the file lives outside the repo in `ArtCraft/Agents/FigCraft/Potreka/Potreka-Brand.figcraft`). Logo: three fanned
pages (ink, cobalt, tomato) + the lowercase wordmark "potreka". Colours: cobalt `#2140B8` for actions, tomato `#E4472B` for
shapes only, ink `#151515`, paper `#F6F6F3`. Fonts: Bricolage Grotesque (headings) + Figtree (text). One tilted page behind
the main card of a screen. Tagline: "Balik halamannya, gambarnya bergerak." Domain: **potreka.com** (Wahyu is buying it; corrected from potreka.id on 2026-12-29).
The same brand guide covers the public site and social posts (also in the FigCraft file).

### Screen map

```
/login                     Sign in. On the first sign-in, set a new password       NEW step
/admin                     The studio's sessions
/admin/sessions/:id        One session (upload, flipbook, frames, results)
/admin/templates           Frames: the studio's own + Potreka frames
/admin/studio              Studio settings and password                           NEW
/admin/plan                Plan, usage and status, view only                      NEW
/platform                  All studios (platform admin)                           NEW
/platform/studios/:id      One studio: login, plan, deal, pause, payments         NEW
/s/:slug                   Customer gallery: same address as today
```

Existing addresses stay the same, so bookmarks and QR codes keep working.

### Studio: sessions

```
┌───────────────────────────────────────────────────────────────────────┐
│ ◣Potreka   Studio Senja        Sesi   Frame   Studio   Paket   Keluar │
├───────────────────────────────────────────────────────────────────────┤
│ Sesi baru                                                             │
│ [ Nama pelanggan atau no. booking              ] [   Buat sesi   ]    │
│                                                                       │
│ Sesi                                                [ Cari…       ]   │
│ ───────────────────────────────────────────────────────────────────── │
│ Hanina group          10 Des, 19.53            319 foto    8 hari     │
│ Billy                  4 Des, 17.59            129 foto    2 hari     │
└───────────────────────────────────────────────────────────────────────┘
```
- On a phone, the links move into one menu. Everything must fit at 390 px.

### Studio: one session
The steps stay as they are: link and QR, photos and video, flipbooks, framing, results. People already know them. This screen
only gets the new header and colours in v1.1.

### Studio settings

```
┌ Studio ───────────────────────────┐  ┌ Pratinjau galeri ───────┐
│ Logo      [ senja.png ] [Ganti]   │  │        ( logo )         │
│ Nama      [ Studio Senja      ]   │  │      STUDIO SENJA       │
│ Warna     [■ #7A4B2A          ]   │  │      Hanina group       │
│ WhatsApp  [ +62 8…            ]   │  │  Berlaku sampai 20 Des  │
│ Link berlaku  [ 10 ] hari         │  │  [ Simpan semua foto ]  │
│                                   │  │  ▢ ▢ ▢                  │
│ Kata sandi        [ Ganti sandi ] │  │  Dibuat dengan Potreka  │
│                       [ Simpan ]  │  └─────────────────────────┘
└───────────────────────────────────┘
```
The preview updates while typing. If a colour is too light for white text, the button text turns dark automatically. The longest
link the studio can choose depends on its plan.

### Customer: gallery (phone)

```
┌───────────────────────┐        Link sudah tidak berlaku:
│       ( logo )        │        ┌───────────────────────┐
│     STUDIO SENJA      │        │       ( logo )        │
│     Hanina group      │        │ Galeri ini sudah      │
│ Berlaku sampai 20/12  │        │ tidak berlaku         │
│ [ Simpan semua foto ] │        │ [ WhatsApp Studio     │
│ Flipbook kamu         │        │   Senja ]             │
│ ▶ ────────────────    │        └───────────────────────┘
│ ▢ ▢ ▢ ▢ ▢ ▢           │
│ Dibuat dengan Potreka │
└───────────────────────┘
```
The WhatsApp button on an expired link turns a dead end into a paid extension for the studio.

### Platform admin

```
Studio                                                       [ Studio baru ]
Studio Senja   Studio    Dibayar s/d 12 Jan   36 dari 150 sesi   aktif hari ini
Studio Dua     Coba      Sisa 9 hari           0 sesi            belum pernah masuk
Studio Tiga    Starter   Dijeda s/d 1 Feb      0 sesi            terakhir aktif 3 Des
```

---

## 4. Data

### New tables

```
studios         id, name, logo_key, accent, whatsapp, session_days (default 10, capped by the plan), created_at
studio_logins   user_id PK → auth.users, studio_id UNIQUE → studios, must_change_password, created_at
```
- `studio_logins` is its own table so a studio can never change which studio its login belongs to. The two unique keys give
  one login per studio. If several logins per studio are wanted later, only the `UNIQUE` on `studio_id` goes.

Plus three tables for plans and payments, described in 6.

### Changed tables

| Table | Change | Why |
| --- | --- | --- |
| `sessions` | + `studio_id`; index on `(studio_id, created_at desc)` | Every session belongs to one studio |
| `templates` | + `studio_id`, **empty = a Potreka frame** everyone can use and nobody can edit | The 8 frames on the live site are all built-in samples |
| `photos`, `takes` | No change | They already belong to a session, which now has a studio. A second copy of `studio_id` could disagree |

Files in R2 stay where they are. No photo is moved or copied. Logos go to `studios/{studioId}/logo.png`.

### Rules that must always hold
- A studio login belongs to exactly one studio. The platform admin login belongs to none.
- A session can't move to another studio.
- A session or flipbook can only use its own studio's frames or Potreka frames.

---

## 5. How it works

### Keeping studios apart: two locks
Today the rule is "anyone logged in can do everything", in the database and in the API. This is the most important part of v1.1.

1. **Database (row-level security).** Every policy changes from "logged in" to "this studio's login". `photos` and `takes`
   check through their session. The login's studio is looked up by one small database function, which also avoids policies
   that call themselves.
2. **API.** The API uses a master key that ignores those policies, so each route needs its own check. Rather than trusting
   every handler to remember, the API first loads the item **using the signed-in login's own token**. If the database
   doesn't show it to them, the answer is 404. Only then is the master key used to write.

Details to get right:
- Answer **404, not 403**, for another studio's item, so the API doesn't reveal that it exists.
- `template_id` on uploads isn't checked at all today. It must be checked against the studio.
- `/api/admin/purge` cleans every studio, so it becomes platform admin only.
- `ADMIN_EMAILS` (today's allowlist of logins) is replaced by `PLATFORM_ADMIN_EMAILS`. Check its current value on Vercel first.
- Photos already loaded on the page are kept in memory. Clear them on logout.
- Studio settings are saved through the API, not straight to the database, so a studio can only change its own allowed fields.

### Logins, without email
Supabase's built-in email only sends to members of our own Supabase team, so it can't reach studios. A mail service can come
later. For v1.1:

1. In the platform admin, Wahyu creates the studio with an email and a **temporary password**.
2. Wahyu sends the studio the email and temporary password on WhatsApp (the platform admin shows the message ready to copy).
3. On the first sign-in, the studio must choose its own password. Wahyu never knows it.

- **Forgotten password:** Wahyu sets a new temporary password in the platform admin, and the same first-sign-in step follows.
- **Changing the password** (when someone leaves): in Studio settings, or by Wahyu.
- A reset or changed password signs out every device that used the old one.
- Public sign-up stays **off**.

### Gallery links
QR codes currently use whatever address the studio has open. With a new domain and test sites, that could print a wrong QR
code. A `PUBLIC_URL` setting fixes the address. The old `flipbook-prototype-pearl.vercel.app` address must keep working until
every printed QR code has expired, or longer.

---

## 6. Plans, billing and pausing

### What the market charges
Read from each company's own site on 2026-12-12, monthly price before yearly discounts.

| Product | Price per month | Notes |
| --- | --- | --- |
| [POSER Self](https://www.poser.id/produk/poser/) | Rp99,000 / 249,000 / 399,000 | **Closest to us**: made for self-photo studios. Controls the camera; QR download from the Rp249,000 plan, using the studio's own Google Drive |
| [Cekrekin](https://cekrekin.com) | Rp150,000 per device | Photobooth with QRIS |
| [Sebooth](https://sebooth.id) | Rp300,000 / 400,000 (promo) | Photobooth with QRIS, 1 device |
| [DreamBooth](https://dreamboothstudio.com) | Rp450,000 / 1,000,000 / 1,500,000 per device | Photobooth |
| [Photolab](https://photolabtech.com) | Rp750,000 / 1,000,000 / 1,500,000 | Photobooth **with flipbook**, 1 device. Not clear which plans include flipbook |
| [Activation King](https://activationking.com/flipbook-booth-software) | $59 (normally $79) | **Flipbook** software, not Indonesian |

What this tells us:
- **Photos and a QR gallery alone are cheap.** That part can't carry a high price.
- **Flipbook is what's worth paying for.** Few products here have it, and those are the expensive ones.
- **What we don't have:** camera control, a timer, or QRIS payment in the booth. A studio may need another app for those, so we
  shouldn't price as if we replace it.
- **What we do better:** one price per studio, not per device, and nothing to install.

### Packages (proposed)

| | **Starter** | **Studio** (main plan) | **Pro** |
| --- | --- | --- | --- |
| **Per month** | **Rp149,000** | **Rp299,000** | **Rp499,000** |
| **Per year** (pay 10 months, get 12) | Rp1,490,000 | Rp2,990,000 | Rp4,990,000 |
| For | Photos only | Photos and flipbooks | Busy studios that want only their own brand |
| Sessions per month | 40 | 150 | 500 |
| Gallery, QR, downloads, +30 day extension | ✓ | ✓ | ✓ |
| Frame composer and Potreka frames | ✓ | ✓ | ✓ |
| Studio name and logo on the gallery | ✓ | ✓ | ✓ |
| Own frames | 3 | Unlimited | Unlimited |
| **Flipbook**: video, GIF, print PDF, designs | – | ✓ | ✓ |
| Own accent colour | – | ✓ | ✓ |
| Link stays valid, up to | 10 days | 30 days | 90 days |
| Remove "Made with Potreka" | – | – | ✓ |
| Help on WhatsApp | ✓ | ✓ | First in line |

- **One plan = one location.** A second branch is a second studio with its own plan. Any discount is agreed by hand.
- **Trial:** 14 days of the Studio plan, no payment details needed.
- **Any number of computers** on every plan.
- Every feature listed is either in the app today or already in this plan. Nothing is promised that we haven't scoped.
- For scale: the current studio made 12 sessions from 1 to 10 December, so roughly 36 a month, and averages 100 photos and
  35 MB a session. It uses flipbook, so it belongs on **Studio**.

**Going over the session limit never stops work.** With a customer standing there, "limit reached" is the worst moment to block.
At 80% the studio sees a note, at 100% the platform page suggests an upgrade, and only at double the limit do new sessions stop
(protection against abuse).

### Custom deals
Every studio starts from one of the three packages. On top of that, the platform admin can change these for one studio:

| Can be changed | Example |
| --- | --- |
| Price | Rp200,000 instead of Rp299,000 |
| Limits | Sessions, own frames, link length |
| Features, on or off | Flipbook, accent colour, "Made with Potreka" |
| How long the deal lasts | Until a date, then the normal price. The studio sees the date from the start |

- **Only switches from this list.** We don't build special code for one studio. If a studio asks for something new, it either
  becomes a feature for everyone or we don't build it.
- The studio sees the deal on its Plan page: "Paket Studio, harga founder, sampai 31 Des 2027".
- Design work, such as a custom frame or flipbook design, is a separate one-time fee, not part of the monthly price.

**First deal: the current studio (a friend of Wahyu).** Studio plan including flipbook, **Rp200,000 a month** instead of
Rp299,000, as a *founder price*. Free until hosting has moved, then locked for 12 months from the first payment and reviewed
together (agreed 2026-12-28). In return, ask for honest feedback, and permission to show the studio as an example.

### What it costs us

| | Now | Once studios pay |
| --- | --- | --- |
| Hosting | $0, Vercel Hobby (non-commercial only) | $5, Cloudflare Workers Paid |
| Database | $0, Supabase Free (no automatic backups, can be paused) | $25, Supabase Pro (daily backups) |
| Files | $0, up to 10 GB | About $0.02 per GB above 10 GB |
| **Total** | **$0** | **About $30, roughly Rp510,000** (at Rp17,000 per dollar; check the rate) |

- **Two studios on the Studio plan cover the costs** (Rp598,000).
- **With only the founder studio (Rp200,000), take it in steps:** move hosting first ($5, about Rp85,000), because that's what
  charging requires. Keep the free database with a weekly export we make ourselves, and move to Supabase Pro when a second studio
  starts paying. That way the first studio already covers its costs.
- Example with ten studios (4 Starter, 5 Studio, 1 Pro): Rp2,590,000 a month in, about Rp510,000 out, before tax and your time.
- Files are nearly free because old sessions are deleted. Even a full Pro studio (500 sessions a month, 90 days) is about 53 GB,
  or $1 a month. The limits are there to separate the plans, not to cover storage.

### Account status

| Status | When | Studio can | Customers' galleries |
| --- | --- | --- | --- |
| **Trial** | First 14 days | Everything in Studio | Work |
| **Active** | Paid | Everything in its plan | Work |
| **Payment due** | 7 days after the paid date | Everything, with a reminder | Work |
| **View only** | Not paid after that, or trial over | Look, download, extend and delete. **No new** sessions, uploads, flipbooks or frames | Work until their normal date |
| **Paused** | Wahyu pauses it, at the studio's request | Same as View only | Work until their normal date |
| **Closed** | Wahyu closes it: cancelled, or 90 days unpaid | Can't sign in | Any still open work until their normal date. Frames, logo and the login are deleted 30 days after a warning |

**The rule behind it:** a studio's billing problem never reaches its customers. Galleries don't go dark, and nobody's photos are
deleted early or kept longer because of a payment.

Wahyu sets every status by hand in the platform admin, except the ones that follow from dates (trial over, payment due, view
only). Those change at 04:00 Jakarta time, never during opening hours.

### Pausing an account
For studios that close for a while: renovation, moving, a long holiday, no staff. Without it, they cancel, and cancelled
studios rarely come back.

| Rule | Proposal |
| --- | --- |
| Who | **Only Wahyu**, in the platform admin. The studio asks on WhatsApp |
| How long | 14 to 90 days, and at most 90 days in any 12 months |
| Price | **Free.** A paused studio costs us almost nothing |
| Paid days | **Kept.** 12 paid days left when pausing means 12 days left when coming back |
| While paused | View only. Settings, frames, login and plan are kept |
| Photos | Still deleted on their normal date. A pause doesn't extend how long we hold customers' photos |
| Coming back | Wahyu resumes it any time, or it resumes by itself on the chosen date. Both sides see a reminder 7 days before |
| Not allowed | While payment is due, or during a trial |

The 14-day minimum stops a studio from pausing every Monday to Thursday.

**Suspending is different.** It's the emergency brake for abuse or a legal problem, and it can close the studio's galleries too.
It isn't used for late payments.

### Screens

```
┌ Studio: Paket ───────────────────────┐   ┌ Platform: Jeda Studio Senja ──────────┐
│ Paket Studio                ● Aktif  │   │ Jeda sampai  [ 15 Jan 2027 ▾ ]        │
│ Dibayar sampai 12 Jan 2027           │   │                                       │
│                                      │   │ ✓ Galeri pelanggan tetap bisa dibuka  │
│ Sesi bulan ini   36 dari 150   ▓░░░░ │   │ ✓ 31 hari yang sudah dibayar disimpan │
│ Frame sendiri    tanpa batas         │   │ ✗ Tidak bisa buat sesi atau upload    │
│ Link berlaku     sampai 30 hari      │   │                                       │
│                                      │   │ [ Jeda ]   Batal                      │
│ [ WhatsApp Wahyu untuk ubah paket ]  │   └───────────────────────────────────────┘
└──────────────────────────────────────┘

Banner when paused: "Studio Senja dijeda sampai 15 Jan. Galeri pelanggan tetap bisa dibuka."

┌ Platform: satu studio ─────────────────────────────────────────┐
│ Studio Senja · Paket Studio · harga founder Rp200.000          │
│ Dibayar sampai 12 Jan · 36 dari 150 sesi · aktif hari ini      │
│ Login: senja@…                                                 │
│                                                                │
│ [Catat pembayaran] [Ubah paket] [Penawaran khusus] [Jeda] [⋯]  │
│ [Atur ulang sandi] [Perpanjang masa coba] [Tangguhkan] [Tutup] │
└────────────────────────────────────────────────────────────────┘
```
The studio's Plan page shows no prices or payments: the login is shared by everyone at the studio, and money is discussed between
the owner and Wahyu on WhatsApp. A feature outside the plan is shown with a short note ("Flipbook ada di Paket Studio"), not
hidden, so the studio knows it exists.

### Payments
**v1.1: by hand.** The studio pays by QRIS or bank transfer, and Wahyu presses **Record payment**, which moves the paid date. The
platform page lists who is due this week, with a ready WhatsApp message. This is enough for the first 10 to 20 studios.

**Later: online.** Midtrans can only charge automatically by [credit card and GoPay](https://docs.midtrans.com/reference/create-subscription),
not QRIS. So for most studios "online" would mean a payment link every month, not a true automatic charge. QRIS costs
[0.7%](https://docs.midtrans.com/docs/what-is-the-applicable-transaction-fee-for-qris), about Rp2,100 on Rp299,000.

### How it's built

```
subscriptions        studio_id PK → studios, plan, cycle ('month'|'year'), price_idr, trial_ends_at, paid_until,
                     paused_at, pause_until, suspended_at, cancelled_at, overrides jsonb, note
payments             id, studio_id, amount_idr, method, reference, period_from, period_to, paid_at, recorded_by
subscription_events  id, studio_id, action, details jsonb, actor, created_at        (history: who changed what, when)
```

- **Kept apart from `studios` on purpose.** A studio can edit its own settings. If the plan were in that row, it could give
  itself Pro. Studios can't read these three tables at all: the API gives them a summary (plan, limits, usage, status, paid
  date). Only the platform admin API writes them.
- **Status is worked out from the dates, not stored**, the way session expiry already works. If the daily job is skipped,
  nothing is wrong.
- **Plans live in one file**, `src/lib/plans.ts`, used by both the app and the API. `price_idr` is saved per studio, so raising
  prices later doesn't change what existing studios pay. `overrides` holds a custom deal's limits, features and end date.
- **The API enforces it; the screen only explains it.** One check runs before every write: is this studio allowed to do this now?
- **Creating and extending sessions moves to the API.** Today the browser writes those straight to the database, where a studio
  could skip its limits or set a link to last for years.
- **Moving to a smaller plan never deletes anything.** Extra frames stay, and old flipbooks still play. The studio just
  can't add more.

---

## 7. Build order

Each phase ends with something to look at and approve. Sizes are relative.

### Phase 0 · Safe workspace (small)
- [x] **Wahyu:** create the Supabase project `potreka` in the organization **Crelog Studios** (separate from the current project's
      organization, so it can be upgraded to Pro on its own). Turn off public sign-up, turn on automatic RLS, run
      `supabase/schema.sql`.
- [x] **Wahyu:** create the new R2 bucket (`potreka`) with its own key, limited to that bucket. The current key already reaches only
      `flipbook-photos` (checked 2026-12-28).
- [x] Local keys: `.env` points at the new project and the new bucket while we build. The current live keys move to
      `.env.live.local`. Both files are ignored by git.
- [x] On Vercel, **Production** keeps the current project until launch; **Preview** gets the build keys. Do this **before pushing
      `v1.1`**, otherwise its preview could use live data.
- [x] Add made-up data: two studios with a login each, a platform admin login, a few sessions. No real customer photos.
  (platform admin `platform@example.com` added 2026-12-29; logins in `.demo-logins.local`)
- [x] Tag today's live version `v1.0.0` (commit `e0131ec`).
- [ ] **Wahyu, before "Potreka" appears in any post:** check PDKI (classes 9, 41, 42), then take `@potreka` on Instagram and TikTok
      and register `potreka.com`.
- [x] Rename the GitHub repo to `potreka-studio` (done 2026-12-28, github.com/wahyusttrn/potreka-studio) and `package.json` to
      `potreka-studio`, version `1.1.0`. The Vercel project keeps its name, so the live address doesn't change.

*Optional, for Instagram content:* run v1.0.0 from a second folder (`git worktree`) with made-up sessions, never with real
customers. Easiest after launch: the old project keeps v1.0.0's layout once its customer data is wiped. Before launch: a local
database (Supabase in Docker, made from the tag's own `schema.sql`). No real names or faces, and no working QR codes in the shot.

**Result:** we can break anything without touching the studio.

### Phase 1 · Studios and separation (large)
- [x] The v1.1 tables and policies in `supabase/schema.sql` (still safe to run twice). It's a fresh setup for the new project, so
      it doesn't need to stay compatible with v1.0.0.
- [x] Studio checks in every API route (in the router, so a new route can't skip them).
- [x] An isolation test kept in the repo, `pnpm test:isolation`. It runs only with keys marked as test keys, never on production.

**Result:** studio A gets nothing from studio B, proven by tests. Screens look the same.

Done 2026-12-28: schema run on the new project, 66/66 isolation checks (15 fail when the router check is removed, so the test
bites), 14/14 browser checks at 390 px. Demo data: Studio Contoh A (3 sessions) and B (1), logins in `.demo-logins.local`.

### Phase 2 · Studio-aware screens (medium)
- [x] Studio name in the header, sessions and frames per studio.
- [x] Frames split into the studio's own and Potreka frames (the old "Samples" buttons are gone: they're Potreka frames now).
- [x] `PUBLIC_URL` (as `VITE_PUBLIC_URL`, read when building), clearing photos on logout.

Done 2026-12-28: 14/14 browser checks at 390 px.

### Phase 3 · Look and studio branding (medium)
- [x] Mockups of login, sessions and gallery. **Approval before building.** (brand guide, app screens, site and social
      templates in FigCraft; app screens approved 2026-12-28)
- [x] Potreka look on studio screens, studio settings with live preview, branded gallery. (2026-12-28: `/admin/studio`
      saves through `PATCH /api/admin/studio`; logo at `studios/{id}/logo-{version}.png`; gallery uses the studio's logo,
      colour and WhatsApp; isolation test 81 checks; browser check 32 checks at 390 px; impeccable 0 findings on 8 pages)
- [x] All text in Indonesian, in `src/lib/text.ts`.

### Phase 4 · Platform admin: studios and logins (medium)
- [x] Platform pages: list of studios, one studio, create a studio with its login and temporary password, usage. (2026-12-29:
  `/platform`, `/platform/studios/:id`; plan, payment and pause columns come with phase 5)
- [x] First-sign-in password step, password reset by Wahyu, change password in Studio settings. The API refuses studio
  routes while the password is temporary; every change signs out all devices. `pnpm test:isolation` 120 checks, browser 23.

### Phase 5 · Plans and pausing (medium)
- [x] The three tables, `plans.ts`, and one "is this allowed now?" check in the API, with tests for every status.
- [x] Creating and extending sessions through the API.
- [x] The studio's Plan page (view only). Platform pages: record payment, change plan, custom deal, pause, resume, extend
      trial, suspend, close.

**Result:** a studio can be tried, paid for, paused, resumed and closed, all without touching the database.

### Phase 6 · Launch (medium, see 8)
- [x] `scripts/copy-to-potreka.ts` (`pnpm copy:potreka [--check]`): copies sessions, photos, flipbooks and frames from the current
      project into the new one, **keeping every ID**, and every file from the current bucket into the new one **under the same
      name**, so QR links and stored file names keep working. Safe to run twice (skips what's already there); never deletes.
- [x] Rehearse the move twice (2026-12-29: both clean; real data wiped again after).
- [x] Launch (2026-12-29: Dilangit Studio on the new project and bucket, v1.1.0 on `main`).

### Before the first paying studio (not before launch)
- [ ] Move hosting to a plan that allows commercial use.
- [ ] Set up a weekly database export, and try restoring one. Supabase Pro (daily backups) when a second studio pays.
- [ ] One page of terms and a privacy note: price, pausing, cancelling, who owns the photos, when they're deleted.
- [ ] Ask a tax adviser how to invoice as an individual.
- [ ] Show the packages to the current studio and 3 to 5 others, and adjust prices before publishing them.
- [ ] Get a Potreka WhatsApp number and link it on the studio's Paket page (it now says "hubungi Potreka lewat WhatsApp" with
      no number or link).
- [ ] Deleting a closed studio's data 30 days after closing is done by hand for now (galleries stay open until their own date,
      the login is blocked at once). Automate it, or write down the steps, before the first studio closes.

---

## 8. Moving the live studio

The current project is never changed on launch day. The new one is set up fresh and the real data is **copied** into it, so
going back only means pointing the app at the current project again.

**Rehearsal (twice, in the days before):**
1. Wipe the new project and empty the new bucket, run the final `schema.sql`, create studio #1 and the two logins.
2. Run the copy script with the real data and files, then check: same counts, every file present with the same size, every
   gallery opens on a preview site pointed at the new project and bucket, photos and flipbooks load, an old QR code works. Check
   that rolling back on Vercel really goes back to the old keys.
3. Wipe the new project and empty the new bucket again. Real data only sits there during a rehearsal.

**Launch day, while the studio is closed:**
1. Tell the friend the time. Make a manual backup of the current project (the free plan has no automatic ones).
2. Wipe the new project, empty the new bucket, and set the project up fresh: final `schema.sql`, studio #1 on the Studio plan with no end date (the founder price
   starts once hosting has moved), the friend's new login, Wahyu's platform admin login, the 8 built-in frames as Potreka frames.
3. Copy the real data and files with the script (about 700 MB, a few minutes). Run `--check` until it reports nothing missing.
4. On Vercel, switch **Production** to the new project's and the new bucket's keys, and set `VITE_PUBLIC_URL` to the live address. Merge `v1.1` into `main` and tag it `v1.1.0`. The `VITE_` keys are
   read when building, so this deploy picks them up.
5. Check: the friend signs in with his new login, his sessions are there, an old QR code and a new one work, upload, flipbook,
   framing and the platform admin work, and `/api/health` is fine.
6. From now on the daily cleanup runs against the new project and the new bucket, by the same expiry dates.

**Afterwards:**
- **After a calm week:** delete the customer data in the old project (session rows, photo rows, the old login) and the customer
  files in the old bucket, but only after one more `--check` shows the new bucket has them all. The old project and the old bucket
  become the test pair: Preview on Vercel and local `.env` point at them.
- **Only then add studio #2.**
- **Done 2026-12-30: moved to Singapore.** The launch project `potreka` was in Tokyo, while the Vercel function runs in Singapore
  (`sin1`), so every request paid several Singapore↔Tokyo round trips. The database was copied whole (logins, all tables, same
  ids) to a new project in Singapore, also named `potreka`, and checked table by table; Production and Preview on Vercel were switched,
  together with `VITE_PUBLIC_URL=https://studio.potreka.com`. Files stayed in the `potreka` bucket. The Tokyo project was deleted
  the same day (so no Vercel rollback to deploys from before the switch). A test project still has to be set up.

### Going back
| When | Going back to v1.0.0 |
| --- | --- |
| Launch day, before anything new is made | Roll back on Vercel. Nothing is lost: the old project and bucket are untouched |
| First week | Roll back on Vercel, then copy the sessions and files made in v1.1 back with the same script, the other way |
| After the old project and bucket are emptied | Not possible for the live studio. Problems are fixed in v1.1 |
| After a second studio joins | Don't. v1.0.0 can't keep studios apart |

The backup from launch day is for emergencies only.

---

## 9. Tests that must pass

**Separation** (logins: studio A, studio B, platform admin, a login with no studio, not logged in)
- Every table: read, add, change and delete another studio's rows. All must fail.
- Every admin route with another studio's ID: 404, and no file changes.
- Use studio B's frame in studio A. Move a session to another studio. Link studio A's login to studio B.
- The platform admin can't open customers' photos through any route.
- After a password reset or a closed studio, the old sign-in stops working on its next request.
- The first sign-in can't skip setting a new password.

**Plans and pausing**
- Every status against every write: new session, upload, flipbook, frame, extend.
- A studio can't change its plan, price, paid date or status, or read payments, even by calling the database directly.
- Pausing keeps the exact number of paid days, also when resumed early, resumed automatically, or paused twice.
- Galleries open the same in every status except Suspended.
- The change from Active to View only happens at 04:00 Jakarta time, not at midnight in another time zone.
- Moving to a smaller plan deletes nothing.
- A custom deal gives exactly what it says, and goes back to the normal plan on its end date.

**Nothing broke**
- The existing checks for upload, video, GIF, PDF, composer, gallery, expiry and cleanup.
- Old `/s/…` links open after the move.
- The copy check: the same number of sessions, photos, flipbooks and frames on both sides, the same IDs, and every file in the new
  bucket with the same name and size.
- Every new screen at 390 px, and "Save photo" on a real iPhone.
- No English left on any screen (search the code for text outside `text.ts`).

---

## 10. Risks

| Risk | What we do |
| --- | --- |
| One studio sees another's customer photos | Two locks, and the isolation test before every launch |
| The studio is interrupted | Two rehearsals, a backup, moving while the studio is closed, and the old project kept as it was for a week |
| Something is missed in the copy | The script keeps every ID and has a `--check` that lists anything missing |
| Free limits are **shared by all studios**: 10 GB a month through Vercel, 10 GB of files | Show usage per studio. Move to Cloudflare Paid ($5) when a second studio joins or the first one pays, whichever comes first |
| Vercel's free plan isn't for commercial use | Same trigger: move before charging |
| Cheaper or fuller competitors (POSER from Rp99,000, with camera control) | Sell the flipbook, the gallery and personal help. Test prices with real studios first |
| Chasing payments by hand takes over | The platform page shows who is due. Add payment links at around 10 to 20 studios |
| We hold other businesses' customer photos | Agree simple terms with each studio: who owns the photos, when they're deleted. Get advice on Indonesia's data protection law (UU PDP) |
| One shared password per studio leaks or stays with someone who left | Change it in Studio settings, or Wahyu resets it. A reset signs out every device |
| v1.1 keeps growing | The "Not in v1.1" list. New ideas go there first |

---

## 11. Decisions

All questions from the first draft were answered on 2026-12-28 and are listed at the top. Still open:

| # | Question | Suggestion | When |
| --- | --- | --- | --- |
| 1 | Is *safelight red* on white the right Potreka look? | Decide on the mockups | Phase 3 |
| 2 | Which email does each new login use (the friend's studio, Wahyu's platform admin)? | A studio email for the studio, not a personal one, so it can be handed over | Launch |
| 3 | Is the friend happy with "Dibuat dengan Potreka" on his galleries? | Ask him | Before phase 3 |

**Needed from Wahyu to start phase 0:** the `potreka` Supabase project (org Crelog Studios) and the new `potreka` R2 bucket. Later: the name
checks before posting, and the studio's real name and logo (the logo can wait until phase 3).
