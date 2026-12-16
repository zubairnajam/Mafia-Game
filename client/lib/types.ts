export type Status =
  | 'LOBBY'
  | 'MAFIA_TURN'
  | 'DETECTIVE_TURN'
  | 'DOCTOR_TURN'
  | 'RESOLVING'
  | 'DAY'
  | 'END';

export type Role = 'MAFIA' | 'GODFATHER' | 'DETECTIVE' | 'DOCTOR' | 'CIVILIAN';

export interface PlayerView {
  id: string;
  name: string;
  isAlive: boolean;
  connected: boolean;
  role: Role | null;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  message: string;
  timestamp: number;
}

/** Entry in the town chat. System entries report round results. */
export interface TownEntry {
  id: string;
  kind: 'message' | 'system';
  senderId?: string;
  senderName?: string;
  message: string;
  /** Set on voice messages; the audio itself is fetched when played. */
  voice?: { id: string; duration: number };
  timestamp: number;
}

export interface Investigation {
  round: number;
  targetId: string;
  targetName: string;
  isMafia: boolean;
}

export interface RoomView {
  code: string;
  hostId: string;
  status: Status;
  round: number;
  settings: { hasDoctor: boolean; hasDetective: boolean };
  minPlayers: number;
  maxPlayers: number;
  winner: 'MAFIA' | 'TOWN' | null;
  phaseEndsAt: number | null;
  phaseDurationMs: number | null;
  serverNow: number;
  me: { id: string; name: string; role: Role | null; isAlive: boolean };
  isActing: boolean;
  myNightTarget: string | null;
  players: PlayerView[];
  votes: Record<string, string>;
  canTownChat: boolean;
  mafiaChat: ChatMessage[];
  investigations: Investigation[];
}

export type Tone = 'death' | 'save' | 'verdict' | 'split' | 'tension' | 'day' | 'night';

export interface Announcement {
  id: number;
  text: string;
  tone: Tone;
  durationMs: number;
  /** Optional card animation for the affected player. */
  effect?: 'kill' | 'save' | 'verdict';
  target?: { id: string; name: string };
}

export interface Session {
  code: string;
  playerId: string;
  token: string;
}

export type SceneName = 'menu' | 'night' | 'day' | 'mafiaWin' | 'townWin';

export const MAFIA_ROLES: ReadonlySet<string> = new Set(['MAFIA', 'GODFATHER']);
export const isMafiaRole = (r: string | null | undefined) => !!r && MAFIA_ROLES.has(r);
export const NIGHT: ReadonlySet<Status> = new Set(['MAFIA_TURN', 'DETECTIVE_TURN', 'DOCTOR_TURN']);
