# Panduan Deploy Bertumbuh di NAS Kantor Gereja + Cloudflare Tunnel

Panduan ini menjelaskan cara menjalankan **Bertumbuh** langsung di **NAS kantor gereja** (Synology, QNAP, TrueNAS, atau server Linux) lalu menghadirkannya lewat **HTTPS publik yang aman menggunakan Cloudflare Tunnel** — **tanpa membuka port router** dan dengan **data anak/keluarga tetap 100% tersimpan di NAS gereja**.

> **Arsitektur:**
> `HP Orang Tua / Guru` → `HTTPS (Cloudflare)` → `Tunnel Terenkripsi (cloudflared)` → `http://bertumbuh:4000` (jaringan internal Docker NAS) → `SQLite & Berkas Privat di NAS`

> **Catatan tentang Cloudflare Workers/D1:** Versi ini memakai Node.js Express + `better-sqlite3` (native addon), sehingga cara tercepat dan paling aman memakai Cloudflare adalah **Cloudflare Tunnel → Docker di NAS** tanpa menulis ulang backend ke Workers/D1.

---

## Prasyarat
- NAS mendukung Docker Compose (**Synology Container Manager**, **QNAP Container Station**, **TrueNAS Apps**, dsb.).
- Akun **Cloudflare** (gratis) dengan satu domain yang DNS-nya dikelola Cloudflare (mis. `namagereja.org`).
- **UPS** terhubung ke NAS agar file database SQLite aman dari mati listrik mendadak.

---

## Langkah 1 — Buat Cloudflare Tunnel (Gratis)
1. Buka **Cloudflare Dashboard → Zero Trust** (`https://one.dash.cloudflare.com`).
2. Masuk ke **Networks → Tunnels → Create a tunnel**.
3. Pilih konektor **Cloudflared**, beri nama (mis. `bertumbuh-nas-gereja`), lalu klik **Save tunnel**.
4. Pada halaman instalasi, **salin nilai token** yang muncul setelah `--token` (inilah `CLOUDFLARE_TUNNEL_TOKEN` Anda). *Jangan bagikan token ini ke siapa pun.*
5. Lanjut ke tab **Public Hostname → Add a public hostname**:
   - **Subdomain:** `bertumbuh`
   - **Domain:** `namagereja.org` (sesuaikan domain gereja Anda)
   - **Service Type:** `HTTP`
   - **URL:** `bertumbuh:4000` *(sesuai nama service di `docker-compose.nas.yml`)*
6. Simpan konfigurasi tunnel.

---

## Langkah 2 — Siapkan Folder & File Konfigurasi di NAS
1. Salin atau `git clone` repositori `bertumbuh` ke folder Docker privat di NAS (misalnya `/volume1/docker/bertumbuh` di Synology atau `/share/Container/bertumbuh` di QNAP).
2. Buat folder data **privat** (bukan *shared folder* publik!):
   ```bash
   mkdir -p nas-data/db nas-data/private nas-data/backups
   ```
3. Salin template konfigurasi:
   ```bash
   cp .env.nas.example .env.nas
   ```
4. Buat `SESSION_SECRET` acak yang panjang:
   ```bash
   openssl rand -hex 32
   ```
5. Edit `.env.nas` dan isi:
   - `NAS_DATA_DIR` (contoh Synology: `/volume1/docker/bertumbuh/nas-data`)
   - `APP_ORIGIN` (contoh: `https://bertumbuh.namagereja.org`)
   - `SESSION_SECRET` (hasil dari langkah 4)
   - `CLOUDFLARE_TUNNEL_TOKEN` (token dari Langkah 1)
   - `AUTO_SEED_DEMO=true` untuk uji coba awal → **ubah ke `false`** saat mulai memakai data gereja asli!
   - `ALLOW_INSECURE_COOKIE=false` (biarkan `false` karena diakses lewat HTTPS Cloudflare)

---

## Langkah 3 — Jalankan Aplikasi + Tunnel
Di folder proyek pada NAS:

```bash
docker compose -f docker-compose.nas.yml --env-file .env.nas up -d --build
```

Periksa status kedua container (`bertumbuh-app` dan `bertumbuh-cloudflared`):
```bash
docker compose -f docker-compose.nas.yml --env-file .env.nas ps
docker logs -f bertumbuh-cloudflared
```

Setelah container `bertumbuh-app` berstatus `healthy` dan `cloudflared` menunjukkan `Registered tunnel connection`, buka alamat HTTPS Anda (mis. `https://bertumbuh.namagereja.org`) langsung dari HP maupun komputer.

---

## Langkah 4 — Jadwalkan Backup Harian Otomatis (Aman untuk SQLite WAL)
**Jangan** menyalin file `.sqlite` mentah saat aplikasi sedang aktif menulis data. Gunakan skrip resmi yang sudah disediakan:

```bash
docker exec bertumbuh-app node scripts/backup-nas.mjs
```

Skrip ini memakai API backup online `better-sqlite3`, menyimpan hasil ke `/app/backups/` (`$NAS_DATA_DIR/backups/`), dan otomatis menghapus backup yang lebih lama dari **30 hari** (`BACKUP_RETENTION_DAYS`).

Jadwalkan perintah di atas setiap malam pukul **02.00 WIB** melalui:
- **Synology:** *Control Panel → Task Scheduler → Scheduled Task → User-defined script*
- **QNAP / TrueNAS / Linux:** `crontab -e`:
  ```cron
  0 2 * * * docker exec bertumbuh-app node scripts/backup-nas.mjs >> /volume1/docker/bertumbuh/nas-data/backups/cron.log 2>&1
  ```

---

## Daftar Periksa Keamanan Sebelum Data Anak Sungguhan Dimasukkan
- [ ] `AUTO_SEED_DEMO=false` dan seluruh akun demo telah dihapus/diganti kata sandinya.
- [ ] Folder `nas-data/db`, `nas-data/private`, dan `nas-data/backups` **tidak** diekspos sebagai *shared folder* umum di NAS.
- [ ] Tidak ada port `4000` atau port database yang di-*port-forward* di router kantor gereja.
- [ ] File `.env.nas` tidak pernah dikirim lewat chat/email atau di-commit ke GitHub.
- [ ] **Opsional (lapisan ekstra):** Di Cloudflare Zero Trust, Anda dapat mengaktifkan kebijakan **Access** (OTP email) khusus pada jalur `/admin` bila diinginkan.
- [ ] Backup harian diuji pemulihannya (*restore test*) secara berkala, dan salinan cadangan disimpan di media/lokasi terpisah.
- [ ] Pastikan tata kelola data dan persetujuan orang tua mengikuti prinsip pelindungan data pribadi (**UU PDP**).

## Pembaruan Versi di Kemudian Hari
```bash
git pull origin main
docker compose -f docker-compose.nas.yml --env-file .env.nas up -d --build
```
Database dan berkas di `nas-data/` tetap aman karena tersimpan di volume terpisah. Migrasi baru akan dijalankan otomatis saat container menyala.
