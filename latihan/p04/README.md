# P04 · CRUD dan autentikasi

Aplikasi latihan ES Module ini berasal dari branch `backend-crud-auth` di proyek Andon API, commit `5b30ae8`. Latihan menggunakan database PostgreSQL `bootcamp_p04` dan port 3004 agar bisa dijalankan berdampingan dengan backend Andon.

## Menjalankan

1. Buat database `bootcamp_p04`.
2. Dari direktori ini, jalankan `npm ci` dan salin `.env.example` menjadi `.env`. Isi kredensial PostgreSQL lokal dan kunci JWT acak.
3. Jalankan `npm run db:migrate`, `npm run db:seed`, lalu `npm start`.

Seeder menyediakan akun `demo@example.com` dengan kata sandi `password123` untuk latihan lokal.

## Tugas mandiri

| Tugas | Cara mencoba |
| --- | --- |
| SKU wajib dan unik | `POST /api/v1/products` dengan `sku`, `name`, dan `price`. SKU dipangkas dan diubah ke huruf besar; SKU kosong dijawab 400 dan duplikat 409. Migrasi mengisi SKU unik untuk produk lama. |
| Filter harga | `GET /api/v1/products?minPrice=1000&maxPrice=100000`. Kedua batas inklusif dan dapat dipakai sendiri. Rentang terbalik dijawab 400. |
| Produk milik saya | `GET /api/v1/auth/me/products` dengan Bearer token. Respons hanya memuat produk yang dimiliki akun tersebut. |

Impor koleksi dan environment dari [postman/](postman/). Jalankan koleksi dari atas agar login menghasilkan token yang dipakai kasus berikutnya.
