
-- 1) Add ownership columns tied to auth.uid()
ALTER TABLE public.player_profiles ADD COLUMN IF NOT EXISTS owner_id uuid DEFAULT auth.uid();
ALTER TABLE public.player_sessions ADD COLUMN IF NOT EXISTS owner_id uuid DEFAULT auth.uid();

CREATE INDEX IF NOT EXISTS player_profiles_owner_id_idx ON public.player_profiles(owner_id);
CREATE INDEX IF NOT EXISTS player_sessions_owner_id_idx ON public.player_sessions(owner_id);

-- Best-effort backfill: when legacy client_id is a UUID string, treat it as the owner.
UPDATE public.player_profiles
   SET owner_id = client_id::uuid
 WHERE owner_id IS NULL
   AND client_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
UPDATE public.player_sessions
   SET owner_id = client_id::uuid
 WHERE owner_id IS NULL
   AND client_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

-- 2) Replace permissive policies on player_profiles
DROP POLICY IF EXISTS "profiles insertable by all" ON public.player_profiles;
DROP POLICY IF EXISTS "profiles updatable by all"  ON public.player_profiles;
DROP POLICY IF EXISTS "profiles readable by all"   ON public.player_profiles;

-- Public read remains (no sensitive secrets exposed; this is multiplayer presence data)
CREATE POLICY "profiles readable by all"
  ON public.player_profiles FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "profiles insert own"
  ON public.player_profiles FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY "profiles update own"
  ON public.player_profiles FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- 3) Replace permissive policies on player_sessions
DROP POLICY IF EXISTS "anyone can read sessions"   ON public.player_sessions;
DROP POLICY IF EXISTS "anyone can insert sessions" ON public.player_sessions;
DROP POLICY IF EXISTS "anyone can update sessions" ON public.player_sessions;
DROP POLICY IF EXISTS "anyone can delete sessions" ON public.player_sessions;

CREATE POLICY "sessions readable by all"
  ON public.player_sessions FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "sessions insert own"
  ON public.player_sessions FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY "sessions update own"
  ON public.player_sessions FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY "sessions delete own"
  ON public.player_sessions FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4) Switch RPCs to SECURITY INVOKER so RLS applies and the caller's auth.uid() is the authority.

