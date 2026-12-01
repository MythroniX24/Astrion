import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { LIVERY_SPECS, SHIP_SPECS } from './shared/constants/ships.ts';
import {
  UNIVERSE_ASTEROID_BELTS,
  UNIVERSE_PLANETS,
  UNIVERSE_SEED,
  UNIVERSE_STATIONS,
} from './shared/constants/universe.ts';
import type {
  ClientWsMessage,
  GameMode,
  LiveryId,
  RemotePilotState,
  ServerWsMessage,
  ShipId,
} from './shared/types/game.ts';

interface ConnectedPilot {
  id: string;
  ws: WebSocket;
  mode: GameMode;
  state: RemotePilotState;
  lastHitTime: number;
  lastFireTime: number;
  lastUpdateAt: number;
}

interface RoomInstance {
  mode: GameMode;
  maxPlayers: number;
  matchTimeRemaining: number;
  teamAlphaScore: number;
  teamOmegaScore: number;
  pilots: Map<string, ConnectedPilot>;
}

const VALID_MODES: Set<GameMode> = new Set(['open-world', 'arena-ffa', 'arena-tdm']);
const VALID_SHIPS = new Set<ShipId>(['vanguard', 'valkyrie', 'titan', 'phantom']);
const VALID_LIVERIES = new Set<LiveryId>([
  'astrion-cobalt',
  'solar-vanguard',
  'obsidian-gold',
  'crimson-raider',
  'arctic-ghost',
]);

function sanitizeCallsign(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : 'PILOT';
  const cleaned = str.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 24);
  return cleaned.length >= 2 ? cleaned : 'ASTRION-PILOT';
}

function finiteOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function createRoom(mode: GameMode): RoomInstance {
  return {
    mode,
    maxPlayers: mode === 'open-world' ? 20 : 12,
    matchTimeRemaining: mode === 'open-world' ? 0 : 240,
    teamAlphaScore: 0,
    teamOmegaScore: 0,
    pilots: new Map(),
  };
}

const rooms: Record<GameMode, RoomInstance> = {
  'open-world': createRoom('open-world'),
  'arena-ffa': createRoom('arena-ffa'),
  'arena-tdm': createRoom('arena-tdm'),
};

