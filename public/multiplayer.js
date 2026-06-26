// Realtime multiplayer for Homeland Invasion.
// Anonymous: each tab gets a random id + display name. Broadcasts player state
// over the 'world' channel and tracks remote players in window.MP_REMOTE.
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const SB_URL = params.get('sb_url');
  const SB_KEY = params.get('sb_key');

  window.MP_REMOTE = new Map(); // id -> { x, y, facingDir, animPose, frame, flipX, name, t }
  window.MP = {
    ready: false,
    selfId: 'p_' + Math.random().toString(36).slice(2, 10),
    name: 'Soldier-' + Math.floor(Math.random() * 9000 + 1000),
    send: function () {},
    onJoin: null,
  };

  if (!SB_URL || !SB_KEY || !window.supabase) {
    console.warn('[MP] disabled — missing supabase config or SDK');
    return;
  }

  const client = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 20 } },
  });

  const channel = client.channel('world', {
    config: { broadcast: { self: false, ack: false }, presence: { key: window.MP.selfId } },
  });

  channel.on('broadcast', { event: 'state' }, (msg) => {
    const p = msg.payload;
    if (!p || !p.id || p.id === window.MP.selfId) return;
    p.t = performance.now();
    window.MP_REMOTE.set(p.id, p);
  });

  channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
    leftPresences.forEach((pr) => {
      const id = pr.id || pr.presence_ref;
      if (id) window.MP_REMOTE.delete(id);
    });
  });

  channel.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await channel.track({ id: window.MP.selfId, name: window.MP.name });
      window.MP.ready = true;
      console.log('[MP] connected as', window.MP.name);
    }
  });

  let lastSent = 0;
  window.MP.send = function (state) {
    if (!window.MP.ready) return;
    const now = performance.now();
    if (now - lastSent < 80) return; // ~12Hz
    lastSent = now;
    channel.send({
      type: 'broadcast',
      event: 'state',
      payload: Object.assign({ id: window.MP.selfId, name: window.MP.name }, state),
    });
  };

  // Garbage-collect stale remotes
  setInterval(() => {
    const cutoff = performance.now() - 5000;
    for (const [id, p] of window.MP_REMOTE) {
      if (p.t < cutoff) window.MP_REMOTE.delete(id);
    }
  }, 2000);
})();
