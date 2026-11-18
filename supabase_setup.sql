-- 在 Supabase 後台：左側 SQL Editor → New query → 貼上整份 → Run

-- 1) 穿搭資料表
create table if not exists public.outfits (
  id           bigint generated always as identity primary key,
  note         text check (note is null or char_length(note) <= 200),
  photo_url    text not null check (photo_url like '%/storage/v1/object/public/outfits/%'),
  temp         numeric not null check (temp between -60 and 60),
  feels_like   numeric,
  humidity     int check (humidity is null or humidity between 0 and 100),
  weather_main text,
  weather_desc text,
  city         text,
  created_at   timestamptz not null default now()
);

create index if not exists outfits_temp_idx on public.outfits (temp);

-- 2) 權限：任何人可以「看」與「新增」，不能修改或刪除 (要刪除請到後台操作)
alter table public.outfits enable row level security;

drop policy if exists "anyone can read outfits" on public.outfits;
create policy "anyone can read outfits"
  on public.outfits for select to anon using (true);

drop policy if exists "anyone can add outfits" on public.outfits;
create policy "anyone can add outfits"
  on public.outfits for insert to anon with check (true);

-- 3) 照片儲存空間 (公開讀取、限制 5MB 與圖片格式)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('outfits', 'outfits', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "anyone can upload outfit photos" on storage.objects;
create policy "anyone can upload outfit photos"
  on storage.objects for insert to anon
  with check (bucket_id = 'outfits');

-- ※ 如果你之前已經執行過舊版 SQL (資料表裡有 nickname 欄位)，
--    請另外執行下面這行，把不需要的欄位移除：
-- alter table public.outfits drop column if exists nickname;
