// Pengaturan sequelize-cli, dipakai lewat --options-path di skrip npm.
//
// Sengaja bukan .sequelizerc: berkas tanpa ekstensi di package "type": "module"
// dibaca sebagai ES Module oleh Node versi baru (mis. Node 26), sehingga
// require() di dalamnya gagal. Ekstensi .cjs selalu dibaca sebagai CommonJS.
//
// Jalankan lewat npm (npm run db:migrate), bukan npx sequelize-cli langsung,
// supaya opsi ini ikut terbaca.
const path = require('path');

module.exports = {
  config: path.resolve('src', 'config', 'config.cjs'),
  'migrations-path': path.resolve('migrations'),
  // Bawaan seeder demo. Seeder acuan (produksi) dijalankan dengan
  // --seeders-path seeders/reference (npm run db:seed:reference), P11
  'seeders-path': path.resolve('seeders', 'demo'),
};
