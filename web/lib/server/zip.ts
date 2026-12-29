/* Reading and writing zip files, which is what an EPUB is. Entries that are not changed keep their packed bytes. */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntry { name: string; method: number; crc: number; size: number; packed: Buffer; read(): Buffer }

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const STORED = 0;
const DEFLATED = 8;
const UTF8_NAMES = 0x0800;
const ENCRYPTED = 0x0001;
/* Only small text parts are ever opened, so a file made to unpack into gigabytes is refused. */
const MOST_UNPACKED = 16 * 1024 * 1024;

const bad = (why: string): Error => new Error(`The zip file could not be read: ${why}`);

export function readZip(zip: Buffer): ZipEntry[] {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== END) end -= 1;
  if (end < 0) throw bad('it has no list of contents');
  const total = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < total; i += 1) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw bad('its list of contents is damaged');
    const [flags, method, crc, packedSize, size] = [zip.readUInt16LE(at + 8), zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24)];
    const [nameLength, extraLength, noteLength, start] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (flags & ENCRYPTED || (method !== STORED && method !== DEFLATED)) throw bad(`${name} is packed in a way we do not know`);
    if (zip.readUInt32LE(start) !== LOCAL) throw bad(`${name} is missing`);
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const packed = zip.subarray(from, from + packedSize);
    if (packed.length !== packedSize) throw bad(`${name} is cut short`);
    entries.push({ name, method, crc, size, packed, read: () => (method === STORED ? packed : inflateRawSync(packed, { maxOutputLength: MOST_UNPACKED })) });
    at += 46 + nameLength + extraLength + noteLength;
  }
  return entries;
}

export function packEntry(name: string, bytes: Buffer): ZipEntry {
  /* An EPUB must begin with this one entry, not compressed. */
  const method = name === 'mimetype' ? STORED : DEFLATED;
  return { name, method, crc: crc32(bytes), size: bytes.length, packed: method === STORED ? bytes : deflateRawSync(bytes), read: () => bytes };
}

export function joinZip(entries: readonly ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const { name, method, crc, size, packed } of entries) {
    const label = Buffer.from(name, 'utf8');
    /* Version, flags, method, time, date (1 January 1980), checksum, sizes, name length, extra length: the same in both places. */
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(UTF8_NAMES, 2);
    about.writeUInt16LE(method, 4);
    about.writeUInt16LE(0x21, 8);
    about.writeUInt32LE(crc, 10);
    about.writeUInt32LE(packed.length, 14);
    about.writeUInt32LE(size, 18);
    about.writeUInt16LE(label.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    const central = Buffer.alloc(6);
    central.writeUInt32LE(CENTRAL);
    central.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    parts.push(local, about, label, packed);
    list.push(central, about, tail, label);
    offset += 30 + label.length + packed.length;
  }
  const contents = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(contents.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, contents, end]);
}

export const writeZip = (files: readonly (readonly [name: string, bytes: Buffer])[]): Buffer => joinZip(files.map(([name, bytes]) => packEntry(name, bytes)));
