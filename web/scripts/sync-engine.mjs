/* Copies the storefront from ../site into web/ and points it at real addresses.
   Run by "npm run dev" and "npm run build". The files in ../site stay the source of truth until cutover. */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const site = join(web, '..', 'site');
const pub = join(web, 'public');

for (const dir of ['assets', 'css', 'js', 'vendor']) {
  rmSync(join(pub, dir), { recursive: true, force: true });
  cpSync(join(site, dir), join(pub, dir), { recursive: true });
}
cpSync(join(web, 'engine', 'route.js'), join(pub, 'js', 'route.js'));
/* With a database, the shop talks to the real server. Without one it keeps the mock, so it still opens. */
if (!process.env.DATABASE_URL && existsSync(join(web, '.env.local'))) process.loadEnvFile(join(web, '.env.local'));
const hasServer = Boolean(process.env.DATABASE_URL);
if (hasServer) cpSync(join(web, 'engine', 'api.remote.js'), join(pub, 'js', 'api.js'));

/* The admin is kept out of public/. app/admin hands these files to signed-in staff only.
   publish.js is the one the shop needs too: it applies what the publisher saved. */
const adminFiles = join(web, 'admin-files');
rmSync(adminFiles, { recursive: true, force: true });
rmSync(join(pub, 'admin'), { recursive: true, force: true });
cpSync(join(site, 'admin'), adminFiles, { recursive: true });
mkdirSync(join(pub, 'admin'), { recursive: true });
cpSync(join(site, 'admin', 'publish.js'), join(pub, 'admin', 'publish.js'));

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Expected exactly one "${from}" in the admin. Update sync-engine.mjs.`);
  return text.replace(from, to);
}
/* The page is served at /admin, so its own files need full addresses. */
const adminPage = readFileSync(join(adminFiles, 'index.html'), 'utf8')
  .replace(/(src|href)="(?!https?:|#|\/|\.\.\/)([^"]+)"/g, '$1="/admin/$2"')
  .replaceAll('"../index.html"', '"/"')
  .replaceAll('"../', '"/');
writeFileSync(join(adminFiles, 'index.html'), replaceOnce(adminPage, '<script src="/js/data.js"></script>', '<script src="/js/data.js"></script>\n  <script src="/admin/session.js"></script>'));
for (const name of ['admin.js', 'screens.js']) {
  const path = join(adminFiles, name);
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('../index.html', '/').replaceAll('../assets/', '/assets/'));
}

/* The analytics page names its browser logos beside the admin page, which here is /admin with no slash after it. */
const traffic = join(adminFiles, 'traffic.js');
writeFileSync(traffic, replaceOnce(readFileSync(traffic, 'utf8'), 'src="logos/', 'src="/admin/logos/'));

/* Reading or setting location.hash becomes a call to IFRoute, so the engine works on /paths. */
function useRealAddresses(file) {
  const path = join(pub, 'js', file);
  const before = readFileSync(path, 'utf8');
  const after = before
    .replace(/root\.location\.hash/g, 'IFRoute.hash()')
    .replace(/location\.hash\s*=(?!=)\s*([^;\n]+);/g, 'IFRoute.go($1);')
    .replace(/location\.replace\(([^)]+)\)/g, 'IFRoute.replace($1)')
    .replace(/(?<![.\w])location\.hash\b(?!\s*=[^=])/g, 'IFRoute.hash()');
  if (after !== before) writeFileSync(path, after);
  return before !== after;
}
for (const file of ['app.js', 'analytics.js', 'search.js', 'ui.js', 'views.js', 'confirm.js']) useRealAddresses(file);

/* The page frame (top strip, header, footer, dialogs) comes from index.html, with real links. */
const html = readFileSync(join(site, 'index.html'), 'utf8');
const body = html.slice(html.indexOf('<body>') + 6, html.lastIndexOf('</body>'));
const noScripts = body.replace(/<script[\s\S]*?<\/script>/g, '');
const [top, rest] = noScripts.split(/<main id="main"[^>]*><\/main>/);
const frame = (part) => part.replace(/href="#\//g, 'href="/').replace(/href="\/"/g, 'href="/"');
mkdirSync(join(web, 'shell'), { recursive: true });
writeFileSync(join(web, 'shell', 'top.html'), frame(top).trim());
writeFileSync(join(web, 'shell', 'bottom.html'), frame(rest).trim());

/* The scripts the engine loads, in the order index.html lists them. */
const scripts = [...body.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1].replace(/\?v=\d+$/, ''));
writeFileSync(join(web, 'shell', 'scripts.json'), JSON.stringify(['js/route.js', ...scripts.flatMap((src) => (src === 'js/data.js' ? [src, 'catalogue.js'] : [src]))], null, 2));
console.log(`Synced storefront: ${scripts.length + 1} scripts, frame ${top.length + rest.length} bytes, ${hasServer ? 'real server' : 'mock server'}.`);
