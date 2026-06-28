
CREATE OR REPLACE FUNCTION public.apply_damage(
  p_target_client_id text,
  p_weapon_id text DEFAULT NULL
)
RETURNS TABLE(target_hp int, target_max_hp int, damage int, killed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'must be signed in';
  END IF;

  SELECT * INTO shooter
    FROM public.player_sessions
   WHERE owner_id = auth.uid()
   ORDER BY last_seen DESC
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

    UPDATE public.player_sessions
       SET hp = max_hp
     WHERE client_id = target.client_id;
    new_hp := target.max_hp;

    UPDATE public.player_profiles
       SET kills = kills + 1,
           money = money + 100,
           updated_at = now()
     WHERE client_id = shooter.client_id
       AND owner_id = auth.uid();

    UPDATE public.player_profiles
       SET deaths = deaths + 1,
           updated_at = now()
     WHERE client_id = target.client_id;
  END IF;

  RETURN QUERY SELECT new_hp, target.max_hp, dmg, v_killed;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_damage(text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.apply_damage(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_damage(text, text) TO authenticated;
