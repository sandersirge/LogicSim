// Copies the repository's examples/ and lessons/ into public/ so the app can fetch them
// (Angular only serves assets from inside the workspace). The copies are not committed.
import { cpSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const folder of ['examples', 'lessons']) {
  const target = join(web, 'public', folder);
  rmSync(target, { recursive: true, force: true });
  cpSync(join(web, '..', folder), target, { recursive: true });
}
