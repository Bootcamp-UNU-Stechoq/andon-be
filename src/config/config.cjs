// Konfigurasi untuk sequelize-cli. CommonJS, karena CLI membaca berkas ini dengan require().
require('dotenv').config({ quiet: true });

const base = {
  dialect: 'postgres',
  timezone: '+00:00',
  logging: false,
};

// NeonDB dan host terkelola lain mewajibkan SSL
const ssl = (url) => (url && /sslmode=require/.test(url)
  ? { dialectOptions: { ssl: { require: true, rejectUnauthorized: false } } }
  : {});

module.exports = {
  development: { ...base, url: process.env.DATABASE_URL, ...ssl(process.env.DATABASE_URL) },
  test: { ...base, url: process.env.DATABASE_URL_TEST, ...ssl(process.env.DATABASE_URL_TEST) },
  production: { ...base, url: process.env.DATABASE_URL, ...ssl(process.env.DATABASE_URL) },
};
