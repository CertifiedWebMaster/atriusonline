// Realtime multiplayer for Homeland Invasion.
// - Broadcasts transient state (pos/pose/frame) over the 'world' channel ~12Hz.
// - Persists each player in the `player_sessions` table so spawn target and HP
//   are server-authoritative across all clients.
// - Every player is signed in anonymously so RLS can enforce ownership of
//   their own row in `player_sessions` and `player_profiles`.
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const SB_URL = params.get('sb_url');
  const SB_KEY = params.get('sb_key');

  let storedName = null;
  try { storedName = localStorage.getItem('hi_player_name'); } catch (e) {}
  if (!storedName) {
    storedName = 'Soldier-' + Math.floor(Math.random() * 9000 + 1000);
    try { localStorage.setItem('hi_player_name', storedName); } catch (e) {}
  }

  window.MP_REMOTE = new Map();
  window.MP = {
    ready: false,
    spawnConfirmed: false,
    spawnSeq: 0,
    selfId: null,                  // populated after anonymous sign-in (= auth.uid())
    name: storedName,
    spawnTarget: null,
    serverHP: null,
    profile: null,
    profileLoaded: false,
    lastReconcileAt: null,
    lastReconcileSource: null,
    connState: 'offline',
    send: function () {},
    applyHpDelta: async function () {},
    applyDamage: async function () { return null; },
    saveProfile: function () {},
  };

  if (!SB_URL || !SB_KEY || !window.supabase) {
    console.warn('[MP] disabled — missing supabase config or SDK');
    return;
  }

  // Persist the anonymous session so the same auth.uid() (and therefore the
  // same player profile) comes back on reload. A unique storageKey keeps it
  // from colliding with any other supabase client on the page.
  const client = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storageKey: 'hi_supabase_auth',
      detectSessionInUrl: false,
    },
    realtime: { params: { eventsPerSecond: 20 } },
  });

  // ---- Permission / auth error recovery ----
  function isAuthError(err) {
    if (!err) return false;
    const code = err.code || err.status;
    const msg = (err.message || '') + ' ' + (err.hint || '') + ' ' + (err.details || '');
    if (code === 401 || code === 403 || code === '42501' || code === 'PGRST301' || code === 'PGRST302') return true;
    return /jwt|JWT|permission denied|row-level security|not authenticated|unauthorized/i.test(msg);
  }

  let reauthInFlight = null;
  let recoverSession = null;
  function showAuthBanner(text, kind) {
    try {
      const el = document.getElementById('spawn-banner');
      if (!el) return;
      el.textContent = text;
      el.style.display = 'block';
      el.style.background = kind === 'error' ? 'rgba(180,40,40,0.92)' : 'rgba(40,40,40,0.92)';
      if (kind === 'ok') setTimeout(() => { el.style.display = 'none'; }, 2200);
    } catch (e) {}
  }

  async function reauth(reason) {
    if (reauthInFlight) return reauthInFlight;
    reauthInFlight = (async () => {
      console.warn('[MP] re-authenticating:', reason);
      showAuthBanner('Reconnecting session…', 'info');
      window.MP.ready = false;
      window.MP.spawnConfirmed = false;
      window.MP.connState = 'reconnecting';
      try {
        // Refresh the existing identity: creating a new guest loses this player's profile.
        const { data, error } = await client.auth.refreshSession();
        if (error || !data || !data.user || data.user.id !== window.MP.selfId) {
          showAuthBanner('Session unavailable — refresh to reconnect', 'error');
          return false;
        }
        if (recoverSession) await recoverSession();
        showAuthBanner('✓ Session restored', 'ok');
        return true;
      } catch (e) {
        showAuthBanner('Reconnection failed — refresh to retry', 'error');
        return false;
      } finally {
        setTimeout(() => { reauthInFlight = null; }, 500);
      }
    })();
    return reauthInFlight;
  }
  window.MP.reauth = reauth;

  // Bootstrap: ensure an anonymous session, then start all realtime/db wiring.
  (async function bootstrap() {
    window.MP.connState = 'connecting';
    try {
      const { data: sess } = await client.auth.getSession();
      if (!sess || !sess.session) {
        const { data, error } = await client.auth.signInAnonymously();
        if (error || !data || !data.user) {
          console.error('[MP] anonymous sign-in failed', error);
          window.MP.connState = 'offline';
          return;
        }
      }
      const { data: userData } = await client.auth.getUser();
      const uid = userData && userData.user && userData.user.id;
      if (!uid) {
        console.error('[MP] no auth.uid() after sign-in');
        window.MP.connState = 'offline';
        return;
      }
      window.MP.selfId = uid;
      // Keep a copy for any legacy code that read hi_client_id.
      try { localStorage.setItem('hi_client_id', uid); } catch (e) {}
    } catch (e) {
      console.error('[MP] auth bootstrap exception', e);
      window.MP.connState = 'offline';
      return;
    }

    startMultiplayer();
  })();

  function startMultiplayer() {
    const selfId = window.MP.selfId;

    // ---- Transient broadcast channel ----
    const channel = client.channel('world', {
      config: { broadcast: { self: false, ack: false }, presence: { key: selfId } },
    });

    channel.on('broadcast', { event: 'state' }, (msg) => {
      const p = msg.payload;
      if (!p || !p.id || p.id === window.MP.selfId) return;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const prev = window.MP_REMOTE.get(p.id) || {};
      // Broadcasts animate movement, but never override database-authoritative HP.
      window.MP_REMOTE.set(p.id, Object.assign({}, p, {
        hp: prev.hp, maxHp: prev.maxHp, t: performance.now(), moveAt: performance.now(),
      }));
    });

    channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
      leftPresences.forEach((pr) => {
        const id = pr.id || pr.presence_ref;
        if (id) window.MP_REMOTE.delete(id);
      });
    });

    // ---- Server-authoritative session row + HP reconciliation ----
    async function ensureSessionRow(isReconnect) {
      window.MP.spawnConfirmed = false;
      const { data: spawn, error: spawnError } = await client.rpc('get_spawn_target', { p_client_id: window.MP.selfId });
      if (spawnError) throw spawnError;
      window.MP.spawnTarget = spawn && spawn[0]
        ? { x: spawn[0].x, y: spawn[0].y, name: spawn[0].name } : null;

      const { data: rows, error: readError } = await client.from('player_sessions')
        .select('hp, max_hp').eq('client_id', window.MP.selfId).limit(1);
      if (readError) throw readError;
      const existing = rows && rows[0];
      const patch = { client_id: window.MP.selfId, owner_id: window.MP.selfId,
        name: window.MP.name, last_seen: new Date().toISOString() };
      // A reconnect/reload must not refill HP. Only new sessions start at 100.
      if (!existing) Object.assign(patch, {
        x: window.MP.spawnTarget ? window.MP.spawnTarget.x : 0,
        y: window.MP.spawnTarget ? window.MP.spawnTarget.y : 0, hp: 100, max_hp: 100,
      });
      const write = existing
        ? client.from('player_sessions').update({ name: patch.name, last_seen: patch.last_seen })
            .eq('client_id', window.MP.selfId)
        : client.from('player_sessions').upsert(patch, { onConflict: 'client_id' });
      const { data: saved, error: saveError } = await write.select('hp, max_hp').single();
      if (saveError || !saved) throw saveError || new Error('Session not saved');
      window.MP.serverHP = { hp: saved.hp, max_hp: saved.max_hp };
      window.MP.lastReconcileAt = Date.now();
      window.MP.lastReconcileSource = isReconnect ? 'resync' : 'rpc';
      window.MP.spawnConfirmed = true;
      window.MP.spawnSeq++;
    }

    // Seed already-online players and reconcile health after every subscription/reconnect.
    function reconcileRow(row) {
      if (!row || !row.client_id) return;
      if (row.client_id === window.MP.selfId) {
        window.MP.serverHP = { hp: row.hp, max_hp: row.max_hp };
        window.MP.lastReconcileAt = Date.now();
        window.MP.lastReconcileSource = 'realtime';
        return;
      }
      if (!Number.isFinite(row.x) || !Number.isFinite(row.y)) return;
      const prev = window.MP_REMOTE.get(row.client_id) || {};
      window.MP_REMOTE.set(row.client_id, Object.assign({}, prev, {
        x: prev.moveAt && performance.now() - prev.moveAt < 2000 ? prev.x : row.x,
        y: prev.moveAt && performance.now() - prev.moveAt < 2000 ? prev.y : row.y,
        name: row.name, hp: row.hp, maxHp: row.max_hp, t: performance.now(),
      }));
    }
    async function loadSessions() {
      const { data, error } = await client.from('player_sessions')
        .select('client_id, name, x, y, hp, max_hp');
      if (error) throw error;
      (data || []).forEach(reconcileRow);
    }
    const sessionsChannel = client.channel('player_sessions_changes');
    sessionsChannel.on('postgres_changes',
      { event: '*', schema: 'public', table: 'player_sessions' },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          if (payload.old) window.MP_REMOTE.delete(payload.old.client_id);
        } else reconcileRow(payload.new);
      }
    );
    sessionsChannel.subscribe((status) => {
      if (status === 'SUBSCRIBED') loadSessions().catch(e => console.warn('[MP] session sync failed', e));
    });

    // ---- Connection lifecycle (reconnect-aware) ----
    let everConnected = false;
    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        const reconnect = everConnected;
        everConnected = true;
        window.MP.connState = reconnect ? 'reconnecting' : 'connecting';
        try {
          await channel.track({ id: window.MP.selfId, name: window.MP.name });
          await ensureSessionRow(reconnect);
          await loadSessions();
          window.MP.ready = true;
          window.MP.connState = 'online';
          console.log('[MP]', reconnect ? 'reconnected' : 'connected',
            'as', window.MP.name, 'spawnTarget=', window.MP.spawnTarget);
        } catch (e) {
          window.MP.ready = false; window.MP.spawnConfirmed = false;
          showAuthBanner('Could not join multiplayer — refresh to retry', 'error');
          console.warn('[MP] subscribe handler failed', e);
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        window.MP.ready = false;
        window.MP.spawnConfirmed = false;
        window.MP.connState = 'reconnecting';
        console.warn('[MP] channel status =', status, '— supabase-js will auto-retry');
      }
    });

    recoverSession = async function () {
      await ensureSessionRow(true);
      await loadSessions();
      await loadProfile();
      window.MP.ready = true;
      window.MP.connState = 'online';
    };

    // ---- Local broadcast (12Hz) ----
    let lastSent = 0;
    window.MP.send = function (state) {
      if (!window.MP.ready) return;
      const now = performance.now();
      if (now - lastSent < 80) return;
      lastSent = now;
      channel.send({
        type: 'broadcast',
        event: 'state',
        payload: Object.assign({ id: window.MP.selfId, name: window.MP.name }, state),
      });
    };

    // ---- DB heartbeat ----
    let lastHeartbeat = 0;
    window.MP.heartbeat = async function (x, y) {
      if (!window.MP.ready) return;
      const now = performance.now();
      if (now - lastHeartbeat < 2000) return;
      lastHeartbeat = now;
      try {
        const { error } = await client.from('player_sessions').update({
          x, y, last_seen: new Date().toISOString(),
        }).eq('client_id', window.MP.selfId);
        if (isAuthError(error)) await reauth('heartbeat ' + (error.code || error.message));
      } catch (e) { /* ignore */ }
    };

    // ---- Server-authoritative HP adjustment ----
    window.MP.applyHpDelta = async function (delta) {
      if (!window.MP.ready) return null;
      try {
        const { data, error } = await client.rpc('apply_hp_delta', {
          p_client_id: window.MP.selfId, p_delta: delta,
        });
        if (error) {
          if (isAuthError(error)) await reauth('apply_hp_delta ' + (error.code || error.message));
          return null;
        }
        if (data && data.length > 0) {
          window.MP.serverHP = { hp: data[0].hp, max_hp: data[0].max_hp };
          window.MP.lastReconcileAt = Date.now();
          window.MP.lastReconcileSource = 'rpc';
          return window.MP.serverHP;
        }
      } catch (e) { /* ignore */ }
      return null;
    };

    // ---- Server-authoritative damage between players ----
    // Returns { target_hp, target_max_hp, damage, killed } on success, null on failure.
    window.MP.applyDamage = async function (targetClientId, weaponId) {
      if (!window.MP.ready || !targetClientId) return null;
      try {
        const { data: sess } = await client.auth.getSession();
        const token = sess && sess.session && sess.session.access_token;
        if (!token) { await reauth('apply_damage missing token'); return null; }
        // Call the trusted server proxy — apply_damage RPC is no longer
        // directly executable by signed-in clients.
        const res = await fetch('/api/public/apply-damage', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token,
          },
          body: JSON.stringify({
            shooter_client_id: window.MP.selfId,
            target_client_id: targetClientId,
            weapon_id: weaponId || null,
          }),
        });
        if (res.status === 401) { await reauth('apply_damage 401'); return null; }
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          const msg = ((payload && payload.error) || '').toLowerCase();
          if (!msg.includes('range') && !msg.includes('self') && !msg.includes('target not found')) {
            console.warn('[MP] apply_damage failed', payload);
          }
          return null;
        }
        const result = (payload && payload.result) || null;
        if (result) {
          const remote = window.MP_REMOTE.get(targetClientId);
          if (remote) { remote.hp = result.target_hp; remote.maxHp = result.target_max_hp; }
          if (result.killed) await loadProfile();
        }
        return result;
      } catch (e) { return null; }
    };

    // Drop our session row on unload
    window.addEventListener('beforeunload', () => {
      try {
        client.from('player_sessions').delete().eq('client_id', window.MP.selfId);
      } catch (e) {}
    });

    // ---- Persistent player profile ----
    async function loadProfile() {
      try {
        const { data, error } = await client.rpc('load_or_create_profile', {
          p_client_id: window.MP.selfId, p_name: window.MP.name,
        });
        if (error) {
          console.warn('[MP] profile load failed', error);
          if (isAuthError(error)) {
            const ok = await reauth('load_or_create_profile ' + (error.code || error.message));
            if (ok) return loadProfile();
          }
          return;
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          window.MP.profile = row;
          window.MP.profileLoaded = true;
          if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(row, 'load');
        }
      } catch (e) { console.warn('[MP] profile load exception', e); }
    }

    let saveTimer = null, pendingPatch = null;
    window.MP.saveProfile = function (patch) {
      if (!patch || typeof patch !== 'object') return;
      pendingPatch = Object.assign(pendingPatch || {}, patch);
      if (window.MP.profile) Object.assign(window.MP.profile, patch);
      if (saveTimer) return;
      saveTimer = setTimeout(async () => {
        const body = pendingPatch; pendingPatch = null; saveTimer = null;
        try {
          const { error } = await client.from('player_profiles').update(body).eq('client_id', window.MP.selfId);
          if (isAuthError(error)) await reauth('saveProfile ' + (error.code || error.message));
        } catch (e) { /* ignore */ }
      }, 1500);
    };

    window.MP.setName = function (newName) {
      if (!newName) return;
      window.MP.name = newName;
      try { localStorage.setItem('hi_player_name', newName); } catch (e) {}
      window.MP.saveProfile({ name: newName });
    };

    // ---- Equipment slots (server-authoritative) ----
    window.MP.equip = async function (slot, itemId) {
      try {
        const { data, error } = await client.rpc('equip_item', {
          p_client_id: window.MP.selfId, p_slot: slot, p_item_id: itemId,
        });
        if (error) {
          console.warn('[MP] equip failed', error);
          if (isAuthError(error)) await reauth('equip ' + (error.code || error.message));
          return null;
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          window.MP.profile = row;
          if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(row, 'equip');
        }
        return row;
      } catch (e) { console.warn('[MP] equip exception', e); return null; }
    };

    // ---- Item pickup (atomic server-side, broadcasts via realtime) ----
    window.MP.pickupItem = async function (itemId, qty) {
      try {
        const { data, error } = await client.rpc('pickup_item', {
          p_client_id: window.MP.selfId, p_item_id: itemId, p_qty: qty || 1,
        });
        if (error) {
          console.warn('[MP] pickup failed', error);
          if (isAuthError(error)) await reauth('pickup ' + (error.code || error.message));
          return null;
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          window.MP.profile = row;
          if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(row, 'pickup');
        }
        try {
          channel.send({
            type: 'broadcast', event: 'pickup',
            payload: { id: window.MP.selfId, name: window.MP.name, item: itemId, qty: qty || 1 },
          });
        } catch (e) {}
        return row;
      } catch (e) { console.warn('[MP] pickup exception', e); return null; }
    };

    channel.on('broadcast', { event: 'pickup' }, (msg) => {
      const p = msg.payload;
      if (!p || p.id === window.MP.selfId) return;
      if (typeof window.onRemotePickup === 'function') window.onRemotePickup(p);
    });

    // Profile changes (self) → reconcile locally
    const profileChannel = client.channel('player_profile_changes');
    profileChannel.on('postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'player_profiles', filter: 'client_id=eq.' + selfId },
      (payload) => {
        if (!payload.new) return;
        window.MP.profile = payload.new;
        if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(payload.new, 'realtime');
      }
    );
    profileChannel.subscribe();

    loadProfile();

    setInterval(() => {
      const cutoff = performance.now() - 5000;
      for (const [id, p] of window.MP_REMOTE) {
        if (p.t && p.t < cutoff) window.MP_REMOTE.delete(id);
      }
    }, 2000);
    // Note: gc_player_sessions is now restricted to service_role; clients no longer call it.
  }
})();
