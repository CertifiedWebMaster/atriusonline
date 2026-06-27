
ALTER TABLE public.player_profiles
  ADD COLUMN IF NOT EXISTS equipped_armor text,
  ADD COLUMN IF NOT EXISTS equipped_weapon text,
  ADD COLUMN IF NOT EXISTS equipped_accessory text;

CREATE OR REPLACE FUNCTION public.item_catalog()
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT '{
    "kevlar_vest":    {"slot":"armor","name":"Kevlar Vest","armor":80,"max_armor":100},
    "tactical_plate": {"slot":"armor","name":"Tactical Plate","armor":120,"max_armor":150},
    "light_vest":     {"slot":"armor","name":"Light Vest","armor":40,"max_armor":60},
    "ak47":           {"slot":"weapon","name":"AK-47","damage":12},
    "m4":             {"slot":"weapon","name":"M4","damage":10},
    "glock":          {"slot":"weapon","name":"Glock","damage":18},
    "medkit":         {"slot":"accessory","name":"Medkit","hp_regen":2},
    "scope":          {"slot":"accessory","name":"Scope","accuracy":1.5}
  }'::jsonb;
$$;

CREATE OR REPLACE FUNCTION public.equip_item(p_client_id text, p_slot text, p_item_id text)
RETURNS public.player_profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
    SELECT (inventory ? p_item_id) INTO has_it FROM public.player_profiles WHERE client_id = p_client_id;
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
   RETURNING * INTO row;
  RETURN row;
END;
$$;

CREATE OR REPLACE FUNCTION public.pickup_item(p_client_id text, p_item_id text, p_qty int DEFAULT 1)
RETURNS public.player_profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
   RETURNING * INTO row;
  RETURN row;
END;
$$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.player_profiles;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
