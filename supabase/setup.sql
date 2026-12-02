-- Design Sprint Planlama · Supabase kurulumu (giriş zorunlu sürüm)
-- Supabase panelinde: SQL Editor → New query → bu dosyanın tamamını yapıştır → Run.
-- Tekrar çalıştırmak güvenlidir; mevcut kayıtlar silinmez.
--
-- ÖNCE 2 yeri doldur:
--   SAHIP@ORNEK.COM  → düzenleme yapacak kişinin e-postası (1 yer, is_owner fonksiyonunda)
--   SHEET_ID_BURAYA  → ekibin Google Sheet ID'si (1 yer, en altta)

-- 1) Tablolar ------------------------------------------------------------
create table if not exists public.sprint_state (
  id          text primary key,              -- tek satır: 'current'
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create table if not exists public.sprint_history (
  archive_id  text primary key,
  created_at  timestamptz not null default now(),
  data        jsonb not null
);

create table if not exists public.allowed_emails (
  email     text primary key check (email = lower(email)),
  added_at  timestamptz not null default now()
);

create table if not exists public.app_config (
  key    text primary key,
  value  text not null
);

-- 2) Rol fonksiyonları ---------------------------------------------------
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = lower('SAHIP@ORNEK.COM');
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner()
      or exists (select 1 from public.allowed_emails
                 where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_owner() then 'owner'
              when public.is_member() then 'member' end;
$$;

revoke execute on function public.my_role() from anon;
grant  execute on function public.my_role() to authenticated;

-- 3) Erişim kuralları: yalnız izinliler okur, yalnız sahip yazar ----------
alter table public.sprint_state   enable row level security;
alter table public.sprint_history enable row level security;
alter table public.allowed_emails enable row level security;
alter table public.app_config     enable row level security;

drop policy if exists "herkes okur"   on public.sprint_state;
drop policy if exists "herkes okur"   on public.sprint_history;
drop policy if exists "sahip yazar"   on public.sprint_state;
drop policy if exists "sahip yazar"   on public.sprint_history;
drop policy if exists "uye okur"      on public.sprint_state;
drop policy if exists "uye okur"      on public.sprint_history;
drop policy if exists "uye okur"      on public.app_config;
drop policy if exists "sahip yazar"   on public.app_config;
drop policy if exists "sahip yonetir" on public.allowed_emails;

create policy "uye okur"    on public.sprint_state   for select to authenticated using (public.is_member());
create policy "uye okur"    on public.sprint_history for select to authenticated using (public.is_member());
create policy "uye okur"    on public.app_config     for select to authenticated using (public.is_member());

create policy "sahip yazar" on public.sprint_state   for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "sahip yazar" on public.sprint_history for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "sahip yazar" on public.app_config     for all to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "sahip yonetir" on public.allowed_emails for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- 4) Canlı güncelleme ------------------------------------------------------
do $$ begin alter publication supabase_realtime add table public.sprint_state;
exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.sprint_history;
exception when duplicate_object then null; end $$;

-- 5) Sheet adresi (kodda değil, burada; yalnız izinliler okuyabilir) -------
insert into public.app_config (key, value) values ('sheet_id', 'SHEET_ID_BURAYA')
on conflict (key) do update set value = excluded.value;

notify pgrst, 'reload schema';
