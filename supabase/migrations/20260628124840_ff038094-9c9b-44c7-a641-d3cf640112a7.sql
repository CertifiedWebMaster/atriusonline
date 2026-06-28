
DELETE FROM public.player_sessions WHERE owner_id IS NULL;
DELETE FROM public.player_profiles WHERE owner_id IS NULL;

ALTER TABLE public.player_profiles ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE public.player_sessions ALTER COLUMN owner_id SET NOT NULL;
