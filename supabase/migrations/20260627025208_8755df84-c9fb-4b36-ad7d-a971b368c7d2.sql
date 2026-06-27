
CREATE TABLE public.player_profiles (
  client_id text PRIMARY KEY,
  name text NOT NULL DEFAULT 'Soldier',
  level integer NOT NULL DEFAULT 1,
  money bigint NOT NULL DEFAULT 0,
  bounty bigint NOT NULL DEFAULT 0,
  job text NOT NULL DEFAULT 'None',
  hp integer NOT NULL DEFAULT 100,
  max_hp integer NOT NULL DEFAULT 100,
  armor integer NOT NULL DEFAULT 0,
  max_armor integer NOT NULL DEFAULT 100,
  kills integer NOT NULL DEFAULT 0,
  deaths integer NOT NULL DEFAULT 0,
  inventory jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.player_profiles TO anon, authenticated;
GRANT ALL ON public.player_profiles TO service_role;

ALTER TABLE public.player_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "profiles readable by all"
  ON public.player_profiles FOR SELECT
  TO anon, authenticated USING (true);

CREATE POLICY "profiles insertable by all"
  ON public.player_profiles FOR INSERT
  TO anon, authenticated WITH CHECK (true);

CREATE POLICY "profiles updatable by all"
  ON public.player_profiles FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.touch_player_profile()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_touch_player_profile
  BEFORE UPDATE ON public.player_profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_player_profile();

CREATE OR REPLACE FUNCTION public.load_or_create_profile(p_client_id text, p_name text)
RETURNS public.player_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  row public.player_profiles;
BEGIN
  INSERT INTO public.player_profiles (client_id, name)
  VALUES (p_client_id, COALESCE(p_name, 'Soldier'))
  ON CONFLICT (client_id) DO UPDATE SET updated_at = now()
  RETURNING * INTO row;
  RETURN row;
END;
$$;
