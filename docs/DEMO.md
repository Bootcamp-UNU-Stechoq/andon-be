# Demo

## Persiapan

Jalankan sesaat sebelum demo, dan lagi setiap selesai latihan:

```bash
npm run demo:siap        # sekitar setengah menit
npm run dev              # bila server belum menyala
npm run demo:simulasi    # terminal lain; MC-03 berproduksi sendiri
```

Muat ulang dashboard yang sudah terbuka. Yang dilakukan `demo:siap`:

- menghapus lalu membuat ulang data tiruan (WO `DEMO-…`): riwayat 14 hari yang sudah terkunci, shift MC-03 yang sedang berjalan, WO hari ini dan besok;
- **mengakhiri semua shift yang masih terbuka** dan **membatalkan WO sebelum kemarin yang tidak pernah dijalankan** (riwayatnya tercatat, tidak ada yang dihapus);
- bila belum ada: shift Siang 14.00–22.00, akun `operator2@contoh.id`, dan rencana bulan ini (juga bulan depan di minggu terakhir). Rencana yang sudah diunggah tidak ditimpa.

Hanya untuk basis data lokal. Staging butuh `DEMO_IZINKAN=ya`; produksi selalu ditolak.

## Alur

Kata sandi semua akun: `password123`. Pakai dua jendela browser (satu penyamaran) agar Supervisor dan Operator terbuka bersamaan.

| No | Akun | Langkah | Yang terlihat |
| --- | --- | --- | --- |
| 1 | `supervisor@contoh.id` | Beranda | Produksi hari ini, tren OEE, MC-03 berjalan, 2 WO menunggu |
| 2 | Supervisor | Work order → setujui satu WO besok | Riwayat status bertambah |
| 3 | Supervisor | Bentuk WO untuk lusa (bukan hari Minggu) | WO draf dari rencana bulanan |
| 4 | `operator@contoh.id` | Halaman Operator → mulai WO MC-01 hari ini | Playground terbuka, mesin Produksi |
| 5 | Operator | Nyalakan auto-shoot (3 detik) | Output bertambah |
| 6 | `display@contoh.id` | Andon MC-01 dan papan semua mesin | Output bergerak seketika |
| 7 | Operator | Abnormality → selesai, lalu input NG | Andon Stop lalu Produksi; NG dan Quality berubah |
| 8 | Operator | Akhiri shift | WO Selesai, masuk riwayat shift |
| 9 | Supervisor | Analitik → OEE hari ini | Shift tadi ada di daftar dan bisa dirinci |

## Yang sering ditanyakan

- **OEE shift demo sangat kecil di Analitik.** Benar: setelah shift diakhiri, waktu tersedia dihitung dari jam shift penuh, sedangkan demo hanya beberapa menit. Untuk membahas angka OEE, pakai shift dari riwayat.
- **OEE berjalan melewati 100%.** Shoot ditekan lebih cepat dari CT rencana. Pakai auto-shoot.
- **MC-03 diam.** `demo:simulasi` belum dijalankan.
