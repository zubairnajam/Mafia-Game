'use strict';

const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const config = require('./config');
const { attachSocketHandlers } = require('./transport/socketHandlers');

const app = express();
app.disable('x-powered-by');

const origin = config.corsOrigins.includes('*') ? '*' : config.corsOrigins;
app.use(cors({ origin }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin, methods: ['GET', 'POST'] },
  // Allow polling fallback: some mobile carriers / proxies block raw websockets.
  transports: ['websocket', 'polling'],
  pingInterval: 20_000,
  pingTimeout: 20_000,
  // Game messages are tiny; the largest thing a client may send is one voice message.
  maxHttpBufferSize: config.voice.maxBytes + 16 * 1024,
});

const store = attachSocketHandlers(io, config);

app.get('/', (_req, res) => res.type('text').send('Mafia server is running.'));
app.get('/health', (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), sockets: io.engine.clientsCount, ...store.stats() });
});

server.listen(config.port, () => console.log(`Mafia server listening on :${config.port}`));

const shutdown = (signal) => {
  console.log(`${signal} received, shutting down`);
  store.stop();
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('unhandledRejection', err));
