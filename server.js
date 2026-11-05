import app from './src/app.js';
import config from './src/config/env.js';
import { connectDatabase } from './src/config/database.js';

try {
  await connectDatabase();
} catch (err) {
  console.error('Gagal tersambung ke basis data:', err.message);
  process.exit(1);
}

app.listen(config.port, () => {
  console.log(`Server berjalan di http://localhost:${config.port}`);
  console.log(`Dokumentasi API: http://localhost:${config.port}/api/docs`);
  console.log(`Umur access token: ${config.accessTokenTtl}`);
});
