alter table games
  add column if not exists clock_w bigint not null default 600000,
  add column if not exists clock_b bigint not null default 600000,
  add column if not exists last_move_ms bigint,
  add column if not exists white_name text,
  add column if not exists black_name text,
  add column if not exists result text;
