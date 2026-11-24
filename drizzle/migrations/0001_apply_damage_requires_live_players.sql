create or replace function public.apply_damage(
  p_shooter_client_id text,
  p_target_client_id text,
  p_shooter_owner uuid,
  p_weapon_id text default null
) returns table(target_hp integer, target_max_hp integer, damage integer, killed boolean)
language plpgsql
security definer
set search_path = 'public'
as $$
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
     AND last_seen > now() - interval '90 seconds'
   LIMIT 1;
  IF shooter.client_id IS NULL THEN
    RAISE EXCEPTION 'no active shooter session';
  END IF;

  SELECT * INTO target
    FROM public.player_sessions
   WHERE client_id = p_target_client_id
     AND last_seen > now() - interval '90 seconds'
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
$$;