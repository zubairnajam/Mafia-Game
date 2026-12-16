import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import type { Announcement, Investigation, RoomView, Session } from '../lib/types';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'https://mafia-backend-qbws.onrender.com';
const SESSION_KEY = 'mafia_session_v2';

type ConnState = 'idle' | 'connecting' | 'online' | 'offline';
type Ack = { ok?: boolean; error?: string; session?: Session };

export interface Toast { id: number; text: string; kind: 'info' | 'good' | 'bad' }

interface GameState {
  conn: ConnState;
  /** true while we are trying to restore a saved session on startup */
  resuming: boolean;
  view: RoomView | null;
  announcement: Announcement | null;
  toasts: Toast[];
  /** Server clock minus local clock, so countdowns are correct on any device. */
  clockSkew: number;

  connect: () => void;
  createRoom: (name: string) => Promise<Ack>;
  joinRoom: (code: string, name: string) => Promise<Ack>;
  leaveRoom: () => Promise<void>;
  updateSettings: (s: Partial<RoomView['settings']>) => Promise<Ack>;
  startGame: () => Promise<Ack>;
  returnToLobby: () => Promise<Ack>;
  nightAction: (targetId: string) => Promise<Ack>;
  vote: (targetId: string) => Promise<Ack>;
  sendChat: (message: string) => Promise<Ack>;
  toast: (text: string, kind?: Toast['kind']) => void;
}

let socket: Socket | null = null;
let announceQueue: Announcement[] = [];
let announceTimer: ReturnType<typeof setTimeout> | null = null;

const loadSession = (): Session | null => {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
};
const saveSession = (s: Session | null) => {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
};

export const useGame = create<GameState>((set, get) => {
  const emit = (event: string, payload: object = {}): Promise<Ack> =>
    new Promise((resolve) => {
      if (!socket || !socket.connected) return resolve({ error: 'Not connected. Reconnecting…' });
      socket.timeout(8000).emit(event, payload, (err: unknown, res: Ack) => {
        resolve(err ? { error: 'Server did not respond. Try again.' } : res ?? { ok: true });
      });
    });

  /** Emit, and toast on error. */
  const act = async (event: string, payload?: object) => {
    const res = await emit(event, payload);
    if (res.error) get().toast(res.error, 'bad');
    return res;
  };

  const playNextAnnouncement = () => {
    if (announceTimer) return;
    const next = announceQueue.shift();
    if (!next) { set({ announcement: null }); return; }
    set({ announcement: next });
    announceTimer = setTimeout(() => {
      announceTimer = null;
      playNextAnnouncement();
    }, Math.max(1200, next.durationMs - 150));
  };

  const resume = async () => {
    const s = loadSession();
    if (!s) { set({ resuming: false }); return; }
    set({ resuming: true });
    const res = await emit('room:resume', s);
    if (res.error) {
      saveSession(null);
      set({ view: null });
    }
    set({ resuming: false });
  };

  return {
    conn: 'idle',
    resuming: false,
    view: null,
    announcement: null,
    toasts: [],
    clockSkew: 0,

    connect: () => {
      if (socket) return;
      set({ conn: 'connecting', resuming: !!loadSession() });
      // Loaded on demand so the first paint never waits for the socket library.
      import('socket.io-client').then(({ io }) => {
        socket = io(SOCKET_URL, {
          transports: ['websocket', 'polling'],
          reconnection: true,
          reconnectionDelay: 500,
          reconnectionDelayMax: 4000,
          timeout: 15000,
        });
        socket.on('connect', () => { set({ conn: 'online' }); resume(); });
        socket.on('disconnect', () => set({ conn: 'offline' }));
        socket.on('connect_error', () => { set({ conn: 'offline', resuming: false }); });
        socket.on('state', (view: RoomView) => {
          set({ view, clockSkew: view.serverNow - Date.now() });
        });
        socket.on('announce', (a: Announcement) => {
          announceQueue.push(a);
          playNextAnnouncement();
        });
        socket.on('investigationResult', (r: Investigation) => {
          // Shown after the on-card investigation animation finishes.
          setTimeout(() => get().toast(
            r.isMafia ? `${r.targetName} is MAFIA!` : `${r.targetName} is innocent.`,
            r.isMafia ? 'bad' : 'good',
          ), 2200);
        });
        socket.on('session:replaced', () => {
          get().toast('This game was opened on another tab or device.', 'bad');
        });
      });
    },

    createRoom: async (name) => {
      const res = await act('room:create', { name });
      if (res.session) saveSession(res.session);
      return res;
    },
    joinRoom: async (code, name) => {
      const res = await act('room:join', { code: code.trim().toUpperCase(), name });
      if (res.session) saveSession(res.session);
      return res;
    },
    leaveRoom: async () => {
      await emit('room:leave');
      saveSession(null);
      announceQueue = [];
      if (announceTimer) clearTimeout(announceTimer);
      announceTimer = null;
      set({ view: null, announcement: null });
    },
    updateSettings: (s) => act('room:settings', s),
    startGame: () => act('game:start'),
    returnToLobby: () => act('game:return'),
    nightAction: (targetId) => act('game:night', { targetId }),
    vote: (targetId) => act('game:vote', { targetId }),
    sendChat: (message) => act('mafia:chat', { message }),

    toast: (text, kind = 'info') => {
      const id = Date.now() + Math.random();
      set((st) => ({ toasts: [...st.toasts.slice(-2), { id, text, kind }] }));
      setTimeout(() => set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) })), 3500);
    },
  };
});
