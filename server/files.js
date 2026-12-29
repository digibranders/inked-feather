/* Pictures and e-book files kept on disk, one per kind and book. A file is judged by what it contains. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MB = 1024 * 1024;
const KINDS = { cover: { max: 8 * MB }, backdrop: { max: 8 * MB }, ebook: { max: 50 * MB } };
const ID = /^[a-z0-9-]{1,80}$/;
const TYPES = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', epub: 'application/epub+zip', pdf: 'application/pdf',
};

/* The first bytes of a file say what it is. An EPUB is a zip whose first entry is "mimetype". */
function sniff(kind, buffer) {
  if (!KINDS[kind] || !Buffer.isBuffer(buffer)) return null;
  if (kind === 'ebook') {
    if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
    const named = buffer.length > 60 && buffer.readUInt32LE(0) === 0x04034b50 && buffer.subarray(30, 38).toString('latin1') === 'mimetype';
    return named && buffer.subarray(38, 58).toString('latin1') === 'application/epub+zip' ? 'epub' : null;
  }
  if (buffer.length > 12 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length > 12 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.length > 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function createFiles({ dir }) {
  const folder = (kind) => path.join(dir, kind);
  const check = (kind, id) => {
    if (!KINDS[kind]) throw new RangeError('Unknown kind of file');
    if (!ID.test(String(id))) throw new RangeError('A file id is lowercase letters, digits and dashes');
  };
  const find = (kind, id) => {
    if (!KINDS[kind] || !ID.test(String(id)) || !fs.existsSync(folder(kind))) return null;
    const name = fs.readdirSync(folder(kind)).find((n) => n.startsWith(`${id}.`) && n.slice(id.length + 1) in TYPES);
    if (!name) return null;
    const ext = name.slice(id.length + 1);
    return { path: path.join(folder(kind), name), ext, type: TYPES[ext] };
  };
  const remove = (kind, id) => { const found = find(kind, id); if (found) fs.rmSync(found.path); };

  return {
    find, remove,
    save(kind, id, buffer) {
      check(kind, id);
      const ext = sniff(kind, buffer);
      if (!ext) throw new RangeError('That file is not an accepted type');
      fs.mkdirSync(folder(kind), { recursive: true });
      remove(kind, id);
      fs.writeFileSync(path.join(folder(kind), `${id}.${ext}`), buffer);
      return { ext, size: buffer.length, type: TYPES[ext] };
    },
  };
}

module.exports = { createFiles, sniff, KINDS, TYPES };
