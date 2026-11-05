import { execSync } from 'node:child_process';

// Sebelum semua tes: kosongkan basis data tes, lalu migrasi dan seed ulang,
// supaya setiap `npm test` mulai dari data yang sama.
export default function setup() {
  const env = { ...process.env, NODE_ENV: 'test' };
  const run = (command) => execSync(
    `npx sequelize-cli ${command} --options-path sequelize-options.cjs`,
    { env, stdio: 'pipe' },
  );
  run('db:migrate:undo:all');
  run('db:migrate');
  run('db:seed:all');
}
