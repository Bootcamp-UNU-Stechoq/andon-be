# Andon Backend · P5

BE untuk dashboard Andon OEE, sesuai modul **P5 · Autentikasi, Hak Akses & Masterdata** dan kontrak API di repo FE (`dashboard-starter`).

Isi:

- Login dengan access token (JWT) + refresh token di cookie httpOnly, rotasi, dan deteksi pemakaian ulang
- RBAC berbasis izin `modul:aksi` untuk 4 peran: Admin, Supervisor, Operator, Display
- CRUD 8 masterdata lewat satu `crud.factory`: shift, mesin, item, abnormality, setup produksi, defect, pengguna, peran
- `GET /work-orders` dengan filter baris: tanpa izin `workorder:read_all` (Operator), hanya mesin yang dipegang
- OpenAPI di `/api/docs`, koleksi Postman, dan 57 tes otomatis

Stack: Node.js 20+, Express 5, Sequelize 6, PostgreSQL, Zod, bcryptjs, jsonwebtoken. ES Module, seperti project P4.

## Menjalankan di laptop

```bash
npm install
cp .env.example .env          # isi DATABASE_URL dan JWT_ACCESS_SECRET
npm run db:migrate
npm run db:seed               # sekali saja di awal
npm run dev                   # http://localhost:3000
```

Akun uji (kata sandi `password123`):

| Email | NIK | Peran | Catatan |
| --- | --- | --- | --- |
| admin@contoh.id | 10001 | Admin | Satu-satunya yang boleh menulis masterdata dan membaca daftar pengguna |
| supervisor@contoh.id | 10002 | Supervisor | |
| operator@contoh.id | 10003 | Operator | Memegang MC-01 dan MC-02 |
| display@contoh.id | 10004 | Display | Layar Andon; hanya boleh membaca mesin |

`npm run db:reset` mengosongkan basis data lalu migrasi dan seed ulang.

## Perintah

| Perintah | Kegunaan |
| --- | --- |
| `npm run dev` | Server dengan restart otomatis |
| `npm start` | Server tanpa restart otomatis (staging) |
| `npm test` | Semua tes; memakai `DATABASE_URL_TEST` dan mengosongkannya |
| `npm run db:migrate` | Jalankan migrasi yang belum jalan |
| `npm run db:seed` | Isi data awal |
| `npm run db:reset` | Ulang dari nol |

Perintah `db:*` memakai `sequelize-options.cjs` lewat `--options-path`. Bila memanggil `npx sequelize-cli` langsung, tambahkan `--options-path sequelize-options.cjs`. Berkas ini sengaja bukan `.sequelizerc`: di package `"type": "module"`, Node versi baru membaca berkas tanpa ekstensi sebagai ES Module sehingga `require()` di dalamnya gagal.

## Struktur

```
src/
  config/        env.js (variabel wajib), database.js, config.cjs (untuk sequelize-cli)
  models/        index.js: semua model dan relasinya
  repositories/  query yang dipakai ulang (izin pengguna, mesin milik pengguna, item per mesin)
  services/      logika: token, auth, crud.factory, masterdata, work order, shiftTime
  validators/    schema Zod (aturannya sama dengan form FE)
  constants.js   daftar tetap: kelompok penyebab abnormality, tindakan defect
  controllers/   baca request → panggil service → kirim respons
  routes/        URL + middleware: authenticate → authorize → controller
  middleware/    authenticate, authorize, validate, errorHandler
migrations/ seeders/   .cjs, dibaca sequelize-cli
docs/          openapi.yaml, INTEGRASI-FE.md
postman/       koleksi + environment
tests/         Vitest + supertest
```

## Endpoint

Semua di `/api/v1`. Respons sukses `{ data }` atau `{ data, meta }`; error `{ error: { code, message, details } }`.

| Metode | Path | Izin |
| --- | --- | --- |
| POST | `/auth/login`, `/auth/refresh`, `/auth/logout` | - |
| GET | `/auth/me` | login |
| GET | `/{shifts,items,abnormalities,production-setups,defects,roles}` dan `/:id` | `masterdata:read` |
| GET | `/machines`, `/machines/:id` | `masterdata:read` atau `andon:read` |
| GET | `/users`, `/users/:id` | `user:read` (berisi email dan NIK semua orang) |
| POST, PATCH | semua masterdata di atas | `masterdata:write` |
| GET | `/work-orders`, `/work-orders/:id` | `workorder:read`; tanpa `workorder:read_all` hanya mesin yang dipegang |

Izin dibaca dari basis data per pengguna di setiap request, bukan dari token. Akibatnya pengguna yang dinonaktifkan langsung ditolak (`401 USER_INACTIVE`) walau access token-nya belum habis, dan perubahan peran langsung berlaku.

Aturan per entitas:

| Entitas | Aturan |
| --- | --- |
| Shift | Jam antarshift aktif tidak bertumpang tindih, termasuk lintas tengah malam |
| Pengguna | NIK dan email unik (tanpa peduli huruf besar/kecil). Ganti kata sandi = semua sesi lama dicabut |
| Peran | Tidak bisa dinonaktifkan selama dipakai pengguna aktif |
| Item, Mesin | Part number dan kode mesin unik; cycle time > 0. Mesin menyimpan `itemIds` (tabel `machine_items`) |
| Abnormality | `causeGroup`: `MAN`, `MACHINE`, `MATERIAL`, `METHOD`, `ENVIRONMENT` |
| Defect | `action`: `REWORK`, `SCRAP` |
| Setup produksi | `standardMinutes` > 0 |

Daftar menerima `?search=&active=true|false&page=1&limit=20` (limit maks. 100); `/users` juga `?roleId=`. Masterdata tidak dihapus: `DELETE` dijawab `405`, nonaktifkan dengan `PATCH { "isActive": false }`.

## Variabel lingkungan

Lihat `.env.example`. Yang perlu diperhatikan:

- `ACCESS_TOKEN_TTL`: materi P5 memakai `15m`. Starter FE saat ini belum memakai refresh token (kontrak FE: 8 jam), jadi untuk dipakai bersama FE isi `8h`. Ganti ke `15m` setelah FE memakai refresh token. Untuk menguji `TOKEN_EXPIRED`, isi `10s`.
- `CORS_ORIGIN`: daftar origin FE dipisah koma. Jangan `*`.
- `COOKIE_SECURE`: bila kosong, otomatis `true` saat `NODE_ENV=production` dan `false` selain itu.

## Rilis ke staging

1. Isi variabel lingkungan di host: `NODE_ENV=production`, `DATABASE_URL` (NeonDB: akhiri dengan `?sslmode=require`), `JWT_ACCESS_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS`, `CORS_ORIGIN`.
2. `npm run db:migrate` **sebelum** aplikasi baru menyala.
3. Seeder hanya sekali di awal: `npm run db:seed`.

Basis data yang sudah di-seed sebelum migrasi `…06`–`…09` mendapat nilai pengisi: NIK `TMP-<id>` untuk pengguna lama, dan nilai bawaan `causeGroup`/`action`/`standardMinutes` untuk baris yang bukan dari seeder. Admin perlu memeriksa dan menggantinya. Daftar `machine_items` diisi dari pasangan mesin–item di work order yang ada.
4. Uji `GET /health` dan jalankan koleksi Postman dengan `baseUrl` staging.

## Menyambungkan dengan FE

Lihat `docs/INTEGRASI-FE.md`. Ringkasnya: isi `VITE_API_URL=http://localhost:3000` di FE, dan tambahkan `TOKEN_EXPIRED` dan `USER_INACTIVE` ke `SESSION_ENDED` di `src/api/client.js`.
