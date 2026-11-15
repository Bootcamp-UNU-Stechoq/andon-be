import http from 'node:http';
import app from './src/app.js';
import config from './src/config/env.js';
import { connectDatabase } from './src/config/database.js';
import { attachRealtime } from './src/realtime/index.js';

try {
  await connectDatabase();
} catch (err) {
  console.error('Gagal tersambung ke basis data:', err.message);
  process.exit(1);
}

// REST (Express) dan Socket.IO berbagi satu server HTTP dan satu port
const server = http.createServer(app);
attachRealtime(server);

server.listen(config.port, () => {
  console.log(`Server berjalan di http://localhost:${config.port}`);
  console.log(`Socket.IO: http://localhost:${config.port}/production`);
  console.log(`Dokumentasi API: http://localhost:${config.port}/api/docs`);
  console.log(`Umur access token: ${config.accessTokenTtl}`);
});
