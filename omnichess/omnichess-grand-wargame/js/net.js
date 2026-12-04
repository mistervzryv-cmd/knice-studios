/**
 * OmniChess: Grand Wargame — Zero-Backend P2P Online Multiplayer (PeerJS CDN)
 * Supports Host / Join via shareable #room=XXXX URL hashes across 2–8 players.
 * Degrades gracefully when offline or when PeerJS CDN is unavailable.
 */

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
  }

  isPeerAvailable() {
    return typeof window !== 'undefined' && typeof window.Peer === 'function';
  }

  isOnline() {
    return this.role === 'host' || this.role === 'guest';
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
        connectedCount: this.getConnectedCount()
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

  hostRoom(getConfigFn) {
    this.disconnect();
    if (!this.isPeerAvailable()) {
      this.status = 'unavailable';
      this._emitStatus();
      return;
    }

    const code = OnlineRoomManager.generateRoomCode();
    this.roomCode = code;
    this.role = 'host';
    this.localFactionId = 0;
    this.status = 'connecting';
    this._emitStatus();

    const peerId = `omnichess-${code.toLowerCase()}`;
    this.peer = new window.Peer(peerId);

    this.peer.on('open', () => {
      this.status = 'hosting';
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `#room=${code}`);
      }
      this._emitStatus();
    });

    this.peer.on('connection', (conn) => {
      conn.on('open', () => {
        const cfg = getConfigFn ? getConfigFn() : null;
        // Assign next unoccupied human/AI slot > 0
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
      this.status = 'unavailable';
      this._emitStatus();
    });
  }

  joinRoom(rawCode) {
    this.disconnect();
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
    this._emitStatus();

    this.peer = new window.Peer();
    this.peer.on('open', () => {
      const hostId = `omnichess-${code.toLowerCase()}`;
      const conn = this.peer.connect(hostId, { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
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
      this.status = 'unavailable';
      this._emitStatus();
    });
  }

  _handleIncomingFromGuest(peerId, msg) {
    if (!msg || typeof msg !== 'object') return;
    const entry = this.connections.get(peerId);
    if (!entry) return;

    // Host relays authoritative action packet to all other peers and local game
    if (msg.type === 'ACTION_PACKET') {
      msg.senderSlot = entry.factionId;
      this.broadcast(msg, peerId);
      if (this.handlers.onActionPacket) this.handlers.onActionPacket(msg);
    }
  }

  _handleIncomingFromHost(msg) {
    if (!msg || typeof msg !== 'object') return;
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

  disconnect() {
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
    if (typeof window !== 'undefined' && window.location.hash.includes('room=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    this._emitStatus();
  }
}
