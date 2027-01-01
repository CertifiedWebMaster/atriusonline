// Homeland Invasion - Phaser 3 Game Engine
(function() {
'use strict';

const TILE_SIZE = 16;
const ZOOM = 2;
const MAP_WIDTH_TILES = 1920;
const MAP_HEIGHT_TILES = 640;
const NPC_FIRSTGID = 4097;

// Player start from config (tiles * TILE_SIZE)
const PLAYER_START_X = 126 * TILE_SIZE * ZOOM;
const PLAYER_START_Y = 143 * TILE_SIZE * ZOOM;

let npcGidMap = {};

class BootScene extends Phaser.Scene {
  constructor() { super('Boot'); }

  preload() {
    const W = this.scale.width, H = this.scale.height;
    this.add.rectangle(W/2, H/2, W, H, 0x050510);
    this.add.text(W/2, H/2 - 60, 'HOMELAND INVASION', {
      fontSize: '28px', color: '#4488cc', fontFamily: 'Courier New',
      stroke: '#000', strokeThickness: 3
    }).setOrigin(0.5);
    this.add.text(W/2, H/2 - 30, 'Atrius City', {
      fontSize: '16px', color: '#aaccff', fontFamily: 'Courier New'
    }).setOrigin(0.5);
    this.add.rectangle(W/2, H/2 + 10, 302, 18, 0x112244).setOrigin(0.5);
    const bar = this.add.rectangle(W/2 - 150, H/2 + 10, 0, 14, 0x4488cc).setOrigin(0, 0.5);
    const loadTxt = this.add.text(W/2, H/2 + 32, 'Loading map...', {
      fontSize: '12px', color: '#aaccff', fontFamily: 'Courier New'
    }).setOrigin(0.5);

    this.load.on('progress', (val) => {
      bar.width = 300 * val;
      loadTxt.setText('Loading... ' + Math.floor(val * 100) + '%');
    });
    this.load.on('complete', () => loadTxt.setText('Entering Atrius City...'));

    // Load NPC GID map
    this.load.json('npc_gids', 'npc_gids.json');

    // Load tileset image
    this.load.image('homeland_tiles', 'tiles/homeland_tiles.png');

    // Load map
    this.load.tilemapTiledJSON('main_map', '/__l5e/assets-v1/d639ffdc-525f-48c1-862a-d3b9da089ded/main.json');
  }

  create() {
    npcGidMap = this.cache.json.get('npc_gids');
    // Collect all unique NPC files from gid map
    const npcFiles = new Set();
    Object.values(npcGidMap).forEach(info => npcFiles.add(info.file));
    // Store for next scene
    this.registry.set('npcFiles', Array.from(npcFiles));
    this.scene.start('Preload');
  }
}

class PreloadScene extends Phaser.Scene {
  constructor() { super('Preload'); }

  preload() {
    const W = this.scale.width, H = this.scale.height;
    this.add.rectangle(W/2, H/2, W, H, 0x050510);
    this.add.text(W/2, H/2 - 30, 'Loading Sprites...', {
      fontSize: '18px', color: '#4488cc', fontFamily: 'Courier New'
    }).setOrigin(0.5);
    this.add.rectangle(W/2, H/2 + 10, 302, 18, 0x112244).setOrigin(0.5);
    const bar = this.add.rectangle(W/2 - 150, H/2 + 10, 0, 14, 0x44cc44).setOrigin(0, 0.5);
    const loadTxt = this.add.text(W/2, H/2 + 32, '', {
      fontSize: '11px', color: '#aaccff', fontFamily: 'Courier New'
    }).setOrigin(0.5);

    this.load.on('progress', (val) => {
      bar.width = 300 * val;
      loadTxt.setText('Sprites: ' + Math.floor(val * 100) + '%');
    });

    const npcFiles = this.registry.get('npcFiles') || [];
    npcFiles.forEach(file => {
      const key = 'npc_' + file.replace(/[.\-]/g, '_');
      this.load.image(key, 'npcs/' + file);
    });
  }

  create() {
    this.scene.start('Game');
  }
}

class GameScene extends Phaser.Scene {
  constructor() { super('Game'); }

  create() {
    // Create tilemap
    const map = this.make.tilemap({ key: 'main_map' });
    const tileset = map.addTilesetImage('homeland_tiles', 'homeland_tiles');

    if (!tileset) {
      console.error('Tileset failed to load');
      return;
    }

    // Ground layer
    const groundLayer = map.createLayer('Ground', tileset, 0, 0);
    if (!groundLayer) { console.error('Ground layer failed'); return; }
    groundLayer.setScale(ZOOM);

    // Blocking layer for collision
    const blockingLayer = map.createLayer('Blocking', tileset, 0, 0);
    if (blockingLayer) {
      blockingLayer.setScale(ZOOM);
      blockingLayer.setCollisionByExclusion([-1, 0]);
    }

    // World bounds
    const worldW = MAP_WIDTH_TILES * TILE_SIZE * ZOOM;
    const worldH = MAP_HEIGHT_TILES * TILE_SIZE * ZOOM;
    this.physics.world.setBounds(0, 0, worldW, worldH);

    // Place NPC objects from Objects layer
    this.npcSprites = [];
    const objLayer = map.getObjectLayer('Objects');
    if (objLayer && objLayer.objects) {
      objLayer.objects.forEach(obj => {
        const gidInfo = npcGidMap[String(obj.gid)];
        if (!gidInfo) return;
        const key = 'npc_' + gidInfo.file.replace(/[.\-]/g, '_');
        if (!this.textures.exists(key)) return;

        // Tiled: object y is the BOTTOM of the image
        const wx = obj.x * ZOOM;
        const wy = (obj.y - obj.height) * ZOOM;

        try {
          const sprite = this.add.image(wx, wy, key);
          sprite.setOrigin(0, 0);
          // Objects in Tiled are at native size; scale by ZOOM
          sprite.setScale(ZOOM);
          // Depth based on bottom of object (y-sorting)
          const depth = Math.floor((obj.y) / TILE_SIZE) + 5;
          sprite.setDepth(depth);

          // Mark objects that should draw under player
          if (obj.properties) {
            const drawunder = obj.properties.drawunder;
            if (drawunder === true) sprite.setDepth(1);
          }
          this.npcSprites.push(sprite);
        } catch(e) {}
      });
      console.log(`Placed ${this.npcSprites.length} NPC objects`);
    }

    // Create player sprite
    this.player = this.createPlayer(PLAYER_START_X, PLAYER_START_Y);

    // Collision with blocking layer
    if (blockingLayer && this.player) {
      this.physics.add.collider(this.player, blockingLayer);
    }

    // Camera follows player
    this.cameras.main.setBounds(0, 0, worldW, worldH);
    this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
    this.cameras.main.setZoom(1);

    // Input — arrow keys move, A=reload, D=shoot, S=strafe lock
    this.cursors = this.input.keyboard.createCursorKeys();
    this.keyA = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A);
    this.keyD = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D);
    this.keyS = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S);
    this.keyShift = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT);

    // Strafe lock: hold S to freeze aim direction while moving
    this.strafeLock = false;

    // Web Audio context for sound FX (lazily started on first user input)
    this.audioCtx = null;
    const startAudio = () => this.initAudio();
    this.input.keyboard.on('keydown', startAudio);
    this.input.on('pointerdown', startAudio);

    // Player state
    this.playerHP = 100;
    this.playerMaxHP = 100;
    this.playerArmor = 80;
    this.playerMaxArmor = 100;
    this.playerMoney = 1276985;
    this.playerLevel = 8;
    this.playerXP = 35;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerJob = 'None';
    this.playerBounty = 0;
    this.playerInventory = {};
    this.moveAnimTimer = 0;
    this.moveFrame = 0;
    this.idleAnimTimer = 0;
    this.idleFrame = 0;
    this.animPose = 'idle';
    this._lastAnimKey = '';
    this.lastMinimap = 0;
    this.lastAutoHP = 0;

    // Facing direction (for shooting): 'right','left','up','down'
    this.facingDir = 'right';

    // Gun / ammo system — inventory of weapons (pre-filled), each keeps its own ammo
    this.weapons = [
      { name: 'AK-47', icon: '🔫', image: 'weapons/ak47.png', mode: 'auto',   ammo: 30, maxAmmo: 30, fireRate: 120, damage: 12 },
      { name: 'M4',    icon: '🔫', mode: 'auto',   ammo: 30, maxAmmo: 30, fireRate: 100, damage: 10 },
      { name: 'Glock', icon: '🔫', mode: 'single', ammo: 17, maxAmmo: 17, fireRate: 220, damage: 18 },
    ];
    this.equippedIndex = 0;
    this.gun = this.weapons[this.equippedIndex];
    // Let the DOM inventory UI (press Q) switch weapons
    window.equipWeaponInGame = (i) => this.equipWeapon(i);
    if (window.markEquippedWeapon) window.markEquippedWeapon(this.equippedIndex);
    if (window.applyWeaponIcons) window.applyWeaponIcons(
      this.weapons.map((w) => ({ name: w.name, icon: w.icon, image: w.image || null }))
    );
    this.lastShot = 0;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadDuration = 2000;

    // Bullet pool (physics group)
    this.bullets = this.physics.add.group({
      defaultKey: '__bullet__',
      maxSize: 40,
      runChildUpdate: true
    });

    // Muzzle flash sprite
    this.muzzleFlash = this.add.rectangle(0, 0, 10, 10, 0xffdd44, 0).setDepth(500);

    // Reload text (world-space, follows player)
    this.reloadText = this.add.text(0, 0, '', {
      fontSize: '11px', color: '#ffcc00', fontFamily: 'Courier New',
      stroke: '#000', strokeThickness: 3
    }).setOrigin(0.5).setDepth(500);

    // Strafe-lock indicator (world-space, follows player)
    this.strafeText = this.add.text(0, 0, '', {
      fontSize: '10px', color: '#66ddff', fontFamily: 'Courier New',
      stroke: '#000', strokeThickness: 3
    }).setOrigin(0.5).setDepth(500);

    // Aim arrow showing locked fire direction
    this.aimArrow = this.add.triangle(0, 0, 0, 0, 8, 4, 0, 8, 0x66ddff, 0.9)
      .setDepth(499).setVisible(false);

    // Player name tag
    this.playerLabel = this.add.text(0, 0, '*TheJames', {
      fontSize: '10px', color: '#ff6666',
      fontFamily: 'Courier New',
      stroke: '#000', strokeThickness: 2
    }).setOrigin(0.5, 1).setDepth(200);

    // Player HP bar (above name)
    this.playerHPBg = this.add.rectangle(0, 0, 32, 4, 0x111111).setDepth(199);
    this.playerHPFill = this.add.rectangle(0, 0, 30, 3, 0xff4444).setDepth(200);

    // Slight vignette / atmosphere
    const vignette = this.add.graphics();
    vignette.setScrollFactor(0);
    vignette.setDepth(300);
    vignette.setAlpha(0.12);
    vignette.fillGradientStyle(0x000000, 0x000000, 0x000000, 0x000000, 0.8, 0.8, 0, 0);
    vignette.fillRect(0, 0, this.scale.width, 60);
    vignette.fillGradientStyle(0x000000, 0x000000, 0x000000, 0x000000, 0, 0, 0.8, 0.8);
    vignette.fillRect(0, this.scale.height - 60, this.scale.width, 60);

    // Click to interact
    this.input.on('pointerdown', (ptr) => {
      this.mouseHeld = true;
      this.mousePtr = ptr;
      this.handleClick(ptr);
    });
    this.input.on('pointermove', (ptr) => { this.mousePtr = ptr; });
    this.input.on('pointerup', () => { this.mouseHeld = false; });
    this.input.on('pointerupoutside', () => { this.mouseHeld = false; });

    // Simulated world NPCs
    this.worldNPCs = [];
    this.spawnWorldNPCs();

    // World pickups (collectible items) — picked up via server RPC, broadcasts to all clients
    this.worldPickups = [];
    this.spawnWorldPickups();

    console.log('Game started! Player at', PLAYER_START_X, PLAYER_START_Y);

    // Announce
    if (window.addChat) {
      setTimeout(() => window.addChat('[System] Welcome to Atrius City, *TheJames!', 'system'), 500);
    }
  }

  createPlayer(x, y) {
    const key = 'player_canvas';
    this.playerTex = this.textures.exists(key)
      ? this.textures.get(key)
      : this.textures.createCanvas(key, 28, 28);

    // Slot rectangles [x, y, w, h] on the 28x28 player canvas where each
    // customization layer is drawn (object-fit: contain into the slot).
    this.custSlots = {
      bodies:  [1, 9, 26, 19],
      heads:   [7, 1, 12, 10],
      glasses: [7, 5, 12, 4],
      hats:    [3, 0, 22, 9],
    };

    // Load saved choices and paint the sprite (defaults until any are chosen)
    this.customization = this.loadCustomization();
    this.applyCustomization();

    const player = this.physics.add.sprite(x, y, key);
    player.setCollideWorldBounds(true);
    player.setDepth(100);
    player.setSize(14, 12);
    player.setOffset(7, 16);

    // Expose customization controls to the DOM UI (press C)
    window.setCustomizationInGame = (category, filename) => this.setCustomization(category, filename);
    window.getCustomization = () => Object.assign({}, this.customization);

    // If saved choices reference uploaded items, load them then repaint
    this.preloadSavedCustomItems();
    return player;
  }

  // ---- Character customization ----

  loadCustomization() {
    const def = { bodies: 'Default', heads: 'Default', hats: 'None', glasses: 'None' };
    try {
      const saved = JSON.parse(localStorage.getItem('hi_customization') || '{}');
      return Object.assign(def, saved);
    } catch (e) {
      return def;
    }
  }

  saveCustomization() {
    try { localStorage.setItem('hi_customization', JSON.stringify(this.customization)); } catch (e) {}
  }

  itemKey(category, filename) { return 'item_' + category + '_' + filename; }

  hasCustom(category, val) {
    if (!val || val === 'Default' || val === 'None') return false;
    return this.textures.exists(this.itemKey(category, val));
  }

  applyCustomization() {
    if (!this.playerTex) return;
    const ctx = this.playerTex.context;
    const c = this.customization;
    ctx.clearRect(0, 0, 28, 28);
    ctx.imageSmoothingEnabled = false;

    // Animation offsets — body bobs vertically; legs swap on walk frames
    const pose = this.animPose || 'idle';
    const frame = pose === 'walk' ? (this.moveFrame || 0) : (this.idleFrame || 0);
    // idle: 2-frame breathing (0,1). walk: 4-frame cycle (0..3)
    let bodyDy = 0;
    if (pose === 'idle') bodyDy = (frame % 2 === 0) ? 0 : -1;
    else                 bodyDy = (frame === 1 || frame === 3) ? -1 : 0;

    // Shadow stays put on the ground
    this.drawShadow(ctx);

    ctx.save();
    ctx.translate(0, bodyDy);

    if (this.hasCustom('bodies', c.bodies)) this.drawContain(ctx, 'bodies', c.bodies, this.custSlots.bodies);
    else this.drawDefaultBody(ctx, pose, frame);

    if (this.hasCustom('heads', c.heads)) this.drawContain(ctx, 'heads', c.heads, this.custSlots.heads);
    else this.drawDefaultHead(ctx);

    // Accessories overlay on top of the head
    if (this.hasCustom('glasses', c.glasses)) this.drawContain(ctx, 'glasses', c.glasses, this.custSlots.glasses, false);
    if (this.hasCustom('hats', c.hats)) this.drawContain(ctx, 'hats', c.hats, this.custSlots.hats, true);

    ctx.restore();

    this.playerTex.refresh();
  }

  drawContain(ctx, category, filename, slot, bottomAnchored) {
    const tex = this.textures.get(this.itemKey(category, filename));
    const img = tex && tex.getSourceImage ? tex.getSourceImage() : null;
    if (!img || !img.width) return;
    const [sx, sy, sw, sh] = slot;
    const scale = Math.min(sw / img.width, sh / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    const dx = sx + (sw - w) / 2;
    const dy = bottomAnchored ? (sy + sh - h) : (sy + (sh - h) / 2);
    ctx.drawImage(img, dx, dy, w, h);
  }

  drawShadow(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(13, 26, 7, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  drawDefaultBody(ctx, pose, frame) {
    // Military soldier — olive drab fatigues, vest, helmet-style head later
    const legUp   = pose === 'walk' ? ((frame === 1) ? -1 : (frame === 3) ?  0 : 0) : 0;
    const legUp2  = pose === 'walk' ? ((frame === 3) ? -1 : (frame === 1) ?  0 : 0) : 0;

    // Legs (camo pants)
    ctx.fillStyle = '#3d4a2a'; ctx.fillRect(6, 18 + legUp,  5, 8 - legUp);
    ctx.fillStyle = '#3d4a2a'; ctx.fillRect(13, 18 + legUp2, 5, 8 - legUp2);
    // Boots
    ctx.fillStyle = '#1a1208'; ctx.fillRect(5, 25 + legUp,  7, 3);
    ctx.fillStyle = '#1a1208'; ctx.fillRect(12, 25 + legUp2, 7, 3);
    // Torso / tactical vest
    ctx.fillStyle = '#4a5a32'; ctx.fillRect(4, 10, 18, 10);                            // fatigues
    ctx.fillStyle = '#2f3a1f'; ctx.fillRect(5, 11, 16, 7);                             // vest
    ctx.fillStyle = '#1f2614'; ctx.fillRect(7, 13, 3, 2); ctx.fillRect(16, 13, 3, 2); // vest pouches
    ctx.fillStyle = '#4a5a32'; ctx.fillRect(1, 10, 5, 8); ctx.fillRect(19, 10, 5, 8); // arms
    // Rifle
    ctx.fillStyle = '#2a2a2a'; ctx.fillRect(20, 14, 8, 3);
    ctx.fillStyle = '#1a1a1a'; ctx.fillRect(26, 12, 2, 7);
    // Neck
    ctx.fillStyle = '#b07a52'; ctx.fillRect(10, 7, 6, 5);
  }

  drawDefaultHead(ctx) {
    // Face
    ctx.fillStyle = '#b07a52'; ctx.fillRect(7, 2, 12, 9);
    // Combat helmet (covers top of head)
    ctx.fillStyle = '#3d4a2a'; ctx.fillRect(6, 0, 14, 5);
    ctx.fillStyle = '#2f3a1f'; ctx.fillRect(6, 4, 14, 2);                             // helmet rim
    ctx.fillStyle = '#1f2614'; ctx.fillRect(16, 2, 2, 2);                             // helmet strap/cam
    // Eyes
    ctx.fillStyle = '#111111'; ctx.fillRect(9, 7, 2, 2); ctx.fillRect(15, 7, 2, 2);
    // Ears
    ctx.fillStyle = '#b07a52'; ctx.fillRect(6, 6, 1, 3); ctx.fillRect(19, 6, 1, 3);
  }

  ensureItemsLoaded(items, cb) {
    const toLoad = items.filter(it =>
      it.filename && it.filename !== 'Default' && it.filename !== 'None' &&
      !this.textures.exists(this.itemKey(it.category, it.filename))
    );
    if (toLoad.length === 0) { if (cb) cb(); return; }
    toLoad.forEach(it => {
      this.load.image(this.itemKey(it.category, it.filename),
        'items/' + it.category + '/' + encodeURIComponent(it.filename));
    });
    this.load.once(Phaser.Loader.Events.COMPLETE, () => { if (cb) cb(); });
    this.load.start();
  }

  preloadSavedCustomItems() {
    const c = this.customization;
    this.ensureItemsLoaded([
      { category: 'bodies', filename: c.bodies },
      { category: 'heads', filename: c.heads },
      { category: 'hats', filename: c.hats },
      { category: 'glasses', filename: c.glasses },
    ], () => this.applyCustomization());
  }

  setCustomization(category, filename) {
    if (!this.custSlots[category]) return;
    this.customization[category] = filename;
    this.saveCustomization();
    this.ensureItemsLoaded([{ category, filename }], () => this.applyCustomization());
  }

  spawnWorldNPCs() {
    // Spawn some wandering NPCs near the player
    const npcData = [
      { name: 'BlueMelon', x: PLAYER_START_X + 120, y: PLAYER_START_Y + 60, color: 0xff88ff },
      { name: 'DarkPro', x: PLAYER_START_X - 80, y: PLAYER_START_Y - 40, color: 0x88aaff },
      { name: 'Alfonso', x: PLAYER_START_X + 200, y: PLAYER_START_Y - 80, color: 0xdddddd },
      { name: 'GodlyDanny', x: PLAYER_START_X - 150, y: PLAYER_START_Y + 100, color: 0xffaaaa },
    ];

    npcData.forEach(d => {
      const npc = this.createSimpleNPC(d.x, d.y, d.name, d.color);
      this.worldNPCs.push(npc);
    });
  }

  spawnWorldPickups() {
    // Scatter collectible items around the player spawn. Each pickup, when collected,
    // calls the server-authoritative pickup_item RPC; profile is then broadcast to
    // all relevant clients via the player_profiles realtime subscription.
    const items = [
      { id: 'kevlar_vest',    color: 0x4488ff, label: '🦺' },
      { id: 'tactical_plate', color: 0x44ddaa, label: '🛡️' },
      { id: 'light_vest',     color: 0x88ccff, label: '🧥' },
      { id: 'medkit',         color: 0xff4444, label: '➕' },
      { id: 'scope',          color: 0xffcc44, label: '🔭' },
      { id: 'm4',             color: 0xaaaaaa, label: '🔫' },
      { id: 'glock',          color: 0xcccccc, label: '🔫' },
    ];
    items.forEach((it, i) => {
      const angle = (i / items.length) * Math.PI * 2;
      const r = 180 + (i % 2) * 60;
      const x = PLAYER_START_X + Math.cos(angle) * r;
      const y = PLAYER_START_Y + Math.sin(angle) * r;
      // No glowing halo on the main map — pickups are shown discreetly here
      // and surfaced as colored dots on the minimap instead.
      const halo = this.add.circle(x, y, 1, it.color, 0).setDepth(80).setVisible(false);
      const dot  = this.add.circle(x, y, 4, it.color, 0.9).setDepth(81)
        .setStrokeStyle(1, 0x000000, 0.6);
      const txt  = this.add.text(x, y - 14, it.label, {
        fontSize: '12px', fontFamily: 'Arial', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5).setDepth(82);
      this.worldPickups.push({ id: it.id, color: it.color, x, y, halo, dot, txt, taken: false, cooldownUntil: 0 });
    });
  }

  tryCollectPickups() {
    if (!this.player || !this.worldPickups || !window.MP || !window.MP.ready) return;
    const now = performance.now();
    if (this._lastPickupCheck && now - this._lastPickupCheck < 120) return;
    this._lastPickupCheck = now;
    for (const p of this.worldPickups) {
      if (p.taken || now < p.cooldownUntil) continue;
      const dx = this.player.x - p.x, dy = this.player.y - p.y;
      if (dx * dx + dy * dy < 22 * 22) {
        p.taken = true;
        // Fade visuals; respawn after 30s so the world still has things to grab
        this.tweens.add({ targets: [p.halo, p.dot, p.txt], alpha: 0, duration: 250,
          onComplete: () => { p.halo.setVisible(false); p.dot.setVisible(false); p.txt.setVisible(false); }
        });
        p.cooldownUntil = now + 30000;
        if (window.collectItem) window.collectItem(p.id, 1);
        setTimeout(() => {
          p.taken = false;
          // Halo intentionally stays hidden — no glow on the main map.
          p.dot.setVisible(true); p.txt.setVisible(true);
          p.dot.setAlpha(0.95); p.txt.setAlpha(1);
        }, 30000);
      }
    }
  }

  createSimpleNPC(x, y, name, color) {
    const key = '__npc_' + name + '__';
    if (!this.textures.exists(key)) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      // Shadow
      g.fillStyle(0x000000, 0.25);
      g.fillEllipse(12, 25, 12, 4);
      // Legs
      g.fillStyle(color & 0x555555, 1);
      g.fillRect(6, 17, 5, 8);
      g.fillRect(13, 17, 5, 8);
      // Body
      g.fillStyle(color, 1);
      g.fillRect(4, 9, 16, 10);
      // Head
      g.fillStyle(0xcc9966, 1);
      g.fillRect(7, 1, 10, 10);
      // Hair
      const hairColor = [0x330000, 0x1a0a00, 0x222222, 0x553300][Math.floor(Math.random()*4)];
      g.fillStyle(hairColor, 1);
      g.fillRect(7, 1, 10, 4);
      // Eyes
      g.fillStyle(0x111111, 1);
      g.fillRect(9, 5, 2, 2);
      g.fillRect(15, 5, 2, 2);
      g.generateTexture(key, 24, 28);
      g.destroy();
    }

    const sprite = this.physics.add.sprite(x, y, key);
    sprite.setDepth(100);
    sprite.setSize(12, 10);
    sprite.setOffset(6, 18);
    sprite.setCollideWorldBounds(true);

    const label = this.add.text(x, y - 18, name, {
      fontSize: '9px', color: '#ffffff', fontFamily: 'Courier New',
      stroke: '#000', strokeThickness: 2
    }).setOrigin(0.5, 1).setDepth(200);

    // Wander behavior
    sprite._wanderTimer = Math.random() * 2000;
    sprite._label = label;
    sprite._name = name;
    sprite._chatTimer = Math.random() * 8000 + 4000;

    return sprite;
  }

  handleClick(ptr) {
    // Block firing until the server has assigned a spawn (initial join + reconnect).
    if (window.MP && !window.MP.spawnConfirmed) return;
    // With a gun equipped, clicking the screen shoots toward the clicked point
    if (!this.gun || !this.player) return;
    const dx = ptr.worldX - this.player.x;
    const dy = ptr.worldY - this.player.y;
    if (dx === 0 && dy === 0) return;

    // Face the nearest cardinal direction so the sprite/aim indicator matches
    if (!this.strafeLock) {
      if (Math.abs(dx) > Math.abs(dy)) this.facingDir = dx > 0 ? 'right' : 'left';
      else this.facingDir = dy > 0 ? 'down' : 'up';
    }

    this.fireBullet(this.time.now, { x: dx, y: dy });
  }

  fireBullet(time, aimDir) {
    if (this.isReloading) return;
    if (this.gun.ammo <= 0) {
      // Auto-trigger reload when empty
      this.startReload();
      return;
    }
    if (time - this.lastShot < this.gun.fireRate) return;
    this.lastShot = time;
    this.gun.ammo--;

    // Direction vector: explicit aim (mouse/touch click) or current facing
    let dx, dy, ox, oy, angleDeg;
    if (aimDir) {
      const len = Math.hypot(aimDir.x, aimDir.y) || 1;
      dx = aimDir.x / len;
      dy = aimDir.y / len;
      angleDeg = Phaser.Math.RadToDeg(Math.atan2(dy, dx));
      ox = dx * 18;
      oy = dy * 18 + 2;
    } else {
      const dirs = { right:[1,0], left:[-1,0], up:[0,-1], down:[0,1] };
      [dx, dy] = dirs[this.facingDir] || [1, 0];
      const offsets = { right:[18,2], left:[-18,2], up:[0,-18], down:[0,18] };
      [ox, oy] = offsets[this.facingDir] || [18, 0];
      angleDeg = this.facingDir === 'right' ? 0 : this.facingDir === 'left' ? 180 :
                 this.facingDir === 'up' ? -90 : 90;
    }
    const bx = this.player.x + ox;
    const by = this.player.y + oy;

    // Create bullet graphic if needed
    if (!this.textures.exists('__bullet__')) {
      const g = this.make.graphics({ x:0, y:0, add:false });
      g.fillStyle(0xffee88, 1);
      g.fillRect(0, 0, 6, 3);
      g.generateTexture('__bullet__', 6, 3);
      g.destroy();
    }

    // Get bullet from pool
    const bullet = this.bullets.get(bx, by, '__bullet__');
    if (!bullet) return;
    bullet.setActive(true).setVisible(true).setDepth(400);
    bullet.setAngle(angleDeg);

    const speed = 550;
    bullet.body.reset(bx, by);
    bullet.setVelocity(dx * speed, dy * speed);
    bullet._distLeft = 380; // max travel distance in pixels

    // Gunshot sound
    this.playGunshot();

    // Bullet tracer trail
    this.spawnTracer(bx, by, dx, dy);

    // Ejected shell casing
    this.spawnShell(this.player.x, this.player.y + 2);

    // Enhanced muzzle flash (bright rectangle + glow burst)
    this.muzzleFlash.setPosition(bx + dx * 8, by + dy * 8);
    this.muzzleFlash.setFillStyle(0xffffaa);
    this.muzzleFlash.setAlpha(1);
    this.muzzleFlash.setSize(16 + Math.random() * 10, 12 + Math.random() * 8);
    this.tweens.add({ targets: this.muzzleFlash, alpha: 0, duration: 90 });
    const glow = this.add.circle(bx + dx * 8, by + dy * 8, 9, 0xffdd66, 0.7).setDepth(499);
    this.tweens.add({ targets: glow, scale: 2.2, alpha: 0, duration: 110, onComplete: () => glow.destroy() });

    // Camera shake
    this.cameras.main.shake(40, 0.003);

    // Hit-scan: find the NEAREST in-line target (NPC OR remote player). Bullets do not penetrate.
    let target = null;
    let targetKind = null; // 'npc' | 'remote'
    let nearestHitDist = Infinity;
    this.worldNPCs.forEach(npc => {
      const vx = npc.x - bx, vy = npc.y - by;
      const dist = Math.hypot(vx, vy);
      if (dist < 1 || dist > 350 || dist >= nearestHitDist) return;
      const along = vx * dx + vy * dy;
      const perp = Math.abs(vx * dy - vy * dx);
      if (along > 0 && perp < 20) {
        nearestHitDist = dist; target = npc; targetKind = 'npc';
      }
    });
    if (window.MP_REMOTE) {
      for (const [cid, rp] of window.MP_REMOTE.entries()) {
        if (!rp || !Number.isFinite(rp.x) || !Number.isFinite(rp.y)) continue;
        const vx = rp.x - bx, vy = rp.y - by;
        const dist = Math.hypot(vx, vy);
        if (dist < 1 || dist > 350 || dist >= nearestHitDist) continue;
        const along = vx * dx + vy * dy;
        const perp = Math.abs(vx * dy - vy * dx);
        if (along > 0 && perp < 22) {
          nearestHitDist = dist;
          target = { x: rp.x, y: rp.y, _clientId: cid, _name: rp.name || 'Player' };
          targetKind = 'remote';
        }
      }
    }

    if (target) {
      bullet._distLeft = Math.min(bullet._distLeft, nearestHitDist);

      if (targetKind === 'npc') {
        const npc = target;
        const dmg = this.gun.damage + Math.floor(Math.random() * 8);
        if (!npc._hp) npc._hp = 60 + Math.floor(Math.random()*40);
        npc._hp -= dmg;
        this.showDamage(npc.x, npc.y - 10, '-' + dmg, '#ff4444');
        if (npc._hp <= 0) {
          if (window.addKillFeed) window.addKillFeed('*TheJames killed ' + npc._name);
          if (window.addChat) window.addChat('[World] ' + npc._name + ': ugh...', 'kill');
          const reward = Math.floor(Math.random() * 200 + 100);
          this.playerMoney += reward;
          this.playerKills = (this.playerKills || 0) + 1;
          if (window.MP && window.MP.saveProfile) {
            window.MP.saveProfile({ money: this.playerMoney, kills: this.playerKills });
          }
          if (window.addChat) window.addChat(`[System] +$${reward} kill reward`, 'system');
          npc._hp = 60 + Math.floor(Math.random()*40);
          npc.setPosition(
            this.player.x + (Math.random()-0.5) * 600,
            this.player.y + (Math.random()-0.5) * 400
          );
        }
      } else if (targetKind === 'remote' && window.MP && window.MP.applyDamage) {
        // Server-authoritative: do NOT mutate the target HP locally. The server
        // validates range/ownership, returns the resolved HP, kill, and damage.
        const weaponId = (this.gun && this.gun.name)
          ? this.gun.name.toLowerCase().replace(/[^a-z0-9]+/g, '')
          : null;
        const tx = target.x, ty = target.y, tname = target._name, tid = target._clientId;
        window.MP.applyDamage(tid, weaponId).then(res => {
          if (!res) return;
          this.showDamage(tx, ty - 10, '-' + res.damage, '#ff8844');
          if (res.killed) {
            if (window.addKillFeed) window.addKillFeed((window.MP.name || 'Player') + ' killed ' + tname);
            // Rewards and kills are loaded from the server, never incremented twice locally.
          }
        });
      }
    }
  }


  equipWeapon(i) {
    if (i < 0 || i >= this.weapons.length) return;
    this.equippedIndex = i;
    this.gun = this.weapons[i];
    // Cancel any in-progress reload when switching weapons
    this.isReloading = false;
    if (this.reloadText) this.reloadText.setText('');
    this.updateHUD();
    if (window.markEquippedWeapon) window.markEquippedWeapon(i);
    if (window.addChat) {
      const modeLabel = this.gun.mode === 'auto' ? 'Auto' : 'Single';
      window.addChat('[System] Equipped ' + this.gun.name + ' (' + modeLabel + ' fire)', 'system');
    }
  }

  startReload() {
    if (this.isReloading || this.gun.ammo === this.gun.maxAmmo) return;
    this.isReloading = true;
    this.reloadTimer = this.reloadDuration;
    if (window.addChat) window.addChat('[System] Reloading ' + this.gun.name + '...', 'system');
    this.cameras.main.shake(80, 0.002);
  }

  showDamage(x, y, text, color) {
    const t = this.add.text(x, y, text, {
      fontSize: '13px', color: color || '#ff4444',
      fontFamily: 'Courier New', fontStyle: 'bold',
      stroke: '#000', strokeThickness: 3
    }).setOrigin(0.5).setDepth(600);
    this.tweens.add({
      targets: t, y: y - 40, alpha: 0, duration: 900,
      ease: 'Power2', onComplete: () => t.destroy()
    });
  }

  // --- AUDIO ---
  initAudio() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AC();
    } catch (e) { this.audioCtx = null; }
  }

  playGunshot() {
    const ctx = this.audioCtx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // Noise crack
    const len = Math.floor(ctx.sampleRate * 0.12);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.3, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    noise.connect(lp); lp.connect(ng); ng.connect(ctx.destination);
    noise.start(now); noise.stop(now + 0.12);
    // Low thump
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(130, now);
    osc.frequency.exponentialRampToValueAtTime(45, now + 0.1);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.25, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(og); og.connect(ctx.destination);
    osc.start(now); osc.stop(now + 0.1);
  }

  playRicochet() {
    const ctx = this.audioCtx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f = 1700 + Math.random() * 1400;
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.35, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(now); osc.stop(now + 0.2);
  }

  // --- VISUAL FX ---
  spawnRicochet(x, y) {
    const colors = [0xffee88, 0xffaa33, 0xffffff];
    for (let i = 0; i < 6; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 6 + Math.random() * 16;
      const spark = this.add.rectangle(x, y, 3, 1,
        colors[Math.floor(Math.random() * colors.length)]).setDepth(450);
      spark.setAngle(Phaser.Math.RadToDeg(angle));
      this.tweens.add({
        targets: spark,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0,
        duration: 160 + Math.random() * 140,
        ease: 'Power2',
        onComplete: () => spark.destroy()
      });
    }
    const flash = this.add.circle(x, y, 5, 0xffffaa, 0.85).setDepth(449);
    this.tweens.add({
      targets: flash, scale: 1.9, alpha: 0, duration: 150,
      onComplete: () => flash.destroy()
    });
    this.playRicochet();
  }

  spawnShell(x, y) {
    if (!this.textures.exists('__shell__')) {
      const g = this.make.graphics({ x: 0, y: 0, add: false });
      g.fillStyle(0xddaa33, 1);
      g.fillRect(0, 0, 3, 2);
      g.generateTexture('__shell__', 3, 2);
      g.destroy();
    }
    const shell = this.add.image(x, y, '__shell__').setDepth(95);
    const ejectAngle = Math.random() * Math.PI * 2;
    const ex = x + Math.cos(ejectAngle) * (8 + Math.random() * 8);
    const ey = y + 5 + Math.random() * 6;
    this.tweens.add({
      targets: shell, x: ex, y: ey, angle: Math.random() * 360,
      duration: 320, ease: 'Quad.easeOut',
      onComplete: () => {
        this.tweens.add({
          targets: shell, alpha: 0, duration: 700, delay: 500,
          onComplete: () => shell.destroy()
        });
      }
    });
  }

  spawnTracer(bx, by, dx, dy) {
    const len = 200;
    const tracer = this.add.rectangle(
      bx + dx * len / 2, by + dy * len / 2,
      len, 2, 0xffff99, 0.55
    ).setDepth(399);
    tracer.setAngle(Phaser.Math.RadToDeg(Math.atan2(dy, dx)));
    this.tweens.add({
      targets: tracer, alpha: 0, duration: 110,
      onComplete: () => tracer.destroy()
    });
  }

  update(time, delta) {
    if (!this.player || !this.cursors) return;

    // Block all input until server has assigned a spawn (initial join + reconnect).
    const mpBlocked = window.MP && !window.MP.spawnConfirmed;

    // --- STRAFE LOCK: hold S to freeze aim while moving ---
    this.strafeLock = this.keyS.isDown;
    const lock = this.strafeLock;

    // --- MOVEMENT: Arrow keys only ---
    const sprint = this.keyShift.isDown || this.cursors.shift?.isDown;
    const speed = sprint ? 240 : 130;
    let vx = 0, vy = 0;

    let kbMove = false;
    if (this.cursors.left.isDown)       { vx = -speed; kbMove = true; if (!lock) this.facingDir = 'left'; }
    else if (this.cursors.right.isDown) { vx =  speed; kbMove = true; if (!lock) this.facingDir = 'right'; }
    if (this.cursors.up.isDown)         { vy = -speed; kbMove = true; if (!lock && !this.cursors.left.isDown && !this.cursors.right.isDown) this.facingDir = 'up'; }
    else if (this.cursors.down.isDown)  { vy =  speed; kbMove = true; if (!lock && !this.cursors.left.isDown && !this.cursors.right.isDown) this.facingDir = 'down'; }

    // Normalize diagonal (keyboard 8-direction)
    if (kbMove && vx !== 0 && vy !== 0) { vx *= 0.707; vy *= 0.707; }

    // --- MOBILE JOYSTICK: analog movement when keyboard isn't driving ---
    if (!kbMove) {
      const mm = window.mobileMove;
      if (mm && (Math.abs(mm.x) > 0.18 || Math.abs(mm.y) > 0.18)) {
        vx = mm.x * speed;
        vy = mm.y * speed;
        if (!lock) {
          if (Math.abs(mm.x) > Math.abs(mm.y)) this.facingDir = mm.x > 0 ? 'right' : 'left';
          else this.facingDir = mm.y > 0 ? 'down' : 'up';
        }
      }
    }

    if (mpBlocked) { vx = 0; vy = 0; }
    this.player.setVelocity(vx, vy);

    // When strafe-locked, sprite faces the locked aim direction; otherwise follows movement
    if (lock) {
      if (this.facingDir === 'left') this.player.setFlipX(true);
      else if (this.facingDir === 'right') this.player.setFlipX(false);
    } else {
      if (vx < 0) this.player.setFlipX(true);
      else if (vx > 0) this.player.setFlipX(false);
    }

    // Walking / idle animation
    const moving = vx !== 0 || vy !== 0;
    if (moving) {
      this.animPose = 'walk';
      this.moveAnimTimer += delta;
      if (this.moveAnimTimer > 120) {
        this.moveAnimTimer = 0;
        this.moveFrame = (this.moveFrame + 1) % 4;
      }
    } else {
      this.animPose = 'idle';
      this.idleAnimTimer += delta;
      if (this.idleAnimTimer > 500) {
        this.idleAnimTimer = 0;
        this.idleFrame = (this.idleFrame + 1) % 2;
      }
    }
    const animKey = this.animPose + ':' + (this.animPose === 'walk' ? this.moveFrame : this.idleFrame);
    if (animKey !== this._lastAnimKey) {
      this._lastAnimKey = animKey;
      this.applyCustomization();
    }

    // --- SHOOT: D key — auto weapons fire while held, single-fire once per press ---
    if (this.gun.mode === 'single') {
      if (Phaser.Input.Keyboard.JustDown(this.keyD)) this.fireBullet(time);
    } else if (this.keyD.isDown) {
      this.fireBullet(time);
    }

    // --- SHOOT: Mouse held — semi-auto continuous fire at gun's fireRate (hold mode only) ---
    if (this.mouseHeld && (window.fireMode !== 'tap') && this.mousePtr && this.gun && this.player &&
        (!window.MP || window.MP.spawnConfirmed)) {
      const dx = this.mousePtr.worldX - this.player.x;
      const dy = this.mousePtr.worldY - this.player.y;
      if (dx !== 0 || dy !== 0) {
        if (!this.strafeLock) {
          if (Math.abs(dx) > Math.abs(dy)) this.facingDir = dx > 0 ? 'right' : 'left';
          else this.facingDir = dy > 0 ? 'down' : 'up';
        }
        this.fireBullet(time, { x: dx, y: dy });
      }
    }

    // --- RELOAD: A key (just pressed) ---
    if (Phaser.Input.Keyboard.JustDown(this.keyA)) {
      this.startReload();
    }

    // --- RELOAD TIMER ---
    if (this.isReloading) {
      this.reloadTimer -= delta;
      const prog = 1 - (this.reloadTimer / this.reloadDuration);
      this.reloadText.setText('RELOADING ' + Math.floor(prog * 100) + '%');
      this.reloadText.setPosition(this.player.x, this.player.y - 38);
      if (this.reloadTimer <= 0) {
        this.isReloading = false;
        this.gun.ammo = this.gun.maxAmmo;
        this.reloadText.setText('');
        this.showDamage(this.player.x, this.player.y - 45, 'RELOADED!', '#44ff44');
      }
    } else {
      this.reloadText.setText('');
    }

    // --- BULLETS: advance & ricochet when they land ---
    this.bullets.getChildren().forEach(b => {
      if (!b.active) return;
      const spd = Math.sqrt(b.body.velocity.x**2 + b.body.velocity.y**2);
      b._distLeft -= spd * (delta / 1000);
      if (b._distLeft <= 0) {
        this.spawnRicochet(b.x, b.y);
        b.setActive(false).setVisible(false);
        b.body.reset(0, 0);
      }
    });

    // --- STRAFE INDICATOR ---
    if (lock) {
      this.strafeText.setText('\u{1F512} STRAFE');
      this.strafeText.setPosition(this.player.x, this.player.y - 50);
      // Aim arrow pointing in locked direction
      const arrowAng = { right: 0, down: 90, left: 180, up: 270 }[this.facingDir] || 0;
      const off = { right:[20,0], left:[-20,0], up:[0,-22], down:[0,22] }[this.facingDir] || [20,0];
      this.aimArrow.setVisible(true);
      this.aimArrow.setAngle(arrowAng);
      this.aimArrow.setPosition(this.player.x + off[0], this.player.y + off[1]);
      this.aimArrow.setDepth(this.player.depth + 3);
    } else {
      this.strafeText.setText('');
      this.aimArrow.setVisible(false);
    }

    // Player depth (y-sort)
    this.player.setDepth(Math.floor(this.player.y / 2) + 10);

    // Update player UI elements
    const px = this.player.x, py = this.player.y;
    if (this.playerLabel) {
      this.playerLabel.setPosition(px, py - 18);
      this.playerLabel.setDepth(this.player.depth + 2);
    }
    if (this.playerHPBg) {
      this.playerHPBg.setPosition(px, py - 26);
      this.playerHPBg.setDepth(this.player.depth + 1);
    }
    if (this.playerHPFill) {
      const hpPct = this.playerHP / this.playerMaxHP;
      this.playerHPFill.width = 30 * hpPct;
      this.playerHPFill.setPosition(px - 15 + (15 * hpPct), py - 26);
      this.playerHPFill.setDepth(this.player.depth + 2);
    }

    // Update world NPCs wander
    this.worldNPCs.forEach(npc => {
      npc._wanderTimer -= delta;
      if (npc._wanderTimer <= 0) {
        npc._wanderTimer = 1500 + Math.random() * 3000;
        if (Math.random() < 0.4) {
          const angle = Math.random() * Math.PI * 2;
          const spd = 40 + Math.random() * 30;
          npc.setVelocity(Math.cos(angle) * spd, Math.sin(angle) * spd);
          if (Math.cos(angle) < 0) npc.setFlipX(true);
          else npc.setFlipX(false);
        } else {
          npc.setVelocity(0, 0);
        }
      }
      if (npc._label) {
        npc._label.setPosition(npc.x, npc.y - 18);
        npc._label.setDepth(npc.depth + 2);
      }

      // NPC chat
      npc._chatTimer -= delta;
      if (npc._chatTimer <= 0) {
        npc._chatTimer = 6000 + Math.random() * 12000;
        const msgs = ['lol', 'gg', 'nice shot', 'anyone selling?', 'meet at PD', 'I\'m broke', 'lag...', 'let\'s roll'];
        if (Math.random() < 0.25 && window.addChat) {
          window.addChat('[World] ' + npc._name + ': ' + msgs[Math.floor(Math.random()*msgs.length)], 'world');
        }
      }
    });

    // Auto-regen HP (server-authoritative when MP is connected)
    this.lastAutoHP += delta;
    if (this.lastAutoHP > 3000) {
      this.lastAutoHP = 0;
      if (this.playerHP < this.playerMaxHP) {
        if (window.MP && window.MP.ready) {
          window.MP.applyHpDelta(1);
        } else {
          this.playerHP = Math.min(this.playerMaxHP, this.playerHP + 1);
        }
      }
    }

    // Minimap update
    this.lastMinimap += delta;
    if (this.lastMinimap > 300 && window.updateMinimap) {
      this.lastMinimap = 0;
      const worldW = MAP_WIDTH_TILES * TILE_SIZE * ZOOM;
      const worldH = MAP_HEIGHT_TILES * TILE_SIZE * ZOOM;
      const npcDots = (this.worldNPCs || []).map(n => ({ x: n.x, y: n.y }));
      const remoteDots = [];
      if (window.MP_REMOTE) {
        for (const p of window.MP_REMOTE.values()) remoteDots.push({ x: p.x, y: p.y });
      }
      const pickupDots = (this.worldPickups || [])
        .filter(p => !p.taken)
        .map(p => ({ x: p.x, y: p.y, color: p.color }));
      window.updateMinimap(this.player.x, this.player.y, worldW, worldH, npcDots, remoteDots, pickupDots);
    }


    // Update HUD elements
    this.updateHUD();

    // World item pickups (server-authoritative)
    this.tryCollectPickups();

    // Multiplayer sync
    this.syncMultiplayer();

    // Random events
    if (Math.random() < 0.00015) this.doRandomEvent();
  }

  syncMultiplayer() {
    if (!window.MP) return;
    if (!this.remoteMap) this.remoteMap = new Map();

    // Server-authoritative spawn: use spawnTarget returned by get_spawn_target RPC
    // (most recently active player across ALL clients, not just ones we've heard
    // a broadcast from). Falls back to most recent broadcast remote.
    // Server-authoritative spawn: applied every time MP.spawnSeq bumps
    // (initial join AND reconnect). Banner is shown until we apply it.
    if (window.MP.spawnConfirmed && window.MP.spawnSeq !== this._mpSpawnSeq) {
      this._mpSpawnSeq = window.MP.spawnSeq;
      const firstTime = !this._mpSpawnedOnce;
      this._mpSpawnedOnce = true;
      let target = window.MP.spawnTarget;
      if (!target) {
        const remote = window.MP_REMOTE;
        if (remote && remote.size > 0) {
          let newest = null;
          for (const p of remote.values()) {
            if (!newest || (p.t || 0) > (newest.t || 0)) newest = p;
          }
          if (newest) target = { x: newest.x, y: newest.y, name: newest.name };
        }
      }
      const haveTarget = target && Number.isFinite(target.x) && Number.isFinite(target.y)
        && (target.x !== 0 || target.y !== 0);
      if (haveTarget) {
        // Leave room for the muzzle so nearby players can aim at each other.
        this.player.setPosition(target.x + 48, target.y + (Math.random() * 24 - 12));
        this.cameras.main.centerOn(this.player.x, this.player.y);
      }
      if (window.showSpawnBanner) {
        const verb = firstTime ? 'Spawn confirmed' : 'Resynced';
        const sub = haveTarget
          ? 'Server placed you near ' + (target.name || 'a player')
          : 'Server assigned default spawn (no other players online)';
        window.showSpawnBanner('✓ ' + verb, sub, 2200);
      }
      if (window.addChat) {
        window.addChat('[System] ' + (firstTime ? 'Spawned' : 'Resynced')
          + (haveTarget ? ' near ' + (target.name || 'a player') : ' at default location'), 'system');
      }
    }

    // Show "waiting" banner while server hasn't confirmed spawn yet
    if (!window.MP.spawnConfirmed && !this._mpSpawnedOnce && window.showSpawnBanner) {
      const sub = window.MP.connState === 'reconnecting'
        ? 'Reconnecting to server…'
        : 'Waiting for spawn assignment…';
      window.showSpawnBanner('Connecting to server…', sub, 0);
    }

    // Hydrate persistent profile (HP/armor/level/money/kills/deaths/job/bounty) once on load.
    if (window.MP.profileLoaded && !this._profileApplied) {
      this._profileApplied = true;
      const p = window.MP.profile;
      if (p) {
        this.playerHP = p.hp;
        this.playerMaxHP = p.max_hp;
        this.playerArmor = p.armor;
        this.playerMaxArmor = p.max_armor;
        this.playerLevel = p.level;
        this.playerMoney = Number(p.money) || 0;
        this.playerKills = p.kills || 0;
        this.playerDeaths = p.deaths || 0;
        this.playerJob = p.job || 'None';
        this.playerBounty = Number(p.bounty) || 0;
        this.playerInventory = p.inventory || {};
      }
    }

    // Reconcile own HP from server (authoritative)
    if (window.MP.serverHP) {
      this.playerHP = window.MP.serverHP.hp;
      this.playerMaxHP = window.MP.serverHP.max_hp;
    }

    // Persist drifting stats (debounced inside MP.saveProfile)
    if (window.MP.saveProfile && this._profileApplied) {
      this._profileSaveT = (this._profileSaveT || 0) + 1;
      if ((this._profileSaveT % 180) === 0) {
        window.MP.saveProfile({
          hp: this.playerHP, max_hp: this.playerMaxHP,
          armor: this.playerArmor, max_armor: this.playerMaxArmor,
          level: this.playerLevel,
          // PvP kills/deaths are server-owned; do not write stale local values back.
          job: this.playerJob || 'None', bounty: this.playerBounty || 0,
          inventory: this.playerInventory || {},
        });
      }
    }


    // Broadcast local player state
    window.MP.send({
      x: this.player.x,
      y: this.player.y,
      facingDir: this.facingDir,
      flipX: this.player.flipX,
      animPose: this.animPose,
      frame: this.animPose === 'walk' ? this.moveFrame : this.idleFrame,
      hp: this.playerHP,
      maxHp: this.playerMaxHP,
    });
    if (window.MP.heartbeat) window.MP.heartbeat(this.player.x, this.player.y);

    // Update MP debug panel (~5Hz)
    this._mpDebugT = (this._mpDebugT || 0) + 1;
    if ((this._mpDebugT % 12) === 0) this.updateMpDebug();

    // Reconcile remote sprites
    const remote = window.MP_REMOTE || new Map();
    for (const [id, p] of remote) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      let entry = this.remoteMap.get(id);
      if (!entry) {
        const body = this.add.rectangle(0, 4, 12, 14, 0x3d4a2a).setStrokeStyle(1, 0x1f2614);
        const head = this.add.circle(0, -8, 5, 0xc7a07a).setStrokeStyle(1, 0x2a2a2a);
        const helmet = this.add.rectangle(0, -11, 11, 4, 0x2f3a1f);
        const hpBg = this.add.rectangle(0, -20, 22, 3, 0x111111);
        const hpFill = this.add.rectangle(0, -20, 20, 2, 0x44dd44);
        const label = this.add.text(0, -28, p.name || 'Player', {
          fontSize: '10px', color: '#ffffff', fontFamily: 'Courier New',
          stroke: '#000', strokeThickness: 2,
        }).setOrigin(0.5);
        const container = this.add.container(p.x, p.y, [body, head, helmet, hpBg, hpFill, label]);
        container.setDepth(Math.floor(p.y / 2) + 10);
        entry = { container, body, head, helmet, hpBg, hpFill, label, tx: p.x, ty: p.y };
        this.remoteMap.set(id, entry);
      }
      // Smooth interpolation
      entry.tx = p.x; entry.ty = p.y;
      entry.container.x += (entry.tx - entry.container.x) * 0.25;
      entry.container.y += (entry.ty - entry.container.y) * 0.25;
      // Match the local soldier's world depth so scenery/overlays do not hide remotes.
      entry.container.setDepth(Math.floor(entry.container.y / 2) + 10);
      // Walking bob
      const bob = p.animPose === 'walk' ? ((p.frame & 1) ? -1 : 0) : ((p.frame & 1) ? -1 : 0);
      entry.body.y = 4 + bob;
      entry.head.y = -8 + bob;
      entry.helmet.y = -11 + bob;
      // HP bar
      const maxHp = p.maxHp || 100;
      const hp = Math.max(0, Math.min(maxHp, p.hp == null ? maxHp : p.hp));
      const pct = hp / maxHp;
      entry.hpFill.width = 20 * pct;
      entry.hpFill.x = -10 + (10 * pct);
      entry.hpFill.fillColor = pct > 0.5 ? 0x44dd44 : pct > 0.25 ? 0xffcc00 : 0xff4444;
      entry.body.scaleX = p.flipX ? -1 : 1;
      if (entry.label.text !== p.name) entry.label.setText(p.name || 'Player');
    }
    // Remove sprites for players that have left
    for (const id of this.remoteMap.keys()) {
      if (!remote.has(id)) {
        this.remoteMap.get(id).container.destroy();
        this.remoteMap.delete(id);
      }
    }
  }

  updateMpDebug() {
    const el = (id) => document.getElementById(id);
    if (!el('mp-debug')) return;
    const mp = window.MP;
    const conn = el('mp-d-conn');
    if (conn) {
      conn.textContent = mp ? mp.connState : 'disabled';
      conn.style.color = (mp && mp.connState === 'online') ? '#44dd44'
        : (mp && mp.connState === 'reconnecting') ? '#ffcc44' : '#ff6666';
    }
    const sp = el('mp-d-spawn');
    if (sp) {
      sp.textContent = mp && mp.spawnConfirmed ? 'confirmed' : 'pending';
      sp.style.color = mp && mp.spawnConfirmed ? '#44dd44' : '#ff6666';
    }
    if (el('mp-d-chp')) el('mp-d-chp').textContent = this.playerHP + ' / ' + this.playerMaxHP;
    if (el('mp-d-shp')) {
      el('mp-d-shp').textContent = (mp && mp.serverHP)
        ? (mp.serverHP.hp + ' / ' + mp.serverHP.max_hp) : '—';
    }
    if (el('mp-d-delta')) {
      const sHp = mp && mp.serverHP ? mp.serverHP.hp : this.playerHP;
      const d = this.playerHP - sHp;
      const node = el('mp-d-delta');
      node.textContent = (d >= 0 ? '+' : '') + d;
      node.style.color = d === 0 ? '#44dd44' : Math.abs(d) <= 2 ? '#ffcc44' : '#ff4444';
    }
    if (el('mp-d-last')) {
      if (mp && mp.lastReconcileAt) {
        const ageSec = ((Date.now() - mp.lastReconcileAt) / 1000).toFixed(1);
        const t = new Date(mp.lastReconcileAt);
        const hh = String(t.getHours()).padStart(2, '0');
        const mm = String(t.getMinutes()).padStart(2, '0');
        const ss = String(t.getSeconds()).padStart(2, '0');
        el('mp-d-last').textContent = `${hh}:${mm}:${ss} (${ageSec}s ago, ${mp.lastReconcileSource})`;
      } else {
        el('mp-d-last').textContent = 'never';
      }
    }
    if (el('mp-d-rem')) el('mp-d-rem').textContent = String(window.MP_REMOTE ? window.MP_REMOTE.size : 0);
  }

  updateHUD() {
    const hpPct = (this.playerHP / this.playerMaxHP * 100).toFixed(0);
    const arPct = (this.playerArmor / this.playerMaxArmor * 100).toFixed(0);
    const el = (id) => document.getElementById(id);
    if (el('hp-bar')) el('hp-bar').style.width = hpPct + '%';
    if (el('armor-bar')) el('armor-bar').style.width = arPct + '%';
    if (el('hp-text')) el('hp-text').textContent = this.playerHP + '/' + this.playerMaxHP;
    if (el('armor-text')) el('armor-text').textContent = this.playerArmor + '/' + this.playerMaxArmor;
    if (el('money-val')) el('money-val').textContent = this.playerMoney.toLocaleString();
    if (el('stat-kills')) el('stat-kills').textContent = String(this.playerKills || 0);
    if (el('stat-deaths')) el('stat-deaths').textContent = String(this.playerDeaths || 0);
    if (el('stat-kd')) {
      const d = this.playerDeaths || 0;
      const kd = d === 0 ? (this.playerKills || 0) : ((this.playerKills || 0) / d);
      el('stat-kd').textContent = kd.toFixed(2);
    }
    if (el('stat-level')) el('stat-level').textContent = String(this.playerLevel);
    if (el('stat-job')) el('stat-job').textContent = this.playerJob || 'None';
    if (el('stat-bounty')) el('stat-bounty').textContent = (this.playerBounty || 0).toLocaleString();
    // Weapon name + icon (use the weapon's image if it has one, else its emoji)
    if (el('weapon-name')) {
      const wi = el('weapon-icon');
      if (this.gun.image) {
        if (wi) {
          if (wi.getAttribute('src') !== this.gun.image) wi.src = this.gun.image;
          wi.style.display = 'inline-block';
        }
        el('weapon-name').textContent = this.gun.name;
      } else {
        if (wi) wi.style.display = 'none';
        el('weapon-name').textContent = this.gun.icon + ' ' + this.gun.name;
      }
    }
    // Ammo display
    if (el('weapon-ammo')) {
      const reloading = this.isReloading;
      el('weapon-ammo').textContent = reloading
        ? 'RELOADING...'
        : this.gun.ammo + ' / ' + this.gun.maxAmmo;
      el('weapon-ammo').style.color = this.gun.ammo === 0 ? '#ff4444'
        : this.gun.ammo <= 10 ? '#ffcc00' : '#ffee88';
    }
  }

  doRandomEvent() {
    const events = [
      () => {
        if (window.addKillFeed) window.addKillFeed('DarkPro killed BlueMelon');
      },
      () => {
        const g = Math.floor(Math.random()*200+50);
        this.playerMoney += g;
        if (window.addChat) window.addChat(`[System] Found $${g}!`, 'system');
      },
      () => {
        const dmg = Math.floor(Math.random()*10+3);
        if (window.MP && window.MP.ready) {
          window.MP.applyHpDelta(-dmg);
        } else {
          this.playerHP = Math.max(1, this.playerHP - dmg);
        }
        if (window.addChat) window.addChat('[World] death_striker: got em!', 'kill');
        if (window.addKillFeed) window.addKillFeed(`death_striker shot *TheJames for -${dmg}`);
      }
    ];
    events[Math.floor(Math.random()*events.length)]();
  }
}

// Create game
const config = {
  type: Phaser.AUTO,
  parent: 'phaser-game',
  width: window.innerWidth,
  height: window.innerHeight,
  backgroundColor: '#050510',
  physics: {
    default: 'arcade',
    arcade: { gravity: { y: 0 }, debug: false }
  },
  scene: [BootScene, PreloadScene, GameScene],
  render: { pixelArt: true, antialias: false }
};

window.addEventListener('resize', () => {
  if (window.gameInstance) {
    window.gameInstance.scale.resize(window.innerWidth, window.innerHeight);
  }
});

window.gameInstance = new Phaser.Game(config);
window.__game = window.gameInstance;

})();
