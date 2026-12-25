# QA P12 · Kelas Produksi

Kasus uji keamanan, audit, papan mesin, dan operasional. Tes otomatis ada di `tests/p12.test.js` dan `tests/env.test.js` (`npm test`).

## Kasus uji

| No | Kasus | Harapan | Otomatis |
| --- | --- | --- | --- |
| 1 | Header jawaban API | `nosniff`, HSTS, tanpa `x-powered-by`, `Cache-Control: no-store` | ya |
| 2 | Body > 100 kB; alamat dengan `%` rusak | 413 `PAYLOAD_TOO_LARGE`; 400 `BAD_REQUEST`, bukan 500 | ya |
| 3 | Login salah 10 kali, lalu kata sandi benar | 429 `TOO_MANY_ATTEMPTS` + `Retry-After`; akun lain tetap bisa masuk | ya |
| 4 | Ganti kata sandi: lama salah, baru < 8 karakter, baru = lama | 400 dengan `path` field yang tepat; pengguna tidak ter-logout | ya |
| 5 | Ganti kata sandi berhasil | Sesi ini lanjut; refresh token perangkat lain 401; kata sandi lama ditolak | ya |
| 6 | Admin menonaktifkan akun atau mengubah peran sendiri | 409 `SELF_LOCKOUT` | ya |
| 7 | Mesin yang sedang menjalankan shift dinonaktifkan | 409 `MACHINE_IN_USE` | ya |
| 8 | Buat, ubah, ubah tanpa perubahan, ubah yang ditolak | Dua catatan audit (buat dan ubah pertama) dengan pelaku dan nilai sebelum–sesudah | ya |
| 9 | Kata sandi direset admin | Audit mencatat perubahan tanpa hash | ya |
| 10 | Supervisor membuka `/audit-logs` | 403 | ya |
| 11 | Papan mesin: start shift, Shoot, abnormality | Baris mesin itu terkirim ke papan; berhenti setelah `overview:unsubscribe` | ya |
| 12 | Akun Display dinonaktifkan saat layar terbuka | Socket diputus server seketika | ya |
| 13 | Beranda | Produksi termasuk shift berjalan; `oee.summary` sama persis dengan `/reports/oee` rentang yang sama | ya |
| 14 | Shift 07.00–14.00 masih terbuka pukul 16.01; shift malam mulai lewat tengah malam | `overdue: true`; saran waktu selesai = jam selesai shift, tidak sebelum kejadian terakhir | ya |
| 15 | Akhiri paksa: tanpa alasan, sebelum kejadian terakhir, sebagai Operator | 400 `REASON_REQUIRED`, 422 `INVALID_TIME`, 403 | ya |
| 16 | Akhiri paksa dengan waktu dimundurkan | WO `FINISHED`, `oee_shift` terkunci, `oee_hourly` setelah waktu selesai terhapus, riwayat `FORCE_FINISH` beralasan | ya |
| 17 | Pembersihan harian | Token kedaluwarsa > 30 hari hilang (juga yang berantai), yang lebih baru tetap | ya |
| 18 | Produksi tanpa `TRUST_PROXY`, `DB_SSL_VERIFY`, `API_DOCS` | 1 proxy, sertifikat diperiksa, Swagger mati | ya |
| 19 | OEE berjalan di jam pertama shift, istirahat belum diambil | Ada angkanya, bukan `-` | ya |
| 20 | BE dimatikan mendadak saat Playground tersambung, lalu dinyalakan | Status Playground mulai dari terputus, tersambung lagi saat Playground kembali | ya |
| 21 | `docker build .`, jalankan, `docker stop` | Menyala sebagai pengguna `node`; log "menerima sinyal berhenti" lalu "layanan ditutup" | manual |
| 22 | `docker run andon-migrate` tanpa `DATABASE_URL_DIRECT` | Berhenti dengan pesan jelas | manual |
| 23 | Operator meminta `/shift-sessions?open=false&mine=true` | Hanya shift selesai yang dimulainya; shift rekan di mesin yang sama tidak ikut | ya |

## Sebelum rilis pertama versi ini

1. Cadangan basis data (branch NeonDB), lalu `npm run db:migrate:prod`.
2. Isi `TRUST_PROXY` sesuai jumlah proxy. Cara memeriksa: login salah satu kali, lihat `req.remoteAddress` dan header `x-forwarded-for` di log; jumlah alamat di `x-forwarded-for` = nilai `TRUST_PROXY`.
3. Sertifikat basis data buatan sendiri? Isi `DB_SSL_VERIFY=off`. Tanda lupa: aplikasi berhenti saat menyala dengan `SELF_SIGNED_CERT_IN_CHAIN`.
4. `npm run smoke` ke URL produksi.
