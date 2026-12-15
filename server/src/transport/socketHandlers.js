'use strict';

const RoomStore = require('../game/RoomStore');

const NAME_RE = /^[\p{L}\p{N} _.'-]+$/u;

function cleanName(raw, max) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  if (!name) return { error: 'Please enter a name.' };
  if (!NAME_RE.test(name)) return { error: 'Use letters, numbers and spaces only.' };
  return { name };
}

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

  const hooks = {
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
      if (prev && prev !== socket.id) io.to(prev).emit('session:replaced');
      playerSockets.set(player.id, socket.id);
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
      return room && player ? { room, player } : null;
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
      bind(room, res.player);
      hooks.onState(room, [res.player.id]);
      return { ok: true, session: session(room, res.player) };
    });

    on('room:resume', ({ code, playerId, token }) => {
      const room = store.get(code);
      if (!room || !isId(playerId)) return { error: 'expired' };
      const player = room.authenticate(playerId, token);
      if (!player) return { error: 'expired' };
      bind(room, player);
      room.setConnected(player.id, true); // emits state to everyone, incl. this socket
      return { ok: true, session: session(room, player) };
    });

    on('room:leave', () => {
      const ctx = current();
      unbind();
      if (ctx) ctx.room.removePlayer(ctx.player.id);
      return { ok: true };
    });

    on('room:settings', inRoom(({ room, player }, p) => room.updateSettings(player.id, p)));
    on('game:start', inRoom(({ room, player }) => room.start(player.id)));
    on('game:return', inRoom(({ room, player }) => room.returnToLobby(player.id)));
    on('game:night', inRoom(({ room, player }, { targetId }) => (isId(targetId) ? room.nightAction(player.id, targetId) : { error: 'Invalid target.' })));
    on('game:vote', inRoom(({ room, player }, { targetId }) => (isId(targetId) ? room.vote(player.id, targetId) : { error: 'Invalid vote.' })));
    on('mafia:chat', inRoom(({ room, player }, { message }) => room.mafiaChat(player.id, message)));

    socket.on('disconnect', () => {
      const ctx = current();
      const stillOwner = ctx && playerSockets.get(ctx.player.id) === socket.id;
      unbind();
      if (stillOwner) ctx.room.setConnected(ctx.player.id, false);
    });
  });

  return store;
}

module.exports = { attachSocketHandlers, cleanName };
