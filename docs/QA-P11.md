# QA P11 · Pengerasan Produksi

Kasus uji konfigurasi, log, kesehatan, dan uji asap setelah rilis. Kolom "Otomatis" menunjuk tes (`npm test`) atau skrip uji asap (`npm run smoke`). FE pasangannya: dashboard branch `feat/p11-deployment` (`docs/DEPLOY-P11.md` di repo FE berisi lembar uji asap FE).

## Kasus uji BE

| No | Kasus | Harapan | Otomatis |
| --- | --- | --- | --- |
| 1 | `NODE_ENV=production`, `JWT_ACCESS_SECRET` < 32 karakter | Aplikasi menolak menyala | `tests/env.test.js` |
| 2 | `NODE_ENV=production` tanpa `CORS_ORIGIN` | Aplikasi menolak menyala | `tests/env.test.js` |
| 3 | Produksi tanpa `COOKIE_SECURE` | Cookie refresh token `Secure` | `tests/env.test.js`; `npm run smoke` ke URL `https://` |
| 4 | `MIGRATING=1 NODE_ENV=production` tanpa `DATABASE_URL_DIRECT` | sequelize-cli berhenti dengan pesan jelas | manual |
| 5 | Seeder acuan saja, dua kali | Hanya peran, 21 izin (20 sebelum P12), Admin, Display; tanpa mesin/WO; jalankan ulang tidak error | manual (basis data kosong, lihat di bawah) |
| 6 | Seeder acuan di produksi tanpa `SEED_ADMIN_PASSWORD` | Berhenti sebelum menulis apa pun | manual |
| 7 | Seeder demo dengan `NODE_ENV=production` | Ditolak: "Seeder demo tidak boleh dijalankan di produksi" | manual |
| 8 | `GET /health` | 200 tanpa login | `tests/p11.test.js` |
| 9 | `GET /ready` setelah aplikasi menyala | 200, `checks: { database: ok, aggregation: ok }` (cron menjalankan satu putaran saat menyala) | `tests/p11.test.js`, `npm run smoke` |
| 10 | Putaran cron terakhir > 10 menit / belum pernah | 503, `status: degraded`, `aggregation: stale` | `tests/p11.test.js` |
| 11 | Basis data mati | `/ready` 503, `database: fail` (batas 3 detik); `/health` tetap 200 | manual: hentikan kontainer PostgreSQL |
| 12 | Log request dengan `Authorization`, cookie, login | `[Redacted]`; kata sandi tidak tertulis | `tests/p11.test.js`; manual: `grep -c "Bearer ey\|password123" log` = 0 |
| 13 | Dua request | `X-Request-Id` berbeda; `reqId` sama di semua log satu request | `tests/p11.test.js` |
| 14 | `kill -TERM <pid>` | Log "menerima sinyal berhenti" lalu "layanan ditutup", proses keluar kode 0 | manual |
| 15 | `grep -rn "console\." src server.js` | Tidak ada hasil | manual |

Hasil manual 5–7 dan 12–14 saat pengembangan (21 Des 2026): basis data kosong `andon_p11_check` + migrasi + `db:seed:reference` dua kali → `roles` Admin, Supervisor, Operator, Display; `users` admin@ dan display@; 20 izin; 0 mesin. Seeder demo berikutnya menambah supervisor@, operator@, 3 mesin, 10 WO; sequence `users` berlanjut ke 5. Log server selama dua kali uji asap: 0 kemunculan token/kata sandi, 33 `authorization` dan 8 `set-cookie` tersamarkan. SIGTERM: keluar dalam < 1 detik.

## Uji asap (11 langkah)

Pakai mesin dan WO uji khusus (`MC-TEST`, part `P-TEST`) agar data uji tidak tercampur data demo. `npm run smoke` membuatnya bila belum ada.

| # | Langkah | Lulus bila | Otomatis |
| --- | --- | --- | --- |
| 1 | `GET /ready` | 200, seluruh `checks` bernilai `ok` (atau `off` untuk cron yang sengaja dimatikan) | ya |
| 2 | Login Admin, Supervisor, Operator, Display | Keempatnya mendapat access token dan cookie refresh token (httpOnly; `Secure` di HTTPS) | ya |
| 3 | Operator `POST /items` | 403 | ya |
| 4 | Supervisor membuat dan menyetujui WO uji | Status `APPROVED` | ya |
| 5 | Operator start shift | Sesi terbentuk, mesin `RUNNING` | ya |
| 6 | 10 kali Shoot dari Playground produksi | Output 10; layar Andon menerima setiap perubahan < 2 detik | ya (layar diuji lewat socket `/andon`) |
| 7 | Abnormality 1 menit, lalu selesai | Andon Stop lalu Running; total downtime bertambah sekitar 1 menit | manual |
| 8 | Lapor NG 2 pcs | NG sesi 2, OK ratio berubah | ya |
| 9 | Finish shift | `oee_shift` terisi dan terkunci (muncul di `/reports/oee/sessions`) | ya |
| 10 | Buka Analitik untuk hari ini | Angka shift uji muncul; breakdown `consistent: true` | breakdown ya, layar manual |
| 11 | Restart layanan BE | Tidak ada data ganda; Andon menyambung ulang sendiri | manual |

Hasil `npm run smoke` terhadap server lokal (basis data tes, 21 Des 2026): semua langkah otomatis LULUS, Andon menerima 10 perubahan dengan yang terlama 16 ms; dijalankan dua kali berturut-turut tanpa gagal (prasyarat tidak dibuat ulang).

Langkah 11 manual: saat Playground sedang auto-shoot, restart BE. Shoot yang tidak sempat di-ack disimpan Playground dan dikirim ulang dengan `messageId` yang sama setelah tersambung; periksa tidak ada data ganda:

```sql
SELECT shift_session_id, COUNT(*) AS shoot, MAX(output_after) AS output_terakhir
FROM production_cycles WHERE shift_session_id = :id GROUP BY 1;   -- shoot = output_terakhir
SELECT message_id, COUNT(*) FROM production_cycles GROUP BY 1 HAVING COUNT(*) > 1;   -- kosong
```

## Yang dipantau selama demo

- `GET /ready` di Postman atau monitor sederhana setiap menit (tidak dicatat di log request, agar log tidak penuh).
- Baris baru di `ingest_errors`: kenaikan mendadak berarti Playground mengirim pesan yang salah.

  ```sql
  SELECT date_trunc('minute', created_at) AS menit, code, COUNT(*)
  FROM ingest_errors WHERE created_at > now() - interval '30 minutes' GROUP BY 1, 2 ORDER BY 1 DESC;
  ```

- Log level `error` (`"level":50`) di dasbor host, disaring per `event` atau `machineId`.
