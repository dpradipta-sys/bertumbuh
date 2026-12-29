import { getDb, runMigrations, closeDb } from './index.js';

const db = getDb();
const applied = runMigrations(db);
if (applied.length > 0) {
  console.log('Migration berhasil dijalankan:', applied.join(', '));
} else {
  console.log('Tidak ada migration baru.');
}
closeDb();
