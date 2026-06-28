
-- Lock down SECURITY DEFINER apply_damage so it is no longer executable by
-- signed-in (or anonymous/public) roles. It is invoked only via the
-- /api/public/apply-damage route, which validates the caller and uses the
-- service role to execute. Adds an explicit p_shooter_client_id parameter so
-- the proxy can pass the validated shooter session id.

DROP FUNCTION IF EXISTS public.apply_damage(text, text);

CREATE OR REPLACE FUNCTION public.apply_damage(
  p_shooter_client_id text,
  p_target_client_id text,
  p_shooter_owner uuid,
  p_weapon_id text DEFAULT NULL
)
RETURNS TABLE(target_hp integer, target_max_hp integer, damage integer, killed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  shooter public.player_sessions;
  target  public.player_sessions;
  catalog jsonb := public.item_catalog();
  base_damage int := 10;
  dist double precision;
  dmg int;
  v_killed boolean := false;
  new_hp int;
BEGIN
  IF p_shooter_owner IS NULL THEN
    RAISE EXCEPTION 'missing shooter owner';
  END IF;

  SELECT * INTO shooter
    FROM public.player_sessions
   WHERE client_id = p_shooter_client_id
     AND owner_id = p_shooter_owner
   LIMIT 1;
  IF shooter.client_id IS NULL THEN
    RAISE EXCEPTION 'no active shooter session';
  END IF;

  SELECT * INTO target
    FROM public.player_sessions
   WHERE client_id = p_target_client_id
   LIMIT 1;
  IF target.client_id IS NULL THEN
    RAISE EXCEPTION 'target not found';
  END IF;
  IF target.client_id = shooter.client_id THEN
    RAISE EXCEPTION 'self damage not allowed';
  END IF;

  dist := sqrt(power(shooter.x - target.x, 2) + power(shooter.y - target.y, 2));
  IF dist > 1200 THEN
    RAISE EXCEPTION 'target out of range';
  END IF;

  IF p_weapon_id IS NOT NULL AND catalog ? p_weapon_id THEN
    base_damage := COALESCE(((catalog -> p_weapon_id) ->> 'damage')::int, base_damage);
  END IF;

  IF dist > 300 THEN
    dmg := GREATEST(1, floor(base_damage * (1.0 - 0.5 * LEAST(1.0, (dist - 300) / 900.0)))::int);
  ELSE
    dmg := base_damage;
  END IF;

  new_hp := GREATEST(0, target.hp - dmg);

  UPDATE public.player_sessions
     SET hp = new_hp, last_seen = now()
   WHERE client_id = target.client_id;

  IF new_hp = 0 AND target.hp > 0 THEN
    v_killed := true;
    UPDATE public.player_sessions SET hp = max_hp WHERE client_id = target.client_id;
    new_hp := target.max_hp;
    UPDATE public.player_profiles
       SET kills = kills + 1, money = money + 100, updated_at = now()
     WHERE client_id = shooter.client_id AND owner_id = p_shooter_owner;
    UPDATE public.player_profiles
       SET deaths = deaths + 1, updated_at = now()
     WHERE client_id = target.client_id;
  END IF;

  RETURN QUERY SELECT new_hp, target.max_hp, dmg, v_killed;
END;
$function$;

-- Make sure no signed-in or anonymous role can execute this directly.
REVOKE ALL ON FUNCTION public.apply_damage(text, text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_damage(text, text, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.apply_damage(text, text, uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.apply_damage(text, text, uuid, text) TO service_role;
