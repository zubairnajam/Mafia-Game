'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Room = require('../src/game/Room');
const { isMafia } = require('../src/game/constants');

const timing = {
  mafiaTurn: 200, detectiveTurn: 200, doctorTurn: 200, dayVote: 300,
  ghostTurn: 20, announcement: 10, tension: 10, phaseIntro: 10,
};
const limits = { minPlayers: 4, maxPlayersPerRoom: 20, chatMaxLength: 200, chatHistory: 50 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function makeRoom() {
  const events = { announce: [], priv: [] };
  const room = new Room({
    code: 'TEST', timing, limits,
    hooks: {
      onState() {},
      onAnnounce(_r, a) { events.announce.push(a); },
      onPrivate(_r, id, evt, data) { events.priv.push({ id, evt, data }); },
    },
  });
  const ids = ['A', 'B', 'C', 'D', 'E'].map((n) => room.addPlayer(n).player.id);
  return { room, ids, events };
}

const byRole = (room, pred) => [...room.players.values()].filter((p) => pred(p.role));

test('only host can start; needs min players', () => {
  const r = new Room({ code: 'X', timing, limits, hooks: { onState() {}, onAnnounce() {}, onPrivate() {} } });
  const a = r.addPlayer('A').player.id;
  r.addPlayer('B');
  assert.ok(r.start(a).error);
  r.addPlayer('C'); const d = r.addPlayer('D').player.id;
  assert.ok(r.start(d).error);
  assert.deepEqual(r.start(a), {});
  assert.equal(r.status, 'MAFIA_TURN');
  r.dispose();
});

test('duplicate names rejected; no joins after start', () => {
  const { room, ids } = makeRoom();
  assert.ok(room.addPlayer('a').error);
  room.start(ids[0]);
  assert.ok(room.addPlayer('Z').error);
  room.dispose();
});

test('roles: 1 mafia, 1 doctor, 1 detective for 5 players; views hide roles', () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  assert.equal(byRole(room, isMafia).length, 1);
  assert.equal(byRole(room, (r) => r === 'DOCTOR').length, 1);
  assert.equal(byRole(room, (r) => r === 'DETECTIVE').length, 1);
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  const view = room.viewFor(civ.id);
  assert.equal(view.players.filter((p) => p.role).length, 1); // only self
  assert.equal(view.phaseEndsAt, null); // non-acting players never see night deadlines
  assert.equal(JSON.stringify(view).includes('nightActions'), false);
  room.dispose();
});

test('wrong-turn and invalid actions are rejected', () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  assert.ok(room.nightAction(doc.id, mafia.id).error); // not doctor's turn
  assert.ok(room.nightAction(mafia.id, mafia.id).error); // own family
  assert.ok(room.vote(mafia.id, doc.id).error); // not day
  room.dispose();
});

test('full night: mafia kill, doctor save fails on other target, day begins', async () => {
  const { room, ids, events } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];

  assert.deepEqual(room.nightAction(mafia.id, civ.id), {});
  assert.equal(room.status, 'DETECTIVE_TURN');
  assert.deepEqual(room.nightAction(det.id, mafia.id), {});
  assert.equal(events.priv[0].data.isMafia, true);
  assert.equal(room.status, 'DOCTOR_TURN');
  assert.deepEqual(room.nightAction(doc.id, doc.id), {});
  assert.equal(room.status, 'RESOLVING');
  assert.equal(civ.isAlive, false);
  await wait(80);
  assert.equal(room.status, 'DAY');
  room.dispose();
});

test('doctor save prevents death', async () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  room.nightAction(mafia.id, civ.id);
  room.nightAction(det.id, civ.id);
  room.nightAction(doc.id, civ.id);
  assert.equal(civ.isAlive, true);
  room.dispose();
});

test('AFK players cannot stall the game (timeouts advance phases)', async () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  await wait(200 + 200 + 200 + 100);
  assert.equal(room.status, 'DAY');
  room.dispose();
});

test('voting out the only mafia ends the game for town', async () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  room.nightAction(mafia.id, civ.id);
  room.nightAction(det.id, civ.id);
  room.nightAction(doc.id, civ.id); // saved
  await wait(80);
  assert.equal(room.status, 'DAY');
  for (const p of room.players.values()) {
    if (p.id === mafia.id) room.vote(p.id, det.id);
    else assert.deepEqual(room.vote(p.id, mafia.id), {});
  }
  await wait(30);
  assert.equal(room.status, 'END');
  assert.equal(room.winner, 'TOWN');
  assert.ok(room.viewFor(civ.id).players.every((p) => p.role)); // roles revealed
  assert.deepEqual(room.returnToLobby(ids[0]), {});
  assert.equal(room.status, 'LOBBY');
  room.dispose();
});

test('dead role gets a short ghost turn instead of being skipped', async () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  det.isAlive = false;
  const mafia = byRole(room, isMafia)[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  room.nightAction(mafia.id, civ.id);
  assert.equal(room.status, 'DETECTIVE_TURN');
  await wait(40);
  assert.equal(room.status, 'DOCTOR_TURN');
  room.dispose();
});

test('host migrates when host disconnects', () => {
  const { room, ids } = makeRoom();
  room.setConnected(ids[0], false);
  assert.notEqual(room.hostId, ids[0]);
  room.dispose();
});

test('authenticate rejects wrong token', () => {
  const { room, ids } = makeRoom();
  const p = room.players.get(ids[0]);
  assert.equal(room.authenticate(ids[0], 'nope'), null);
  assert.equal(room.authenticate(ids[0], p.token), p);
  room.dispose();
});

