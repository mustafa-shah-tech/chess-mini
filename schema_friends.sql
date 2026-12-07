begin;

create table if not exists public.chess_friendships (
  member_a text not null,
  member_b text not null,
  requested_by text not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (member_a, member_b),
  check (member_a collate "C" < member_b collate "C"),
  check (requested_by in (member_a, member_b))
);

create index if not exists chess_friends_member_b on public.chess_friendships (member_b);
alter table public.chess_friendships enable row level security;
revoke all on public.chess_friendships from public, anon, authenticated;
grant select, insert, update, delete on public.chess_friendships to service_role;

alter table public.games add column if not exists invited_player_id text;
alter table public.games add column if not exists invited_at timestamptz;
create unique index if not exists chess_waiting_friend_challenge on public.games (white_id, invited_player_id)
  where status = 'waiting' and invited_player_id is not null;
create index if not exists chess_friend_challenge_inbox on public.games (invited_player_id, invited_at desc)
  where status = 'waiting' and invited_player_id is not null;

commit;
