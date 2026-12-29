/* Local server: serves site/ and the analytics addresses under /api. node dev-server.js [port] */
/* Days start and end at Indian midnight. */
process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./server/config.js').load();
const { createApi } = require('./server/api.js');
const { createAuth } = require('./server/auth.js');
const { createStore } = require('./server/store.js');
const { createFiles } = require('./server/files.js');

const ROOT = path.join(__dirname, 'site');
const PORT = Number(process.argv[2]) || 4173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

/* Made-up traffic for showing the design, asked for with SAMPLE_TRAFFIC=1. It is never saved. */
function sampleTraffic() {
  if (!config.sample) return null;
  const T = require('./site/js/analytics.js');
  const books = require('./site/js/data.js').BOOKS.map((book) => book.id);
  return (now) => T.sample(now, books);
}

const store = createStore({ database: config.database });
const files = createFiles({ dir: path.join(__dirname, 'server', 'uploads') });
const api = createApi({ store, files, auth: createAuth(config), sample: sampleTraffic() });
/* The store still works without the database; only the analytics figures are missing. */
store.setUp().catch((error) => console.error(`Analytics is off. ${error.message}`));

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { api(req, res); return; }
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  /* A folder's address, such as /admin/, opens its index page. */
  const file = path.normalize(path.join(ROOT, pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(file, (error, body) => {
    if (error) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Inked Feather on http://localhost:${PORT}`));
