import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

// Skrip backup SQLite online yang aman untuk mode WAL (tanpa menghentikan aplikasi).
// Jalankan di dalam container:
//   docker exec bertumbuh-app node scripts/backup-nas.mjs
// Atau jadwalkan harian lewat Synology Task Scheduler / QNAP Cron.

const dbPath = process.env.DATABASE_PATH || '/app/data/bertumbuh.sqlite';
const backupDir = process.env.BACKUP_DIR || '/app/backups';
const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 30);

async function main() {
  if (!fs.existsSync(dbPath)) {
    console.error(`Database tidak ditemukan di: ${dbPath}`);
    process.exit(1);
  }

  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const destFile = path.join(backupDir, `bertumbuh-${stamp}.sqlite`);

  const db = new Database(dbPath, { readonly: true });
  await db.backup(destFile);
  db.close();

  // Bersihkan backup lebih lama dari retentionDays
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const name of fs.readdirSync(backupDir)) {
    if (!name.startsWith('bertumbuh-') || !name.endsWith('.sqlite')) continue;
    const full = path.join(backupDir, name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(full);
      removed += 1;
    }
  }

  console.log(`Backup selesai: ${destFile} (${removed} backup lama dibersihkan).`);
}

main().catch((err) => {
  console.error('Backup gagal:', err.message);
  process.exit(1);
});
