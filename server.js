const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MAP_HALF = 140;
const PLAYER_SPEED = 28;
const PLAYER_HP = 100;
const SHOOT_COOLDOWN_MS = 500;
const BULLET_SPEED = 95;
const BULLET_LIFETIME_MS = 1800;
const BULLET_DAMAGE = 34;
const PLAYER_RADIUS = 2.2;
const TICK_RATE = 30;
const ZONE_DAMAGE_PER_SEC = 10;
const PHASE_TIME_SEC = 40;
const ZONE_SHRINK_FACTOR = 0.78;
const ZONE_MIN_RADIUS = 14;
const START_ZONE_RADIUS = 120;
const ROUND_START_COUNTDOWN_SEC = 10;
const MULTIPLAYER_MATCH_DURATION_SEC = 10 * 60;
const RESPAWN_EDGE = 106;

app.use(express.static(path.join(__dirname, "public")));

const state = {
  players: new Map(),
  bullets: [],
  round: 1,
  roundEnding: false,
  phase: 1,
  countdownEndsAt: Date.now() + ROUND_START_COUNTDOWN_SEC * 1000,
  roundEndsAt: Date.now() + (ROUND_START_COUNTDOWN_SEC + MULTIPLAYER_MATCH_DURATION_SEC) * 1000,
  phaseEndsAt: Date.now() + (ROUND_START_COUNTDOWN_SEC + PHASE_TIME_SEC) * 1000,
  zone: { x: 0, z: 0, radius: START_ZONE_RADIUS }
};

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function clampToMap(v) {
  return Math.max(-MAP_HALF, Math.min(MAP_HALF, v));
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
    x: clampToMap(slot.x + rand(-4, 4) + (index % 2 === 0 ? offset : -offset)),
    z: clampToMap(slot.z + rand(-4, 4) + (index % 2 === 1 ? offset : -offset))
  };
}

function setSpawn(player, index) {
  const s = spawnPointByIndex(index);
  player.x = s.x;
  player.z = s.z;
  player.bodyAngle = Math.atan2(-player.x, -player.z);
  player.turretAngle = player.bodyAngle;
}

function resetPlayerForRound(player, index) {
  setSpawn(player, index);
  player.hp = PLAYER_HP;
  player.alive = true;
  player.kills = 0;
  player.lastShotAt = 0;
}

function createPlayer(id, name) {
  return {
    id,
    name: (name || "Player").slice(0, 14),
    x: 0,
    z: 0,
    bodyAngle: 0,
    turretAngle: 0,
    hp: PLAYER_HP,
    alive: true,
    kills: 0,
    input: { up: false, down: false, left: false, right: false, turretAngle: 0 },
    lastShotAt: 0
  };
}

function resetRound() {
  state.round += 1;
  state.phase = 1;
  state.roundEnding = false;
  state.countdownEndsAt = Date.now() + ROUND_START_COUNTDOWN_SEC * 1000;
  state.roundEndsAt = state.countdownEndsAt + MULTIPLAYER_MATCH_DURATION_SEC * 1000;
  state.phaseEndsAt = state.countdownEndsAt + PHASE_TIME_SEC * 1000;
  state.zone = { x: 0, z: 0, radius: START_ZONE_RADIUS };
  state.bullets = [];

  let index = 0;
  for (const p of state.players.values()) {
    resetPlayerForRound(p, index);
    index += 1;
  }
  io.emit("roundReset", { round: state.round });
}

function stepZone(now, dt) {
  if (now < state.countdownEndsAt) return;

  if (now >= state.phaseEndsAt) {
    state.phase += 1;
    state.phaseEndsAt = now + PHASE_TIME_SEC * 1000;
    state.zone.radius = Math.max(ZONE_MIN_RADIUS, state.zone.radius * ZONE_SHRINK_FACTOR);
  }

  for (const p of state.players.values()) {
    if (!p.alive) continue;
    const dx = p.x - state.zone.x;
    const dz = p.z - state.zone.z;
    const dist = Math.hypot(dx, dz);
    if (dist > state.zone.radius) {
      p.hp -= ZONE_DAMAGE_PER_SEC * dt;
      if (p.hp <= 0) {
        p.hp = 0;
        p.alive = false;
      }
    }
  }
}

function stepPlayers(now, dt) {
  if (now < state.countdownEndsAt) return;

  for (const p of state.players.values()) {
    if (!p.alive) continue;
    const i = p.input;
    let vx = 0;
    let vz = 0;
    if (i.up) vz -= 1;
    if (i.down) vz += 1;
    if (i.left) vx -= 1;
    if (i.right) vx += 1;
    const len = Math.hypot(vx, vz) || 1;
    vx /= len;
    vz /= len;
    p.x = clampToMap(p.x + vx * PLAYER_SPEED * dt);
    p.z = clampToMap(p.z + vz * PLAYER_SPEED * dt);
    if (Math.hypot(vx, vz) > 0.01) p.bodyAngle = Math.atan2(vx, vz);
    if (typeof i.turretAngle === "number") {
      p.turretAngle = i.turretAngle;
    }
  }
}

