// Konfigurasi untuk sequelize-cli. CommonJS, karena CLI membaca berkas ini dengan require().
require('dotenv').config({ quiet: true });

const base = {
  dialect: 'postgres',
  timezone: '+00:00',
  logging: false,
};

// NeonDB dan host terkelola lain mewajibkan SSL. Sertifikat diperiksa kecuali
// DB_SSL_VERIFY=off (sama dengan src/config/env.js)
const verify = !process.env.DB_SSL_VERIFY || process.env.DB_SSL_VERIFY === 'on';
const ssl = (url) => (url && /sslmode=require/.test(url)
  ? { dialectOptions: { ssl: { require: true, rejectUnauthorized: verify } }, dialectModule: require('pg') }
  : {});

module.exports = {
  development: { ...base, url: process.env.DATABASE_URL, ...ssl(process.env.DATABASE_URL) },
  test: { ...base, url: process.env.DATABASE_URL_TEST, ...ssl(process.env.DATABASE_URL_TEST) },
  // Produksi (P11). NeonDB punya dua connection string: pooled (lewat PgBouncer,
  // untuk aplikasi dengan banyak koneksi singkat) dan direct. Migrasi memakai
  // direct karena perubahan skema sebaiknya tidak lewat pooler:
  //   MIGRATING=1 NODE_ENV=production npm run db:migrate   (= npm run db:migrate:prod)
  production: {
    ...base,
    url: process.env.MIGRATING ? process.env.DATABASE_URL_DIRECT : process.env.DATABASE_URL,
    dialectOptions: { ssl: { require: true, rejectUnauthorized: verify } },
    pool: { max: 5, idle: 10000 },
  },
};

if (process.env.NODE_ENV === 'production' && process.env.MIGRATING && !process.env.DATABASE_URL_DIRECT) {
  throw new Error('MIGRATING=1 butuh DATABASE_URL_DIRECT (connection string direct NeonDB, bukan pooled)');
}
