# Andon Backend · P5–P7

BE untuk dashboard Andon OEE, sesuai modul **P5 · Autentikasi, Hak Akses & Masterdata**, **P6 · Work Order & Playground**, **P7 · Mesin Keadaan & Layanan Ingest**, dan kontrak API di repo FE (`dashboard-starter`).

Isi:

- Login dengan access token (JWT) + refresh token di cookie httpOnly, rotasi, dan deteksi pemakaian ulang
- RBAC berbasis izin `modul:aksi` untuk 4 peran: Admin, Supervisor, Operator, Display
- CRUD 8 masterdata lewat satu `crud.factory`: shift, mesin, item, abnormality, setup produksi, defect, pengguna, peran
- `GET /work-orders` dengan filter baris: tanpa izin `workorder:read_all` (Operator), hanya mesin yang dipegang
- P6: rencana bulanan dari Excel (pratinjau per baris, simpan semua atau tidak sama sekali), work order harian dengan alur persetujuan dan riwayat status, start/finish shift lewat REST, dan Shoot lewat Socket.IO `/production` dengan ack
- P7: mesin keadaan (abnormality, break, dandori) lewat event `state` yang idempoten dan berurutan, log keadaan dan downtime, CT aktual dari view `v_cycle_ct`, input NG lewat REST, status koneksi Playground, dan pencatatan event yang ditolak
- OpenAPI di `/api/docs`, koleksi Postman, dan suite tes otomatis

Stack: Node.js 20+, Express 5, Sequelize 6, PostgreSQL, Zod, bcryptjs, jsonwebtoken, Socket.IO 4, multer, ExcelJS. ES Module, seperti project P4.

## Progres P02–P07

- [Kasus uji dan matriks QA](docs/QA-P02-P06.md) mencakup alur dashboard, autentikasi, masterdata, dan Playground.
- [Kasus uji P7](docs/QA-P07.md): mesin keadaan, idempotensi, NG, status koneksi, dan SQL pembuktian untuk Playground.
- [Latihan mandiri P04](latihan/p04/README.md) berisi CRUD produk dan autentikasi dengan database terpisah serta koleksi Postman.
- Jalankan bersama branch `feat/p02-p06-integrated` di dashboard untuk latihan Vue P03 dan alur tim P05–P06.

## Menjalankan di laptop

```bash
npm install
cp .env.example .env          # isi DATABASE_URL dan JWT_ACCESS_SECRET
npm run db:migrate
npm run db:seed               # sekali saja di awal
npm run dev                   # REST dan Socket.IO di http://localhost:3000
```

Akun uji (kata sandi `password123`):

| Email | NIK | Peran | Catatan |
| --- | --- | --- | --- |
| admin@contoh.id | 10001 | Admin | Satu-satunya yang boleh menulis masterdata dan membaca daftar pengguna |
| supervisor@contoh.id | 10002 | Supervisor | |
| operator@contoh.id | 10003 | Operator | Memegang MC-01 dan MC-02 |
| display@contoh.id | 10004 | Display | Layar Andon; hanya boleh membaca mesin |

`npm run db:reset` mengosongkan basis data lalu migrasi dan seed ulang.

Work order contoh P6 (tanggal 23 Nov 2026) untuk kelas: tiga `APPROVED` di mesin Operator (dua di MC-01 untuk menguji `MACHINE_BUSY`), dua `WAITING_APPROVAL`, satu `DRAFT`. `PROD-20261123-0001` sengaja ber-CT 3 detik agar auto-shoot terasa saat demo. Berkas rencana contoh ada di `docs/contoh/` (lihat bagian Rencana bulanan).

## Perintah

| Perintah | Kegunaan |
| --- | --- |
| `npm run dev` | Server dengan restart otomatis |
| `npm start` | Server tanpa restart otomatis (staging) |
| `npm test` | Semua tes; memakai `DATABASE_URL_TEST` dan mengosongkannya |
| `npm run db:migrate` | Jalankan migrasi yang belum jalan |
| `npm run db:seed` | Isi data awal |
| `npm run db:seed:p6` | Tambah work order contoh P6 saja; aman diulang (untuk basis data yang sudah di-seed di P5) |
| `npm run contoh:rencana` | Buat ulang berkas rencana contoh di `docs/contoh/` |
| `npm run db:reset` | Ulang dari nol |

Perintah `db:*` memakai `sequelize-options.cjs` lewat `--options-path`. Bila memanggil `npx sequelize-cli` langsung, tambahkan `--options-path sequelize-options.cjs`. Berkas ini sengaja bukan `.sequelizerc`: di package `"type": "module"`, Node versi baru membaca berkas tanpa ekstensi sebagai ES Module sehingga `require()` di dalamnya gagal.

