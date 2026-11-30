# QA P7 · Mesin keadaan dan layanan ingest

Kasus uji modul P7 (BE) dan P07 (Playground FE). Kolom "Otomatis" menunjuk tes yang sudah menjalankan kasus itu (`npm test`); sisanya diuji manual dari Playground (`/playground?debug=1` di dashboard branch `feat/p02-p06-integrated`) atau Postman.

## Kasus uji BE (modul P7)

| No | Langkah | Harapan | Otomatis |
| --- | --- | --- | --- |
| 1 | Kirim `state` `BREAK_START` saat Stop | Ack `ok: false`, `INVALID_TRANSITION` (`details.state = STOP`); tercatat di `ingest_errors`; keadaan tidak berubah | `tests/p7.test.js` |
| 2 | Kirim `ABNORMALITY_START` dua kali dengan `messageId` sama | Satu baris `machine_state_logs` dan satu `downtime_logs` terbuka; kedua ack `ok: true`, yang kedua `duplicate: true` | `tests/p7.test.js` |
| 3 | Kirim `shoot` saat Break | Ack `ok: false`, `MACHINE_NOT_RUNNING` | `tests/p7.test.js` |
| 4 | Shoot 3 kali, abnormality, Shoot 2 kali | `v_cycle_ct`: Shoot pertama dan keempat `NULL` | `tests/p7.test.js` |
| 5 | Lapor NG 5 pcs saat actual 3 pcs | `422 NG_EXCEEDS_ACTUAL`, pesan "NG maksimal 3 pcs", `details.maxQty = 3` | `tests/p7.test.js`, Postman folder 6 |
| 6 | Kirim 10 `shoot` bersamaan tanpa menunggu ack | 10 baris; ack berurutan 1..10, ack terakhir output 10 | `tests/p7.test.js` |
| 7 | Matikan server saat Playground mengirim, lalu nyalakan | Event yang belum di-ack terkirim ulang; tidak ada yang ganda atau hilang | Manual (lihat di bawah) |
| 8 | Tutup tab Playground satu-satunya, tunggu 20 detik | `machine_connections.is_connected = FALSE` | `tests/p7.test.js` (putus eksplisit); manual untuk tab ditutup |
| 9 | Event `state` lebih awal dari keadaan berjalan | `422 LATE_EVENT` | `tests/p7.test.js` |
| 10 | `SETUP_START` tanpa `productionSetupId` / id tidak ada | `VALIDATION_ERROR` di `productionSetupId` / `NOT_FOUND` | `tests/p7.test.js` |
| 11 | Finish shift saat Dandori berjalan | Log keadaan dan downtime ditutup, `duration_sec` terisi; event sesudahnya `SESSION_CLOSED` | `tests/p7.test.js` |
| 12 | Dua laporan NG bersamaan melebihi sisa | Satu `201`, satu `422` | `tests/p7.test.js` |
| 13 | Tablet kedua di mesin yang sama putus | Mesin tetap tersambung selama masih ada socket lain di room | `tests/p7.test.js` |

## Kasus uji Playground (modul FE P07)

| No | Kasus | Harapan | Hasil |
| --- | --- | --- | --- |
| F1 | Putuskan → Shoot ×5 → Sambungkan | Tepat 5 baris baru di `production_cycles`; output di layar sama | |
| F2 | Putuskan → Shoot ×3 → muat ulang → Sambungkan | Tepat 3 baris baru; sesi tetap tampil | |
| F3 | Putuskan → Abnormality (pilih jenis) → Selesai abnormality → Sambungkan | START lalu END berurutan; satu baris `downtime_logs` dengan durasi benar | |
| F4 | Shoot ×20, hentikan BE di tengahnya, jalankan lagi | Bertambah tepat 20 baris, tidak ada `message_id` ganda | |
| F5 | Ubah keadaan ke BREAK lewat skrip/tablet lain, lalu tekan Abnormality | Tombol sempat berganti, lalu kembali dengan toast `INVALID_TRANSITION` | |
| F6 | Finish shift saat antrean belum kosong | Tombol terkunci, keterangan "Menunggu N event terkirim" | |
| F7 | Setelah finish | Kunci `andon.session` dan `andon.queue.<id>` hilang dari Local Storage | |

Catat hasil hitung SQL setiap kasus di board.

## SQL pembuktian

Ganti `:id` dengan id sesi (terlihat di panel debug atau di kunci `andon.queue.<id>`).

```sql
-- Jumlah Shoot = output di layar
SELECT COUNT(*) FROM production_cycles WHERE shift_session_id = :id;
SELECT output FROM shift_sessions WHERE id = :id;

-- Tidak ada messageId ganda (harus kosong)
SELECT message_id, COUNT(*) FROM production_cycles GROUP BY 1 HAVING COUNT(*) > 1;

-- Urutan keadaan
SELECT state, started_at, ended_at, message_id FROM machine_state_logs WHERE shift_session_id = :id ORDER BY started_at;

-- Jeda dan durasinya (jeda yang masih berjalan dihitung sampai sekarang)
SELECT type, started_at, ended_at, duration_sec FROM downtime_logs WHERE shift_session_id = :id ORDER BY started_at;
SELECT type, SUM(COALESCE(duration_sec, EXTRACT(EPOCH FROM now() - started_at))) AS detik
FROM downtime_logs WHERE shift_session_id = :id GROUP BY type;

-- CT aktual per Shoot (NULL = Shoot pertama tiap segmen RUNNING)
SELECT occurred_at, ct_actual_sec FROM v_cycle_ct WHERE shift_session_id = :id ORDER BY occurred_at;

-- NG
SELECT defect_id, qty, note, occurred_at FROM defect_logs WHERE shift_session_id = :id;

-- Event yang ditolak
SELECT event, code, message, payload, created_at FROM ingest_errors ORDER BY id DESC LIMIT 20;

-- Status koneksi Playground
SELECT * FROM machine_connections;
```

## Kasus 7: server mati saat Playground mengirim

1. Start shift di Playground, buka `?debug=1`.
2. Tekan Shoot ×20, lalu segera `Ctrl+C` di terminal BE.
3. Badge menunjukkan "Terputus · N belum terkirim". Muat ulang halaman bila mau (antrean bertahan).
4. Jalankan BE lagi (`npm run dev`). Playground tersambung, mengirim `join`, lalu antrean.
5. `SELECT COUNT(*) …` bertambah tepat 20, dan query `message_id` ganda kosong.

Event yang sempat tersimpan sebelum server mati tetapi ack-nya hilang dikirim ulang dengan `messageId` yang sama dan dijawab `duplicate: true` (terlihat di DevTools → Network → WS).