function sendJson(ws: WebSocket, msg: ServerWsMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(room: RoomInstance, msg: ServerWsMessage, excludeId?: string) {
  const payload = JSON.stringify(msg);
  for (const pilot of room.pilots.values()) {
    if (excludeId && pilot.id === excludeId) continue;
    if (pilot.ws.readyState === WebSocket.OPEN) {
      pilot.ws.send(payload);
    }
  }
}

function pickTeam(room: RoomInstance): 'none' | 'alpha' | 'omega' {
  if (room.mode !== 'arena-tdm') return 'none';
  let alpha = 0;
  let omega = 0;
  for (const p of room.pilots.values()) {
    if (p.state.team === 'alpha') alpha++;
    else if (p.state.team === 'omega') omega++;
  }
  return alpha <= omega ? 'alpha' : 'omega';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  // Authoritative universe & room manifest REST endpoints
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'astrion-server',
      universeSeed: UNIVERSE_SEED,
    });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({
      rooms: Object.values(rooms).map((r) => ({
        mode: r.mode,
        players: r.pilots.size,
        maxPlayers: r.maxPlayers,
        matchTimeRemaining: Math.round(r.matchTimeRemaining),
      })),
    });
  });

  app.get('/api/universe/manifest', (_req, res) => {
    res.json({
      seed: UNIVERSE_SEED,
      planets: UNIVERSE_PLANETS,
      stations: UNIVERSE_STATIONS,
      asteroidBelts: UNIVERSE_ASTEROID_BELTS,
    });
  });

  const server = http.createServer(app);

  // Authoritative Real-Time Multiplayer WebSocket Server on /ws
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  wss.on('connection', (ws) => {
    const pilotId = `p_${crypto.randomBytes(6).toString('hex')}`;
    let activePilot: ConnectedPilot | null = null;

    const leaveCurrentRoom = () => {
      if (!activePilot) return;
      const prevRoom = rooms[activePilot.mode];
      prevRoom.pilots.delete(activePilot.id);
      activePilot = null;
    };

    ws.on('message', (raw) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientWsMessage;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        leaveCurrentRoom();
        const mode: GameMode = VALID_MODES.has(msg.mode) ? msg.mode : 'open-world';
        const shipId: ShipId = VALID_SHIPS.has(msg.shipId) ? msg.shipId : 'vanguard';
        const liveryId: LiveryId = VALID_LIVERIES.has(msg.liveryId) ? msg.liveryId : 'astrion-cobalt';
        const callsign = sanitizeCallsign(msg.callsign);
        const room = rooms[mode];
        const shipSpec = SHIP_SPECS[shipId];
        const team = pickTeam(room);

        const pilot: ConnectedPilot = {
          id: pilotId,
          ws,
          mode,
          lastHitTime: 0,
          lastFireTime: 0,
          lastUpdateAt: Date.now(),
          state: {
            id: pilotId,
            callsign,
            shipId,
            liveryId,
            team,
            x: (Math.random() - 0.5) * 120,
            y: 25 + Math.random() * 20,
            z: (Math.random() - 0.5) * 120,
            qx: 0,
            qy: 0,
            qz: 0,
            qw: 1,
            vx: 0,
            vy: 0,
            vz: 0,
            speed: 0,
            boosting: false,
            shield: shipSpec.stats.maxShield,
            maxShield: shipSpec.stats.maxShield,
            hull: shipSpec.stats.maxHull,
            maxHull: shipSpec.stats.maxHull,
            kills: 0,
            alive: true,
          },
        };
        room.pilots.set(pilotId, pilot);
        activePilot = pilot;

        sendJson(ws, {
          type: 'welcome',
          playerId: pilotId,
          mode,
          team,
          universeSeed: UNIVERSE_SEED,
          matchTimeRemaining: room.matchTimeRemaining,
          players: Array.from(room.pilots.values()).map((p) => p.state),
        });
        return;
      }

      if (!activePilot) return;
      const room = rooms[activePilot.mode];

      if (msg.type === 'state') {
        const s = activePilot.state;
        s.x = clamp(finiteOr(msg.x, s.x), -25000, 25000);
        s.y = clamp(finiteOr(msg.y, s.y), -25000, 25000);
        s.z = clamp(finiteOr(msg.z, s.z), -25000, 25000);
        s.qx = clamp(finiteOr(msg.qx, s.qx), -1, 1);
        s.qy = clamp(finiteOr(msg.qy, s.qy), -1, 1);
        s.qz = clamp(finiteOr(msg.qz, s.qz), -1, 1);
        s.qw = clamp(finiteOr(msg.qw, s.qw), -1, 1);
        s.vx = clamp(finiteOr(msg.vx, 0), -1200, 1200);
        s.vy = clamp(finiteOr(msg.vy, 0), -1200, 1200);
        s.vz = clamp(finiteOr(msg.vz, 0), -1200, 1200);
        s.speed = clamp(finiteOr(msg.speed, 0), 0, 1200);
        s.boosting = Boolean(msg.boosting);
        activePilot.lastUpdateAt = Date.now();
      } else if (msg.type === 'loadout') {
        const shipId: ShipId = VALID_SHIPS.has(msg.shipId) ? msg.shipId : activePilot.state.shipId;
        const liveryId: LiveryId = VALID_LIVERIES.has(msg.liveryId)
          ? msg.liveryId
          : activePilot.state.liveryId;
        const spec = SHIP_SPECS[shipId];
        activePilot.state.shipId = shipId;
        activePilot.state.liveryId = liveryId;
        activePilot.state.callsign = sanitizeCallsign(msg.callsign);
        activePilot.state.maxShield = spec.stats.maxShield;
        activePilot.state.maxHull = spec.stats.maxHull;
        activePilot.state.shield = Math.min(activePilot.state.shield, spec.stats.maxShield);
        activePilot.state.hull = Math.min(activePilot.state.hull, spec.stats.maxHull);
      } else if (msg.type === 'fire') {
        const now = Date.now();
        if (now - activePilot.lastFireTime < 85) return; // Server-side rate limit
        activePilot.lastFireTime = now;
        const color = LIVERY_SPECS[activePilot.state.liveryId]?.emissiveCore || '#38d9ff';
        broadcastRoom(
          room,
          {
            type: 'fire',
            shooterId: activePilot.id,
            ox: finiteOr(msg.ox, activePilot.state.x),
            oy: finiteOr(msg.oy, activePilot.state.y),
            oz: finiteOr(msg.oz, activePilot.state.z),
            dx: finiteOr(msg.dx, 0),
            dy: finiteOr(msg.dy, 0),
            dz: finiteOr(msg.dz, -1),
            color,
          },
          activePilot.id
        );
      } else if (msg.type === 'hit') {
        const target = room.pilots.get(String(msg.targetId));
        if (!target || target.id === activePilot.id || !target.state.alive) return;
        if (
          room.mode === 'arena-tdm' &&
          target.state.team !== 'none' &&
          target.state.team === activePilot.state.team
        ) {
          return; // No friendly fire in TDM
        }
        // Server-authoritative damage clamping based on attacker ship spec
        const spec = SHIP_SPECS[activePilot.state.shipId];
        const dmg = clamp(finiteOr(msg.damage, spec.stats.weaponDamage), 1, spec.stats.weaponDamage * 1.25);
        target.lastHitTime = Date.now();

        let remaining = dmg;
        if (target.state.shield > 0) {
          const absorbed = Math.min(target.state.shield, remaining);
          target.state.shield -= absorbed;
          remaining -= absorbed;
        }
        if (remaining > 0) {
          target.state.hull = Math.max(0, target.state.hull - remaining);
        }

        let killed = false;
        if (target.state.hull <= 0) {
          killed = true;
          target.state.alive = false;
          activePilot.state.kills += 1;
          if (room.mode === 'arena-tdm') {
            if (activePilot.state.team === 'alpha') room.teamAlphaScore += 1;
            else if (activePilot.state.team === 'omega') room.teamOmegaScore += 1;
          }
        }

        broadcastRoom(room, {
          type: 'damage',
          targetId: target.id,
          attackerId: activePilot.id,
          shield: Math.round(target.state.shield),
          hull: Math.round(target.state.hull),
          killed,
          attackerCallsign: activePilot.state.callsign,
          targetCallsign: target.state.callsign,
        });
      } else if (msg.type === 'respawn') {
        const spec = SHIP_SPECS[activePilot.state.shipId];
        activePilot.state.shield = spec.stats.maxShield;
        activePilot.state.hull = spec.stats.maxHull;
        activePilot.state.alive = true;
      }
    });

    ws.on('close', leaveCurrentRoom);
    ws.on('error', leaveCurrentRoom);
  });

  // Authoritative 15Hz room simulation tick (shield regeneration, arena timers, state snapshots)
  const TICK_MS = 66;
  setInterval(() => {
    const now = Date.now();
    const dt = TICK_MS / 1000;

    for (const room of Object.values(rooms)) {
      if (room.pilots.size === 0) continue;

      for (const pilot of room.pilots.values()) {
        if (pilot.state.alive && now - pilot.lastHitTime > 4000) {
          pilot.state.shield = Math.min(
            pilot.state.maxShield,
            pilot.state.shield + 14 * dt
          );
        }
      }

      if (room.mode !== 'open-world') {
        room.matchTimeRemaining = Math.max(0, room.matchTimeRemaining - dt);
        if (room.matchTimeRemaining <= 0) {
          let winner = 'DRAW';
          if (room.mode === 'arena-tdm') {
            winner =
              room.teamAlphaScore > room.teamOmegaScore
                ? 'ALPHA SQUADRON'
                : room.teamOmegaScore > room.teamAlphaScore
                ? 'OMEGA SQUADRON'
                : 'DRAW';
          } else {
            let best: ConnectedPilot | null = null;
            for (const p of room.pilots.values()) {
              if (!best || p.state.kills > best.state.kills) best = p;
            }
            if (best) winner = best.state.callsign;
          }
          broadcastRoom(room, {
            type: 'match_end',
            winner,
            teamAlphaScore: room.teamAlphaScore,
            teamOmegaScore: room.teamOmegaScore,
          });
          room.matchTimeRemaining = 240;
          room.teamAlphaScore = 0;
          room.teamOmegaScore = 0;
          for (const p of room.pilots.values()) {
            p.state.kills = 0;
          }
        }
      }

      broadcastRoom(room, {
        type: 'snapshot',
        serverTime: now,
        matchTimeRemaining: room.matchTimeRemaining,
        teamAlphaScore: room.teamAlphaScore,
        teamOmegaScore: room.teamOmegaScore,
        players: Array.from(room.pilots.values()).map((p) => p.state),
      });
    }
  }, TICK_MS);

  // Mount Vite dev middleware in development or static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ASTRION server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
