begin;

alter table public.games enable row level security;
alter table public.players enable row level security;

revoke all on public.games, public.players from public, anon, authenticated;
grant select, insert, update on public.games, public.players to service_role;
revoke execute on function public.request_friend_rematch(text, text, text) from anon, authenticated;

create or replace function public.clear_chess_saved_game(p_player_id bigint, p_increment boolean)
returns void
language sql
set search_path = ''
as $$
  update public.players set
    current_pgn = '',
    clock_w = null,
    clock_b = null,
    games_played = games_played + case when p_increment then 1 else 0 end,
    updated_at = now()
  where telegram_id = p_player_id;
$$;

revoke execute on function public.clear_chess_saved_game(bigint, boolean) from public, anon, authenticated;
grant execute on function public.clear_chess_saved_game(bigint, boolean) to service_role;

commit;
