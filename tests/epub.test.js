const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { freePages, textPages } = require('../site/admin/epub.js');

/* A real zip: entries are stored or deflated, with a central directory at the end. */
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, store } of entries) {
    const raw = Buffer.from(data);
    const body = store ? raw : zlib.deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(store ? 0 : 8, 10);
    head.writeUInt32LE(body.length, 20); head.writeUInt32LE(raw.length, 24); head.writeUInt16LE(nameBytes.length, 28); head.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    central.push(head, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...locals, directory, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

const words = (n, word = 'tide') => Array.from({ length: n }, () => word).join(' ');
const page = (title, ...paragraphs) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title><style>p{color:red}</style></head><body><h1>${title}</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</body></html>`;
const book = (files) => zip([
  { name: 'mimetype', data: 'application/epub+zip', store: true },
  { name: 'META-INF/container.xml', data: '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
  { name: 'OEBPS/content.opf', data: `<package><manifest>${files.map((f, i) => `<item id="i${i}" href="${f.href}" media-type="${f.type || 'application/xhtml+xml'}"${f.nav ? ' properties="nav"' : ''}/>`).join('')}</manifest><spine>${files.filter((f) => !f.notInSpine).map((f) => `<itemref idref="i${files.indexOf(f)}"/>`).join('')}</spine></package>` },
  ...files.map((f) => ({ name: `OEBPS/${f.href}`, data: f.body })),
]);

test('the opening text of an EPUB is read in reading order, without markup, styles or the contents page', async () => {
  const epub = book([
    { href: 'nav.xhtml', nav: true, body: page('Contents', 'Chapter one') },
    { href: 'c1.xhtml', body: page('Chapter one', 'It was a bright cold day &amp; the clocks were striking thirteen.', 'Second paragraph.') },
    { href: 'c2.xhtml', body: page('Chapter two', 'Later, &#8220;quoted&#8221; text with a&nbsp;space.') },
    { href: 'hidden.xhtml', notInSpine: true, body: page('Not in the spine', 'Never shown.') },
  ]);
  const { paragraphs, chapter } = await freePages(epub, { words: 500 });
  assert.equal(chapter, 'Chapter one');
  assert.deepEqual(paragraphs, ['It was a bright cold day & the clocks were striking thirteen.', 'Second paragraph.', 'Later, “quoted” text with a space.']);
});

test('reading stops after about the number of words asked for, at the end of a paragraph', async () => {
  const epub = book([{ href: 'c1.xhtml', body: page('One', words(300, 'a'), words(300, 'b'), words(300, 'c'), words(300, 'd')) }]);
  const { paragraphs } = await freePages(epub, { words: 650 });
  assert.equal(paragraphs.length, 3);
  assert.ok(paragraphs.every((p) => p.split(' ').length === 300));
});

test('a Project Gutenberg licence at the start is skipped, and the text after the START line is used', async () => {
  const epub = book([
    { href: 'pg.xhtml', body: page('Header', 'The Project Gutenberg eBook of The Book. This eBook is for the use of anyone anywhere.', '*** START OF THE PROJECT GUTENBERG EBOOK THE BOOK ***', 'The real first line.') },
    { href: 'c1.xhtml', body: page('Chapter I', 'The real second line.') },
  ]);
  const { paragraphs } = await freePages(epub, { words: 500 });
  assert.deepEqual(paragraphs, ['The real first line.', 'The real second line.']);
});

test('a file that is not an EPUB is refused with a plain message', async () => {
  await assert.rejects(freePages(new TextEncoder().encode('not a zip').buffer, { words: 100 }), /not a readable EPUB/);
  const noText = book([{ href: 'c1.xhtml', body: '<html><body><img src="x.png"/></body></html>' }]);
  await assert.rejects(freePages(noText, { words: 100 }), /no readable text/);
});

test('a text file becomes paragraphs split at blank lines, cut at the word limit', () => {
  const pages = textPages(`First paragraph of the file, in full.\r\n\r\n\r\nSecond   paragraph\nstill second and quite long.\n\n${words(400, 'x')}\n\n${words(400, 'y')}`, { words: 500 });
  assert.deepEqual(pages.paragraphs.slice(0, 2), ['First paragraph of the file, in full.', 'Second paragraph still second and quite long.']);
  /* The paragraph that crosses the limit is kept whole. */
  assert.equal(pages.paragraphs.length, 4);
  assert.equal(textPages('   \n\n  ', { words: 100 }).paragraphs.length, 0);
});

test('short title lines at the very start are dropped, but short lines later in the book are kept', async () => {
  const epub = book([{ href: 'c1.xhtml', body: page('One', 'An Invention', 'by H. G. Wells', 'The Time Traveller was expounding a recondite matter to us.', '“No.”', 'He said it quietly.') }]);
  const { paragraphs } = await freePages(epub, { words: 500 });
  assert.deepEqual(paragraphs, ['The Time Traveller was expounding a recondite matter to us.', '“No.”', 'He said it quietly.']);
});

test('a contents list is skipped: reading starts at the first real prose, not at chapter titles', async () => {
  const epub = book([
    { href: 'toc.xhtml', body: page('Contents', 'Chapter I. The Old Sea-dog at the Admiral Benbow', 'Chapter II. Black Dog Appears and Disappears', 'Chapter III. The Black Spot') },
    { href: 'c1.xhtml', body: page('Chapter I', 'Squire Trelawney, Dr. Livesey, and the rest of these gentlemen having asked me to write down the whole particulars.', 'I take up my pen in the year of grace seventeen hundred and fifty-something.') },
  ]);
  const { paragraphs, chapter } = await freePages(epub, { words: 500 });
  assert.equal(paragraphs[0].slice(0, 22), 'Squire Trelawney, Dr. ');
  assert.equal(paragraphs.length, 2);
  assert.equal(chapter, 'Chapter I');
});

test('a line break inside a paragraph joins the words, and numbered chapter lines are not mistaken for prose', async () => {
  const epub = book([
    { href: 'toc.xhtml', body: page('Contents', 'I. The Old Sea-dog at the \u201cAdmiral Benbow\u201d', 'II. Black Dog Appears and Disappears Again') },
    { href: 'c1.xhtml', body: page('One', 'The Time Traveller was expounding a recondite matter<br/>to us. His grey eyes shone and twinkled,<br />and his usually pale face was flushed.') },
  ]);
  const { paragraphs } = await freePages(epub, { words: 500 });
  assert.deepEqual(paragraphs, ['The Time Traveller was expounding a recondite matter to us. His grey eyes shone and twinkled, and his usually pale face was flushed.']);
});

test('newlines inside a paragraph in the source are only wrapping, not paragraph breaks', async () => {
  const epub = book([{ href: 'c1.xhtml', body: page('One', 'The Time Traveller was expounding a recondite matter to us, as we sat\nand lazily admired his earnestness\nover this new paradox.', 'Second paragraph, which is also long enough to count as prose here.') }]);
  const { paragraphs } = await freePages(epub, { words: 500 });
  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0], 'The Time Traveller was expounding a recondite matter to us, as we sat and lazily admired his earnestness over this new paradox.');
});
