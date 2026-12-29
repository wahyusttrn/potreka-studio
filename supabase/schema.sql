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

-- Table rights first (policies only narrow them down): logins may read, and change only a session's
-- name and expiry date. Creating a session gives slug/name/expires_at; studio_id comes from the default.
revoke all on public.studios, public.studio_logins, public.sessions, public.templates, public.photos, public.takes
  from anon, authenticated;
grant select on public.studios, public.studio_logins, public.sessions, public.templates, public.photos, public.takes
  to authenticated;
grant insert (slug, name, expires_at), update (name, expires_at) on public.sessions to authenticated;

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
create policy "own sessions" on public.sessions for all to authenticated
  using (studio_id = (select public.my_studio_id()))
  with check (studio_id = (select public.my_studio_id()));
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