## Struktur

```
src/
  config/        env.js (variabel wajib), database.js, config.cjs (untuk sequelize-cli)
  models/        index.js: semua model dan relasinya
  repositories/  query yang dipakai ulang (izin pengguna, mesin milik pengguna, item per mesin)
  services/      logika: token, auth, crud.factory, masterdata, work order, rencana bulanan
                 (planWorkbook: baca .xlsx), sesi shift + input NG, shiftTime,
                 machineState (tabel transisi, log keadaan dan downtime)
    handlers/    event socket: cycle.handler (shoot), state.handler (state), schemas (Zod per event)
  realtime/      Socket.IO: handshake (socketAuth), namespace /production (dispatcher + antrean per sesi)
  validators/    schema Zod (aturannya sama dengan form FE)
  constants.js   daftar tetap: kelompok penyebab abnormality, tindakan defect,
                 status dan aksi work order (WO_ACTIONS), keadaan mesin dan
                 tabel transisinya (STATE_RULES)
  controllers/   baca request → panggil service → kirim respons
  routes/        URL + middleware: authenticate → authorize → controller
  middleware/    authenticate, authorize, validate, errorHandler
migrations/ seeders/   .cjs, dibaca sequelize-cli
docs/          openapi.yaml, INTEGRASI-FE.md, contoh/ (berkas rencana bulanan untuk kelas)
scripts/       buat-contoh-rencana.js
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
| GET | `/work-orders`, `/work-orders/:id` (detail + `history`) | `workorder:read`; tanpa `workorder:read_all` hanya mesin yang dipegang |
| POST | `/work-orders`, `/work-orders/generate` | `workorder:write` |
| POST | `/work-orders/:id/submit` | `workorder:write` |
| POST | `/work-orders/:id/approve`, `/reject`, `/cancel` | `workorder:approve` |
| GET | `/monthly-plans?month=`, `/monthly-plans/template` | `workorder:write` |
| POST | `/monthly-plans/preview`, `/monthly-plans/commit` (multipart `file` + `month`) | `workorder:write` |
| GET, POST | `/shift-sessions` (`?open=true`), `/shift-sessions/:id`, `/shift-sessions/:id/finish` | `production:operate`, hanya mesin yang dipegang |
| POST | `/shift-sessions/:id/defects` (input NG, P7) | `production:operate`, hanya mesin yang dipegang |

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

## P6: work order dan Playground

### Rencana bulanan

Dua langkah: **pratinjau** membaca dan memvalidasi berkas per baris tanpa menyimpan apa pun; **simpan** memvalidasi ulang berkas yang sama lalu menyimpan seluruhnya atau tidak sama sekali (satu transaksi). Satu baris bermasalah → `422 PLAN_HAS_ERRORS` dan tidak ada yang tersimpan. Menyimpan ulang satu bulan menimpa rencana bulan itu.

Bentuk berkas (`GET /monthly-plans/template`): lembar pertama, baris 1 judul kolom, data mulai baris 2.

| Tanggal | Mesin | Part | Shift | Rencana | CT (detik) | Dandori (menit) |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | MC-01 | P-001 | Pagi | 800 | 30 | 15 |

Tanggal boleh sel tanggal Excel, teks `YYYY-MM-DD`, atau `DD/MM/YYYY`. CT kosong = CT item; Dandori kosong = 0. Kode dan nama shift tidak peka huruf besar/kecil. Field `line` di pratinjau adalah nomor baris di Excel.

Pesan per baris: tanggal kosong/tidak valid/di luar bulan; mesin, part, atau shift tidak ditemukan atau nonaktif; part tidak terdaftar di mesin (`machine_items`); rencana bukan bilangan bulat > 0; CT ≤ 0; dandori bukan bilangan bulat ≥ 0; duplikat tanggal + mesin + shift di berkas yang sama.

Berkas contoh untuk kelas (bulan `2026-12`), dibuat `npm run contoh:rencana`:

| Berkas | Isi |
| --- | --- |
| `docs/contoh/rencana-2026-12-bersih.xlsx` | 81 baris benar |
| `docs/contoh/rencana-2026-12-bermasalah.xlsx` | 81 baris, 8 bermasalah: baris 5 (mesin MC-09), 9 (part tidak terdaftar di mesin), 14 (di luar bulan), 20 (rencana 0), 26 (shift Sore), 31 (part nonaktif), 37 (CT bukan angka), 42 (duplikat baris 40) |

### Work order harian

`POST /work-orders/generate { productionDate }` membuat WO `DRAFT` dari rencana tanggal itu; aman dipanggil ulang (baris yang sudah punya WO dilewati). Nomor `PROD-YYYYMMDD-NNNN` dibuat BE, berurutan per tanggal (advisory lock per tanggal, aman untuk request bersamaan).

| Dari | Aksi | Ke | Izin |
| --- | --- | --- | --- |
| DRAFT | `submit` | WAITING_APPROVAL | `workorder:write` |
| WAITING_APPROVAL | `approve` | APPROVED | `workorder:approve` |
| WAITING_APPROVAL | `reject` + alasan | REJECTED | `workorder:approve` |
| DRAFT, WAITING_APPROVAL, APPROVED, IN_PROGRESS | `cancel` + alasan | CANCELLED | `workorder:approve` |
| APPROVED | start shift | IN_PROGRESS | `production:operate` |
| IN_PROGRESS | finish shift | FINISHED | `production:operate` |

Tabelnya ada di `WO_ACTIONS` (`src/constants.js`); route, service, dan pesan error membacanya. Perpindahan lain → `409 INVALID_TRANSITION` (`details: { status, action }`). Alasan kosong atau hanya spasi → `400 REASON_REQUIRED` (diperiksa sebelum status). Baris WO dikunci (`SELECT … FOR UPDATE`), jadi dua Supervisor yang menekan Setujui bersamaan: satu berhasil, satu `INVALID_TRANSITION`. Setiap perpindahan dicatat di `work_order_histories` dan dikirim sebagai `history` di `GET /work-orders/:id`. Membatalkan WO `IN_PROGRESS` ikut menutup sesi shift-nya.

Bentuk WO tetap seperti P5 (`planQty`, objek `machine` dan `item`), ditambah `shiftId`, `shift`, `plannedCtSec`, `plannedDandoriMin`, `monthlyPlanId`, `statusReason`. Materi FE P06 memakai nama datar (`machineCode`, `partNumber`, `plannedQty`); pemetaannya di `src/api/workOrders.js` FE.

### Sesi shift dan Socket.IO `/production`

| Langkah | Jalur | Yang terjadi |
| --- | --- | --- |
| Start shift | `POST /shift-sessions { workOrderId }` | Sesi dibuat, WO `IN_PROGRESS`, keadaan `RUNNING`, output 0. Mesin masih punya sesi terbuka → `409 MACHINE_BUSY` dengan `details.shiftSessionId` |
| Masuk room | socket `join { shiftSessionId }` | Ack `{ ok: true, output, state, since }`. Kirim lagi setiap kali tersambung |
| Shoot | socket `shoot { messageId, shiftSessionId, occurredAt }` | Satu baris `production_cycles`; ack `{ ok: true, output }` setelah COMMIT |
| Finish shift | `POST /shift-sessions/:id/finish` | Sesi ditutup, keadaan `IDLE`, WO `FINISHED` |

Socket.IO memakai host dan port yang sama dengan REST. Token dikirim di handshake (`auth: (cb) => cb({ token })`), bukan cookie. Handshake ditolak → `connect_error` dengan `err.message` `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `TOKEN_INVALID`, `USER_INACTIVE`, atau `FORBIDDEN`. Origin FE harus ada di `CORS_ORIGIN` (dipakai REST dan Socket.IO).

