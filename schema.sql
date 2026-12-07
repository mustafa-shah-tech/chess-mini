create table if not exists public.players (
  telegram_id bigint primary key,
  first_name text,
  username text,
  photo_url text,
  games_played int not null default 0,
  current_pgn text not null default '',
  clock_w bigint,
  clock_b bigint,
  updated_at timestamptz default now()
);
alter table public.players enable row level security;
