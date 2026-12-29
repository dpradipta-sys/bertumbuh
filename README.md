# Bertumbuh — Aplikasi Pelayanan Sekolah Minggu

**Bertumbuh** adalah aplikasi web *mobile-first* berbahasa Indonesia untuk menyatukan pelayanan Sekolah Minggu: pendaftaran keluarga, pembagian kelas & guru, check-in/check-out aman (QR token acak tanpa PII), jurnal kelas & pengamatan rohani naratif (tanpa angka/ranking), komunikasi dua arah, renungan **Bertumbuh di Rumah**, serta laporan pelayanan.

> Nama aplikasi, monogram logo, warna utama/aksen, nama gereja, lokasi ibadah, kelompok usia, jam layanan, dan kebijakan retensi dapat diubah langsung melalui menu **Pengaturan** oleh Admin Gereja.

## Pilihan Stack & Arsitektur

- **Backend**: Node.js 22 + Express + TypeScript (`tsx` di dev, `tsc` di build)
- **Database**: SQLite via `better-sqlite3` (WAL mode, `PRAGMA foreign_keys = ON`, SQL migration runner di `server/db/migrations/001_init.sql`)
- **Autentikasi & Keamanan**:
  - Sesi tersimpan di database (`sessions`) dengan cookie `HttpOnly; SameSite=Lax` (pencabutan akses petugas langsung mematikan sesi aktif)
  - Hashing kata sandi `bcryptjs`
  - Otorisasi server-side ketat pada setiap endpoint berdasarkan gereja, lokasi, kelas, peran, dan status verifikasi wali
  - Validasi input dengan `zod`, proteksi header `helmet`, dan `express-rate-limit` pada endpoint autentikasi
  - Unggahan file privat tervalidasi (hanya JPG/PNG/WebP/PDF maks 5 MB dengan pemeriksaan *magic bytes*, disimpan di luar `public/` di `./storage/private/`)
  - QR Check-in hanya menyimpan token acak sementara (tidak berisi nama lengkap, telepon, atau data sensitif anak)
  - Audit log tidak pernah menyalin isi pesan pribadi atau data sensitif anak
- **Frontend**: React 19 + Vite + TypeScript + React Router + **Vanilla CSS** design system (`src/styles/index.css`)
- **Zona Waktu Default**: `Asia/Jakarta` (WIB)

## Struktur Folder

- `server/db/migrations/` — Skema SQL & migration runner (`_migrations`)
- `server/db/seed.ts` — Data demo sintetis lengkap untuk seluruh peran
- `server/middleware/auth.ts` — Autentikasi sesi & helper RBAC server-side
- `server/middleware/upload.ts` — Handler unggahan privat tervalidasi
- `server/routes/` — API modular (`auth`, `settings`, `families`, `classes`, `learning`, `messaging`, `home`)
- `src/pages/` — Halaman terpisah sesuai peran (`Parent`, `Teacher`, `Check-in`, `Admin/Coordinator`, `Shared`)
- `tests/acceptance.test.ts` — Pengujian otomatis alur utama & isolasi akses (Vitest + Supertest)
- `docs/PANDUAN.md` — Panduan singkat penggunaan untuk Admin, Guru, dan Orang Tua

## Setup & Menjalankan Secara Lokal

1. Salin environment example:
   ```bash
   cp .env.example .env
   ```
2. Pasang dependensi:
   ```bash
   npm install
   ```
3. Jalankan migrasi dan seed data demo sintetis:
   ```bash
   npm run migrate
   npm run seed
   ```
4. Jalankan mode pengembangan (server `:4000` + client `:5173`):
   ```bash
   npm run dev
   ```
5. Build produksi & jalankan:
   ```bash
   npm run build
   npm start
   ```
6. Reset database ke kondisi demo awal:
   ```bash
   npm run reset-db
   ```
7. Jalankan pengujian otomatis:
   ```bash
   npm test
   ```

## Akun Demo Sintetis

Seluruh akun demo menggunakan kata sandi: `Bertumbuh2026!`

| Peran | Email | Cakupan Akses |
|---|---|---|
| Admin Gereja | `admin@bertumbuh.id` | Akses penuh lintas lokasi, verifikasi, duplikat, pengaturan |
| Koordinator | `koordinator@bertumbuh.id` | Lokasi Kampus Pusat, tinjau materi & tindak lanjut |
| Guru (Kak Sarah) | `guru.sarah@bertumbuh.id` | Hanya kelas Cahaya Pagi A |
| Guru (Kak Daniel) | `guru.daniel@bertumbuh.id` | Hanya kelas Bintang Pengharapan Puri |
| Petugas Check-in | `checkin@bertumbuh.id` | Absensi & keselamatan minimum saja |
| Orang Tua (Ibu Maria) | `ortu.maria@bertumbuh.id` | Hana & Noah (Keluarga Tanoto) |
| Orang Tua (Bapak Andreas) | `ortu.andreas@bertumbuh.id` | Mika & Joel (Keluarga Surya) |
| Wali Menunggu | `wali.pending@bertumbuh.id` | Belum terverifikasi (akses anak tertutup) |

