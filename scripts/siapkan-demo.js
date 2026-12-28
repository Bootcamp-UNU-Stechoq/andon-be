// Menyiapkan basis data untuk demo; jalankan sesaat sebelum demo dan setiap
// kali selesai latihan (npm run demo:siap). Isinya di scripts/lib/demo.js.
//
// Mengubah data (mengakhiri shift terbuka, membatalkan WO lampau), jadi hanya
// untuk basis data lokal. Staging: DEMO_IZINKAN=ya. Produksi selalu ditolak.
import config from '../src/config/env.js';
import { sequelize } from '../src/models/index.js';
import { prepareDemo } from './lib/demo.js';

const { hostname, pathname } = new URL(config.databaseUrl);
const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
if (config.env === 'production' || (!local && process.env.DEMO_IZINKAN !== 'ya')) {
  console.error(`Ditolak: ${hostname}${pathname} bukan basis data lokal. Untuk staging jalankan dengan DEMO_IZINKAN=ya.`);
  process.exit(2);
}

try {
  const result = await prepareDemo();
  console.log(`Basis data ${pathname.slice(1)} siap untuk demo:`);
  for (const line of result.lines) console.log(`  - ${line}`);
  console.log('\nMuat ulang dashboard yang sudah terbuka. Mesin MC-03 bergerak sendiri dengan: npm run demo:simulasi');
} finally {
  await sequelize.close();
}
