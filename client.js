import * as THREE from "https://unpkg.com/three@0.163.0/build/three.module.js";

const MAP_HALF = 140;
const PLAYER_SPEED = 28;
const PLAYER_HP = 100;
const PLAYER_RADIUS = 2.2;
const BULLET_SPEED = 95;
const BULLET_DAMAGE = 34;
const BULLET_LIFETIME_MS = 1800;
const SHOOT_COOLDOWN_MS = 500;
const ZONE_DAMAGE_PER_SEC = 10;
const PHASE_TIME_SEC = 40;
const ZONE_SHRINK_FACTOR = 0.78;
const ZONE_MIN_RADIUS = 14;
const START_ZONE_RADIUS = 120;
const ROUND_START_COUNTDOWN_SEC = 10;
const BOTS_MATCH_DURATION_SEC = 5 * 60;
const RESPAWN_EDGE = 106;

const hud = document.getElementById("hud");
const hudStatus = document.getElementById("status");
const winnerBanner = document.getElementById("winnerBanner");
const minimap = document.getElementById("minimap");
const minimapCtx = minimap.getContext("2d");
const menuOverlay = document.getElementById("menuOverlay");
const nicknameInput = document.getElementById("nicknameInput");
const playOnlineBtn = document.getElementById("playOnlineBtn");
const playBotsBtn = document.getElementById("playBotsBtn");
const exitBtn = document.getElementById("exitBtn");

const socket = io({ autoConnect: false });

let mode = "menu";
let myId = null;
let mapHalf = MAP_HALF;
let state = null;
let localLoop = null;
let localRoundResetTimer = null;
let lastMinimapAt = 0;
let turretAngle = 0;
let sunAngle = 0;

const keys = { KeyW: false, KeyA: false, KeyS: false, KeyD: false };
const tanks = new Map();
const bulletMeshes = new Map();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x132532);
scene.fog = new THREE.Fog(0x132532, 100, 330);

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 95, 0);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: "high-performance"
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
document.body.appendChild(renderer.domElement);

const hemi = new THREE.HemisphereLight(0x99d3ff, 0x22313c, 0.95);
scene.add(hemi);

const sunLight = new THREE.DirectionalLight(0xfff0cf, 0.95);
sunLight.position.set(52, 88, -30);
scene.add(sunLight);