test('multiple mafia vote as a team; target locks only when all have voted', () => {
  const r = new Room({ code: 'M', timing, limits, hooks: { onState() {}, onAnnounce() {}, onPrivate() {} } });
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((n) => r.addPlayer(n).player.id);
  r.start(ids[0]);
  const mafia = byRole(r, isMafia);
  assert.equal(mafia.length, 2);
  const town = byRole(r, (x) => !isMafia(x));
  assert.deepEqual(r.nightAction(mafia[0].id, town[0].id), {});
  assert.equal(r.status, 'MAFIA_TURN'); // waits for the partner
  assert.equal(r.viewFor(mafia[1].id).votes[mafia[0].id], town[0].id); // partner sees the pick
  assert.deepEqual(r.viewFor(town[1].id).votes, {}); // town sees nothing
  r.nightAction(mafia[0].id, town[1].id); // change of mind allowed
  r.nightAction(mafia[1].id, town[1].id);
  assert.equal(r.nightActions.mafiaTarget, town[1].id);
  assert.notEqual(r.status, 'MAFIA_TURN');
  r.dispose();
});

test('mafia count: 1 up to 5 players, 2 from 6, 3 from 12', () => {
  assert.equal(Room.mafiaCountFor(4), 1);
  assert.equal(Room.mafiaCountFor(5), 1);
  assert.equal(Room.mafiaCountFor(6), 2);
  assert.equal(Room.mafiaCountFor(11), 2);
  assert.equal(Room.mafiaCountFor(12), 3);
});

test('night announcements carry the effect and target for card animations', async () => {
  const { room, ids, events } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  room.nightAction(mafia.id, civ.id);
  room.nightAction(det.id, civ.id);
  room.nightAction(doc.id, civ.id);
  const a = events.announce.find((x) => x.effect);
  assert.equal(a.effect, 'save');
  assert.equal(a.target, undefined); // the saved player stays secret
  room.dispose();
});

test('a player who is offline when the game starts keeps their seat', () => {
  const { room, ids } = makeRoom();
  room.setConnected(ids[4], false);
  assert.deepEqual(room.start(ids[0]), {});
  assert.equal(room.players.size, 5);
  assert.ok(room.players.get(ids[4]).role);
  room.dispose();
});

test('mafia chat reaches the mafia only', () => {
  const { room, ids } = makeRoom();
  room.start(ids[0]);
  const mafia = byRole(room, isMafia)[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  assert.deepEqual(room.mafiaChat(mafia.id, ' hello  there '), {});
  assert.ok(room.mafiaChat(civ.id, 'hi').error);
  assert.equal(room.viewFor(mafia.id).mafiaChat[0].message, 'hello there');
  assert.deepEqual(room.viewFor(civ.id).mafiaChat, []);
  room.dispose();
});

test('town chat: open in lobby and day, closed at night, read-only once eliminated', async () => {
  const { room, ids } = makeRoom();
  assert.deepEqual(room.townChat(ids[0], 'hi all'), {});
  room.start(ids[0]);
  assert.ok(room.townChat(ids[1], 'psst').error);
  const mafia = byRole(room, isMafia)[0];
  const det = byRole(room, (r) => r === 'DETECTIVE')[0];
  const doc = byRole(room, (r) => r === 'DOCTOR')[0];
  const civ = byRole(room, (r) => r === 'CIVILIAN')[0];
  room.nightAction(mafia.id, civ.id);
  room.nightAction(det.id, mafia.id);
  room.nightAction(doc.id, doc.id);
  await wait(80);
  assert.equal(room.status, 'DAY');
  assert.deepEqual(room.townChat(det.id, 'I checked someone'), {});
  assert.ok(room.townChat(civ.id, 'it was them').error);
  assert.deepEqual(room.townMessages.map((m) => m.kind), ['message', 'system', 'message']);
  room.dispose();
});

test('host can remove an offline player from the lobby, but not an online one', () => {
  const { room, ids } = makeRoom();
  assert.ok(room.removeOffline(ids[0], ids[1]).error);
  room.setConnected(ids[1], false);
  assert.ok(room.removeOffline(ids[2], ids[1]).error);
  assert.deepEqual(room.removeOffline(ids[0], ids[1]), {});
  assert.equal(room.players.size, 4);
  room.dispose();
});

test('voice store drops the oldest clips per room and overall, and frees closed rooms', () => {
  const VoiceStore = require('../src/transport/VoiceStore');
  const v = new VoiceStore({ perRoom: 2, totalBytes: 25 });
  const [a, b, c] = [1, 2, 3].map((n) => v.add('R1', 'audio/webm', Buffer.alloc(10, n)));
  assert.equal(v.get('R1', a), null);
  assert.ok(v.get('R1', b) && v.get('R1', c));
  assert.equal(v.get('R2', c), null);
  v.add('R2', 'audio/webm', Buffer.alloc(10));
  assert.equal(v.get('R1', b), null, 'server-wide limit');
  assert.equal(v.bytes, 20);
  v.dropRoom('R1'); v.dropRoom('R2');
  assert.equal(v.bytes, 0);
  assert.equal(v.clips.size + v.byRoom.size, 0);
});

test('voice messages follow the same rules as text: closed at night and to eliminated players', () => {
  const { room, ids } = makeRoom();
  const voice = { id: 'v', duration: 3 };
  assert.deepEqual(room.townVoice(ids[1], voice), {});
  assert.equal(room.townMessages.at(-1).senderId, ids[1]);
  room.start(ids[0]);
  assert.ok(room.townVoice(ids[1], voice).error);
  room.status = 'DAY';
  room.players.get(ids[1]).isAlive = false;
  assert.ok(room.townVoice(ids[1], voice).error);
  assert.deepEqual(room.townVoice(ids[2], voice), {});
  room.dispose();
});
