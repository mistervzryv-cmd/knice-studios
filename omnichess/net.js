/**
 * OmniChess: Grand Wargame — Zero-Backend P2P Online Multiplayer (PeerJS CDN)
 * Supports Host / Join via shareable #room=XXXX URL hashes across 2–8 players.
 * Degrades gracefully when offline or when PeerJS CDN is unavailable.
 */

const LAST_ROOM_KEY = 'omnichess_last_room_v1';

export class OnlineRoomManager {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.peer = null;
    this.role = null; // null | 'host' | 'guest'
    this.roomCode = null;
    this.localFactionId = null;
    this.connections = new Map(); // peerId -> { conn, factionId }
    this.hostConn = null;
    this.status = 'offline'; // 'offline' | 'connecting' | 'hosting' | 'joined' | 'unavailable'
    this.latencyMs = null;
    this._pingTimer = null;
    this._lastPingSentAt = 0;
  }

  _saveLastRoom(code, role) {
    if (!code) return;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ code: String(code).toUpperCase(), role: role || 'guest', savedAt: Date.now() }));
      }
    } catch {}
  }

  getLastRoomInfo() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(LAST_ROOM_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.code ? parsed : null;
    } catch {
      return null;
    }
  }

  clearLastRoom() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(LAST_ROOM_KEY);
    } catch {}
  }

  _startPingLoop() {
    this._stopPingLoop();
    this._pingTimer = setInterval(() => {
      if (this.role === 'guest' && this.hostConn?.open) {
        this._lastPingSentAt = Date.now();
        this.hostConn.send({ type: 'PING', ts: this._lastPingSentAt });
      } else if (this.role === 'host' && this.connections.size > 0) {
        this._lastPingSentAt = Date.now();
        for (const entry of this.connections.values()) {
          if (entry.conn?.open) entry.conn.send({ type: 'PING', ts: this._lastPingSentAt });
        }
      }
    }, 4500);
  }

  _stopPingLoop() {
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
    this.latencyMs = null;
  }

  isPeerAvailable() {
    return typeof window !== 'undefined' && typeof window.Peer === 'function';
  }

  isOnline() {
    return (
      (this.role === 'host' || this.role === 'guest') &&
      this.status !== 'unavailable' &&
      this.status !== 'offline'
    );
  }

  isHost() {
    return this.role === 'host';
  }

  getConnectedCount() {
    if (this.role === 'host') return 1 + this.connections.size;
    if (this.role === 'guest' && this.hostConn?.open) return 2;
    return 1;
  }

  _emitStatus() {
    if (this.handlers.onStatus) {
      this.handlers.onStatus({
        status: this.status,
        role: this.role,
        roomCode: this.roomCode,
        localFactionId: this.localFactionId,
        connectedCount: this.getConnectedCount(),
        latencyMs: this.latencyMs,
        lastRoom: this.getLastRoomInfo()
      });
    }
  }

  static generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'OMNI-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  static getHashRoomCode() {
    if (typeof window === 'undefined') return null;
    const m = window.location.hash.match(/room=([A-Z0-9-]+)/i);
    return m ? m[1].toUpperCase() : null;
  }

  getInviteUrl() {
    if (typeof window === 'undefined' || !this.roomCode) return '';
    const base = window.location.href.split('#')[0];
    return `${base}#room=${this.roomCode}`;
  }

  hostRoom(getConfigFn, requestedCode = null) {
    this.disconnect({ keepHash: true });
    if (!this.isPeerAvailable()) {
      this.status = 'unavailable';
      this._emitStatus();
      return;
    }

    const cleanReq = requestedCode ? String(requestedCode).trim().toUpperCase().replace(/^#?ROOM=/i, '') : '';
    const code = cleanReq || OnlineRoomManager.generateRoomCode();
    this.roomCode = code;
    this.role = 'host';
    this.localFactionId = 0;
    this.status = 'connecting';
    this._saveLastRoom(code, 'host');
    this._emitStatus();

    const peerId = `omnichess-${code.toLowerCase()}`;
    this.peer = new window.Peer(peerId);

    this.peer.on('open', () => {
      this.status = 'hosting';
      this._startPingLoop();
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `#room=${code}`);
      }
      this._emitStatus();
    });

    this.peer.on('connection', (conn) => {
      conn.on('open', () => {
        const cfg = getConfigFn ? getConfigFn() : null;
        const used = new Set([0, ...[...this.connections.values()].map((c) => c.factionId)]);
        let assignedSlot = 1;
        const maxSlots = cfg?.playerCount || 8;
        while (used.has(assignedSlot) && assignedSlot < maxSlots - 1) assignedSlot++;

        this.connections.set(conn.peer, { conn, factionId: assignedSlot });
        if (cfg && cfg.players[assignedSlot]) {
          cfg.players[assignedSlot].isAI = false;
        }
        conn.send({
          type: 'WELCOME',
          roomCode: this.roomCode,
          assignedSlot,
          config: cfg
        });
        this.broadcast({ type: 'LOBBY_SYNC', config: cfg }, conn.peer);
        if (this.handlers.onLobbyUpdate) this.handlers.onLobbyUpdate(cfg);
        this._emitStatus();
      });

      conn.on('data', (msg) => this._handleIncomingFromGuest(conn.peer, msg));
      conn.on('close', () => {
        this.connections.delete(conn.peer);
        this._emitStatus();
      });
    });

    this.peer.on('error', () => {
      this._stopPingLoop();
      try { this.peer?.destroy(); } catch {}
      this.peer = null;
      this.hostConn = null;
      this.connections.clear();
      this.role = null;
      this.roomCode = null;
      this.localFactionId = null;
      this.status = 'unavailable';
      this._emitStatus();
    });
  }

  rejoinLastRoom(getConfigFn) {
    const last = this.getLastRoomInfo();
    if (!last || !last.code) return false;
    if (last.role === 'host') {
      this.hostRoom(getConfigFn, last.code);
    } else {
      this.joinRoom(last.code);
    }
    return true;
  }

  joinRoom(rawCode) {
    this.disconnect({ keepHash: true });
    if (!this.isPeerAvailable()) {
      this.status = 'unavailable';
      this._emitStatus();
      return;
    }
    const code = String(rawCode || '').trim().toUpperCase().replace(/^#?ROOM=/i, '');
    if (!code) return;

    this.roomCode = code;
    this.role = 'guest';
    this.status = 'connecting';
    this._saveLastRoom(code, 'guest');
    this._emitStatus();

    this.peer = new window.Peer();
    this.peer.on('open', () => {
      const hostId = `omnichess-${code.toLowerCase()}`;
      const conn = this.peer.connect(hostId, { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
        this._startPingLoop();
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', `#room=${code}`);
        }
        this._emitStatus();
      });

      conn.on('data', (msg) => this._handleIncomingFromHost(msg));
      conn.on('close', () => {
        this.disconnect();
      });
    });

    this.peer.on('error', () => {
      this._stopPingLoop();
      try { this.peer?.destroy(); } catch {}
      this.peer = null;
      this.hostConn = null;
      this.connections.clear();
      this.role = null;
      this.roomCode = null;
      this.localFactionId = null;
      this.status = 'unavailable';
      this._emitStatus();
    });
  }

  _handleIncomingFromGuest(peerId, msg) {
    if (!msg || typeof msg !== 'object') return;
    const entry = this.connections.get(peerId);
    if (!entry) return;

    if (msg.type === 'PING') {
      if (entry.conn?.open) entry.conn.send({ type: 'PONG', ts: msg.ts });
      return;
    }
    if (msg.type === 'PONG' && typeof msg.ts === 'number') {
      this.latencyMs = Math.max(1, Date.now() - msg.ts);
      this._emitStatus();
      return;
    }

    // Host relays authoritative action packet to all other peers and local game
    if (msg.type === 'ACTION_PACKET') {
      msg.senderSlot = entry.factionId;
      this.broadcast(msg, peerId);
      if (this.handlers.onActionPacket) this.handlers.onActionPacket(msg);
    }
  }

  _handleIncomingFromHost(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'PING') {
      if (this.hostConn?.open) this.hostConn.send({ type: 'PONG', ts: msg.ts });
      return;
    }
    if (msg.type === 'PONG' && typeof msg.ts === 'number') {
      this.latencyMs = Math.max(1, Date.now() - msg.ts);
      this._emitStatus();
      return;
    }
    if (msg.type === 'WELCOME') {
      this.localFactionId = msg.assignedSlot;
      this.status = 'joined';
      if (this.handlers.onLobbyUpdate && msg.config) this.handlers.onLobbyUpdate(msg.config);
      this._emitStatus();
    } else if (msg.type === 'LOBBY_SYNC') {
      if (this.handlers.onLobbyUpdate && msg.config) this.handlers.onLobbyUpdate(msg.config);
    } else if (msg.type === 'START_MATCH') {
      if (this.handlers.onStartMatch) this.handlers.onStartMatch(msg.config);
    } else if (msg.type === 'ACTION_PACKET') {
      if (this.handlers.onActionPacket) this.handlers.onActionPacket(msg);
    }
  }

  broadcast(msg, excludePeerId = null) {
    for (const [pid, entry] of this.connections.entries()) {
      if (pid === excludePeerId) continue;
      if (entry.conn?.open) entry.conn.send(msg);
    }
  }

  broadcastLobby(config) {
    if (this.role === 'host') {
      this.broadcast({ type: 'LOBBY_SYNC', config });
    }
  }

  broadcastStartMatch(config) {
    if (this.role === 'host') {
      this.broadcast({ type: 'START_MATCH', config });
    }
  }

  sendActionPacket(payload) {
    const msg = { type: 'ACTION_PACKET', ...payload };
    if (this.role === 'host') {
      this.broadcast(msg);
    } else if (this.role === 'guest' && this.hostConn?.open) {
      this.hostConn.send(msg);
    }
  }

  disconnect({ keepHash = false } = {}) {
    this._stopPingLoop();
    for (const entry of this.connections.values()) {
      try { entry.conn.close(); } catch {}
    }
    this.connections.clear();
    if (this.hostConn) {
      try { this.hostConn.close(); } catch {}
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.role = null;
    this.roomCode = null;
    this.localFactionId = null;
    this.status = 'offline';
    if (!keepHash && typeof window !== 'undefined' && window.location.hash.includes('room=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    this._emitStatus();
  }
}
