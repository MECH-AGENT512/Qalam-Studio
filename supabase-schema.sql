-- Qalam Studio — Complete Supabase Schema & Storage Setup (Idempotent)
-- Run this script once in your Supabase Dashboard -> SQL Editor

create extension if not exists pgcrypto;

-- 1. USERS TABLE (accounts, hashed passwords, plans, overrides, profile)
create table if not exists public.users (
  id text primary key,
  name text not null,
  email text unique not null,
  plan text not null default 'Free' check (plan in ('Free', 'Student', 'Research', 'Pro')),
  country text default 'Pakistan',
  education_level text default 'Undergraduate',
  institution text default '',
  payment_method text default '',
  password_hash text default '',
  access_status text not null default 'active' check (access_status in ('active', 'suspended')),
  tool_overrides jsonb not null default '[]'::jsonb,
  blocked_tools jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.users add column if not exists payment_method text default '';
alter table public.users add column if not exists password_hash text default '';
alter table public.users add column if not exists access_status text not null default 'active';
alter table public.users add column if not exists tool_overrides jsonb not null default '[]'::jsonb;
alter table public.users add column if not exists blocked_tools jsonb not null default '[]'::jsonb;

-- 2. PAYMENTS TABLE (TID, sender number, receipt image, status Pending / Approved / Rejected)
create table if not exists public.payments (
  id text primary key,
  user_email text not null,
  user_name text not null default '',
  plan_name text not null default 'Pro',
  plan_id text default 'student',
  tid text not null,
  sender_number text not null,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  country text default 'Pakistan',
  payment_method text default '',
  amount_display text default '',
  admin_note text default '',
  receipt_image text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payments add column if not exists plan_id text default 'student';
alter table public.payments add column if not exists receipt_image text default '';

-- 3. SUBJECTS TABLE (per user & date added)
create table if not exists public.subjects (
  id text primary key,
  name text not null,
  color text not null default '#2563EB',
  code text default '',
  user_email text default '',
  date_added text default '',
  created_at timestamptz not null default now()
);

alter table public.subjects add column if not exists user_email text default '';
alter table public.subjects add column if not exists date_added text default '';

-- 4. LECTURES TABLE (per user & date, media links, pipeline JSON & complete notes PDF HTML)
create table if not exists public.lectures (
  id text primary key,
  date text not null,
  subject text not null default 'General Lecture',
  subject_id text default '',
  title text not null,
  summary text not null default '',
  full_notes text not null default '',
  notes jsonb not null default '{}'::jsonb,
  important_points jsonb not null default '[]'::jsonb,
  homework_suggestions jsonb not null default '[]'::jsonb,
  pasted_text text not null default '',
  transcript text not null default '',
  imported_transcript text not null default '',
  audio_link text not null default '',
  imported_audio_link text not null default '',
  video_link text not null default '',
  photos_links jsonb not null default '[]'::jsonb,
  page_link text not null default '',
  language_mode text not null default 'bilingual_ur',
  duration_sec integer not null default 0,
  video_start_offset_sec integer not null default 0,
  user_email text default '',
  pipeline_json jsonb not null default '{}'::jsonb,
  pdf_html text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.lectures add column if not exists user_email text default '';
alter table public.lectures add column if not exists pipeline_json jsonb not null default '{}'::jsonb;
alter table public.lectures add column if not exists pdf_html text not null default '';

-- 5. APP SETTINGS TABLE (persists admin payout settings & claimed admin credentials)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Indexes for fast per-user and per-date lookups
create index if not exists idx_users_email on public.users(email);
create index if not exists idx_payments_status on public.payments(status);
create index if not exists idx_payments_email on public.payments(user_email);
create index if not exists idx_subjects_user_email on public.subjects(user_email);
create index if not exists idx_subjects_date_added on public.subjects(date_added);
create index if not exists idx_lectures_date on public.lectures(date desc);
create index if not exists idx_lectures_user_date on public.lectures(user_email, date desc);
create index if not exists idx_lectures_subject on public.lectures(subject);
create index if not exists idx_lectures_subject_id on public.lectures(subject_id);

-- Row Level Security (server-proxied with publishable/anon key)
alter table public.users enable row level security;
alter table public.payments enable row level security;
alter table public.subjects enable row level security;
alter table public.lectures enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists "qalam_users_rw" on public.users;
create policy "qalam_users_rw" on public.users for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_payments_rw" on public.payments;
create policy "qalam_payments_rw" on public.payments for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_subjects_rw" on public.subjects;
create policy "qalam_subjects_rw" on public.subjects for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_lectures_rw" on public.lectures;
create policy "qalam_lectures_rw" on public.lectures for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_app_settings_rw" on public.app_settings;
create policy "qalam_app_settings_rw" on public.app_settings for all to anon, authenticated using (true) with check (true);

-- Storage bucket for lecture audio, synced video, imported long audio & board photos
insert into storage.buckets (id, name, public)
values ('qalam-lectures', 'qalam-lectures', true)
on conflict (id) do nothing;

drop policy if exists "qalam_storage_read" on storage.objects;
create policy "qalam_storage_read" on storage.objects for select to anon, authenticated using (bucket_id = 'qalam-lectures');

drop policy if exists "qalam_storage_insert" on storage.objects;
create policy "qalam_storage_insert" on storage.objects for insert to anon, authenticated with check (bucket_id = 'qalam-lectures');

drop policy if exists "qalam_storage_update" on storage.objects;
create policy "qalam_storage_update" on storage.objects for update to anon, authenticated using (bucket_id = 'qalam-lectures');

drop policy if exists "qalam_storage_delete" on storage.objects;
create policy "qalam_storage_delete" on storage.objects for delete to anon, authenticated using (bucket_id = 'qalam-lectures');
