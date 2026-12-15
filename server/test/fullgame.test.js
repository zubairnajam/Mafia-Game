'use strict';

// Plays complete games through the real server using the exact events the UI sends,
// including a player reconnecting mid-game and a host rematch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3998;
const URL = `http://localhost:${PORT}`;
const emit = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const connect = () => new Promise((res, rej) => {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  s.once('connect', () => res(s));
  s.once('connect_error', rej);
});

function bot(socket, name) {
  const b = { socket, name, view: null, announcements: [] };
  socket.on('state', (v) => { b.view = v; });
  socket.on('announce', (a) => b.announcements.push(a.text));
  return b;
}

/** Each bot acts like a player clicking a random valid card. */
function act(b) {
  const v = b.view;
  if (!v || !v.me.isAlive) return;
  const others = v.players.filter((p) => p.isAlive && p.id !== v.me.id);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  if (v.status === 'DAY' && !v.votes[v.me.id] && others.length) {
    b.socket.emit('game:vote', { targetId: pick(others).id }, () => {});
  } else if (v.isActing && !v.myNightTarget) {
    let targets = others;
    if (v.status === 'MAFIA_TURN') targets = others.filter((p) => !['MAFIA', 'GODFATHER'].includes(p.role));
    if (v.status === 'DOCTOR_TURN') targets = v.players.filter((p) => p.isAlive);
    if (targets.length) b.socket.emit('game:night', { targetId: pick(targets).id }, () => {});
  }
}

test('complete games end-to-end with reconnect and rematch', { timeout: 400_000 }, async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), T_MAFIA: '1500', T_DETECTIVE: '1000', T_DOCTOR: '1000', T_DAY: '2000' },
    stdio: 'ignore',
  });
  t.after(() => srv.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${URL}/health`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }

  const names = ['Vito', 'Sonny', 'Clara', 'Luca', 'Rosa'];
  const bots = [];
  const sessions = [];
  for (const [i, n] of names.entries()) {
    const b = bot(await connect(), n);
    const res = i === 0
      ? await emit(b.socket, 'room:create', { name: n })
      : await emit(b.socket, 'room:join', { code: sessions[0].code.toLowerCase(), name: n });
    assert.ok(res.ok, res.error);
    sessions.push(res.session);
    bots.push(b);
  }
  // invalid input is rejected
  assert.ok((await emit(bots[1].socket, 'game:start', {})).error, 'non-host cannot start');
  assert.ok((await emit(bots[1].socket, 'room:join', { code: 'ZZZZ', name: 'x' })).error);
  const stray = await connect();
  assert.ok((await emit(stray, 'room:create', { name: '<script>' })).error, 'names are sanitised');
  stray.disconnect();

  for (let game = 1; game <= 2; game++) {
    assert.ok((await emit(bots[0].socket, 'game:start', {})).ok);
    let reconnected = false;
    const started = Date.now();
    while (bots[0].view.status !== 'END') {
      assert.ok(Date.now() - started < 150_000, 'game finished in time');
      bots.forEach(act);
      // Rosa's phone drops mid-game, then she returns with her saved session
      if (!reconnected && bots[0].view.status === 'DAY') {
        reconnected = true;
        bots[4].socket.disconnect();
        const s = await connect();
        const b = bot(s, 'Rosa');
        const res = await emit(s, 'room:resume', sessions[4]);
        assert.ok(res.ok, 'resume after reconnect');
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(b.view.me.name, 'Rosa');
        assert.ok(b.view.me.role, 'role survives reconnect');
        bots[4] = b;
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    const v = bots[1].view;
    assert.ok(['MAFIA', 'TOWN'].includes(v.winner));
    assert.ok(v.players.every((p) => p.role), 'all roles revealed at end');
    console.log(`  game ${game}: ${v.winner} won after ${v.round} rounds; announcements: ${bots[1].announcements.length}`);
    assert.ok((await emit(bots[0].socket, 'game:return', {})).ok);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(bots[2].view.status, 'LOBBY');
    assert.equal(bots[2].view.players.length, 5);
  }
  bots.forEach((b) => b.socket.disconnect());
});
