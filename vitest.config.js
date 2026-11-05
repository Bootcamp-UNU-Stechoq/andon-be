import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Tes API memakai satu basis data (DATABASE_URL_TEST), jadi berkas tes
    // dijalankan berurutan, tidak paralel
    fileParallelism: false,
    globalSetup: './tests/globalSetup.js',
    testTimeout: 15000,
  },
});
