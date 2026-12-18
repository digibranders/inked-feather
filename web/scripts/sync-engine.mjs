/* Copies the storefront from ../site into web/ and points it at real addresses.
   Run by "npm run dev" and "npm run build". The files in ../site stay the source of truth until cutover. */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '..');
const site = join(web, '..', 'site');
const pub = join(web, 'public');

for (const dir of ['assets', 'css', 'js', 'vendor', 'admin']) {
  rmSync(join(pub, dir), { recursive: true, force: true });
  cpSync(join(site, dir), join(pub, dir), { recursive: true });
}
cpSync(join(web, 'engine', 'route.js'), join(pub, 'js', 'route.js'));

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
writeFileSync(join(web, 'shell', 'scripts.json'), JSON.stringify(['js/route.js', ...scripts], null, 2));
console.log(`Synced storefront: ${scripts.length + 1} scripts, frame ${top.length + rest.length} bytes.`);
