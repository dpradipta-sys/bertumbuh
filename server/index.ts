import { config } from './config.js';
import { getDb, runMigrations } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';

const db = getDb();
const applied = runMigrations(db);
if (applied.length > 0) {
  console.log(`Migrations dijalankan: ${applied.join(', ')}`);
}

if (process.env.AUTO_SEED_DEMO === 'true') {
  seedDatabase(db);
}

const app = createApp();
app.listen(config.port, '0.0.0.0', () => {
  console.log(`Bertumbuh server berjalan di http://localhost:${config.port} (${config.appTimezone})`);
});
