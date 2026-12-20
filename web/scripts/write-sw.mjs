// After a build: tells the service worker (public/sw.js) which files to keep for working offline.
// Its version is a hash of them all, so that a new build replaces what the last one kept.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const site = join(import.meta.dirname, '..', 'dist', 'logicsim', 'browser');
const files = readdirSync(site, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== 'sw.js')
  .map((f) => join(f.parentPath, f.name))
  .sort();

const hash = createHash('sha256');
for (const file of files) hash.update(readFileSync(file));
const names = files
  .map((file) => file.slice(site.length + 1).replaceAll('\\', '/'))
  .map((name) => (name === 'index.html' ? './' : name));

const path = join(site, 'sw.js');
const source = readFileSync(path, 'utf8');
if (!source.includes("'__VERSION__'") || !source.includes("['__FILES__']")) throw new Error('sw.js has no places to fill in');
writeFileSync(path, source.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace("['__FILES__']", JSON.stringify(names)));
console.log(`sw.js keeps ${names.length} files`);