## Environment Variables

Lihat `.env.example` untuk daftar lengkap. Variabel kanal eksternal (`WHATSAPP_API_URL`, `SMTP_HOST`, `WEB_PUSH_*`) bersifat opsional. Bila kosong, sistem otomatis hanya mengaktifkan **Notifikasi Dalam Aplikasi** dan menampilkan status kanal eksternal sebagai `BELUM_DIKONFIGURASI` tanpa pernah mengklaim pesan terkirim.

## Deployment ke URL Publik HTTPS

Repositori ini sudah dilengkapi `Dockerfile`, `render.yaml`, dan `railway.json` sehingga siap di-deploy ke layanan hosting yang mendukung Docker:

### Opsi A — Render (Cepat untuk Coba/Demo, Region Singapore)
1. Buka [render.com](https://render.com) → login dengan GitHub → pilih **New → Blueprint**.
2. Pilih repositori `bertumbuh` (Render akan membaca `render.yaml` otomatis).
3. Klik **Apply** → tunggu build selesai → Anda langsung mendapat link publik `https://bertumbuh-xxxx.onrender.com`.
4. Karena `AUTO_SEED_DEMO=true`, seluruh akun demo sintetis langsung tersedia saat pertama kali dibuka.
> **Catatan:** Paket **Render Free** bersifat *ephemeral* (data SQLite kembali ke data demo saat layanan di-restart/tidur). Untuk penggunaan gereja sesungguhnya, gunakan **Render Starter + Persistent Disk** (`/app/data` dan `/app/storage/private`) atau **Railway Volume**.

### Opsi B — Railway (Mendukung Volume Persisten untuk SQLite)
1. Buka [railway.com](https://railway.com) → **New Project → Deploy from GitHub Repo** → pilih `bertumbuh`.
2. Tambahkan **Volume** yang di-mount ke `/app/data` (dan bila perlu `/app/storage/private`).
3. Atur environment variables:
   - `NODE_ENV=production`
   - `SESSION_SECRET=<string acak minimal 32 karakter>`
   - `APP_TIMEZONE=Asia/Jakarta`
   - `DATABASE_PATH=/app/data/bertumbuh.sqlite`
   - `PRIVATE_UPLOAD_DIR=/app/storage/private`
   - `AUTO_SEED_DEMO=true` (ubah ke `false` setelah siap memakai data gereja asli)
4. Buka **Settings → Networking → Generate Domain** untuk mendapatkan URL publik HTTPS.

### Opsi C — Cloudflare Workers + D1 (Pratinjau Penuh di Cloudflare Gratis)
Repositori ini menyertakan backend **Cloudflare Workers** (`worker/` dengan Hono + **D1 SQLite** + **Static Assets**) sehingga seluruh alur **Bertumbuh** berjalan penuh di Cloudflare (`*.workers.dev`) tanpa NAS atau server luar:

1. Buka **Cloudflare Dashboard → Storage & Databases → D1 SQL Database → Create database**, beri nama **`bertumbuh-db`**, lalu salin **Database ID**.
2. Ganti `database_id` di `wrangler.jsonc` dengan Database ID Anda (commit & push ke GitHub).
3. Di **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**, pilih **`dpradipta-sys/bertumbuh`**:
   - **Build command:** `npm run build:client`
   - **Deploy command:** `npx wrangler deploy`
4. Selesai! Pada akses pertama, tabel D1 dan **data demo sintetis** otomatis dibuat (`AUTO_SEED_DEMO=true`). Seluruh akun demo memakai kata sandi **`Bertumbuh2026!`**.
5. Untuk uji lokal dengan Wrangler: `npm run cf:dev`.

> **Catatan:** Untuk pemakaian gereja sungguhan, ubah `AUTO_SEED_DEMO` menjadi `false`, ganti/hapus akun demo, dan pertimbangkan binding **Cloudflare R2** bila ingin mengaktifkan unggahan foto anak privat di Cloudflare Workers.

### Catatan Umum Produksi
- Selalu gunakan HTTPS (Cloudflare/Render/Railway/Fly.io).
- Untuk skala besar multi-instance di Node.js, lapisan query di `server/db/` dapat dimigrasikan ke PostgreSQL.

## Keterbatasan Versi Awal

- Kanal eksternal (WhatsApp, Email, Web Push) disiapkan sebagai batas integrasi yang belum terhubung ke kredensial vendor nyata.
- Fitur pembayaran, media sosial publik, akun mandiri anak, chatbot konseling anak, dan generasi konten AI sengaja tidak disertakan pada versi awal.
- Pemindaian QR menggunakan input/scanner keyboard USB atau tempel token teks; pemindai kamera langsung dapat ditambahkan sebagai peningkatan berikutnya.
- Database default menggunakan SQLite satu-node yang sangat ideal untuk gereja tunggal/multi-kampus skala menengah.
