## Plan: Real-time multiplayer for Homeland Invasion

Add email/password sign-in and a real-time shared world so every signed-in player sees each other moving around the map.

### 1. Enable Lovable Cloud
Provisions backend (database, auth, realtime). No external accounts needed.

### 2. Auth (email + password)
- New `/auth` route with sign-up / sign-in forms (email + password).
- Auto-redirect signed-in users from `/auth` → `/`.
- Move the game route (`/`) under `_authenticated/` so only signed-in users can play. Unauth users get redirected to `/auth`.
- `profiles` table keyed to `auth.users.id` with `username` (chosen at sign-up) + `created_at`. Trigger auto-creates a row on signup. RLS: anyone signed-in can read profiles; users can only update their own.

### 3. Real-time player presence
Use Lovable Cloud's realtime channels (no extra table needed for transient positions).

- On game load, join a realtime channel `world` keyed by user id.
- Broadcast the local player's `{ x, y, direction, frame, username }` ~10×/sec.
- Listen for other players' broadcasts and render them as additional player sprites on the map using the existing `player.png` spritesheet.
- On disconnect / page close, presence drops them automatically.

### 4. Game integration (`public/game.js` + `public/play.html`)
- Add a small bridge: the React route passes `{ userId, username, supabase session token }` into the iframe via `postMessage` (or a `window.LOVABLE_AUTH` global injected before the iframe loads).
- `game.js` gets a new `multiplayer.js` module that:
  - Initializes the Supabase JS client inside the iframe with the session.
  - Subscribes to the `world` channel.
  - Each tick, sends local player state.
  - Maintains a `remotePlayers` map and draws them every frame with their username floating above.

### 5. Optional chat (out of scope unless you want it)
Not included — say the word and I'll add a chat box wired to the same channel.

### Technical notes
- Supabase realtime "broadcast" + "presence" features handle ephemeral player state; no DB writes per tick.
- Game iframe needs Supabase JS — load it via CDN `<script>` in `play.html` to avoid bundling.
- Auth route is public; `/` becomes `src/routes/_authenticated/index.tsx` (the managed `_authenticated/route.tsx` gate handles redirects).

Ready to build when you approve.