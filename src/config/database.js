import { Sequelize } from 'sequelize';
import config from './env.js';

const ssl = /sslmode=require/.test(config.databaseUrl)
  ? { dialectOptions: { ssl: { require: true, rejectUnauthorized: false } } }
  : {};

// Semua waktu disimpan dan dikirim dalam UTC (kontrak FE bagian 1)
const sequelize = new Sequelize(config.databaseUrl, {
  dialect: 'postgres',
  timezone: '+00:00',
  logging: false,
  ...ssl,
});

export async function connectDatabase() {
  await sequelize.authenticate();
}

export default sequelize;
