'use strict';

// End-to-end: real server process + many concurrent socket clients.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3999;
const URL = `http://localhost:${PORT}`;
const ROOMS = 25;
const PER_ROOM = 6; // 150 concurrent players

const emit = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const connect = () => new Promise((res, rej) => {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  s.once('connect', () => res(s));
  s.once('connect_error', rej);
});

test(`${ROOMS * PER_ROOM} concurrent players across ${ROOMS} rooms`, async (t) => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), T_MAFIA: '400', T_DETECTIVE: '300', T_DOCTOR: '300' },
    stdio: 'ignore',
  });
  t.after(() => srv.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${URL}/health`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }

  const sockets = [];
  const started = Date.now();
  await Promise.all(Array.from({ length: ROOMS }, async (_, r) => {
    const host = await connect();
    sockets.push(host);
    const created = await emit(host, 'room:create', { name: `Host${r}` });
    assert.ok(created.ok, created.error);
    const { code } = created.session;
    for (let i = 1; i < PER_ROOM; i++) {
      const s = await connect();
      sockets.push(s);
      const j = await emit(s, 'room:join', { code, name: `P${r}x${i}` });
      assert.ok(j.ok, j.error);
    }
    const states = [];
    host.on('state', (v) => states.push(v.status));
    const st = await emit(host, 'game:start', {});
    assert.ok(st.ok, st.error);
    // phases advance by timers even if nobody acts
    await new Promise((res) => setTimeout(res, 1500));
    assert.ok(states.includes('MAFIA_TURN'));
    assert.ok(states.includes('RESOLVING') || states.includes('DAY'), states.join(','));
  }));

  const health = await (await fetch(`${URL}/health`)).json();
  assert.equal(health.rooms, ROOMS);
  assert.equal(health.connected, ROOMS * PER_ROOM);

  // Reconnect with session token restores identity
  const s = await connect();
  const c = await emit(s, 'room:create', { name: 'Resumer' });
  s.disconnect();
  const s2 = await connect();
  const resumed = await emit(s2, 'room:resume', c.session);
  assert.ok(resumed.ok);
  // A second tab must not push out a connected player
  const s3 = await connect();
  assert.equal((await emit(s3, 'room:resume', { ...c.session, onlyIfFree: true })).error, 'in-use');
  // Town chat reaches others in the room, over the wire
  assert.ok((await emit(s3, 'room:join', { code: c.session.code, name: 'Friend' })).ok);
  const heard = new Promise((res) => s3.once('chat:message', res));
  assert.ok((await emit(s2, 'town:chat', { message: 'hello' })).ok);
  assert.equal((await heard).message, 'hello');
  sockets.push(s3);
  const bad = await emit(s2, 'room:resume', { ...c.session, token: 'x'.repeat(48) });
  assert.equal(bad.error, 'expired');
  sockets.push(s2);

  console.log(`  ${ROOMS * PER_ROOM} players connected & started games in ${Date.now() - started}ms`);
  sockets.forEach((x) => x.disconnect());
});
