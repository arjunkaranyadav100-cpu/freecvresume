-- Empty-project baseline for the legacy application tables that the later
-- feature migrations extend. This creates schema only; no Production rows are
-- copied into the isolated Preview project.

create table public.study_notes (
  id text primary key,
  title text not null,
  category text not null,
  subject text default 'gk-gs',
  language text default 'english',
  badge text not null,
  price integer default 0,
  creator text not null,
  upi text not null,
  content text not null,
  url text default '',
  views integer default 1,
  sales integer default 0,
  rating numeric default 4.9,
  created_at timestamptz default now()
);
alter table public.study_notes enable row level security;

create table public.creator_wallets (
  upi text primary key,
  creator_name text,
  views integer default 0,
  ad_earnings numeric default 0,
  sales integer default 0,
  sales_earnings numeric default 0,
  updated_at timestamptz default now()
);
alter table public.creator_wallets enable row level security;

create table public.payout_requests (
  id bigint generated always as identity primary key,
  upi text not null,
  amount numeric not null,
  status text default 'pending',
  created_at timestamptz default now()
);
alter table public.payout_requests enable row level security;

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'paid-notes-private', 'paid-notes-private', false, 52428800,
  array['application/pdf']::text[]
);
