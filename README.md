# 🕵️‍♂️ Shadow State: A Real-Time Mafia Engine
[![Framework: Next.js](https://img.shields.io/badge/Framework-Next.js-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![Backend: Node.js](https://img.shields.io/badge/Backend-Node.js-green?style=flat-square&logo=node.js)](https://nodejs.org/)
[![Protocol: Socket.io](https://img.shields.io/badge/Protocol-Socket.io-blue?style=flat-square&logo=socket.io)](https://socket.io/)
[![Deployment: Vercel](https://img.shields.io/badge/Deployment-Vercel-black?style=flat-square&logo=vercel)](https://vercel.com/)

**Shadow State** is a high-performance, event-driven multiplayer social deduction game. Unlike traditional turn-based games, this engine utilizes a **synchronous state-machine** architecture to manage complex player interactions, role assignments, and real-time game loops across distributed clients.

---

## 🚀 Architecture

```
 Phones / PCs (PWA, static files on a CDN)          Node.js game server (server/)
 ┌──────────────────────────────────────┐  WSS   ┌──────────────────────────────────────┐
 │ Next.js static export (client/out)   │◀──────▶│ transport/socketHandlers.js          │
 │  • gameStore (Zustand) + auto-resume │        │  validation · rate limit · identity  │
 │  • SceneRenderer (canvas backdrop)   │        │ game/RoomStore.js                    │
 │  • AudioEngine (Web Audio synth)     │        │  codes · limits · abandoned cleanup  │
 │  • Service worker app-shell cache    │        │ game/Room.js — one state machine per │
 └──────────────────────────────────────┘        │  room, owns its own phase timer      │
                                                 └──────────────────────────────────────┘
```

* **Server-authoritative.** Clients only send intents (`game:vote {targetId}`); the server checks
  phase, role, alive-state and target, and sends **each player their own filtered view**. Hidden
  roles and night targets never leave the server.
* **Reconnect-safe.** Every player gets a `playerId` + secret token. A phone that locks, switches
  network or reloads resumes its seat automatically; the host role moves to someone else if the host leaves.
* **Never stalls.** Every phase has a timer (AFK players are skipped). Dead roles get a
  short "ghost turn" so nobody can tell they're dead.
* **Scale.** One Node process comfortably serves hundreds of concurrent players (load test: 150
  players / 25 rooms). `RoomStore` is the seam for multi-instance scaling (Redis + room affinity) later.
* **Instant load.** Static HTML prerendered with self-hosted fonts; socket library lazy-loaded;
  zero-byte procedural visuals and audio; adaptive quality (fewer particles, 30fps, DPR 1 on weak
  devices, automatic downgrade if FPS drops, static frame for reduced-motion users).

## 📦 Run locally

```bash
# server
cd server && npm install && npm start          # :3001,  GET /health for stats
npm test                                       # unit + 150-player load test
npm run test:e2e                               # two full games incl. reconnect + rematch

# client
cd client && npm install
echo NEXT_PUBLIC_SOCKET_URL=http://localhost:3001 > .env.local
npm run dev                                    # or: npm run build → static site in out/
```

### Server environment variables
| Var | Default | Purpose |
|---|---|---|
| `PORT` | 3001 | listen port |
| `CORS_ORIGINS` | `*` | comma-separated allowed origins (set to your site URL in production) |
| `MAX_ROOMS` / `MAX_PLAYERS` / `MIN_PLAYERS` | 5000 / 20 / 4 | limits |
| `T_MAFIA` / `T_DETECTIVE` / `T_DOCTOR` / `T_DAY` | 45s / 30s / 30s / 120s | phase timers (ms) |

🤝 Connect
Built with 💻 and ☕ by Zubair Najam.
   
