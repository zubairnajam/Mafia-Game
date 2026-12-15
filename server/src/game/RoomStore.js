'use strict';

const crypto = require('crypto');
const Room = require('./Room');

// No 0/O/1/I/L: codes are easy to read aloud and type on phones.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

/**
 * Owns every live Room on this process and cleans up abandoned ones.
 * This is the seam for horizontal scaling: a Redis-backed store with
 * room-affinity routing could replace it without touching Room or transport code.
 */
class RoomStore {
  constructor({ timing, limits, cleanup, hooks }) {
    this.timing = timing;
    this.limits = limits;
    this.cleanup = cleanup;
    this.hooks = hooks;
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    this._sweeper = null;
  }

  _newCode() {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  create() {
    if (this.rooms.size >= this.limits.maxRooms) return { error: 'Servers are busy. Try again shortly.' };
    const code = this._newCode();
    if (!code) return { error: 'Could not allocate a room. Try again.' };
    const room = new Room({ code, timing: this.timing, limits: this.limits, hooks: this.hooks });
    this.rooms.set(code, room);
    return { room };
  }

  get(code) {
    if (typeof code !== 'string') return undefined;
    return this.rooms.get(code.toUpperCase());
  }

  delete(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.dispose();
    this.rooms.delete(code);
  }

  sweep(now = Date.now()) {
    const { emptyRoomTtlMs, lobbyDisconnectGraceMs, maxRoomAgeMs } = this.cleanup;
    for (const [code, room] of this.rooms) {
      room.pruneDisconnected(lobbyDisconnectGraceMs, now);
      const abandoned = room.players.size === 0 || (room.emptySince && now - room.emptySince > emptyRoomTtlMs);
      const tooOld = now - room.createdAt > maxRoomAgeMs;
      if (abandoned || tooOld) this.delete(code);
    }
  }

  startSweeper() {
    this._sweeper = setInterval(() => this.sweep(), this.cleanup.sweepIntervalMs);
    this._sweeper.unref?.();
  }

  stop() {
    clearInterval(this._sweeper);
    for (const code of [...this.rooms.keys()]) this.delete(code);
  }

  stats() {
    let players = 0;
    let connected = 0;
    for (const r of this.rooms.values()) {
      players += r.players.size;
      connected += r.connectedCount();
    }
    return { rooms: this.rooms.size, players, connected };
  }
}

module.exports = RoomStore;
