begin;

alter table public.games
  add column if not exists quick_play boolean not null default false,
  add column if not exists rated boolean not null default false,
  add column if not exists queue_seen_at timestamptz;

create index if not exists games_quick_play_waiting on public.games (rated, clock_w, queue_seen_at)
  where quick_play and status = 'waiting';

create or replace function public.enter_chess_queue(
  p_player_id text,
  p_player_name text,
  p_seconds integer,
  p_new_game_id text,
  p_rated boolean default false
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  match public.games%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  if p_seconds is null or p_seconds not in (180, 300, 600) or p_rated is null or nullif(p_player_id, '') is null
    or p_new_game_id is null or p_new_game_id !~ '^[A-Za-z0-9]{8}$' then
    return null;
  end if;

  perform pg_advisory_xact_lock(30083217);
  select * into match from public.games
    where quick_play and status = 'active' and p_player_id in (white_id, black_id)
    order by queue_seen_at desc limit 1 for update;
  if found then return to_jsonb(match); end if;

  select * into match from public.games
    where quick_play and status = 'waiting' and rated = p_rated and clock_w = p_seconds * 1000
      and white_id <> p_player_id and queue_seen_at >= now_at - interval '60 seconds'
    order by queue_seen_at, id limit 1 for update;
  if found then
    update public.games set status = 'finished' where quick_play and status = 'waiting' and white_id = p_player_id;
    update public.games set black_id = p_player_id, black_name = p_player_name, status = 'active'
      where id = match.id returning * into match;
    return to_jsonb(match);
  end if;

  update public.games set status = 'finished'
    where quick_play and status = 'waiting' and white_id = p_player_id
      and (clock_w <> p_seconds * 1000 or rated <> p_rated);
  update public.games set queue_seen_at = now_at
    where quick_play and status = 'waiting' and white_id = p_player_id returning * into match;
  if found then return to_jsonb(match); end if;

  insert into public.games (id, white_id, black_id, fen, pgn, status, clock_w, clock_b, white_name,
    black_name, quick_play, rated, queue_seen_at)
  values (p_new_game_id, p_player_id, '', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    format(E'[TimeControl "%s"]\n\n*', p_seconds), 'waiting', p_seconds * 1000, p_seconds * 1000,
    p_player_name, '', true, p_rated, now_at) returning * into match;
  return to_jsonb(match);
end;
$$;

revoke execute on function public.enter_chess_queue(text, text, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.enter_chess_queue(text, text, integer, text, boolean) to service_role;

commit;
