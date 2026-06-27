// Realtime multiplayer for Homeland Invasion.
// - Broadcasts transient state (pos/pose/frame) over the 'world' channel ~12Hz.
// - Persists each player in the `player_sessions` table so spawn target and HP
//   are server-authoritative across all clients.
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const SB_URL = params.get('sb_url');
  const SB_KEY = params.get('sb_key');

  // Stable per-browser client id so player_profiles persists across reloads.
  let storedId = null, storedName = null;
  try {
    storedId = localStorage.getItem('hi_client_id');
    storedName = localStorage.getItem('hi_player_name');
  } catch (e) {}
  if (!storedId) {
    storedId = 'p_' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    try { localStorage.setItem('hi_client_id', storedId); } catch (e) {}
  }
  if (!storedName) {
    storedName = 'Soldier-' + Math.floor(Math.random() * 9000 + 1000);
    try { localStorage.setItem('hi_player_name', storedName); } catch (e) {}
  }

  window.MP_REMOTE = new Map();
  window.MP = {
    ready: false,
    spawnConfirmed: false,         // true after server assigns spawn (initial or resync)
    spawnSeq: 0,                   // bumped each (re)spawn so the game can detect it
    selfId: storedId,
    name: storedName,
    spawnTarget: null,             // { x, y, name } from server, set before ready=true
    serverHP: null,                // { hp, max_hp } authoritative
    profile: null,                 // persisted player_profiles row (loaded on connect)
    profileLoaded: false,
    lastReconcileAt: null,         // wall-clock ms of last self-HP reconcile from server
    lastReconcileSource: null,     // 'rpc' | 'realtime' | 'resync'
    connState: 'offline',          // 'offline' | 'connecting' | 'online' | 'reconnecting'
    send: function () {},
    applyHpDelta: async function () {},
    saveProfile: function () {},
  };


  if (!SB_URL || !SB_KEY || !window.supabase) {
    console.warn('[MP] disabled — missing supabase config or SDK');
    return;
  }

  const client = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 20 } },
  });

  // ---- Transient broadcast channel ----
  const channel = client.channel('world', {
    config: { broadcast: { self: false, ack: false }, presence: { key: window.MP.selfId } },
  });

  channel.on('broadcast', { event: 'state' }, (msg) => {
    const p = msg.payload;
    if (!p || !p.id || p.id === window.MP.selfId) return;
    p.t = performance.now();
    const prev = window.MP_REMOTE.get(p.id);
    // Keep last known server HP if broadcast hp missing
    if (prev && p.hp == null) p.hp = prev.hp;
    if (prev && p.maxHp == null) p.maxHp = prev.maxHp;
    window.MP_REMOTE.set(p.id, p);
  });

  channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
    leftPresences.forEach((pr) => {
      const id = pr.id || pr.presence_ref;
      if (id) window.MP_REMOTE.delete(id);
    });
  });

  // ---- Server-authoritative session row + HP reconciliation ----
  // isReconnect: when true, we re-pull spawn target from server and force a fresh HP read.
  async function ensureSessionRow(isReconnect) {
    window.MP.spawnConfirmed = false;
    // Pick spawn target from server FIRST so it reflects most recent login across all clients.
    try {
      const { data: spawn } = await client.rpc('get_spawn_target', { p_client_id: window.MP.selfId });
      if (spawn && spawn.length > 0) {
        const s = spawn[0];
        window.MP.spawnTarget = { x: s.x, y: s.y, name: s.name };
      } else {
        window.MP.spawnTarget = null;
      }
    } catch (e) { console.warn('[MP] spawn target lookup failed', e); }

    if (isReconnect) {
      // On reconnect: keep our row, just refresh last_seen so we stay alive, then re-read
      // authoritative HP from the server (no client-side HP carries over).
      try {
        await client.from('player_sessions').update({
          last_seen: new Date().toISOString(),
        }).eq('client_id', window.MP.selfId);
        const { data: rows } = await client.from('player_sessions')
          .select('hp, max_hp').eq('client_id', window.MP.selfId).limit(1);
        if (rows && rows.length > 0) {
          window.MP.serverHP = { hp: rows[0].hp, max_hp: rows[0].max_hp };
        } else {
          // Row was GC'd while we were gone — re-insert fresh.
          await client.from('player_sessions').upsert({
            client_id: window.MP.selfId, name: window.MP.name,
            x: window.MP.spawnTarget ? window.MP.spawnTarget.x : 0,
            y: window.MP.spawnTarget ? window.MP.spawnTarget.y : 0,
            hp: 100, max_hp: 100, last_seen: new Date().toISOString(),
          }, { onConflict: 'client_id' });
          window.MP.serverHP = { hp: 100, max_hp: 100 };
        }
      } catch (e) { console.warn('[MP] resync read failed', e); }
    } else {
      // Initial join — upsert with full HP.
      await client.from('player_sessions').upsert({
        client_id: window.MP.selfId, name: window.MP.name,
        x: window.MP.spawnTarget ? window.MP.spawnTarget.x : 0,
        y: window.MP.spawnTarget ? window.MP.spawnTarget.y : 0,
        hp: 100, max_hp: 100, last_seen: new Date().toISOString(),
      }, { onConflict: 'client_id' });
      window.MP.serverHP = { hp: 100, max_hp: 100 };
    }

    window.MP.lastReconcileAt = Date.now();
    window.MP.lastReconcileSource = isReconnect ? 'resync' : 'rpc';
    window.MP.spawnConfirmed = true;
    window.MP.spawnSeq++;
  }

  // Reconcile HP for any session row that changes (self + remotes).
  const sessionsChannel = client.channel('player_sessions_changes');
  sessionsChannel.on('postgres_changes',
    { event: '*', schema: 'public', table: 'player_sessions' },
    (payload) => {
      const row = payload.new || payload.old;
      if (!row) return;
      if (payload.eventType === 'DELETE') {
        window.MP_REMOTE.delete(row.client_id);
        return;
      }
      if (row.client_id === window.MP.selfId) {
        window.MP.serverHP = { hp: row.hp, max_hp: row.max_hp };
        window.MP.lastReconcileAt = Date.now();
        window.MP.lastReconcileSource = 'realtime';
        return;
      }
      const prev = window.MP_REMOTE.get(row.client_id) || {};
      prev.hp = row.hp;
      prev.maxHp = row.max_hp;
      prev.name = prev.name || row.name;
      window.MP_REMOTE.set(row.client_id, prev);
    }
  );
  sessionsChannel.subscribe();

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
        window.MP.ready = true;
        window.MP.connState = 'online';
        console.log('[MP]', reconnect ? 'reconnected' : 'connected',
          'as', window.MP.name, 'spawnTarget=', window.MP.spawnTarget);
      } catch (e) { console.warn('[MP] subscribe handler failed', e); }
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      window.MP.ready = false;
      window.MP.spawnConfirmed = false;
      window.MP.connState = 'reconnecting';
      console.warn('[MP] channel status =', status, '— supabase-js will auto-retry');
    }
  });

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

  // ---- DB heartbeat (every ~2s): position + last_seen so spawn target stays fresh ----
  let lastHeartbeat = 0;
  window.MP.heartbeat = async function (x, y) {
    if (!window.MP.ready) return;
    const now = performance.now();
    if (now - lastHeartbeat < 2000) return;
    lastHeartbeat = now;
    try {
      await client.from('player_sessions').update({
        x, y, last_seen: new Date().toISOString(),
      }).eq('client_id', window.MP.selfId);
    } catch (e) { /* ignore */ }
  };

  // ---- Server-authoritative HP adjustment ----
  window.MP.applyHpDelta = async function (delta) {
    if (!window.MP.ready) return null;
    try {
      const { data, error } = await client.rpc('apply_hp_delta', {
        p_client_id: window.MP.selfId, p_delta: delta,
      });
      if (error) return null;
      if (data && data.length > 0) {
        window.MP.serverHP = { hp: data[0].hp, max_hp: data[0].max_hp };
        window.MP.lastReconcileAt = Date.now();
        window.MP.lastReconcileSource = 'rpc';
        return window.MP.serverHP;
      }
    } catch (e) { /* ignore */ }
    return null;
  };

  // Drop our session row on unload
  window.addEventListener('beforeunload', () => {
    try {
      navigator.sendBeacon && navigator.sendBeacon(
        SB_URL + '/rest/v1/player_sessions?client_id=eq.' + encodeURIComponent(window.MP.selfId),
        new Blob([''], { type: 'application/json' })
      );
      client.from('player_sessions').delete().eq('client_id', window.MP.selfId);
    } catch (e) {}
  });

  // ---- Persistent player profile (HP/armor/level/money/kills/deaths/job/bounty/inventory) ----
  async function loadProfile() {
    try {
      const { data, error } = await client.rpc('load_or_create_profile', {
        p_client_id: window.MP.selfId, p_name: window.MP.name,
      });
      if (error) { console.warn('[MP] profile load failed', error); return; }
      // RPC returning a composite returns either an object or a 1-row array depending on PostgREST.
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        window.MP.profile = row;
        window.MP.profileLoaded = true;
      }
    } catch (e) { console.warn('[MP] profile load exception', e); }
  }

  // Debounced save of profile fields back to the DB.
  let saveTimer = null, pendingPatch = null;
  window.MP.saveProfile = function (patch) {
    if (!patch || typeof patch !== 'object') return;
    pendingPatch = Object.assign(pendingPatch || {}, patch);
    if (window.MP.profile) Object.assign(window.MP.profile, patch);
    if (saveTimer) return;
    saveTimer = setTimeout(async () => {
      const body = pendingPatch; pendingPatch = null; saveTimer = null;
      try {
        await client.from('player_profiles').update(body).eq('client_id', window.MP.selfId);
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
  // slot: 'armor' | 'weapon' | 'accessory'; itemId: catalog key or null to unequip
  window.MP.equip = async function (slot, itemId) {
    try {
      const { data, error } = await client.rpc('equip_item', {
        p_client_id: window.MP.selfId, p_slot: slot, p_item_id: itemId,
      });
      if (error) { console.warn('[MP] equip failed', error); return null; }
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
      if (error) { console.warn('[MP] pickup failed', error); return null; }
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        window.MP.profile = row;
        if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(row, 'pickup');
      }
      // Also broadcast a transient pickup event so other clients can show a toast
      try {
        channel.send({
          type: 'broadcast', event: 'pickup',
          payload: { id: window.MP.selfId, name: window.MP.name, item: itemId, qty: qty || 1 },
        });
      } catch (e) {}
      return row;
    } catch (e) { console.warn('[MP] pickup exception', e); return null; }
  };

  // Listen for remote pickups (for toast notifications)
  channel.on('broadcast', { event: 'pickup' }, (msg) => {
    const p = msg.payload;
    if (!p || p.id === window.MP.selfId) return;
    if (typeof window.onRemotePickup === 'function') window.onRemotePickup(p);
  });

  // Profile changes from other tabs / server actions → reconcile locally
  const profileChannel = client.channel('player_profile_changes');
  profileChannel.on('postgres_changes',
    { event: 'UPDATE', schema: 'public', table: 'player_profiles', filter: 'client_id=eq.' + storedId },
    (payload) => {
      if (!payload.new) return;
      window.MP.profile = payload.new;
      if (typeof window.onProfileUpdated === 'function') window.onProfileUpdated(payload.new, 'realtime');
    }
  );
  profileChannel.subscribe();

  // Kick off profile load (independent of channel subscribe).
  loadProfile();

  // GC stale remotes (broadcast-only)
  setInterval(() => {
    const cutoff = performance.now() - 5000;
    for (const [id, p] of window.MP_REMOTE) {
      if (p.t && p.t < cutoff) window.MP_REMOTE.delete(id);
    }
  }, 2000);


  // Periodic server-side stale row GC
  setInterval(() => { client.rpc('gc_player_sessions').then(() => {}, () => {}); }, 60000);
})();