-- apply_hp_delta: only owner can adjust own HP
CREATE OR REPLACE FUNCTION public.apply_hp_delta(p_client_id text, p_delta integer)
RETURNS TABLE(hp integer, max_hp integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.player_sessions s
     SET hp = GREATEST(0, LEAST(s.max_hp, s.hp + p_delta)),
         last_seen = now()
   WHERE s.client_id = p_client_id
     AND s.owner_id = auth.uid()
  RETURNING s.hp, s.max_hp;
END;
$$;

-- get_spawn_target: read-only; RLS allows public SELECT, so INVOKER is fine
CREATE OR REPLACE FUNCTION public.get_spawn_target(p_client_id text)
RETURNS TABLE(client_id text, name text, x double precision, y double precision)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT s.client_id, s.name, s.x, s.y
    FROM public.player_sessions s
   WHERE s.client_id <> p_client_id
     AND s.last_seen > now() - interval '10 minutes'
   ORDER BY s.last_seen DESC
   LIMIT 1;
$$;

-- load_or_create_profile: tied to auth.uid()
CREATE OR REPLACE FUNCTION public.load_or_create_profile(p_client_id text, p_name text)
RETURNS public.player_profiles
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  row public.player_profiles;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'must be signed in';
  END IF;

  INSERT INTO public.player_profiles (client_id, name, owner_id)
  VALUES (p_client_id, COALESCE(p_name, 'Soldier'), auth.uid())
  ON CONFLICT (client_id) DO UPDATE
     SET updated_at = now()
   WHERE public.player_profiles.owner_id = auth.uid()
  RETURNING * INTO row;

  IF row.client_id IS NULL THEN
    SELECT * INTO row
      FROM public.player_profiles
     WHERE client_id = p_client_id
       AND owner_id = auth.uid();
  END IF;

  RETURN row;
END;
$$;

-- equip_item: SECURITY INVOKER; RLS on player_profiles enforces ownership on the UPDATE
CREATE OR REPLACE FUNCTION public.equip_item(p_client_id text, p_slot text, p_item_id text)
RETURNS public.player_profiles
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  catalog jsonb := public.item_catalog();
  item jsonb;
  row public.player_profiles;
  has_it boolean;
BEGIN
  IF p_slot NOT IN ('armor','weapon','accessory') THEN
    RAISE EXCEPTION 'invalid slot %', p_slot;
  END IF;
  IF p_item_id IS NOT NULL THEN
    item := catalog -> p_item_id;
    IF item IS NULL THEN RAISE EXCEPTION 'unknown item %', p_item_id; END IF;
    IF (item->>'slot') <> p_slot THEN RAISE EXCEPTION 'item % not %', p_item_id, p_slot; END IF;
    SELECT (inventory ? p_item_id) INTO has_it
      FROM public.player_profiles
     WHERE client_id = p_client_id AND owner_id = auth.uid();
    IF NOT COALESCE(has_it, false) THEN RAISE EXCEPTION 'item not in inventory'; END IF;
  END IF;

  UPDATE public.player_profiles s SET
    equipped_armor     = CASE WHEN p_slot = 'armor'     THEN p_item_id ELSE s.equipped_armor END,
    equipped_weapon    = CASE WHEN p_slot = 'weapon'    THEN p_item_id ELSE s.equipped_weapon END,
    equipped_accessory = CASE WHEN p_slot = 'accessory' THEN p_item_id ELSE s.equipped_accessory END,
    armor = CASE
      WHEN p_slot='armor' AND item IS NOT NULL THEN (item->>'armor')::int
      WHEN p_slot='armor' AND item IS NULL THEN 0
      ELSE s.armor END,
    max_armor = CASE
      WHEN p_slot='armor' AND item IS NOT NULL THEN (item->>'max_armor')::int
      ELSE s.max_armor END,
    updated_at = now()
   WHERE s.client_id = p_client_id
     AND s.owner_id = auth.uid()
   RETURNING * INTO row;
  RETURN row;
END;
$$;

-- pickup_item: SECURITY INVOKER; RLS enforces ownership
CREATE OR REPLACE FUNCTION public.pickup_item(p_client_id text, p_item_id text, p_qty integer DEFAULT 1)
RETURNS public.player_profiles
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  catalog jsonb := public.item_catalog();
  item jsonb;
  row public.player_profiles;
BEGIN
  item := catalog -> p_item_id;
  IF item IS NULL THEN RAISE EXCEPTION 'unknown item %', p_item_id; END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN p_qty := 1; END IF;

  UPDATE public.player_profiles s SET
    inventory = jsonb_set(
      COALESCE(s.inventory, '{}'::jsonb),
      ARRAY[p_item_id],
      to_jsonb(COALESCE((s.inventory->>p_item_id)::int, 0) + p_qty)
    ),
    updated_at = now()
   WHERE s.client_id = p_client_id
     AND s.owner_id = auth.uid()
   RETURNING * INTO row;
  RETURN row;
END;
$$;

-- gc_player_sessions stays SECURITY DEFINER (maintenance) but only service_role can call it
REVOKE EXECUTE ON FUNCTION public.gc_player_sessions() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.gc_player_sessions() FROM anon;
REVOKE EXECUTE ON FUNCTION public.gc_player_sessions() FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.gc_player_sessions() TO service_role;

-- 5) Lock down EXECUTE on the now-INVOKER RPCs: only signed-in users may call them
REVOKE EXECUTE ON FUNCTION public.apply_hp_delta(text, integer)        FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_spawn_target(text)               FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.load_or_create_profile(text, text)   FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.equip_item(text, text, text)         FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pickup_item(text, text, integer)     FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.item_catalog()                       FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.apply_hp_delta(text, integer)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_spawn_target(text)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.load_or_create_profile(text, text)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.equip_item(text, text, text)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.pickup_item(text, text, integer)     TO authenticated;
GRANT EXECUTE ON FUNCTION public.item_catalog()                       TO authenticated;
