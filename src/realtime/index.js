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
  });
  setupProduction(io);
  return io;
}
