import pg from 'pg';
import { Sequelize } from 'sequelize';
import config from './env.js';

// Produksi selalu SSL (NeonDB mewajibkannya); di tempat lain bila URL memintanya
const ssl = config.env === 'production' || /sslmode=require/.test(config.databaseUrl)
  ? { ssl: { require: true, rejectUnauthorized: config.dbSslVerify } }
  : {};

// Semua waktu disimpan dan dikirim dalam UTC (kontrak FE bagian 1).
// Produksi: paling banyak 5 koneksi per proses. URL pooled NeonDB sudah
// melewati PgBouncer, jadi pool kecil di sini cukup dan tidak menghabiskan
// batas koneksi basis data saat ada beberapa instance.
const sequelize = new Sequelize(config.databaseUrl, {
  dialect: 'postgres',
  // Sequelize memuat pg lewat require() dinamis yang tidak terlacak bundler
  // Vercel; impor statis memastikan pg ikut terkirim ke /var/task
  dialectModule: pg,
  timezone: '+00:00',
  logging: false,
  ...(config.env === 'production' && { pool: { max: 5, idle: 10000 } }),
  dialectOptions: {
    ...ssl,
    // Dihitung di klien pg, bukan parameter startup `statement_timeout`:
    // PgBouncer (URL pooled NeonDB) menolak parameter startup itu
    query_timeout: config.dbQueryTimeoutMs || undefined,
    connectionTimeoutMillis: 10_000,
  },
});

export async function connectDatabase() {
  await sequelize.authenticate();
}

export default sequelize;