Aturan Shoot:

- **Idempoten per `messageId`**: kiriman ulang dijawab `{ ok: true, output, duplicate: true }` dengan output setelah kiriman pertama, tanpa menyimpan lagi, juga setelah sesi ditutup (agar antrean P7 bisa dikosongkan).
- **Berurutan per sesi**: baris sesi dikunci (`SELECT … FOR UPDATE`), jadi Shoot yang datang bersamaan mendapat output unik dan berurutan. `shift_sessions.output` selalu sama dengan `COUNT(*)` siklus sesi itu.
- Ack gagal `{ ok: false, error: { code, message } }`: `VALIDATION_ERROR`, `NOT_FOUND` (sesi tidak ada atau mesin lain), `SESSION_CLOSED`, `MACHINE_NOT_RUNNING`, `INVALID_TIME` (lebih dari 60 detik di masa depan, atau sebelum shift dimulai dengan toleransi 60 detik untuk selisih jam tablet).

Cek cepat jumlah Shoot di basis data (kasus uji "Shoot 10 kali → output 10"):

```sql
SELECT shift_session_id, COUNT(*) FROM production_cycles GROUP BY 1;
SELECT id, output FROM shift_sessions;
```

## P7: mesin keadaan dan layanan ingest

Migrasi `…30000001` menambah `machine_state_logs`, `downtime_logs`, `defect_logs`, `machine_connections`, `ingest_errors`, kolom `production_cycles.state_log_id`, dan view `v_cycle_ct`. Sesi P6 yang masih terbuka saat migrasi mendapat baris keadaan berjalannya. Jalankan `npm run db:migrate`.

