// Writes src/database/migrations-snapshot.json: the SQL migrations and the journal, bundled into the
// serverless build where the migrations folder is not shipped (database-bootstrap.service.ts).
// Run after `drizzle-kit generate` (npm run db:generate does); a unit test fails when it is stale.
const { readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const dir = join(__dirname, '..', 'src', 'database', 'migrations');
const files = [...readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(), 'meta/_journal.json'];
const snapshot = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
writeFileSync(join(__dirname, '..', 'src', 'database', 'migrations-snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`migrations-snapshot.json: ${files.length} files`);
