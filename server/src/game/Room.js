'use strict';

const crypto = require('crypto');
const { ROLES, STATUS, NIGHT_STATUSES, isMafia } = require('./constants');

/**
 * A single game room: the authoritative state machine for one match.
 *
 * Transport-agnostic: it never touches sockets. It reports what happened through
 * injected hooks, so it can be unit-tested and later moved behind any transport
 * or persistence layer.
 *
 * hooks:
 *   onState(room, onlyPlayerIds?)       -> state changed; push per-player views
 *   onAnnounce(room, announcement)      -> cinematic text for everyone
 *   onPrivate(room, playerId, evt, data)-> private event for one player
 *   onChat(room, entry)                 -> new town-chat entry for everyone
 *   onDispose(room)                     -> room is gone; free anything kept for it
 *
 * Every phase has exactly one pending timer (this._timer); scheduling a new step
 * cancels the previous one, so there are no overlapping timer races.
 */
class Room {
  constructor({ code, timing, limits, hooks }) {
    this.code = code;
    this.timing = timing;
    this.limits = limits;
    this.hooks = hooks;

    this.createdAt = Date.now();
    this.lastActivityAt = Date.now();
    this.emptySince = null;

    this.hostId = null;
    this.status = STATUS.LOBBY;
    this.round = 0;
    this.settings = { hasDoctor: true, hasDetective: true };
    /** @type {Map<string, any>} insertion-ordered */
    this.players = new Map();

    /** Town chat: everyone in the room. Kept across rematches. */
    this.townMessages = [];

    this._resetMatchState();
    this._timer = null;
    this.disposed = false;
  }

  _resetMatchState() {
    this.winner = null;
    this.nightActions = {};
    this.votes = {};
    this.phaseEndsAt = null;
    this.phaseDurationMs = null;
    this.mafiaMessages = [];
    this.investigations = [];
    this.rolesInGame = new Set();
  }

  // ── Players ───────────────────────────────────────────────────────────────

