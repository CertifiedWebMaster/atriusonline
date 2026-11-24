DROP POLICY IF EXISTS "profiles readable by all" ON public.player_profiles;

REVOKE SELECT ON public.player_profiles FROM anon;

CREATE POLICY "profiles readable by owner"
  ON public.player_profiles
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid());