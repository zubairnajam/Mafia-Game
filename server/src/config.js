'use strict';

const int = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);

/** All tunables in one place; override via environment variables. */
module.exports = Object.freeze({
  port: int(process.env.PORT, 3001),
  // Comma-separated list of allowed origins, or "*" (default) for any.
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean),

  limits: {
    maxRooms: int(process.env.MAX_ROOMS, 5000),
    minPlayers: int(process.env.MIN_PLAYERS, 4),
    maxPlayersPerRoom: int(process.env.MAX_PLAYERS, 20),
    nameMaxLength: 20,
    chatMaxLength: 200,
    chatHistory: 100,
  },

  voice: {
    maxSeconds: 30,
    maxBytes: 256 * 1024, // 30 s of compressed speech is about 100 KB
    minGapMs: 3000, // per player
    perRoom: 20,
    totalBytes: int(process.env.VOICE_MEMORY_MB, 64) * 1024 * 1024,
  },

  // Phase timings (ms). Timers guarantee a game can never stall on an AFK player.
  timing: {
    mafiaTurn: int(process.env.T_MAFIA, 45_000),
    detectiveTurn: int(process.env.T_DETECTIVE, 30_000),
    doctorTurn: int(process.env.T_DOCTOR, 30_000),
    dayVote: int(process.env.T_DAY, 120_000),
    ghostTurn: 3_000, // fake turn length when a role is dead, so nobody learns it
    announcement: 4_500,
    tension: 3_500,
    phaseIntro: 2_500,
  },

  cleanup: {
    sweepIntervalMs: 60_000,
    emptyRoomTtlMs: 10 * 60_000, // room with nobody connected
    // Phones suspend the page when you switch apps (e.g. to share the room code), so be generous.
    lobbyDisconnectGraceMs: 5 * 60_000,
    maxRoomAgeMs: 12 * 60 * 60_000,
  },

  rateLimit: {
    // token bucket per socket
    capacity: 20,
    refillPerSec: 5,
  },
});
