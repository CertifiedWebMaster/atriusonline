
CREATE TABLE public.player_sessions (
  client_id text PRIMARY KEY,
  name text NOT NULL DEFAULT 'Soldier',
  x double precision NOT NULL DEFAULT 0,
  y double precision NOT NULL DEFAULT 0,
  hp integer NOT NULL DEFAULT 100,
  max_hp integer NOT NULL DEFAULT 100,
  last_seen timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.player_sessions TO anon, authenticated;
GRANT ALL ON public.player_sessions TO service_role;

ALTER TABLE public.player_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anyone can read sessions"
  ON public.player_sessions FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "anyone can insert sessions"
  ON public.player_sessions FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "anyone can update sessions"
  ON public.player_sessions FOR UPDATE
  TO anon, authenticated
  USING (true) WITH CHECK (true);

CREATE POLICY "anyone can delete sessions"
  ON public.player_sessions FOR DELETE
  TO anon, authenticated
  USING (true);

-- Server-side authoritative HP adjustment. Clamps result to [0, max_hp].
CREATE OR REPLACE FUNCTION public.apply_hp_delta(p_client_id text, p_delta integer)
RETURNS TABLE(hp integer, max_hp integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.player_sessions s
     SET hp = GREATEST(0, LEAST(s.max_hp, s.hp + p_delta)),
         last_seen = now()
   WHERE s.client_id = p_client_id
  RETURNING s.hp, s.max_hp;
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_hp_delta(text, integer) TO anon, authenticated;

-- Returns the most recently active OTHER player so a joiner spawns next to them.
CREATE OR REPLACE FUNCTION public.get_spawn_target(p_client_id text)
RETURNS TABLE(client_id text, name text, x double precision, y double precision)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.client_id, s.name, s.x, s.y
    FROM public.player_sessions s
   WHERE s.client_id <> p_client_id
     AND s.last_seen > now() - interval '10 minutes'
   ORDER BY s.last_seen DESC
   LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_spawn_target(text) TO anon, authenticated;

-- Garbage collect stale sessions (>5 min idle)
CREATE OR REPLACE FUNCTION public.gc_player_sessions()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.player_sessions WHERE last_seen < now() - interval '5 minutes';
$$;

GRANT EXECUTE ON FUNCTION public.gc_player_sessions() TO anon, authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.player_sessions;
