create table if not exists players (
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
alter table players enable row level security;
create policy "players read" on players for select using (true);
create policy "players insert" on players for insert with check (true);
create policy "players update" on players for update using (true);
