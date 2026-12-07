begin;

create table if not exists public.chess_ratings (
  telegram_id text primary key,
  rating integer not null default 1200,
  games_played integer not null default 0
);

alter table public.chess_ratings enable row level security;
revoke all on public.chess_ratings from public, anon, authenticated;
grant select, insert, update on public.chess_ratings to service_role;

alter table public.games
  add column if not exists finished_at timestamptz,
  add column if not exists white_rating_delta integer,
  add column if not exists black_rating_delta integer;

create index if not exists games_white_history on public.games (white_id, finished_at desc) where status = 'finished';
create index if not exists games_black_history on public.games (black_id, finished_at desc) where status = 'finished';

create or replace function public.record_chess_result() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  white_rating integer;
  black_rating integer;
  white_score numeric;
  delta integer;
begin
  new.finished_at := clock_timestamp();
  if not new.quick_play or not new.rated or nullif(new.white_id, '') is null
    or nullif(new.black_id, '') is null or new.white_id = new.black_id then
    return new;
  end if;

  insert into public.chess_ratings (telegram_id)
    select id from unnest(array[new.white_id, new.black_id]) as players(id) order by id
    on conflict do nothing;
  perform 1 from public.chess_ratings where telegram_id in (new.white_id, new.black_id) order by telegram_id for update;
  select rating into white_rating from public.chess_ratings where telegram_id = new.white_id;
  select rating into black_rating from public.chess_ratings where telegram_id = new.black_id;
  white_score := case new.result when 'white' then 1 when 'black' then 0 else 0.5 end;
  delta := round(32 * (white_score - 1 / (1 + power(10::numeric, (black_rating - white_rating) / 400.0))));

  update public.chess_ratings set
    rating = rating + case when telegram_id = new.white_id then delta else -delta end,
    games_played = games_played + 1
  where telegram_id in (new.white_id, new.black_id);
  new.white_rating_delta := delta;
  new.black_rating_delta := -delta;
  return new;
end;
$$;

revoke execute on function public.record_chess_result() from public, anon, authenticated;
grant execute on function public.record_chess_result() to service_role;

drop trigger if exists chess_record_result on public.games;
create trigger chess_record_result before update of status on public.games for each row
when (old.status = 'active' and new.status = 'finished' and new.result in ('white', 'black', 'draw'))
execute function public.record_chess_result();

commit;
