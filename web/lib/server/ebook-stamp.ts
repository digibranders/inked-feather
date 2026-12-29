/* Puts the buyer's name in the copy they download. There is no copy protection: a reader can open the book anywhere, and a
   copy passed around says whose it was. An EPUB gets a last page. A PDF gets a hidden line at its end. */
import { joinZip, packEntry, readZip } from './zip.ts';

interface Owner { name: string; orderId: string }

const PAGE = 'inked-feather-buyer';
const ENTITY: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/* One plain line, whatever was typed as a name. */
const oneLine = (text: string): string => text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 80);
const escaped = (text: string): string => oneLine(text).replace(/[&<>"']/g, (c) => ENTITY[c] ?? '');

const page = ({ name, orderId }: Owner): string => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
<head><title>This copy</title></head>
<body style="margin: 20% 10%; text-align: center">
<p>This copy belongs to</p>
<p><strong>${escaped(name)}</strong></p>
<p>Order ${escaped(orderId)}</p>
<p>Thank you for buying it from Inked Feather. Please do not share or upload it.</p>
</body>
</html>
`;

function stampEpub(bytes: Buffer, owner: Owner): Buffer {
  const entries = readZip(bytes);
  const container = entries.find((e) => e.name === 'META-INF/container.xml')?.read().toString('utf8') ?? '';
  const listName = /<(?:\w+:)?rootfile\b[^>]*?\bfull-path\s*=\s*["']([^"']+)["']/.exec(container)?.[1];
  const at = entries.findIndex((e) => e.name === listName);
  const list = entries[at];
  if (!listName || !list) throw new Error('The EPUB does not say what is in it');
  /* The two lists every EPUB has: its files, and the order they are read in. Some books write their tags as <opf:spine>. */
  let changed = 0;
  const add = (text: string, parent: string, child: (prefix: string) => string): string => text.replace(new RegExp(`</(\\w+:)?${parent}\\s*>`), (close, prefix: string | undefined) => {
    changed += 1;
    return `${child(prefix ?? '')}${close}`;
  });
  const files = add(list.read().toString('utf8'), 'manifest', (p) => `<${p}item id="${PAGE}" href="${PAGE}.xhtml" media-type="application/xhtml+xml"/>`);
  const both = add(files, 'spine', (p) => `<${p}itemref idref="${PAGE}"/>`);
  if (changed !== 2) throw new Error('The EPUB has no reading order');
  const folder = listName.includes('/') ? listName.slice(0, listName.lastIndexOf('/') + 1) : '';
  return joinZip([...entries.map((e, i) => (i === at ? packEntry(e.name, Buffer.from(both)) : e)), packEntry(`${folder}${PAGE}.xhtml`, Buffer.from(page(owner)))]);
}

/* A line starting with % is a comment. A PDF must end by saying where its list of contents is, so that ending is written again. */
function stampPdf(bytes: Buffer, { name, orderId }: Owner): Buffer {
  const contentsAt = [...bytes.toString('latin1', Math.max(0, bytes.length - 2048)).matchAll(/startxref\s+(\d+)/g)].at(-1)?.[1];
  if (!contentsAt) throw new Error('The PDF has no ending');
  return Buffer.concat([bytes, Buffer.from(`\n% Bought from Inked Feather by ${oneLine(name).replaceAll('%', '')}, order ${oneLine(orderId)}\nstartxref\n${contentsAt}\n%%EOF\n`)]);
}

/* The buyer has paid, so a file that cannot be marked is handed over as it is. */
export function stampEbook(bytes: Buffer, mime: string, owner: Owner): Buffer {
  try {
    return mime === 'application/pdf' ? stampPdf(bytes, owner) : stampEpub(bytes, owner);
  } catch (error) {
    console.error(`The e-book for order ${owner.orderId} was sent without the buyer's name:`, error);
    return bytes;
  }
}
