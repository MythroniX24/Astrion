import type {
  ClientWsMessage,
  GameMode,
  LiveryId,
  RemotePilotState,
  ServerWsMessage,
  ShipId,
} from '../../shared/types/game';

export interface NetworkCallbacks {
  onConnected: (playerId: string, team: 'none' | 'alpha' | 'omega', matchTime: number) => void;
  onDisconnected: () => void;
  onSnapshot: (
    players: RemotePilotState[],
    matchTimeRemaining: number,
    teamAlphaScore: number,
    teamOmegaScore: number
  ) => void;
  onRemoteFire: (
    shooterId: string,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    color: string
  ) => void;
  onDamageEvent: (ev: {
    targetId: string;
    attackerId: string;
    shield: number;
    hull: number;
    killed: boolean;
    attackerCallsign: string;
    targetCallsign: string;
  }) => void;
  onMatchEnd: (winner: string, alphaScore: number, omegaScore: number) => void;
}

/**
 * Real-time WebSocket multiplayer client connecting to the authoritative ASTRION room server.
 * Handles auto-reconnect, room switching, 20Hz quantized state broadcasts, and combat events.
 */
export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private disposed = false;
  private currentMode: GameMode = 'open-world';
  private callsign = 'VANGUARD-01';
  private shipId: ShipId = 'vanguard';
  private liveryId: LiveryId = 'astrion-cobalt';
  public playerId: string | null = null;
  public connected = false;

  constructor(private readonly callbacks: NetworkCallbacks) {}

  public connect(mode: GameMode, callsign: string, shipId: ShipId, liveryId: LiveryId) {
    this.currentMode = mode;
    this.callsign = callsign;
    this.shipId = shipId;
    this.liveryId = liveryId;
    this.disposed = false;
    this.openSocket();
  }

  private openSocket() {
    if (this.disposed) return;
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.send({
          type: 'join',
          mode: this.currentMode,
          callsign: this.callsign,
          shipId: this.shipId,
          liveryId: this.liveryId,
        });
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as ServerWsMessage;
          this.handleMessage(msg);
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.connected = false;
        this.callbacks.onDisconnected();
        if (!this.disposed) {
          this.reconnectTimer = window.setTimeout(() => this.openSocket(), 2500);
        }
      };

      ws.onerror = () => {
        // Error leads into onclose auto-reconnect
      };
    } catch {
      this.connected = false;
    }
  }

  private handleMessage(msg: ServerWsMessage) {
    switch (msg.type) {
      case 'welcome':
        this.playerId = msg.playerId;
        this.callbacks.onConnected(msg.playerId, msg.team, msg.matchTimeRemaining);
        this.callbacks.onSnapshot(msg.players, msg.matchTimeRemaining, 0, 0);
        break;
      case 'snapshot':
        this.callbacks.onSnapshot(
          msg.players,
          msg.matchTimeRemaining,
          msg.teamAlphaScore,
          msg.teamOmegaScore
        );
        break;
      case 'fire':
        this.callbacks.onRemoteFire(
          msg.shooterId,
          msg.ox,
          msg.oy,
          msg.oz,
          msg.dx,
          msg.dy,
          msg.dz,
          msg.color
        );
        break;
      case 'damage':
        this.callbacks.onDamageEvent(msg);
        break;
      case 'match_end':
        this.callbacks.onMatchEnd(msg.winner, msg.teamAlphaScore, msg.teamOmegaScore);
        break;
    }
  }

  public send(msg: ClientWsMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public switchMode(mode: GameMode) {
    this.currentMode = mode;
    this.send({
      type: 'join',
      mode,
      callsign: this.callsign,
      shipId: this.shipId,
      liveryId: this.liveryId,
    });
  }

  public updateLoadout(shipId: ShipId, liveryId: LiveryId, callsign: string) {
    this.shipId = shipId;
    this.liveryId = liveryId;
    this.callsign = callsign;
    this.send({ type: 'loadout', shipId, liveryId, callsign });
  }

  public dispose() {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}