### Event `state` di `/production`

Mesin selalu berada di tepat satu keadaan. Setiap perpindahan menutup satu baris `machine_state_logs` dan membuka berikutnya, sehingga durasi tiap keadaan bisa dijumlahkan dari log. Start shift (→ `RUNNING`) dan finish shift (→ `IDLE`) tetap lewat REST.

| `event` | Dari | Ke | Wajib | `downtime_logs` |
| --- | --- | --- | --- | --- |
| `ABNORMALITY_START` | RUNNING | STOP | `abnormalityId` (aktif) | buka `ABNORMALITY` |
| `ABNORMALITY_END` | STOP | RUNNING | | tutup + `duration_sec` |
| `BREAK_START` | RUNNING | BREAK | | buka `BREAK` |
| `BREAK_END` | BREAK | RUNNING | | tutup |
| `SETUP_START` | RUNNING | SETUP | `productionSetupId` (aktif) | buka `SETUP` |
| `SETUP_END` | SETUP | RUNNING | | tutup |

Payload `{ messageId, shiftSessionId, event, occurredAt, abnormalityId?, productionSetupId? }`, ack `{ ok: true, state, since }`. Tabelnya `STATE_RULES` di `src/constants.js`; FE menyalinnya di `src/config/machineActions.js`.

| Masalah | Penangkal di BE |
| --- | --- |
| Event ganda (ack hilang, Playground kirim ulang) | `message_id` unik di `production_cycles` dan `machine_state_logs`, dicek sebelum validasi transisi. Kiriman ulang dijawab sama + `duplicate: true`, juga setelah sesi ditutup |
| Event terlambat (antrean dikirim setelah koneksi pulih) | Semua perhitungan memakai `occurredAt` dari tablet. Shoot terlambat masuk ke segmen RUNNING tempat waktunya jatuh; event `state` yang lebih awal dari keadaan berjalan ditolak `LATE_EVENT` |
| Urutan tertukar (handler async berjalan bersamaan, dua tablet satu mesin) | Antrean per sesi di `src/realtime/production.js`, dipasang seketika saat event tiba; ditambah kunci baris sesi di transaksi |
| Server mati di tengah jalan | Ack baru dikirim setelah COMMIT; Playground menyimpan event yang belum di-ack di `localStorage` dan mengirim ulang dengan `messageId` sama |

Kode ack gagal: `INVALID_TRANSITION` (`details: { state, event }`), `MACHINE_NOT_RUNNING`, `LATE_EVENT`, `INVALID_TIME`, `SESSION_CLOSED`, `NOT_FOUND` (sesi, atau jenis abnormality/setup tidak ada atau nonaktif), `VALIDATION_ERROR`. Semua penolakan dicatat di `ingest_errors` (event, payload, kode, pesan, pengguna). Event tanpa fungsi ack diabaikan.

`join` kini menjawab `{ ok: true, output, ng, state, since, totals }`, dan `GET /shift-sessions/:id` membawa `ng` dan `totals` (detik STOP/BREAK/SETUP yang sudah selesai), sehingga Playground bisa memulihkan panel ringkasan setelah halaman dimuat ulang. Finish shift (dan batal WO yang sedang berjalan) menutup keadaan dan jeda yang masih terbuka.

### CT aktual dan downtime dibaca dari log

CT aktual tidak disimpan saat Shoot tiba (Shoot terlambat akan merusak CT Shoot sesudahnya), tetapi dihitung di view dengan `LAG` per segmen RUNNING. Shoot pertama tiap segmen bernilai `NULL`. Sejak P7 kolom `production_cycles.ct_sec` tidak diisi lagi.

```sql
SELECT occurred_at, ct_actual_sec FROM v_cycle_ct WHERE shift_session_id = :id ORDER BY occurred_at;

-- Total jeda satu sesi, termasuk yang masih berjalan. Break tercatat, tetapi bukan downtime di OEE.
SELECT type, SUM(COALESCE(duration_sec, EXTRACT(EPOCH FROM now() - started_at))) AS detik
FROM downtime_logs WHERE shift_session_id = :id GROUP BY type;
```