function fireBullet(owner) {
  const now = Date.now();
  if (!owner.alive) return;
  if (now < state.countdownEndsAt) return;
  if (now - owner.lastShotAt < SHOOT_COOLDOWN_MS) return;
  owner.lastShotAt = now;

  const angle = owner.turretAngle;
  const muzzleDistance = 3.8;
  const bx = owner.x + Math.sin(angle) * muzzleDistance;
  const bz = owner.z + Math.cos(angle) * muzzleDistance;
  state.bullets.push({
    id: `${owner.id}-${now}-${Math.floor(Math.random() * 1000)}`,
    ownerId: owner.id,
    x: bx,
    z: bz,
    vx: Math.sin(angle) * BULLET_SPEED,
    vz: Math.cos(angle) * BULLET_SPEED,
    lifeMs: BULLET_LIFETIME_MS
  });
}

function stepBullets(dt) {
  if (Date.now() < state.countdownEndsAt) return;

  const aliveBullets = [];
  for (const b of state.bullets) {
    b.lifeMs -= dt * 1000;
    if (b.lifeMs <= 0) continue;

    b.x += b.vx * dt;
    b.z += b.vz * dt;
    if (Math.abs(b.x) > MAP_HALF || Math.abs(b.z) > MAP_HALF) continue;

    let hit = false;
    for (const p of state.players.values()) {
      if (!p.alive || p.id === b.ownerId) continue;
      const dist = Math.hypot(p.x - b.x, p.z - b.z);
      if (dist <= PLAYER_RADIUS) {
        p.hp -= BULLET_DAMAGE;
        if (p.hp <= 0) {
          p.hp = 0;
          p.alive = false;
          const killer = state.players.get(b.ownerId);
          if (killer) killer.kills += 1;
        }
        hit = true;
        break;
      }
    }
    if (!hit) aliveBullets.push(b);
  }
  state.bullets = aliveBullets;
}

function livingPlayers() {
  return [...state.players.values()].filter((p) => p.alive);
}

function checkWinner() {
  const living = livingPlayers();
  if (state.roundEnding) return;
  if (Date.now() < state.countdownEndsAt) return;
  if (state.players.size < 2) return;
  if (living.length !== 1) return;

  state.roundEnding = true;
  const winner = living[0];
  io.emit("winner", {
    id: winner.id,
    name: winner.name,
    round: state.round
  });

  setTimeout(() => {
    resetRound();
  }, 6000);
}

function checkRoundTimer(now) {
  if (state.roundEnding) return;
  if (now < state.roundEndsAt) return;
  if (state.players.size < 2) return;

  const alive = livingPlayers();
  let winner = null;
  if (alive.length === 1) {
    winner = alive[0];
  } else {
    winner = [...state.players.values()]
      .sort((a, b) => {
        if (b.kills !== a.kills) return b.kills - a.kills;
        if (b.hp !== a.hp) return b.hp - a.hp;
        const ad = Math.hypot(a.x - state.zone.x, a.z - state.zone.z);
        const bd = Math.hypot(b.x - state.zone.x, b.z - state.zone.z);
        return ad - bd;
      })[0];
  }

  state.roundEnding = true;
  io.emit("winner", {
    id: winner.id,
    name: winner.name,
    round: state.round,
    reason: "timer"
  });

  setTimeout(() => {
    resetRound();
  }, 6000);
}

function snapshot() {
  return {
    now: Date.now(),
    mapHalf: MAP_HALF,
    countdownEndsAt: state.countdownEndsAt,
    roundEndsAt: state.roundEndsAt,
    phase: state.phase,
    phaseEndsAt: state.phaseEndsAt,
    round: state.round,
    zone: state.zone,
    players: [...state.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      x: p.x,
      z: p.z,
      bodyAngle: p.bodyAngle,
      turretAngle: p.turretAngle,
      hp: Math.max(0, Math.round(p.hp)),
      alive: p.alive,
      kills: p.kills
    })),
    bullets: state.bullets.map((b) => ({ id: b.id, x: b.x, z: b.z }))
  };
}

io.on("connection", (socket) => {
  socket.on("join", ({ name }) => {
    const player = createPlayer(socket.id, name);
    state.players.set(socket.id, player);
    setSpawn(player, Math.max(0, state.players.size - 1));
    socket.emit("joined", { id: socket.id, round: state.round });
  });

  socket.on("input", (input) => {
    const p = state.players.get(socket.id);
    if (!p) return;
    p.input = {
      up: !!input.up,
      down: !!input.down,
      left: !!input.left,
      right: !!input.right,
      turretAngle: typeof input.turretAngle === "number" ? input.turretAngle : p.turretAngle
    };
  });

  socket.on("shoot", () => {
    const p = state.players.get(socket.id);
    if (!p) return;
    fireBullet(p);
  });

  socket.on("disconnect", () => {
    state.players.delete(socket.id);
  });
});

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  stepPlayers(now, dt);
  stepBullets(dt);
  stepZone(now, dt);
  checkRoundTimer(now);
  checkWinner();

  io.emit("state", snapshot());
}, 1000 / TICK_RATE);

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
