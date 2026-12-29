-- Potreka (v1.1): many studios, one login each — run in Supabase → SQL Editor. Safe to run again.
-- v1.1 is a fresh setup (new project); it doesn't upgrade a v1.0 database that has sessions in it.

create extension if not exists pgcrypto;

-- ── Studios + their logins ────────────────────────────────────────────────
-- A studio = one customer of Potreka. Created by the platform admin (API, service role).
create table if not exists public.studios (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  logo_key     text,                                -- studios/{id}/logo-{version}.png in storage
  accent       text,                                -- '#rrggbb' for the gallery
  whatsapp     text,
  session_days int  not null default 10 check (session_days between 1 and 90),
  created_at   timestamptz not null default now()
);

-- Which studio a login belongs to. Its own table so a studio can never change it; the two unique
-- keys give one login per studio. The platform admin login has no row (it belongs to no studio).
create table if not exists public.studio_logins (
  user_id              uuid primary key references auth.users(id) on delete cascade,
  studio_id            uuid not null unique references public.studios(id) on delete cascade,
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now()
);

-- The signed-in login's studio (null for the platform admin, anon and logins without a studio).
-- security definer: policies can use it without needing their own policy on studio_logins.
create or replace function public.my_studio_id() returns uuid
  language sql stable security definer set search_path = ''
  as $$ select studio_id from public.studio_logins where user_id = auth.uid() $$;
revoke execute on function public.my_studio_id() from public, anon;
grant execute on function public.my_studio_id() to authenticated, service_role;

-- ── Sessions ──────────────────────────────────────────────────────────────
create table if not exists public.sessions (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,               -- public link: /s/<slug>
  name        text not null default '',           -- label, e.g. customer name / booking no.
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 days',
  purged_at   timestamptz                         -- set by the cleanup cron when files are deleted
);
create index if not exists sessions_expires_idx on public.sessions (expires_at) where purged_at is null;

-- ── Frame templates ───────────────────────────────────────────────────────
-- overlay = PNG with transparent holes; slots = [{x,y,w,h}] in overlay pixels
create table if not exists public.templates (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  width       int  not null,
  height      int  not null,
  overlay_key text not null,
  slots       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

-- ── Photos ────────────────────────────────────────────────────────────────
create table if not exists public.photos (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  kind        text not null check (kind in ('raw', 'framed')),
  storage_key text not null,                      -- path in the "photos" storage bucket
  thumb_key   text not null,
  width       int  not null,
  height      int  not null,
  template_id uuid references public.templates(id) on delete set null,
  created_at  timestamptz not null default now()
);
-- (renames the column if an older version of this file was already run)
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'photos' and column_name = 'r2_key') then
    alter table public.photos rename column r2_key to storage_key;
  end if;
end $$;

create index if not exists photos_session_idx on public.photos (session_id, kind, created_at);

-- ── Video takes (flipbook) ──────────────────────────────────────────────
-- A take = frames sampled from one video in the browser (the video itself is never uploaded).
-- Its frames are photos with kind = 'frame', ordered by frame_index = flipbook page order.
create table if not exists public.takes (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  fps         numeric not null,                   -- sampling rate used (frames per second of video)
  source_name text not null default '',           -- original video file name, for staff
  created_at  timestamptz not null default now()
);
create index if not exists takes_session_idx on public.takes (session_id, created_at);

alter table public.photos add column if not exists take_id uuid references public.takes(id) on delete cascade;
alter table public.photos add column if not exists frame_index int;
alter table public.photos drop constraint if exists photos_kind_check;
alter table public.photos add constraint photos_kind_check check (kind in ('raw', 'framed', 'frame'));
create index if not exists photos_take_idx on public.photos (take_id, frame_index) where take_id is not null;

-- ── Flipbook design + video (2026-11-10) ───────────────────────────────────
-- templates.kind: 'photo' = frame for the photo composer, 'flipbook' = page design (one photo hole,
-- incl. the binding margin) applied on top of flipbook pages. Pages are never modified; the design,
-- cover and rendered MP4 live on the take.
alter table public.templates add column if not exists kind text not null default 'photo';
alter table public.templates drop constraint if exists templates_kind_check;
alter table public.templates add constraint templates_kind_check check (kind in ('photo', 'flipbook'));

alter table public.takes add column if not exists design_template_id uuid references public.templates(id) on delete set null;
alter table public.takes add column if not exists cover jsonb;        -- {enabled, title, subtitle}
alter table public.takes add column if not exists video_key text;     -- rendered MP4 in storage, null = not rendered

-- ── Which studio owns what (v1.1) ─────────────────────────────────────────
-- Sessions: filled in from the signed-in login, so the app can't pick another studio. The API (service
-- role, no login) always passes it explicitly; "not null" catches a forgotten one.
alter table public.sessions add column if not exists studio_id uuid not null
  default public.my_studio_id() references public.studios(id) on delete restrict;
