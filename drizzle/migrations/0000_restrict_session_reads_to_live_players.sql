drop policy if exists "sessions readable by signed-in players" on public.player_sessions;

create policy "sessions readable by live players"
  on public.player_sessions
  for select
  to authenticated
  using (
    owner_id = auth.uid()
    or last_seen > now() - interval '90 seconds'
  );

create or replace function public.get_spawn_target(p_client_id text)
returns table(client_id text, name text, x double precision, y double precision)
language sql
stable
set search_path = public
as $$
  select s.client_id, s.name, s.x, s.y
    from public.player_sessions s
   where s.client_id <> p_client_id
     and s.last_seen > now() - interval '90 seconds'
   order by s.last_seen desc
   limit 1;
$$;