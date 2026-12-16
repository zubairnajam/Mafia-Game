'use strict';

const RoomStore = require('../game/RoomStore');
const VoiceStore = require('./VoiceStore');

const NAME_RE = /^[\p{L}\p{N} _.'-]+$/u;

function cleanName(raw, max) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  if (!name) return { error: 'Please enter a name.' };
  if (!NAME_RE.test(name)) return { error: 'Use letters, numbers and spaces only.' };
  return { name };
}

const VOICE_MIME_RE = /^audio\/(webm|ogg|mp4)(;\s*codecs=[\w."-]+)?$/;

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;

function makeRateLimiter({ capacity, refillPerSec }) {
  let tokens = capacity;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(capacity, tokens + ((now - last) / 1000) * refillPerSec);
    last = now;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

/**
 * Wires Socket.IO to the game layer. Responsibilities:
 *  - identity: a socket is bound to (roomCode, playerId) after create/join/resume
 *  - validation + rate limiting of every inbound event
 *  - fan-out of per-player views (each player only ever receives their own view)
 */
function attachSocketHandlers(io, config) {
  /** playerId -> socketId (latest socket wins, e.g. after a reconnect) */
  const playerSockets = new Map();

  const voices = new VoiceStore(config.voice);

  const hooks = {
    onDispose(room) { voices.dropRoom(room.code); },
    onState(room, onlyIds) {
      const ids = onlyIds ?? [...room.players.keys()];
      for (const pid of ids) {
        const sid = playerSockets.get(pid);
        if (!sid) continue;
        const view = room.viewFor(pid);
        if (view) io.to(sid).emit('state', view);
      }
    },
    onAnnounce(room, announcement) {
      io.to(`room:${room.code}`).emit('announce', { ...announcement, id: Date.now() + Math.random() });
    },
    onChat(room, entry) {
      io.to(`room:${room.code}`).emit('chat:message', entry);
    },
    onPrivate(room, playerId, event, data) {
      const sid = playerSockets.get(playerId);
      if (sid) io.to(sid).emit(event, data);
    },
  };

  const store = new RoomStore({ timing: config.timing, limits: config.limits, cleanup: config.cleanup, hooks });
  store.startSweeper();

  io.on('connection', (socket) => {
    const allow = makeRateLimiter(config.rateLimit);

    const bind = (room, player) => {
      unbind();
      socket.data.code = room.code;
      socket.data.playerId = player.id;
      socket.join(`room:${room.code}`);
      const prev = playerSockets.get(player.id);
      if (prev && prev !== socket.id) {
        io.to(prev).emit('session:replaced');
        io.in(prev).socketsLeave(`room:${room.code}`);
      }
      playerSockets.set(player.id, socket.id);
      socket.emit('chat:history', room.townMessages);
    };

    const unbind = () => {
      const { code, playerId } = socket.data;
      if (!code) return;
      socket.leave(`room:${code}`);
      if (playerSockets.get(playerId) === socket.id) playerSockets.delete(playerId);
      socket.data.code = null;
      socket.data.playerId = null;
    };

    const current = () => {
      const room = store.get(socket.data.code);
      const player = room?.players.get(socket.data.playerId);
      // Only the latest socket owns a seat; a replaced tab can no longer act for the player.
      return room && player && playerSockets.get(player.id) === socket.id ? { room, player } : null;
    };

    /** One socket = one seat: entering a new room gives up the old seat. */
    const leaveCurrent = () => {
      const ctx = current();
      unbind();
      if (ctx) ctx.room.removePlayer(ctx.player.id);
    };

    const session = (room, player) => ({ code: room.code, playerId: player.id, token: player.token });

    /** Register a handler with rate limiting, error isolation and a uniform ack. */
    const on = (event, handler) => {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        if (!allow()) return reply({ error: 'Slow down a little.' });
        try {
          reply(handler(payload ?? {}) || { ok: true });
        } catch (err) {
          console.error(`[socket] ${event} failed`, err);
          reply({ error: 'Something went wrong.' });
        }
      });
    };

    const inRoom = (fn) => (payload) => {
      const ctx = current();
      if (!ctx) return { error: 'You are not in a room.' };
      ctx.room.touch();
      const res = fn(ctx, payload);
      return res?.error ? res : { ok: true };
    };

    on('room:create', ({ name }) => {
      const n = cleanName(name, config.limits.nameMaxLength);
      if (n.error) return n;
      const { room, error } = store.create();
      if (error) return { error };
      const { player } = room.addPlayer(n.name);
      leaveCurrent();
      bind(room, player);
      hooks.onState(room, [player.id]);
      return { ok: true, session: session(room, player) };
    });

    on('room:join', ({ code, name }) => {
      const n = cleanName(name, config.limits.nameMaxLength);
      if (n.error) return n;
      const room = store.get(code);
      if (!room) return { error: 'Room not found. Check the code.' };
      const res = room.addPlayer(n.name);
      if (res.error) return { error: res.error };
      leaveCurrent();
      bind(room, res.player);
      hooks.onState(room, [res.player.id]);
      return { ok: true, session: session(room, res.player) };
    });

    // onlyIfFree: used when a NEW tab finds a seat saved by another tab. It may reclaim an
    // empty seat, but must never push out a player who is still connected.
    on('room:resume', ({ code, playerId, token, onlyIfFree }) => {
      const room = store.get(code);
      if (!room || !isId(playerId)) return { error: 'expired' };
      const player = room.authenticate(playerId, token);
      if (!player) return { error: 'expired' };
      if (onlyIfFree && player.connected) return { error: 'in-use' };
      bind(room, player);
      room.setConnected(player.id, true); // emits state to everyone, incl. this socket
      return { ok: true, session: session(room, player) };
    });

    on('room:leave', () => {
      leaveCurrent();
      return { ok: true };
    });

    on('room:settings', inRoom(({ room, player }, p) => room.updateSettings(player.id, p)));
    on('room:remove', inRoom(({ room, player }, { playerId }) => (isId(playerId) ? room.removeOffline(player.id, playerId) : { error: 'Invalid player.' })));
    on('town:chat', inRoom(({ room, player }, { message }) => room.townChat(player.id, message)));
    on('town:voice', inRoom(({ room, player }, { data, mime, duration, nonce }) => {
      // A retry after a lost reply must not post the same clip twice.
      if (isId(nonce) && player.lastVoiceNonce === nonce) return {};
      const closed = room.townChatError(player.id);
      if (closed) return closed;
      if (!Buffer.isBuffer(data) || data.length === 0 || typeof mime !== 'string' || !VOICE_MIME_RE.test(mime)) {
        return { error: 'That recording could not be sent.' };
      }
      if (data.length > config.voice.maxBytes) return { error: 'That recording is too long.' };
      const now = Date.now();
      if (now - (player.lastVoiceAt ?? 0) < config.voice.minGapMs) return { error: 'Wait a moment before sending another voice message.' };
      player.lastVoiceAt = now;
      player.lastVoiceNonce = nonce;
      const seconds = Math.min(config.voice.maxSeconds, Math.max(1, Math.round(Number(duration)) || 1));
      return room.townVoice(player.id, { id: voices.add(room.code, mime, data), duration: seconds });
    }));
    on('voice:get', ({ id }) => {
      const ctx = current();
      if (!ctx) return { error: 'You are not in a room.' };
      const clip = isId(id) ? voices.get(ctx.room.code, id) : null;
      return clip ? { ok: true, mime: clip.mime, data: clip.data } : { error: 'This voice message is no longer available.' };
    });
    on('game:start', inRoom(({ room, player }) => room.start(player.id)));
    on('game:return', inRoom(({ room, player }) => room.returnToLobby(player.id)));
    on('game:night', inRoom(({ room, player }, { targetId }) => (isId(targetId) ? room.nightAction(player.id, targetId) : { error: 'Invalid target.' })));
    on('game:vote', inRoom(({ room, player }, { targetId }) => (isId(targetId) ? room.vote(player.id, targetId) : { error: 'Invalid vote.' })));
    on('mafia:chat', inRoom(({ room, player }, { message }) => room.mafiaChat(player.id, message)));

    socket.on('disconnect', () => {
      const ctx = current();
      unbind();
      if (ctx) ctx.room.setConnected(ctx.player.id, false);
    });
  });

  return store;
}

module.exports = { attachSocketHandlers, cleanName };