create index if not exists sessions_studio_idx on public.sessions (studio_id, created_at desc);
-- Templates: null = a Potreka frame (everyone can use it, nobody can change it)
alter table public.templates add column if not exists studio_id uuid references public.studios(id) on delete cascade;
create index if not exists templates_studio_idx on public.templates (studio_id);
-- photos/takes get their studio through their session (a second copy could disagree)

-- A session never moves to another studio, whoever asks (also the service role).
create or replace function public.keep_session_studio() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.studio_id is distinct from old.studio_id then
    raise exception 'A session cannot move to another studio';
  end if;
  return new;
end $$;
drop trigger if exists sessions_keep_studio on public.sessions;
create trigger sessions_keep_studio before update of studio_id on public.sessions
  for each row execute function public.keep_session_studio();

-- A photo or flipbook may only use its own studio's frames or Potreka frames (the API checks too).
create or replace function public.check_frame_studio() returns trigger language plpgsql set search_path = '' as $$
declare
  -- through jsonb: each table has only one of the two columns
  frame_id uuid := (to_jsonb(new) ->> case tg_table_name when 'photos' then 'template_id' else 'design_template_id' end)::uuid;
  frame_studio uuid;
  session_studio uuid;
begin
  if frame_id is null then return new; end if;
  select studio_id into frame_studio from public.templates where id = frame_id;
  if frame_studio is null then return new; end if;   -- Potreka frame (or missing: the foreign key reports it)
  select studio_id into session_studio from public.sessions where id = new.session_id;
  if frame_studio is distinct from session_studio then
    raise exception 'This frame belongs to another studio';
  end if;
  return new;
end $$;
drop trigger if exists photos_frame_studio on public.photos;
create trigger photos_frame_studio before insert or update of template_id, session_id on public.photos
  for each row execute function public.check_frame_studio();
drop trigger if exists takes_frame_studio on public.takes;
create trigger takes_frame_studio before insert or update of design_template_id, session_id on public.takes
  for each row execute function public.check_frame_studio();

-- ── Plans and payments (v1.1 phase 5) ────────────────────────────────────────
-- Kept apart from studios on purpose: a studio may edit its own studio row, so a plan stored there could
-- be raised by the studio itself. Logins can't read these three tables at all (no grants, no policies);
-- the API gives them a summary. Status is worked out from the dates (src/lib/plans.ts), never stored.
create table if not exists public.subscriptions (
  studio_id     uuid primary key references public.studios(id) on delete cascade,
  plan          text not null default 'studio' check (plan in ('starter', 'studio', 'pro')),
  cycle         text not null default 'month' check (cycle in ('month', 'year')),
  price_idr     integer not null default 299000 check (price_idr >= 0),   -- saved per studio: new prices don't change it
  trial_ends_at timestamptz,
  paid_until    timestamptz,
  paused_at     timestamptz,
  pause_until   timestamptz,
  suspended_at  timestamptz,
  cancelled_at  timestamptz,
  overrides     jsonb not null default '{}'::jsonb,                        -- custom deal: price, limits, features, until
  note          text,
  created_at    timestamptz not null default now()
);

create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  studio_id   uuid not null references public.studios(id) on delete cascade,
  amount_idr  integer not null check (amount_idr >= 0),
  method      text not null check (method in ('qris', 'transfer', 'cash', 'other')),
  reference   text,
  period_from timestamptz not null,
  period_to   timestamptz not null,
  paid_at     timestamptz not null default now(),
  recorded_by text not null
);
create index if not exists payments_studio_idx on public.payments (studio_id, paid_at desc);

-- History: who changed what and when (plan, deal, pause, payment, suspend, close…)
create table if not exists public.subscription_events (
  id         uuid primary key default gen_random_uuid(),
  studio_id  uuid not null references public.studios(id) on delete cascade,
  action     text not null,
  details    jsonb not null default '{}'::jsonb,
  actor      text not null,
  created_at timestamptz not null default now()
);
create index if not exists subscription_events_studio_idx on public.subscription_events (studio_id, created_at desc);

-- Every studio starts with a 14-day trial of the Studio plan, ending at 04:00 Jakarta time (never during opening hours).
-- A trigger, so a studio made any other way (tests, scripts) still gets its row.
create or replace function public.trial_end() returns timestamptz
  language sql stable set search_path = ''
  as $$ select ((date_trunc('day', now() at time zone 'Asia/Jakarta') + interval '15 days 4 hours')
                at time zone 'Asia/Jakarta') $$;
create or replace function public.start_trial() returns trigger
  language plpgsql security definer set search_path = ''
  as $$ begin
    insert into public.subscriptions (studio_id, trial_ends_at) values (new.id, public.trial_end())
    on conflict (studio_id) do nothing;
    return new;
  end $$;
drop trigger if exists studios_start_trial on public.studios;
create trigger studios_start_trial after insert on public.studios
  for each row execute function public.start_trial();
-- Studios made before this table existed
insert into public.subscriptions (studio_id, trial_ends_at)
select id, public.trial_end() from public.studios
on conflict (studio_id) do nothing;

