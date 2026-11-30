import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import snapshot from './migrations-snapshot.json';

// The serverless build migrates from this bundled copy: a migration missing here never runs there.
describe('migrations-snapshot.json', () => {
  it('holds exactly the SQL migrations and the journal on disk (run `node scripts/snapshot-migrations.cjs`)', () => {
    const dir = join(__dirname, 'migrations');
    const files = [...readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(), 'meta/_journal.json'];
    expect(Object.keys(snapshot)).toEqual(files);
    for (const f of files) expect((snapshot as Record<string, string>)[f], f).toBe(readFileSync(join(dir, f), 'utf8'));
  });
});
