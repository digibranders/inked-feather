/* Reads the opening text of an EPUB (or a plain text file) so a book's free pages can be taken from the real thing.
   An EPUB is a zip of web pages. Only what the browser itself provides is used: no library. */
(function (root) {
  'use strict';

  const decoder = new TextDecoder('utf-8');

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* The files in a zip, found through its central directory at the end. */
  function directory(buffer) {
    const view = new DataView(buffer);
    let end = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new RangeError('That file is not a readable EPUB');
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    const files = new Map();
    for (let n = 0; n < count; n += 1) {
      if (at + 46 > buffer.byteLength || view.getUint32(at, true) !== 0x02014b50) throw new RangeError('That file is not a readable EPUB');
      const nameLength = view.getUint16(at + 28, true);
      const name = decoder.decode(new Uint8Array(buffer, at + 46, nameLength));
      files.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return { view, files };
  }

  async function fileText({ view, files }, buffer, name) {
    const entry = files.get(name);
    if (!entry) return null;
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const body = new Uint8Array(buffer, start, entry.size);
    if (entry.method === 0) return decoder.decode(body);
    if (entry.method === 8) return decoder.decode(await inflate(body));
    throw new RangeError('That file is not a readable EPUB');
  }

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…' };
  const decode = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === '#') {
      const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : '';
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
  const tidy = (text) => decode(text).replace(/\s+/g, ' ').trim();
  const countWords = (text) => (text ? text.split(' ').length : 0);

  /* One page of the book as its first heading and its paragraphs. */
  function parts(html) {
    /* The book's own line wrapping is not structure: only tags make paragraphs. */
    const body = html.replace(/<head[\s\S]*?<\/head>/gi, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/\s+/g, ' ');
    const heading = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(body);
    const paragraphs = body.replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi, '\n')
      /* A line break inside a paragraph is only the book's own wrapping. */
      .replace(/<br\s*\/?>/gi, ' ').replace(/<\/?(p|div|li|blockquote|section|tr|table|ul|ol)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
      .split('\n').map(tidy).filter(Boolean);
    return { chapter: heading ? tidy(heading[1].replace(/<[^>]+>/g, '')) : '', paragraphs };
  }

  const START = /\*\*\* ?START OF/i;
  const END = /\*\*\* ?END OF/i;

  /* Real reading, as against a title or a contents line: a whole sentence, ending with punctuation. */
  const isProse = (text) => countWords(text) >= 8 && /[.!?\u2026\u201d\u2019"')]$/.test(text) && !/^(chapter|book|part|section)\b|^[IVXLCDM]+[.\s]/i.test(text);

  /* Paragraphs from the first real prose, up to about `words` words, ending at the end of a paragraph.
     A licence before the START line, and anything after the END line, is left out. */
  function collect(sections, words) {
    let items = [];
    let finished = false;
    sections.forEach((section) => {
      if (finished) return;
      for (const paragraph of section.paragraphs) {
        if (START.test(paragraph)) { items = []; continue; }
        if (END.test(paragraph)) { finished = true; break; }
        items.push({ text: paragraph, chapter: section.chapter });
      }
    });
    const first = items.findIndex((item) => isProse(item.text));
    items = items.slice(Math.max(first, 0));
    const kept = [];
    let total = 0;
    for (const item of items) {
      kept.push(item.text);
      total += countWords(item.text);
      if (total >= words) break;
    }
    return { chapter: items.length ? items[0].chapter : '', paragraphs: kept };
  }

  async function freePages(buffer, { words = 1000 } = {}) {
    const zip = directory(buffer);
    const read = (name) => fileText(zip, buffer, name);
    const container = await read('META-INF/container.xml');
    const opfPath = container && /full-path="([^"]+)"/.exec(container);
    const opf = opfPath && await read(opfPath[1]);
    if (!opf) throw new RangeError('That file is not a readable EPUB');
    const base = opfPath[1].includes('/') ? opfPath[1].slice(0, opfPath[1].lastIndexOf('/') + 1) : '';
    const manifest = new Map();
    for (const item of opf.matchAll(/<item\b[^>]*>/gi)) {
      const get = (key) => (new RegExp(`\\b${key}="([^"]*)"`).exec(item[0]) || [])[1];
      manifest.set(get('id'), { href: get('href'), type: get('media-type'), nav: /\bnav\b/.test(get('properties') || '') });
    }
    const order = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/gi)].map((m) => manifest.get(m[1])).filter((i) => i && !i.nav && /html/.test(i.type || ''));
    const sections = [];
    let words_ = 0;
    for (const item of order) {
      const html = await read(decodeURIComponent(base + item.href));
      if (!html) continue;
      const section = parts(html);
      sections.push(section);
      words_ += section.paragraphs.reduce((n, p) => n + countWords(p), 0);
      /* Enough has been read, with room to drop a licence at the start. */
      if (words_ > words * 3) break;
    }
    const found = collect(sections, words);
    if (!found.paragraphs.length) throw new RangeError('That EPUB has no readable text');
    return found;
  }

  function textPages(text, { words = 1000 } = {}) {
    const paragraphs = String(text).replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(tidy).filter(Boolean);
    return collect([{ chapter: '', paragraphs }], words);
  }

  const api = { freePages, textPages };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFEpub = api;
})(typeof window !== 'undefined' ? window : globalThis);