-- ── Functions only the API (service role) may call ──────────────────────────
-- Sign a login out on every device: after its password is changed or reset by the platform admin.
-- Deleting the sessions also deletes their refresh tokens, and the API's getUser rejects the old tokens.
create or replace function public.sign_out_everywhere(uid uuid) returns void
  language sql security definer set search_path = ''
  as $$ delete from auth.sessions where user_id = uid $$;

-- Usage per studio for the platform admin, in one query (counting rows in the API would hit the
-- 1000-row limit as sessions pile up; purged sessions keep their row).
create or replace function public.studio_usage(since timestamptz)
  returns table (studio_id uuid, sessions_total bigint, sessions_since bigint, sessions_open bigint,
                 last_session_at timestamptz, own_frames bigint)
  language sql stable security definer set search_path = ''
  as $$
    select st.id, coalesce(se.total, 0), coalesce(se.since_n, 0), coalesce(se.open_n, 0), se.last_at,
           coalesce(fr.n, 0)
    from public.studios st
    left join (select s.studio_id, count(*) as total,
                      count(*) filter (where s.created_at >= since) as since_n,
                      count(*) filter (where s.purged_at is null and s.expires_at > now()) as open_n,
                      max(s.created_at) as last_at
               from public.sessions s group by s.studio_id) se on se.studio_id = st.id
    left join (select t.studio_id, count(*) as n from public.templates t
               where t.studio_id is not null group by t.studio_id) fr on fr.studio_id = st.id
  $$;

revoke all on function public.sign_out_everywhere(uuid) from public, anon, authenticated;
revoke all on function public.start_trial() from public, anon, authenticated;
revoke all on function public.studio_usage(timestamptz) from public, anon, authenticated;
grant execute on function public.sign_out_everywhere(uuid) to service_role;
grant execute on function public.studio_usage(timestamptz) to service_role;

-- ── Row Level Security (v1.1: each studio sees only its own) ─────────────────
-- The admin UI reads with the studio login's own token. Everything else is written by the API (service
-- role) after it has checked the item belongs to the login's studio. The public gallery never touches
-- these tables; it goes through the API, which checks expiry.
-- IMPORTANT: keep public sign-ups off (Authentication → Sign In / Providers): logins are made by the
-- platform admin, together with their studio_logins row.
alter table public.studios       enable row level security;
alter table public.studio_logins enable row level security;
alter table public.sessions      enable row level security;
alter table public.templates     enable row level security;
alter table public.photos        enable row level security;
alter table public.takes         enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments      enable row level security;
alter table public.subscription_events enable row level security;

-- Table rights first (policies only narrow them down): logins may only read. Since phase 5 sessions are
-- created, renamed and extended through the API too, so the plan's limits can't be skipped.
-- The plan tables get no rights at all: only the API (service role) reads and writes them.
revoke all on public.studios, public.studio_logins, public.sessions, public.templates, public.photos, public.takes,
  public.subscriptions, public.payments, public.subscription_events
  from anon, authenticated;
grant select on public.studios, public.studio_logins, public.sessions, public.templates, public.photos, public.takes
  to authenticated;

-- v1.0 policies ("any logged-in user can do everything")
drop policy if exists "staff all sessions"  on public.sessions;
drop policy if exists "staff all templates" on public.templates;
drop policy if exists "staff read photos"   on public.photos;
drop policy if exists "staff read takes"    on public.takes;

drop policy if exists "own studio"     on public.studios;
drop policy if exists "own login"      on public.studio_logins;
drop policy if exists "own sessions"   on public.sessions;
drop policy if exists "own and potreka templates" on public.templates;
drop policy if exists "own photos"     on public.photos;
drop policy if exists "own takes"      on public.takes;

-- (select …) lets Postgres run the function once per query instead of once per row
create policy "own studio" on public.studios for select to authenticated
  using (id = (select public.my_studio_id()));
create policy "own login" on public.studio_logins for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own sessions" on public.sessions for select to authenticated
  using (studio_id = (select public.my_studio_id()));
create policy "own and potreka templates" on public.templates for select to authenticated
  using ((select public.my_studio_id()) is not null
         and (studio_id is null or studio_id = (select public.my_studio_id())));
create policy "own photos" on public.photos for select to authenticated
  using (exists (select 1 from public.sessions s
                 where s.id = photos.session_id and s.studio_id = (select public.my_studio_id())));
create policy "own takes" on public.takes for select to authenticated
  using (exists (select 1 from public.sessions s
                 where s.id = takes.session_id and s.studio_id = (select public.my_studio_id())));

-- ── Storage bucket ────────────────────────────────────────────────────────
-- Private bucket for photos + frame overlays. No storage policies on purpose:
-- only the API (service role) reads/writes it, so expiry is always enforced.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 26214400, array['image/jpeg', 'image/png', 'video/mp4'])
on conflict (id) do nothing;
-- (existing installs: allow the rendered flipbook videos)
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'video/mp4'] where id = 'photos';
