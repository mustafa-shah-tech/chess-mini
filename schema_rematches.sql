begin;

alter table public.games
  add column if not exists rematch_requested_by text,
  add column if not exists rematch_game_id text;

create or replace function public.request_friend_rematch(
  p_game_id text,
  p_player_id text,
  p_new_game_id text
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  original public.games%rowtype;
  seconds integer;
begin
  select * into original from public.games where id = p_game_id for update;
  if not found or original.status is distinct from 'finished'
    or nullif(original.white_id, '') is null or nullif(original.black_id, '') is null
    or original.white_id = original.black_id or nullif(p_player_id, '') is null
    or p_player_id not in (original.white_id, original.black_id) then
    return null;
  end if;

  if original.rematch_game_id is not null or original.rematch_requested_by = p_player_id then
    return to_jsonb(original);
  end if;

  if original.rematch_requested_by is null then
    update public.games set rematch_requested_by = p_player_id where id = p_game_id
      returning * into original;
  else
    if p_new_game_id is null or p_new_game_id !~ '^[A-Za-z0-9]{8}$' then
      return null;
    end if;
    seconds := coalesce(substring(original.pgn from '^\[TimeControl "(180|300|600)"\]')::integer, 600);

    insert into public.games (id, white_id, black_id, fen, pgn, status, clock_w, clock_b, white_name, black_name)
    values (p_new_game_id, original.black_id, original.white_id,
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      format(E'[TimeControl "%s"]\n\n*', seconds), 'active', seconds * 1000, seconds * 1000,
      original.black_name, original.white_name);

    update public.games set rematch_game_id = p_new_game_id where id = p_game_id returning * into original;
  end if;

  return to_jsonb(original);
end;
$$;

revoke execute on function public.request_friend_rematch(text, text, text) from public;
grant execute on function public.request_friend_rematch(text, text, text) to anon, service_role;

commit;
