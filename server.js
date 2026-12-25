import http from 'node:http';
import app from './src/app.js';
import config from './src/config/env.js';
import logger from './src/logger.js';
import sequelize, { connectDatabase } from './src/config/database.js';
import { resetAll as resetConnections } from './src/repositories/connection.repository.js';
import { attachRealtime } from './src/realtime/index.js';
import { startAggregator } from './src/workers/aggregator.js';
import { startHousekeeping } from './src/workers/housekeeping.js';

try {
  await connectDatabase();
} catch (err) {
  logger.fatal({ err }, 'gagal tersambung ke basis data');
  process.exit(1);
}

// Hanya instance utama: instance tambahan tidak boleh memutus status koneksi
// tablet yang sedang tersambung ke instance lain
if (config.oeeCron) await resetConnections();

// REST (Express) dan Socket.IO berbagi satu server HTTP dan satu port
const server = http.createServer(app);
// Lebih lama dari idle timeout load balancer (umumnya 60 detik): kalau server
// yang menutup lebih dulu, proxy sesekali menjawab 502
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
const io = attachRealtime(server);

// HTTP API, kedua namespace, dan cron OEE di satu proses. Cron hanya boleh
// berjalan di satu instance: OEE_CRON=off mematikannya di instance lain.
const cronTasks = config.oeeCron ? [startAggregator(), startHousekeeping()] : [];

server.listen(config.port, () => {
  logger.info({
    port: config.port,
    namespaces: ['/production', '/andon'],
    oeeCron: config.oeeCron ? 'setiap 5 menit' : 'mati (OEE_CRON=off)',
    accessTokenTtl: config.accessTokenTtl,
    docs: '/api/docs',
  }, 'aplikasi menyala');
});

// Mematikan dengan rapi (P11). Host mengirim SIGTERM saat rilis baru atau
// scale down; Ctrl+C di laptop mengirim SIGINT. Urutan:
//   1. cron berhenti: tidak ada putaran agregasi baru
//   2. io.close(): semua socket diputus, server HTTP berhenti menerima koneksi
//      baru dan menunggu request yang sedang berjalan selesai
//   3. koneksi basis data ditutup setelah tidak ada yang memakainya
// Playground menyambung ulang ke instance baru dan mengirim ulang Shoot yang
// belum di-ack dengan messageId yang sama; handler idempoten mencegah data ganda.
// Bila ada yang macet, proses tetap keluar setelah 10 detik.
let stopping = false;
async function shutdown(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'menerima sinyal berhenti, menutup layanan');
  setTimeout(() => {
    logger.error({ signal }, 'penutupan melebihi 10 detik, keluar paksa');
    process.exit(1);
  }, 10_000).unref();

  try {
    for (const task of cronTasks) task.stop();
    await new Promise((resolve) => { io.close(() => resolve()); });
    await sequelize.close();
    logger.info('layanan ditutup');
    process.exit(exitCode);
  } catch (err) {
    logger.error({ err }, 'gagal menutup layanan dengan rapi');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Error yang lolos dari semua penangan: keadaan proses tidak bisa dipercaya
// lagi. Catat lengkap, tutup rapi, lalu host menyalakan proses baru.
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaughtException');
  shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandledRejection');
  shutdown('unhandledRejection', 1);
});