  addPlayer(name) {
    if (this.status !== STATUS.LOBBY) return { error: 'Game already started.' };
    if (this.players.size >= this.limits.maxPlayersPerRoom) return { error: 'Room is full.' };
    const lower = name.toLowerCase();
    for (const p of this.players.values()) {
      if (p.name.toLowerCase() === lower) return { error: 'That name is taken in this room.' };
    }
    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(24).toString('hex'),
      name,
      role: null,
      isAlive: true,
      connected: true,
      disconnectedAt: null,
    };
    this.players.set(player.id, player);
    if (!this.hostId) this.hostId = player.id;
    this.touch();
    this._emitState();
    return { player };
  }

  authenticate(playerId, token) {
    const p = this.players.get(playerId);
    if (!p || p.left || typeof token !== 'string' || token.length !== p.token.length) return null;
    const ok = crypto.timingSafeEqual(Buffer.from(token), Buffer.from(p.token));
    return ok ? p : null;
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    p.disconnectedAt = connected ? null : Date.now();
    if (!connected && this.hostId === playerId) this._migrateHost();
    if (connected && !this._connectedHostExists()) this.hostId = playerId;
    this.emptySince = this.connectedCount() === 0 ? Date.now() : null;
    this.touch();
    this._emitState();
  }

  removePlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    if (this.status === STATUS.LOBBY || this.status === STATUS.END) {
      this.players.delete(playerId);
    } else {
      // Mid-game: leaving counts as forfeiting; the seat stays so roles stay consistent.
      p.left = true;
      p.connected = false;
      p.disconnectedAt = Date.now();
      if (p.isAlive) {
        p.isAlive = false;
        this.hooks.onAnnounce(this, { text: `${p.name} left the game.`, tone: 'death', durationMs: 2500 });
        if (this._checkWin()) return;
        this._maybeFinishDayVote();
      }
    }
    if (this.hostId === playerId) this._migrateHost();
    this.emptySince = this.connectedCount() === 0 ? Date.now() : null;
    this._emitState();
  }

  /** Host can free up the seat of someone who went offline in the lobby. */
  removeOffline(byId, targetId) {
    if (byId !== this.hostId) return { error: 'Only the host can do that.' };
    if (this.status !== STATUS.LOBBY) return { error: 'Game already started.' };
    const p = this.players.get(targetId);
    if (!p || p.connected) return { error: 'That player is online.' };
    this.removePlayer(targetId);
    return {};
  }

  /** Lobby housekeeping: drop players who have been disconnected too long. */
  pruneDisconnected(graceMs, now = Date.now()) {
    if (this.status !== STATUS.LOBBY) return;
    let changed = false;
    for (const p of [...this.players.values()]) {
      if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > graceMs) {
        this.players.delete(p.id);
        changed = true;
      }
    }
    if (changed) {
      if (!this.players.has(this.hostId)) this._migrateHost();
      this._emitState();
    }
  }

  _connectedHostExists() {
    const h = this.players.get(this.hostId);
    return !!(h && h.connected);
  }

  _migrateHost() {
    const next = [...this.players.values()].find((p) => p.connected && p.id !== this.hostId);
    if (next) this.hostId = next.id;
    else if (!this.players.has(this.hostId)) this.hostId = this.players.keys().next().value ?? null;
  }

  connectedCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  touch() {
    this.lastActivityAt = Date.now();
  }

  // ── Lobby actions ─────────────────────────────────────────────────────────

  updateSettings(byId, settings) {
    if (byId !== this.hostId) return { error: 'Only the host can change settings.' };
    if (this.status !== STATUS.LOBBY) return { error: 'Game already started.' };
    if (typeof settings?.hasDoctor === 'boolean') this.settings.hasDoctor = settings.hasDoctor;
    if (typeof settings?.hasDetective === 'boolean') this.settings.hasDetective = settings.hasDetective;
    this._emitState();
    return {};
  }

  start(byId) {
    if (byId !== this.hostId) return { error: 'Only the host can start the game.' };
    if (this.status !== STATUS.LOBBY) return { error: 'Game already started.' };
    const seated = [...this.players.values()].filter((p) => p.connected);
    if (seated.length < this.limits.minPlayers) {
      return { error: `Need at least ${this.limits.minPlayers} connected players.` };
    }
    // Players who are briefly offline keep their seat: they get a role and can rejoin any time.

    this._resetMatchState();
    this.round = 0;
    this._assignRoles();
    this.touch();
    this._startNight();
    return {};
  }

  returnToLobby(byId) {
    if (byId !== this.hostId) return { error: 'Only the host can do that.' };
    if (this.status !== STATUS.END) return { error: 'Game is still running.' };
    this._clearTimer();
    for (const p of [...this.players.values()]) {
      if (p.left) { this.players.delete(p.id); continue; }
      if (!p.connected) p.disconnectedAt = Date.now(); // fresh grace period in the lobby
      p.role = null;
      p.isAlive = true;
    }
    this._resetMatchState();
    this.round = 0;
    this.status = STATUS.LOBBY;
    this._emitState();
    return {};
  }

  /** 1 Mafia up to 5 players, 2 Mafia from 6 players, 3 Mafia from 12 players. */
  static mafiaCountFor(n) {
    if (n >= 12) return 3;
    if (n > 5) return 2;
    return 1;
  }

  _assignRoles() {
    const players = [...this.players.values()];
    const pool = [];
    for (let i = 0; i < Room.mafiaCountFor(players.length); i++) pool.push(ROLES.MAFIA);
    if (this.settings.hasDoctor) pool.push(ROLES.DOCTOR);
    if (this.settings.hasDetective) pool.push(ROLES.DETECTIVE);
    while (pool.length < players.length) pool.push(ROLES.CIVILIAN);
    pool.length = players.length;

    // Fisher–Yates with a CSPRNG (Array.sort(random) is biased)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    players.forEach((p, i) => {
      p.role = pool[i];
      p.isAlive = true;
    });
    this.rolesInGame = new Set(pool);
  }

  // ── Night ─────────────────────────────────────────────────────────────────

  _startNight() {
    this.round += 1;
    this.nightActions = {};
    this.votes = {};
    this.status = STATUS.MAFIA_TURN;
    this._phase(this.timing.mafiaTurn, () => this._afterMafia());
  }

  /** Mafia pick by team vote: plurality wins, ties broken at random. */
  _lockMafiaTarget() {
    const counts = new Map();
    for (const [voterId, targetId] of Object.entries(this.nightActions.mafiaVotes || {})) {
      const v = this.players.get(voterId);
      const t = this.players.get(targetId);
      if (!v?.isAlive || !t?.isAlive) continue;
      counts.set(targetId, (counts.get(targetId) || 0) + 1);
    }
    let max = 0;
    let top = [];
    for (const [id, c] of counts) {
      if (c > max) { max = c; top = [id]; } else if (c === max) top.push(id);
    }
    this.nightActions.mafiaTarget = top.length ? top[crypto.randomInt(top.length)] : null;
  }

  _afterMafia() {
    if (this.status === STATUS.MAFIA_TURN) this._lockMafiaTarget();
    if (this.rolesInGame.has(ROLES.DETECTIVE)) {
      this._roleTurn(STATUS.DETECTIVE_TURN, ROLES.DETECTIVE, this.timing.detectiveTurn, () => this._afterDetective());
    } else {
      this._afterDetective();
    }
  }

  _afterDetective() {
    if (this.rolesInGame.has(ROLES.DOCTOR)) {
      this._roleTurn(STATUS.DOCTOR_TURN, ROLES.DOCTOR, this.timing.doctorTurn, () => this._resolveNight());
    } else {
      this._resolveNight();
    }
  }

  /** A role's turn. If that role is dead, run a short "ghost turn" so nobody learns it. */
  _roleTurn(status, role, ms, next) {
    this.status = status;
    const alive = this._isRoleAlive(role);
    this._phase(alive ? ms : this.timing.ghostTurn, next);
  }

  _isRoleAlive(role) {
    for (const p of this.players.values()) if (p.role === role && p.isAlive) return true;
    return false;
  }

  nightAction(byId, targetId) {
    const actor = this.players.get(byId);
    const target = this.players.get(targetId);
    if (!actor || !actor.isAlive) return { error: 'You cannot act.' };
    if (!target || !target.isAlive) return { error: 'Invalid target.' };

    if (this.status === STATUS.MAFIA_TURN && isMafia(actor.role)) {
      if (isMafia(target.role)) return { error: 'You cannot target your own family.' };
      // Each living mafioso votes (and may change their vote until everyone has voted).
      const votes = (this.nightActions.mafiaVotes ||= {});
      votes[actor.id] = target.id;
      const aliveMafia = [...this.players.values()].filter((p) => p.isAlive && isMafia(p.role));
      if (aliveMafia.every((p) => votes[p.id])) this._afterMafia();
      else this._emitState(aliveMafia.map((p) => p.id));
      return {};
    }

    if (this.status === STATUS.DETECTIVE_TURN && actor.role === ROLES.DETECTIVE) {
      if (target.id === actor.id) return { error: 'You cannot investigate yourself.' };
      if (this.nightActions.detectiveTarget) return { error: 'Already investigated.' };
      this.nightActions.detectiveTarget = target.id;
      // Godfather (if ever enabled) appears innocent
      const guilty = isMafia(target.role) && target.role !== ROLES.GODFATHER;
      const entry = { round: this.round, targetId: target.id, targetName: target.name, isMafia: guilty };
      this.investigations.push(entry);
      this.hooks.onPrivate(this, actor.id, 'investigationResult', entry);
      this._afterDetective();
      return {};
    }

    if (this.status === STATUS.DOCTOR_TURN && actor.role === ROLES.DOCTOR) {
      if (this.nightActions.doctorTarget) return { error: 'Already protected someone.' };
      this.nightActions.doctorTarget = target.id;
      this._resolveNight();
      return {};
    }

    return { error: 'It is not your turn.' };
  }

  _resolveNight() {
    const { mafiaTarget, doctorTarget } = this.nightActions;
    const target = mafiaTarget ? this.players.get(mafiaTarget) : null;
    let step;
    if (target && mafiaTarget !== doctorTarget) {
      target.isAlive = false;
      // `effect` + `target` let clients play the matching animation on that player's card.
      step = { text: `${target.name} was eliminated last night.`, tone: 'death', effect: 'kill', target: { id: target.id, name: target.name } };
    } else if (target) {
      // No target sent: who the Mafia picked stays secret.
      step = { text: 'The Doctor saved the target. No one was eliminated.', tone: 'save', effect: 'save' };
    } else {
      step = { text: 'A quiet night. No one was eliminated.', tone: 'save' };
    }
    this.nightActions = {};
    this._sequence([step], 'day');
  }

  // ── Day ───────────────────────────────────────────────────────────────────

  _startDay() {
    this.status = STATUS.DAY;
    this.votes = {};
    this._phase(this.timing.dayVote, () => this._resolveDay());
  }

  vote(byId, targetId) {
    if (this.status !== STATUS.DAY) return { error: 'Voting is closed.' };
    const voter = this.players.get(byId);
    const target = this.players.get(targetId);
    if (!voter || !voter.isAlive) return { error: 'You cannot vote.' };
    if (!target || !target.isAlive || target.id === voter.id) return { error: 'Invalid vote.' };
    if (this.votes[voter.id]) return { error: 'You already voted.' };
    this.votes[voter.id] = target.id;
    if (!this._maybeFinishDayVote()) this._emitState();
    return {};
  }

  _maybeFinishDayVote() {
    if (this.status !== STATUS.DAY) return false;
    const alive = [...this.players.values()].filter((p) => p.isAlive);
    const allVoted = alive.every((p) => this.votes[p.id]);
    if (allVoted) {
      this._resolveDay();
      return true;
    }
    return false;
  }

  _resolveDay() {
    const counts = new Map();
    for (const [voterId, targetId] of Object.entries(this.votes)) {
      const voter = this.players.get(voterId);
      const target = this.players.get(targetId);
      if (!voter?.isAlive || !target?.isAlive) continue;
      counts.set(targetId, (counts.get(targetId) || 0) + 1);
    }
    let max = 0;
    let top = [];
    for (const [id, c] of counts) {
      if (c > max) { max = c; top = [id]; }
      else if (c === max) top.push(id);
    }
    let step;
    if (top.length === 1) {
      const out = this.players.get(top[0]);
      out.isAlive = false;
      step = { text: `${out.name} has been voted out.`, tone: 'verdict', effect: 'verdict', target: { id: out.id, name: out.name } };
    } else if (top.length === 0) {
      step = { text: 'No votes were cast. No one is voted out.', tone: 'split' };
    } else {
      step = { text: "It's a tie. No one is voted out.", tone: 'split' };
    }
    this._sequence([step], 'night');
  }

  // ── Announcement sequence → win check → next phase ───────────────────────

  _sequence(steps, nextPhase) {
    this.status = STATUS.RESOLVING;
    this.phaseEndsAt = null;
    this._emitState();
    const { announcement, tension, phaseIntro } = this.timing;

    const playSteps = (i) => {
      if (i < steps.length) {
        this.hooks.onAnnounce(this, { ...steps[i], durationMs: announcement });
        // Also log the result in town chat so there's something concrete to discuss.
        this._pushTown({ kind: 'system', message: steps[i].text });
        this._schedule(announcement, () => playSteps(i + 1));
        return;
      }
      if (this._checkWin()) return;
      this.hooks.onAnnounce(this, { text: 'The Mafia is still among you.', tone: 'tension', durationMs: tension });
      this._schedule(tension, () => {
        const intro = nextPhase === 'day'
          ? { text: `Day ${this.round}. Discuss and vote.`, tone: 'day' }
          : { text: `Night ${this.round + 1}. Everyone, close your eyes.`, tone: 'night' };
        this.hooks.onAnnounce(this, { ...intro, durationMs: phaseIntro });
        this._schedule(phaseIntro, () => (nextPhase === 'day' ? this._startDay() : this._startNight()));
      });
    };
    playSteps(0);
  }

  _checkWin() {
    if (this.status === STATUS.END || this.status === STATUS.LOBBY) return this.status === STATUS.END;
    let mafia = 0;
    let town = 0;
    for (const p of this.players.values()) {
      if (!p.isAlive) continue;
      if (isMafia(p.role)) mafia++;
      else town++;
    }
    let winner = null;
    if (mafia === 0) winner = 'TOWN';
    else if (mafia >= town) winner = 'MAFIA';
    if (!winner) return false;
    this._clearTimer();
    this.winner = winner;
    this.status = STATUS.END;
    this.phaseEndsAt = null;
    this._emitState();
    return true;
  }

  // ── Town chat ─────────────────────────────────────────────────────────────

  /** Everyone can read. Living players can write except at night; eliminated players once the game ends. */
  canTownChat(playerId) {
    const p = this.players.get(playerId);
    if (!p || NIGHT_STATUSES.has(this.status)) return false;
    return p.isAlive || this.status === STATUS.END || this.status === STATUS.LOBBY;
  }

  townChat(byId, raw) {
    const closed = this.townChatError(byId);
    if (closed) return closed;
    const sender = this.players.get(byId);
    const message = this._cleanMessage(raw);
    if (!message) return { error: 'Empty message.' };
    this._pushTown({ kind: 'message', senderId: sender.id, senderName: sender.name, message });
    return {};
  }

  townChatError(playerId) {
    if (this.canTownChat(playerId)) return null;
    const p = this.players.get(playerId);
    return { error: p && !p.isAlive ? 'Eliminated players can read but not write.' : 'Chat opens again in the morning.' };
  }

  /** A voice message in town chat. `voice` is { id, duration }; the audio is stored by the transport. */
  townVoice(byId, voice) {
    const closed = this.townChatError(byId);
    if (closed) return closed;
    const sender = this.players.get(byId);
    this._pushTown({ kind: 'message', senderId: sender.id, senderName: sender.name, message: 'Voice message', voice });
    return {};
  }

  _pushTown(entry) {
    const full = { id: crypto.randomUUID(), timestamp: Date.now(), ...entry };
    this.townMessages.push(full);
    if (this.townMessages.length > this.limits.chatHistory) this.townMessages.shift();
    this.hooks.onChat?.(this, full);
  }

  _cleanMessage(raw) {
    return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, this.limits.chatMaxLength);
  }

  // ── Mafia chat ────────────────────────────────────────────────────────────

  mafiaChat(byId, raw) {
    const sender = this.players.get(byId);
    if (!sender || !sender.isAlive || !isMafia(sender.role)) return { error: 'Not allowed.' };
    if (!NIGHT_STATUSES.has(this.status)) return { error: 'The channel is closed during the day.' };
    const message = this._cleanMessage(raw);
    if (!message) return { error: 'Empty message.' };
    this.mafiaMessages.push({ id: crypto.randomUUID(), senderId: sender.id, senderName: sender.name, message, timestamp: Date.now() });
    if (this.mafiaMessages.length > this.limits.chatHistory) this.mafiaMessages.shift();
    const mafiaIds = [...this.players.values()].filter((p) => isMafia(p.role)).map((p) => p.id);
    this._emitState(mafiaIds);
    return {};
  }

  // ── Views ─────────────────────────────────────────────────────────────────

  /** What one player is allowed to see. Never leaks hidden roles or night targets. */
  viewFor(playerId) {
    const me = this.players.get(playerId);
    if (!me) return null;
    const meMafia = isMafia(me.role);
    const ended = this.status === STATUS.END;

    const actingRole = {
      [STATUS.MAFIA_TURN]: 'MAFIA',
      [STATUS.DETECTIVE_TURN]: ROLES.DETECTIVE,
      [STATUS.DOCTOR_TURN]: ROLES.DOCTOR,
    }[this.status];
    const iAmActing = me.isAlive && actingRole && (actingRole === 'MAFIA' ? meMafia : me.role === actingRole);
    // Deadlines are only shown to whoever is acting (and to everyone by day);
    // otherwise the length of a ghost turn would reveal that a role is dead.
    const showDeadline = this.status === STATUS.DAY || iAmActing;

    let myNightTarget = null;
    if (iAmActing) {
      if (this.status === STATUS.MAFIA_TURN) myNightTarget = this.nightActions.mafiaVotes?.[me.id] ?? null;
      if (this.status === STATUS.DETECTIVE_TURN) myNightTarget = this.nightActions.detectiveTarget ?? null;
      if (this.status === STATUS.DOCTOR_TURN) myNightTarget = this.nightActions.doctorTarget ?? null;
    }

    return {
      code: this.code,
      hostId: this.hostId,
      status: this.status,
      round: this.round,
      settings: { ...this.settings },
      minPlayers: this.limits.minPlayers,
      maxPlayers: this.limits.maxPlayersPerRoom,
      winner: this.winner,
      phaseEndsAt: showDeadline ? this.phaseEndsAt : null,
      phaseDurationMs: showDeadline ? this.phaseDurationMs : null,
      serverNow: Date.now(),
      me: { id: me.id, name: me.name, role: me.role, isAlive: me.isAlive },
      isActing: !!iAmActing,
      myNightTarget,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        isAlive: p.isAlive,
        connected: p.connected,
        role: ended || p.id === me.id || (meMafia && isMafia(p.role)) ? p.role : null,
      })),
      votes: this.status === STATUS.DAY
        ? { ...this.votes }
        : this.status === STATUS.MAFIA_TURN && meMafia ? { ...(this.nightActions.mafiaVotes || {}) } : {},
      canTownChat: this.canTownChat(me.id),
      mafiaChat: meMafia ? this.mafiaMessages : [],
      investigations: me.role === ROLES.DETECTIVE ? this.investigations : [],
    };
  }

  // ── Timers ────────────────────────────────────────────────────────────────

  _phase(ms, onTimeout) {
    this.phaseEndsAt = Date.now() + ms;
    this.phaseDurationMs = ms;
    this._schedule(ms, onTimeout);
    this._emitState();
  }

  _schedule(ms, fn) {
    this._clearTimer();
    if (this.disposed) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this.disposed) return;
      try {
        fn();
      } catch (err) {
        console.error(`[room ${this.code}] timer error`, err);
      }
    }, ms);
    this._timer.unref?.();
  }

  _clearTimer() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
  }

  _emitState(onlyIds) {
    if (!this.disposed) this.hooks.onState(this, onlyIds);
  }

  dispose() {
    this.disposed = true;
    this._clearTimer();
    this.hooks.onDispose?.(this);
  }
}

module.exports = Room;
