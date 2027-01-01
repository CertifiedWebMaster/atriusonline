import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

async function setup({ failSave = false, hp = 60 } = {}) {
  const channels = new Map();
  const writes = [];
  const remote = { client_id: 'other', name: 'Other', x: 120, y: 140, hp: 75, max_hp: 100 };
  const self = { client_id: 'self', name: 'Self', x: 100, y: 100, hp, max_hp: 100 };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'test-only' } } }),
      getUser: async () => ({ data: { user: { id: 'self' } } }),
      refreshSession: async () => ({ data: { user: { id: 'self' } } }),
    },
    channel(name) {
      const handlers = [];
      const channel = {
        on(type, filter, callback) { handlers.push({ type, filter, callback }); return channel; },
        subscribe(callback) { channel.status = callback; },
        track: async () => {}, send: async () => {},
        emit(type, event, value) { for (const h of handlers) if (h.type === type && (!h.filter.event || h.filter.event === event)) h.callback(value); },
      };
      channels.set(name, channel); return channel;
    },
    rpc: async (name) => ({ data: name === 'get_spawn_target' ? [remote] : { client_id: 'self', kills: 2 } }),
    from() {
      let own = false, saving = false;
      const query = {
        select() { return query; }, eq() { own = true; return query; }, limit() { return query; },
        upsert(patch) { writes.push(patch); saving = true; return query; },
        update(patch) { writes.push(patch); saving = true; return query; },
        single: async () => failSave && saving ? { error: { message: 'permission denied' } } : { data: self },
        then(resolve, reject) { return Promise.resolve({ data: own ? [self] : [self, remote] }).then(resolve, reject); },
      }; return query;
    },
  };
  const sandbox = {
    window: { supabase: { createClient: () => client }, addEventListener() {} },
    URLSearchParams, location: { search: '?sb_url=test&sb_key=test' },
    localStorage: { getItem: () => 'Self', setItem() {} },
    performance: { now: () => 10000 },
    console: { log() {}, warn() {}, error() {} },
    document: { getElementById: () => null },
    setTimeout() {}, setInterval() {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ result: { target_hp: 65, target_max_hp: 100, damage: 10 } }) }),
  };
  vm.runInNewContext(readFileSync('public/multiplayer.js', 'utf8'), sandbox);
  // Drain the bootstrap's async identity lookups.
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await channels.get('world').status('SUBSCRIBED');
  return { window: sandbox.window, channels, writes };
}

test('failed session writes never unlock multiplayer', async () => {
  const { window } = await setup({ failSave: true });
  expect(window.MP.spawnConfirmed).toBe(false);
  expect(window.MP.ready).toBe(false);
});

test('joining preserves server HP and seeds other players with real coordinates', async () => {
  const { window, writes } = await setup({ hp: 60 });
  expect(window.MP.serverHP.hp).toBe(60);
  expect(writes[0].hp).toBeUndefined();
  expect(window.MP_REMOTE.get('other').x).toBe(120);
  expect(window.MP_REMOTE.get('other').hp).toBe(75);
});

test('movement packets cannot undo server-confirmed damage', async () => {
  const { window, channels } = await setup();
  channels.get('world').emit('broadcast', 'state', { payload: { id: 'other', x: 150, y: 160, hp: 100 } });
  expect(window.MP_REMOTE.get('other').x).toBe(150);
  expect(window.MP_REMOTE.get('other').hp).toBe(75);
  await window.MP.applyDamage('other', 'ak47');
  expect(window.MP_REMOTE.get('other').hp).toBe(65);
});

test('invalid remote positions never enter the render map', async () => {
  const { window, channels } = await setup();
  channels.get('world').emit('broadcast', 'state', { payload: { id: 'bad', x: null, y: 100 } });
  expect(window.MP_REMOTE.has('bad')).toBe(false);
  channels.get('player_sessions_changes').emit('postgres_changes', '*', { new: { client_id: 'bad', hp: 100 } });
  expect(window.MP_REMOTE.has('bad')).toBe(false);
});

test('reauthentication retains identity and restores playing state', async () => {
  const { window } = await setup();
  expect(await window.MP.reauth('expired token')).toBe(true);
  expect(window.MP.selfId).toBe('self');
  expect(window.MP.ready).toBe(true);
  expect(window.MP.spawnConfirmed).toBe(true);
  expect(window.MP.serverHP.hp).toBe(60);
});

function gameScene(mp, remotes = new Map()) {
  let config;
  const window = { MP: mp, MP_REMOTE: remotes, innerWidth: 1280, innerHeight: 1800, addEventListener() {} };
  vm.runInNewContext(readFileSync('public/game.js', 'utf8'), {
    window, Phaser: { AUTO: 0, Scene: class {}, Game: class { constructor(c) { config = c; } } },
  });
  const Scene = config.scene[2];
  const scene = new Scene();
  scene.player = { x: 100, y: 100, setPosition(x, y) { this.x = x; this.y = y; } };
  scene.cameras = { main: { centerOn() {} } };
  return scene;
}

test('routine profile saves cannot overwrite server PvP rewards or kill counts', () => {
  let patch;
  const scene = gameScene({ spawnConfirmed: false, send() {}, saveProfile(p) { patch = p; } });
  scene._profileApplied = true;
  scene._profileSaveT = 179;
  scene.playerKills = 3; scene.playerDeaths = 2; scene.playerMoney = 100;
  scene.syncMultiplayer();
  expect(patch.kills).toBeUndefined();
  expect(patch.deaths).toBeUndefined();
  expect(patch.money).toBeUndefined();
});

test('joining next to a player leaves muzzle clearance for PvP', () => {
  const scene = gameScene({ spawnConfirmed: true, spawnSeq: 1, spawnTarget: { x: 100, y: 100 }, send() {} });
  scene.syncMultiplayer();
  expect(scene.player.x).toBe(148);
});


test('remote soldiers use the same visible world depth as the local soldier', () => {
  const scene = gameScene({ send() {} }, new Map([['other', { x: 4032, y: 4576, hp: 75, maxHp: 100, name: 'Other' }]]));
  const container = { x: 4032, y: 4576, setDepth(depth) { this.depth = depth; } };
  scene.remoteMap = new Map([['other', { container, body: {}, head: {}, helmet: {}, hpFill: {}, label: { text: 'Other' } }]]);
  scene.syncMultiplayer();
  expect(container.depth).toBe(2298);
});
