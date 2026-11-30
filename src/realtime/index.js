import { Server } from 'socket.io';
import config from '../config/env.js';
import setupProduction from './production.js';

/**
 * Socket.IO di server HTTP yang sama dengan REST (satu port).
 * Socket tidak memakai cookie (identitas dari access token di handshake),
 * tetapi origin FE tetap harus diizinkan karena peramban memeriksa CORS
 * untuk transport polling.
 */
export function attachRealtime(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: config.corsOrigins, credentials: true },
    // Status koneksi Playground diambil dari WebSocket itu sendiri, tanpa
    // event heartbeat terpisah. Bawaan Socket.IO (25 s + 20 s) terlalu lama;
    // dengan nilai ini tablet yang mati terdeteksi dalam sekitar 15 detik.
    pingInterval: 5000,
    pingTimeout: 10000,
  });
  setupProduction(io);
  return io;
}
