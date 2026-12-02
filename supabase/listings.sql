-- Nabídky ze Softrealu (webhook /api/softreal). Spouštět v Supabase SQL editoru nebo přes migraci.
-- Veřejně čitelné jsou jen zobrazitelné nabídky (bez interních dat). Vše ostatní je jen pro serverové funkce (service klíč).

create table if not exists public.listings (
  softreal_id         text primary key,                 -- job_number ze Softrealu
  slug                text not null unique,             -- adresa stránky, vzniká jednou a pak se nemění
  state               text not null default 'active' check (state in ('active','reserved','rented','hidden')),
  data                jsonb not null default '{}',      -- zobrazitelná data nabídky (název, cena, dispozice, popis…)
  photos              jsonb not null default '[]',      -- hotové fotky [{url, thumb, alt}]
  rented_at           timestamptz,                      -- kdy se nabídka změnila na pronajatou
  softreal_changed_at timestamptz,                      -- last_refresh_time ze Softrealu
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists listings_state_idx on public.listings (state, updated_at desc);
alter table public.listings enable row level security;
drop policy if exists "public read visible listings" on public.listings;
create policy "public read visible listings" on public.listings for select to anon, authenticated
  using (state in ('active','reserved','rented'));

-- Syrová data ze Softrealu (mohou obsahovat i interní položky) – nikdy veřejně.
create table if not exists public.listing_raw (
  softreal_id text primary key references public.listings(softreal_id) on delete cascade,
  raw         jsonb not null,
  updated_at  timestamptz not null default now()
);
alter table public.listing_raw enable row level security;

-- Fronta fotek.
create table if not exists public.listing_photos (
  id          uuid primary key default gen_random_uuid(),
  softreal_id text not null references public.listings(softreal_id) on delete cascade,
  export_id   text not null,                            -- stabilní klíč fotky ze Softrealu
  seq         integer not null default 0,
  caption     text,
  status      text not null default 'pending' check (status in ('pending','done','failed')),
  tries       integer not null default 0,
  path        text,                                     -- cesta velké fotky v bucketu
  thumb_path  text,
  checksum    text,
  error       text,
  updated_at  timestamptz not null default now(),
  unique (softreal_id, export_id)
);
create index if not exists listing_photos_status_idx on public.listing_photos (status, tries);
alter table public.listing_photos enable row level security;

-- Stav synchronizace (jeden řádek): zda je potřeba web znovu sestavit.
create table if not exists public.sync_state (
  id             integer primary key default 1 check (id = 1),
  dirty          boolean not null default false,
  dirty_since    timestamptz,
  last_deploy_at timestamptz,
  last_sync_at   timestamptz
);
insert into public.sync_state (id) values (1) on conflict do nothing;
alter table public.sync_state enable row level security;

-- Veřejný bucket na zmenšené fotky nabídek (nahrává jen server).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('listing-photos', 'listing-photos', true, 5242880, array['image/jpeg'])
  on conflict (id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

-- Zámek proti souběžnému zpracování téže nabídky (Softreal může volání zopakovat, i když první ještě běží).
create table if not exists public.listing_locks (
  softreal_id  text primary key,
  locked_until timestamptz not null
);
alter table public.listing_locks enable row level security;
