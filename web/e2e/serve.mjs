// Serves the production build (dist/logicsim/browser) under /LogicSim/, the way GitHub Pages does,
// for the end-to-end tests. Usage: node e2e/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const ROOT = join(import.meta.dirname, '..', 'dist', 'logicsim', 'browser');
const BASE = '/LogicSim/';
const PORT = Number(process.argv[2] ?? 4310);
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

// Files are read once and kept: pages ask for every lesson at once, in several browsers
const cache = new Map();

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  if (!path.startsWith(BASE)) {
    response.writeHead(302, { location: BASE }).end();
    return;
  }
  const file = normalize(join(ROOT, path.slice(BASE.length) || 'index.html'));
  if (!file.startsWith(ROOT + sep) && file !== ROOT) {
    response.writeHead(403).end();
    return;
  }
  try {
    if (!cache.has(file)) cache.set(file, readFile(file));
    const body = await cache.get(file);
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    cache.delete(file);
    response.writeHead(404).end('Not found');
  }
});
server.listen(PORT, () => console.log(`Serving ${ROOT} at http://localhost:${PORT}${BASE}`));