### Input NG

`POST /shift-sessions/:id/defects { defectId, qty, note? }` → `201 { data: { id, defectId, qty, note, ngTotal, defect } }`. Lewat REST (bukan antrean) karena aturan "total NG tidak melebihi actual" harus ditolak seketika: `422 NG_EXCEEDS_ACTUAL`, pesan berisi sisa maksimal, `details: { actual, ng, maxQty }`. Baris sesi dikunci, jadi dua laporan bersamaan tidak sama-sama lolos. Defect tidak ada atau nonaktif → `400 VALIDATION_ERROR` di field `defectId`; sesi sudah ditutup → `409 SESSION_CLOSED`.

### Status koneksi

`pingInterval` 5 detik dan `pingTimeout` 10 detik, jadi tablet yang mati terdeteksi dalam sekitar 15 detik. `join` memasukkan socket ke room `machine:<id>` dan menandai `machine_connections.is_connected = TRUE`; saat socket terakhir di room itu putus, mesin ditandai terputus. Memuat ulang halaman di tablet kedua tidak membuat mesin terputus. Durasi terputus tidak masuk `downtime_logs` (P9 memakainya sebagai penanda data tidak mutakhir di Andon).

### Bukti di basis data (skenario uji modul)

```sql
SELECT COUNT(*) FROM production_cycles WHERE shift_session_id = :id;              -- = output di layar
SELECT state, started_at, ended_at, message_id FROM machine_state_logs WHERE shift_session_id = :id ORDER BY started_at;
SELECT type, started_at, ended_at, duration_sec FROM downtime_logs WHERE shift_session_id = :id;
SELECT event, code, message, payload, created_at FROM ingest_errors ORDER BY id DESC LIMIT 20;
SELECT * FROM machine_connections;
```

Semua skenario uji di modul P7 ada sebagai tes otomatis di `tests/p7.test.js` (kecuali "matikan server saat Playground mengirim", yang diuji dari Playground: lihat `docs/QA-P07.md`).

Belum ada (P8 dan seterusnya): namespace `/andon`, laporan, dan layanan OEE.

## Variabel lingkungan

Lihat `.env.example`. Yang perlu diperhatikan:

- `ACCESS_TOKEN_TTL`: materi P5 memakai `15m`. Dashboard pada branch integrasi mendukung refresh. Bawaan `8h` juga kompatibel dengan starter FE lama. Untuk menguji `TOKEN_EXPIRED`, isi `10s`.
- `CORS_ORIGIN`: daftar origin FE dipisah koma, untuk REST dan Socket.IO. Jangan `*`.
- `COOKIE_SECURE`: bila kosong, otomatis `true` saat `NODE_ENV=production` dan `false` selain itu.

## Rilis ke staging

1. Isi variabel lingkungan di host: `NODE_ENV=production`, `DATABASE_URL` (NeonDB: akhiri dengan `?sslmode=require`), `JWT_ACCESS_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS`, `CORS_ORIGIN`.
2. `npm run db:migrate` **sebelum** aplikasi baru menyala.
3. Seeder hanya sekali di awal: `npm run db:seed`. Basis data yang sudah di-seed di P5 cukup menjalankan `npm run db:seed:p6` untuk work order contoh P6.
4. Uji `GET /health` dan jalankan koleksi Postman dengan `baseUrl` staging.
5. Socket.IO memakai port yang sama. Bila ada proxy di depan aplikasi, pastikan WebSocket diteruskan (header `Upgrade` dan `Connection` untuk path `/socket.io/`); tanpa itu Socket.IO tetap jalan lewat long-polling, tetapi lebih berat.

Basis data yang sudah di-seed sebelum migrasi `…06`–`…09` mendapat nilai pengisi: NIK `TMP-<id>` untuk pengguna lama, dan nilai bawaan `causeGroup`/`action`/`standardMinutes` untuk baris yang bukan dari seeder. Admin perlu memeriksa dan menggantinya. Daftar `machine_items` diisi dari pasangan mesin–item di work order yang ada.

Migrasi P6 (`…16000001`–`…16000003`) mengisi `planned_ct_sec` WO lama dari CT item; `shift_id` WO lama dibiarkan kosong.

## Menyambungkan dengan FE

Lihat `docs/INTEGRASI-FE.md`. Ringkasnya: isi `VITE_API_URL=http://localhost:3000` di FE, dan tambahkan `TOKEN_EXPIRED` dan `USER_INACTIVE` ke `SESSION_ENDED` di `src/api/client.js`.