const sunOrb = new THREE.Mesh(
  new THREE.SphereGeometry(6, 24, 24),
  new THREE.MeshBasicMaterial({ color: 0xffd682 })
);
sunOrb.position.set(76, 120, -62);
scene.add(sunOrb);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(410, 410),
  new THREE.MeshStandardMaterial({ color: 0x2a3d48, roughness: 0.96, metalness: 0.03 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new THREE.GridHelper(320, 32, 0x456275, 0x2f4a5a);
grid.position.y = 0.02;
scene.add(grid);

const zoneRing = new THREE.Mesh(
  new THREE.RingGeometry(0.98, 1.02, 80),
  new THREE.MeshBasicMaterial({ color: 0x66f6aa, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
);
zoneRing.rotation.x = -Math.PI / 2;
scene.add(zoneRing);

const zoneDanger = new THREE.Mesh(
  new THREE.CircleGeometry(1, 80),
  new THREE.MeshBasicMaterial({ color: 0xff6262, transparent: true, opacity: 0.08, side: THREE.DoubleSide })
);
zoneDanger.rotation.x = -Math.PI / 2;
zoneDanger.position.y = 0.01;
scene.add(zoneDanger);

const bulletGeometry = new THREE.SphereGeometry(0.34, 10, 10);
const bulletMaterial = new THREE.MeshBasicMaterial({ color: 0xffdc84 });
const bodyGeometry = new THREE.BoxGeometry(4.5, 1.6, 6);
const turretGeometry = new THREE.BoxGeometry(2.9, 1.0, 3.3);
const barrelGeometry = new THREE.BoxGeometry(0.45, 0.45, 3.2);
const turretMaterial = new THREE.MeshStandardMaterial({ color: 0x1f2d38, roughness: 0.6, metalness: 0.2 });
const barrelMaterial = new THREE.MeshStandardMaterial({ color: 0x10191f });

const raycaster = new THREE.Raycaster();
const mouseNdc = new THREE.Vector2();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hitPoint = new THREE.Vector3();

let localGame = null;
let bulletAutoId = 0;

hud.classList.add("hidden");
minimap.classList.add("hidden");
nicknameInput.value = `Tanker${Math.floor(Math.random() * 900 + 100)}`;

function playerName() {
  return (nicknameInput.value || "Player").trim().slice(0, 14) || "Player";
}

function randomRange(min, max) {
  return Math.random() * (max - min) + min;
}

function spawnPoint() {
  return { x: randomRange(-80, 80), z: randomRange(-80, 80) };
}

function spawnSlots() {
  return [
    { x: -RESPAWN_EDGE, z: -RESPAWN_EDGE },
    { x: RESPAWN_EDGE, z: -RESPAWN_EDGE },
    { x: RESPAWN_EDGE, z: RESPAWN_EDGE },
    { x: -RESPAWN_EDGE, z: RESPAWN_EDGE },
    { x: 0, z: -RESPAWN_EDGE },
    { x: RESPAWN_EDGE, z: 0 },
    { x: 0, z: RESPAWN_EDGE },
    { x: -RESPAWN_EDGE, z: 0 },
    { x: -72, z: -RESPAWN_EDGE },
    { x: 72, z: -RESPAWN_EDGE },
    { x: 72, z: RESPAWN_EDGE },
    { x: -72, z: RESPAWN_EDGE }
  ];
}

function spawnPointByIndex(index) {
  const slots = spawnSlots();
  const slot = slots[index % slots.length];
  const ring = Math.floor(index / slots.length);
  const offset = ring * 11;
  return {
    x: clampMap(slot.x + randomRange(-4, 4) + (index % 2 === 0 ? offset : -offset)),
    z: clampMap(slot.z + randomRange(-4, 4) + (index % 2 === 1 ? offset : -offset))
  };
}

function clampMap(v) {
  return Math.max(-MAP_HALF, Math.min(MAP_HALF, v));
}

function showBanner(text, ms = 2200) {
  winnerBanner.textContent = text;
  winnerBanner.classList.remove("hidden");
  setTimeout(() => winnerBanner.classList.add("hidden"), ms);
}

function showMenu() {
  mode = "menu";
  menuOverlay.classList.remove("hidden");
  hud.classList.add("hidden");
  minimap.classList.add("hidden");
  hudStatus.textContent = "Ready";
  stopOnline();
  stopBots();
  clearRenderEntities();
  state = null;
}

function hideMenu() {
  menuOverlay.classList.add("hidden");
  hud.classList.remove("hidden");
  minimap.classList.remove("hidden");
}

function createTank(color = 0x66c2ff) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(bodyGeometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.2 }));
  body.position.y = 1.1;
  group.add(body);

  const turretPivot = new THREE.Group();
  turretPivot.position.y = 1.95;
  const turret = new THREE.Mesh(turretGeometry, turretMaterial);
  turretPivot.add(turret);

  const barrel = new THREE.Mesh(barrelGeometry, barrelMaterial);
  barrel.position.z = 2.35;
  barrel.position.y = 0.08;
  turretPivot.add(barrel);

  group.add(turretPivot);
  scene.add(group);
  return { group, turretPivot };
}

function ensureTank(player) {
  if (!tanks.has(player.id)) {
    const isMe = player.id === myId;
    const t = createTank(isMe ? 0x79f2b0 : 0x84bbff);
    tanks.set(player.id, t);
  }
  return tanks.get(player.id);
}

function clearRenderEntities() {
  for (const [, obj] of tanks) scene.remove(obj.group);
  for (const [, mesh] of bulletMeshes) scene.remove(mesh);
  tanks.clear();
  bulletMeshes.clear();
}

function cleanupMissing(players) {
  const ids = new Set(players.map((p) => p.id));
  for (const [id, obj] of tanks) {
    if (!ids.has(id)) {
      scene.remove(obj.group);
      tanks.delete(id);
    }
  }
}

function updateScene(game, stamp = performance.now()) {
  state = game;
  mapHalf = game.mapHalf || MAP_HALF;
  cleanupMissing(game.players);

  for (const p of game.players) {
    const t = ensureTank(p);
    t.group.position.set(p.x, 0, p.z);
    t.group.rotation.y = p.bodyAngle;
    t.turretPivot.rotation.y = p.turretAngle - p.bodyAngle;
    t.group.visible = p.alive;
  }

  const bulletIds = new Set();
  for (const b of game.bullets) {
    bulletIds.add(b.id);
    let mesh = bulletMeshes.get(b.id);
    if (!mesh) {
      mesh = new THREE.Mesh(bulletGeometry, bulletMaterial);
      bulletMeshes.set(b.id, mesh);
      scene.add(mesh);
    }
    mesh.position.set(b.x, 1.4, b.z);
  }

  for (const [id, mesh] of bulletMeshes) {
    if (!bulletIds.has(id)) {
      scene.remove(mesh);
      bulletMeshes.delete(id);
    }
  }

  zoneRing.scale.set(game.zone.radius, game.zone.radius, 1);
  zoneRing.position.set(game.zone.x, 0.07, game.zone.z);
  zoneDanger.scale.set(game.zone.radius, game.zone.radius, 1);
  zoneDanger.position.set(game.zone.x, 0.01, game.zone.z);

  const me = game.players.find((p) => p.id === myId);
  const aliveCount = game.players.filter((p) => p.alive).length;
  if (me) {
    const now = Date.now();
    const sec = Math.max(0, Math.ceil((game.phaseEndsAt - now) / 1000));
    const startIn = Math.max(0, Math.ceil((game.countdownEndsAt - now) / 1000));
    const roundLeft = Math.max(0, Math.ceil((game.roundEndsAt - now) / 1000));
    const modeLabel = mode === "online" ? "Online" : "Bots";
    const preStartText = startIn > 0 ? ` | Start in: ${startIn}s` : "";
    hudStatus.innerText =
      `${modeLabel} | Nick: ${me.name} | HP: ${me.hp} | Kills: ${me.kills} | Alive: ${aliveCount}` +
      ` | Match: ${roundLeft}s${preStartText} | Phase: ${game.phase} | Shrink: ${sec}s` +
      (me.alive ? "" : " | ELIMINATED");
  }

  if (stamp - lastMinimapAt > 110) {
    drawMinimap(game);
    lastMinimapAt = stamp;
  }
}

function drawMinimap(game) {
  const w = minimap.width;
  const h = minimap.height;
  minimapCtx.clearRect(0, 0, w, h);
  minimapCtx.fillStyle = "#081117";
  minimapCtx.fillRect(0, 0, w, h);

  const scale = w / (mapHalf * 2);
  const cx = w / 2;
  const cy = h / 2;

  minimapCtx.strokeStyle = "#6bf4a5";
  minimapCtx.lineWidth = 2;
  minimapCtx.beginPath();
  minimapCtx.arc(cx + game.zone.x * scale, cy + game.zone.z * scale, game.zone.radius * scale, 0, Math.PI * 2);
  minimapCtx.stroke();

  for (const p of game.players) {
    if (!p.alive) continue;
    minimapCtx.fillStyle = p.id === myId ? "#7af0a6" : "#88bcff";
    minimapCtx.beginPath();
    minimapCtx.arc(cx + p.x * scale, cy + p.z * scale, p.id === myId ? 4 : 3, 0, Math.PI * 2);
    minimapCtx.fill();
  }
}

function startOnline() {
  mode = "online";
  hideMenu();
  stopBots();
  clearRenderEntities();
  state = null;
  myId = null;
  turretAngle = 0;

  if (!socket.connected) {
    socket.connect();
  } else {
    socket.emit("join", { name: playerName() });
  }
}

function stopOnline() {
  if (socket.connected) socket.disconnect();
}

function createLocalPlayer(id, name, isBot = false) {
  return {
    id,
    name,
    x: 0,
    z: 0,
    bodyAngle: 0,
    turretAngle: 0,
    hp: PLAYER_HP,
    alive: true,
    kills: 0,
    input: { up: false, down: false, left: false, right: false, turretAngle: 0 },
    lastShotAt: 0,
    isBot,
    aiMoveAngle: randomRange(0, Math.PI * 2),
    aiChangeAt: Date.now() + randomRange(900, 1800)
  };
}

function startBots() {
  mode = "bots";
  hideMenu();
  stopOnline();
  clearRenderEntities();
  turretAngle = 0;
  bulletAutoId = 0;

  myId = "me";
  localGame = {
    now: Date.now(),
    mapHalf: MAP_HALF,
    phase: 1,
    countdownEndsAt: Date.now() + ROUND_START_COUNTDOWN_SEC * 1000,
    roundEndsAt: Date.now() + (ROUND_START_COUNTDOWN_SEC + BOTS_MATCH_DURATION_SEC) * 1000,
    phaseEndsAt: Date.now() + (ROUND_START_COUNTDOWN_SEC + PHASE_TIME_SEC) * 1000,
    round: 1,
    zone: { x: 0, z: 0, radius: START_ZONE_RADIUS },
    players: [],
    bullets: []
  };

  localGame.players.push(createLocalPlayer("me", playerName(), false));
  for (let i = 1; i <= 8; i += 1) {
    localGame.players.push(createLocalPlayer(`bot-${i}`, `Bot${i}`, true));
  }

  localGame.players.forEach((p, idx) => {
    const s = spawnPointByIndex(idx);
    p.x = s.x;
    p.z = s.z;
    p.bodyAngle = Math.atan2(-p.x, -p.z);
    p.turretAngle = p.bodyAngle;
  });

  if (localLoop) clearInterval(localLoop);
  localLoop = setInterval(() => {
    if (mode !== "bots") return;
    stepLocalGame(1 / 30);
    updateScene(localGame);
  }, 1000 / 30);
}

function stopBots() {
  if (localLoop) clearInterval(localLoop);
  localLoop = null;
  if (localRoundResetTimer) clearTimeout(localRoundResetTimer);
  localRoundResetTimer = null;
  localGame = null;
}

function localFire(player) {
  const now = Date.now();
  if (!player.alive) return;
  if (now < localGame.countdownEndsAt) return;
  if (now - player.lastShotAt < SHOOT_COOLDOWN_MS) return;
  player.lastShotAt = now;

  const angle = player.turretAngle;
  const muzzle = 3.8;
  localGame.bullets.push({
    id: `lb-${bulletAutoId++}`,
    ownerId: player.id,
    x: player.x + Math.sin(angle) * muzzle,
    z: player.z + Math.cos(angle) * muzzle,
    vx: Math.sin(angle) * BULLET_SPEED,
    vz: Math.cos(angle) * BULLET_SPEED,
    lifeMs: BULLET_LIFETIME_MS
  });
}

function localPlayerInput(player, dt) {
  const i = player.input;
  let vx = 0;
  let vz = 0;
  if (i.up) vz -= 1;
  if (i.down) vz += 1;
  if (i.left) vx -= 1;
  if (i.right) vx += 1;
  const len = Math.hypot(vx, vz) || 1;
  vx /= len;
  vz /= len;
  player.x = clampMap(player.x + vx * PLAYER_SPEED * dt);
  player.z = clampMap(player.z + vz * PLAYER_SPEED * dt);
  if (Math.hypot(vx, vz) > 0.01) player.bodyAngle = Math.atan2(vx, vz);
  player.turretAngle = i.turretAngle;
}

function updateBotsAI(now, dt) {
  const me = localGame.players.find((p) => p.id === "me");
  const targets = localGame.players.filter((p) => p.alive);
  for (const bot of localGame.players) {
    if (!bot.isBot || !bot.alive) continue;

    if (now >= bot.aiChangeAt) {
      bot.aiMoveAngle = randomRange(0, Math.PI * 2);
      bot.aiChangeAt = now + randomRange(700, 1700);
    }

    let target = me && me.alive ? me : null;
    if (!target) {
      target = targets.find((p) => p.id !== bot.id);
    }
    if (!target) continue;

    const toTargetX = target.x - bot.x;
    const toTargetZ = target.z - bot.z;
    const chaseAngle = Math.atan2(toTargetX, toTargetZ);
    const moveAngle = chaseAngle + Math.sin(now / 420 + bot.aiMoveAngle) * 0.8;

    bot.x = clampMap(bot.x + Math.sin(moveAngle) * PLAYER_SPEED * dt * 0.8);
    bot.z = clampMap(bot.z + Math.cos(moveAngle) * PLAYER_SPEED * dt * 0.8);
    bot.bodyAngle = moveAngle;
    bot.turretAngle = chaseAngle;

    if (Math.random() < 0.032) {
      localFire(bot);
    }
  }
}

function stepLocalGame(dt) {
  const now = Date.now();
  localGame.now = now;
  if (now >= localGame.roundEndsAt) {
    if (!localRoundResetTimer) {
      const winner = [...localGame.players].sort((a, b) => {
        if (b.kills !== a.kills) return b.kills - a.kills;
        if (b.hp !== a.hp) return b.hp - a.hp;
        const ad = Math.hypot(a.x - localGame.zone.x, a.z - localGame.zone.z);
        const bd = Math.hypot(b.x - localGame.zone.x, b.z - localGame.zone.z);
        return ad - bd;
      })[0];
      showBanner(`Winner: ${winner.name} (time)`, 3000);
      localRoundResetTimer = setTimeout(() => {
        if (mode !== "bots") return;
        localRoundResetTimer = null;
        startBots();
        showBanner("New round!", 1800);
      }, 3300);
    }
    return;
  }

  const me = localGame.players.find((p) => p.id === "me");
  const preStart = now < localGame.countdownEndsAt;
  if (me && me.alive && !preStart) {
    me.input = {
      up: keys.KeyW,
      down: keys.KeyS,
      left: keys.KeyA,
      right: keys.KeyD,
      turretAngle
    };
    localPlayerInput(me, dt);
  }

  if (!preStart) {
    updateBotsAI(now, dt);
  }

  const aliveBullets = [];
  for (const b of localGame.bullets) {
    b.lifeMs -= dt * 1000;
    if (b.lifeMs <= 0) continue;
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    if (Math.abs(b.x) > MAP_HALF || Math.abs(b.z) > MAP_HALF) continue;

    let hit = false;
    for (const p of localGame.players) {
      if (!p.alive || p.id === b.ownerId) continue;
      if (Math.hypot(p.x - b.x, p.z - b.z) <= PLAYER_RADIUS) {
        p.hp -= BULLET_DAMAGE;
        if (p.hp <= 0) {
          p.hp = 0;
          p.alive = false;
          const killer = localGame.players.find((pl) => pl.id === b.ownerId);
          if (killer) killer.kills += 1;
        }
        hit = true;
        break;
      }
    }
    if (!hit) aliveBullets.push(b);
  }
  localGame.bullets = aliveBullets;

  if (!preStart && now >= localGame.phaseEndsAt) {
    localGame.phase += 1;
    localGame.phaseEndsAt = now + PHASE_TIME_SEC * 1000;
    localGame.zone.radius = Math.max(ZONE_MIN_RADIUS, localGame.zone.radius * ZONE_SHRINK_FACTOR);
  }

  if (!preStart) {
    for (const p of localGame.players) {
      if (!p.alive) continue;
      const dist = Math.hypot(p.x - localGame.zone.x, p.z - localGame.zone.z);
      if (dist > localGame.zone.radius) {
        p.hp -= ZONE_DAMAGE_PER_SEC * dt;
        if (p.hp <= 0) {
          p.hp = 0;
          p.alive = false;
        }
      }
    }
  }

  localGame.players = localGame.players.map((p) => ({
    ...p,
    hp: Math.max(0, Math.round(p.hp))
  }));

  const alive = localGame.players.filter((p) => p.alive);
  if (!preStart && alive.length === 1 && !localRoundResetTimer) {
    showBanner(`Winner: ${alive[0].name}`, 3000);
    localRoundResetTimer = setTimeout(() => {
      if (mode !== "bots") return;
      localRoundResetTimer = null;
      startBots();
      showBanner("New round!", 1800);
    }, 3300);
  }
}

function shootAction() {
  if (mode === "online") {
    socket.emit("shoot");
    return;
  }
  if (mode === "bots" && localGame) {
    const me = localGame.players.find((p) => p.id === "me");
    if (me) localFire(me);
  }
}

playOnlineBtn.addEventListener("click", startOnline);
playBotsBtn.addEventListener("click", startBots);
exitBtn.addEventListener("click", () => {
  showMenu();
  showBanner("Session closed. You can close this tab.", 2200);
  setTimeout(() => {
    window.close();
  }, 150);
});

socket.on("connect", () => {
  if (mode === "online") {
    socket.emit("join", { name: playerName() });
  }
});

socket.on("joined", ({ id }) => {
  if (mode !== "online") return;
  myId = id;
});

socket.on("state", (game) => {
  if (mode !== "online") return;
  updateScene(game);
});

socket.on("winner", ({ name: winnerName }) => {
  if (mode !== "online") return;
  showBanner(`Winner: ${winnerName}`, 3300);
});

socket.on("roundReset", () => {
  if (mode !== "online") return;
  showBanner("New round!", 1800);
});

window.addEventListener("keydown", (e) => {
  if (e.code in keys) keys[e.code] = true;
  if (e.code === "Space") shootAction();
  if (e.code === "Escape") showMenu();
});

window.addEventListener("keyup", (e) => {
  if (e.code in keys) keys[e.code] = false;
});

window.addEventListener("mousedown", (e) => {
  if (e.button === 0) shootAction();
});

window.addEventListener("mousemove", (e) => {
  mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(mouseNdc, camera);
  if (!state) return;
  if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
    const me = state.players.find((p) => p.id === myId);
    if (!me) return;
    const dx = hitPoint.x - me.x;
    const dz = hitPoint.z - me.z;
    turretAngle = Math.atan2(dx, dz);
  }
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

setInterval(() => {
  if (mode !== "online" || !socket.connected) return;
  socket.emit("input", {
    up: keys.KeyW,
    down: keys.KeyS,
    left: keys.KeyA,
    right: keys.KeyD,
    turretAngle
  });
}, 66);

function animate() {
  requestAnimationFrame(animate);

  sunAngle += 0.0014;
  sunOrb.position.set(Math.cos(sunAngle) * 118, 120 + Math.sin(sunAngle * 0.6) * 15, Math.sin(sunAngle) * 118);
  sunLight.position.copy(sunOrb.position);

  if (state && myId) {
    const me = state.players.find((p) => p.id === myId);
    if (me) {
      camera.position.x += (me.x - camera.position.x) * 0.09;
      camera.position.z += (me.z + 0.001 - camera.position.z) * 0.09;
      camera.position.y = 95;
      camera.lookAt(me.x, 0, me.z);
    }
  }

  renderer.render(scene, camera);
}

animate();
