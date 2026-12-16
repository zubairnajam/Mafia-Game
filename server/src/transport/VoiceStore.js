'use strict';

const crypto = require('crypto');

/**
 * Holds recorded voice clips in memory, apart from the chat itself. Chat entries only carry
 * a clip id, so nobody downloads audio until they press play.
 * The oldest clips are dropped when a room, or the whole server, reaches its limit.
 */
class VoiceStore {
  constructor({ perRoom, totalBytes }) {
    this.perRoom = perRoom;
    this.totalBytes = totalBytes;
    this.bytes = 0;
    /** @type {Map<string, {roomId: string, mime: string, data: Buffer}>} oldest first */
    this.clips = new Map();
    /** @type {Map<string, string[]>} room -> its clip ids, oldest first */
    this.byRoom = new Map();
  }

  add(roomId, mime, data) {
    const id = crypto.randomUUID();
    // Copy: the incoming buffer may be a slice of a larger network buffer.
    this.clips.set(id, { roomId, mime, data: Buffer.from(data) });
    this.bytes += data.length;
    const ids = this.byRoom.get(roomId) ?? [];
    ids.push(id);
    this.byRoom.set(roomId, ids);
    if (ids.length > this.perRoom) this._drop(ids[0]);
    while (this.bytes > this.totalBytes && this.clips.size > 1) this._drop(this.clips.keys().next().value);
    return id;
  }

  /** Clips can only be fetched from inside the room they were sent in. */
  get(roomId, id) {
    const clip = this.clips.get(id);
    return clip && clip.roomId === roomId ? clip : null;
  }

  dropRoom(roomId) {
    for (const id of [...(this.byRoom.get(roomId) ?? [])]) this._drop(id);
  }

  _drop(id) {
    const clip = this.clips.get(id);
    if (!clip) return;
    this.clips.delete(id);
    this.bytes -= clip.data.length;
    const ids = this.byRoom.get(clip.roomId).filter((x) => x !== id);
    if (ids.length) this.byRoom.set(clip.roomId, ids);
    else this.byRoom.delete(clip.roomId);
  }
}

module.exports = VoiceStore;
