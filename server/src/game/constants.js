'use strict';

const ROLES = Object.freeze({
  MAFIA: 'MAFIA',
  GODFATHER: 'GODFATHER',
  DETECTIVE: 'DETECTIVE',
  DOCTOR: 'DOCTOR',
  CIVILIAN: 'CIVILIAN',
});

const MAFIA_ROLES = new Set([ROLES.MAFIA, ROLES.GODFATHER]);

const STATUS = Object.freeze({
  LOBBY: 'LOBBY',
  MAFIA_TURN: 'MAFIA_TURN',
  DETECTIVE_TURN: 'DETECTIVE_TURN',
  DOCTOR_TURN: 'DOCTOR_TURN',
  RESOLVING: 'RESOLVING', // announcements playing; no input accepted
  DAY: 'DAY',
  END: 'END',
});

const NIGHT_STATUSES = new Set([STATUS.MAFIA_TURN, STATUS.DETECTIVE_TURN, STATUS.DOCTOR_TURN]);

const isMafia = (role) => MAFIA_ROLES.has(role);

module.exports = { ROLES, MAFIA_ROLES, STATUS, NIGHT_STATUSES, isMafia };
