-- Qalam Studio — Supabase Schema & Storage Setup
-- Run this script once in your Supabase Dashboard -> SQL Editor

create extension if not exists pgcrypto;

-- 1. USERS TABLE (name, email, plan Pro/Free/Student/Research)
create table if not exists public.users (
  id text primary key,
  name text not null,
  email text unique not null,
  plan text not null default 'Free' check (plan in ('Free', 'Student', 'Research', 'Pro')),
  country text default 'Pakistan',
  education_level text default 'Undergraduate',
  institution text default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 2. PAYMENTS TABLE (tid, sender_number, status Pending / Approved)
create table if not exists public.payments (
  id text primary key,
  user_email text not null,
  user_name text not null default '',
  plan_name text not null default 'Pro',
  tid text not null,
  sender_number text not null,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  country text default 'Pakistan',
  payment_method text default '',
  amount_display text default '',
  admin_note text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. SUBJECTS TABLE (name, color)
create table if not exists public.subjects (
  id text primary key,
  name text not null,
  color text not null default '#2563EB',
  code text default '',
  created_at timestamptz not null default now()
);

-- 4. LECTURES TABLE (date, subject, title, full_notes, summary, audio_link, video_link, photos_links, pasted_text, page_link, ...)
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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_lectures_date on public.lectures(date desc);
create index if not exists idx_lectures_subject on public.lectures(subject);
create index if not exists idx_payments_status on public.payments(status);

-- Row Level Security (server-proxied with publishable/anon key)
alter table public.users enable row level security;
alter table public.payments enable row level security;
alter table public.subjects enable row level security;
alter table public.lectures enable row level security;

drop policy if exists "qalam_users_rw" on public.users;
create policy "qalam_users_rw" on public.users for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_payments_rw" on public.payments;
create policy "qalam_payments_rw" on public.payments for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_subjects_rw" on public.subjects;
create policy "qalam_subjects_rw" on public.subjects for all to anon, authenticated using (true) with check (true);

drop policy if exists "qalam_lectures_rw" on public.lectures;
create policy "qalam_lectures_rw" on public.lectures for all to anon, authenticated using (true) with check (true);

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
