/* Carries what is saved in the admin over to the store. On the real server the records come from the database (window.IFServer)
   and every save is sent there. Without a server this is the design preview, and they stay in this browser. */
(function (root) {
  'use strict';

  const KEY = 'if-published';
  const server = root.IFServer || null;
  /* A picture is data kept in the browser, or a file on this site's own server. */
  const IMAGE = /^(\/files\/[0-9a-f-]{36}|data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|\/api\/files\/(cover|backdrop)\/[a-z0-9-]{1,80}(\?v=\d+)?)$/;
  const NEW_BOOK_STYLE = { cloth: '#2c3a5a', ink: '#f3e7c8', frame: 'round', spine: '#2c3a5a', stage: '#162b52' };
  const HEX = /^#[0-9a-f]{6}$/i;

  /* What to tell the publisher about a cover picture, or '' when it is fine. The store shows covers 2 wide by 3 tall. */
  function coverAdvice(width, height) {
    if (Math.abs(width / height - 2 / 3) > 0.06) return 'This picture is not the shape of a book cover, so its edges will be cropped. Use a portrait picture, about 1000 × 1500.';
    if (width < 600) return 'This picture is small and may look soft on the store. Use one at least 1000 wide.';
    return '';
  }

  const clamp = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback);

  /* Where the cover picture sits in its frame. Zoom is a percentage, and each pan runs from -100 to 100.
     At 100 and above the picture fills the frame, so no gap shows. Below 100 the whole picture fits inside it. */
  function frameRect(imageWidth, imageHeight, width, height, zoom, panX, panY) {
    const scale = Math.max(width / imageWidth, height / imageHeight) * (clamp(zoom, 50, 250, 100) / 100);
    const w = imageWidth * scale;
    const h = imageHeight * scale;
    /* -100 shows the left (or top) edge of the picture, 100 the right (or bottom). */
    /* A picture smaller than the frame (zoomed out) is simply centred. */
    const shift = (spare, pan) => (spare <= 0 ? -spare / 2 : -(spare / 2) * (1 + clamp(pan, -100, 100, 0) / 100)) || 0;
    return { x: shift(w - width, panX), y: shift(h - height, panY), w, h };
  }

  /* The backdrop and placement chosen for a book, cleaned. Undefined when nothing was changed from the default. */
  function cleanStage(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const stage = {
      color: HEX.test(raw.color) ? raw.color : '',
      image: typeof raw.image === 'string' && IMAGE.test(raw.image) ? raw.image : '',
      scale: clamp(raw.scale, 60, 140, 100), x: clamp(raw.x, -60, 60, 0), y: clamp(raw.y, -60, 60, 0),
    };
    return stage.color || stage.image || stage.scale !== 100 || stage.x || stage.y ? stage : undefined;
  }

  /* The strongest colour in a picture, from its RGBA pixels: the hue with the most saturated, mid-bright area,
     averaged. A picture with no real colour in it gives its plain average. Null for no pixels. */
  function dominantColour(data) {
    if (!data || data.length < 4) return null;
    const buckets = Array.from({ length: 24 }, () => ({ weight: 0, sum: [0, 0, 0] }));
    const total = [0, 0, 0];
    let count = 0;
    let strong = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      total[0] += r; total[1] += g; total[2] += b; count += 1;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const value = max / 255;
      const saturation = max ? (max - min) / max : 0;
      if (saturation < 0.25 || value < 0.18 || value > 0.97) continue;
      const delta = max - min;
      let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
      hue = (hue * 60 + 360) % 360;
      const bucket = buckets[Math.floor(hue / 15) % 24];
      /* Vivid colour counts far more than area, the way a designer picks a cover's signature colour. */
      const weight = saturation ** 3 * value;
      bucket.weight += weight;
      bucket.sum[0] += r * weight; bucket.sum[1] += g * weight; bucket.sum[2] += b * weight;
      strong += 1;
    }
    const best = buckets.reduce((a, c) => (c.weight > a.weight ? c : a));
    /* Too little colour to speak of: use the average. */
    if (strong / count < 0.08 || !best.weight) return total.map((n) => n / count);
    return best.sum.map((n) => n / best.weight);
  }

  /* The cover's hue as a book-cloth binding: richer than the picture and never pale. A grey stays grey. */
  function clothColour(rgb) {
    if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((n) => Number.isFinite(n))) return null;
    const [r, g, b] = rgb.map((n) => n / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const hue = !d ? 0 : max === r ? (((g - b) / d) % 6) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
    const grey = d / (max || 1) < 0.1;
    const s = grey ? 0 : Math.min(0.85, Math.max(0.45, (d / (max || 1)) * 1.25));
    const v = Math.min(0.62, Math.max(0.32, max * 0.8));
    const f = (n) => { const k = (n + hue / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)].map((n) => Math.round(n * 255));
  }

  /* Spine, stage and ink colours for a book from the average colour of its cover. */
  function styleFromColour(rgb) {
    if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) return { ...NEW_BOOK_STYLE };
    const hex = (parts) => `#${parts.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
    const toward = (target, amount) => rgb.map((n) => n + (target - n) * amount);
    const light = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 > 0.62;
    const cloth = hex(toward(0, 0.12));
    return { cloth, ink: light ? '#241c14' : '#f3e7c8', frame: 'round', spine: cloth, stage: hex(toward(0, 0.62)) };
  }

  const browserStorage = () => {
    try { return root.localStorage || null; } catch { return null; }
  };

  /* The admin's "Preview" hands one unsaved book to the store page opened inside it. Only that page reads it. */
  const PREVIEW_KEY = 'if-preview';
  function previewRecord(session, where) {
    try {
      if (!session || !where || !/[?&]preview=1(&|$)/.test(where.search)) return null;
      const record = JSON.parse(session.getItem(PREVIEW_KEY));
      if (!record || typeof record.id !== 'string' || !String(record.title || '').trim() || !Object.keys(record.prices || {}).length) return null;
      if (record.cover && !IMAGE.test(record.cover)) delete record.cover;
      if (record.spine && !HEX.test(record.spine)) delete record.spine;
      return record;
    } catch { return null; }
  }
  const browserPreview = () => {
    try { return previewRecord(root.sessionStorage, root.location); } catch { return null; }
  };

  /* ---- the real server ---- */
  const byId = (list, key = 'id') => Object.fromEntries(list.map((item) => [item[key], item]));
  const fromServer = () => JSON.parse(JSON.stringify({
    books: byId(server.books), authors: byId(server.authors), pages: server.pages, offers: byId(server.offers, 'code'), stock: {},
    settings: { main: { ...server.settings, ...(server.business || {}) } }, home: { main: server.home },
  }));

  /* The live server cannot take a request over 4.5 MB, so a bigger file goes straight to the file storage. */
  const STRAIGHT_OVER = 4 * 1000 * 1000;
  /* Sends one change. A RangeError carries a message for the person; the form shows it and nothing has been saved. */
  async function send(method, path, { body, file } = {}) {
    if (file && file.size > STRAIGHT_OVER) {
      const { link } = await send('POST', `${path}/start`, { body: { size: file.size } });
      if (link) {
        const sent = await fetch(link.url, { method: 'PUT', body: file }).catch(() => null);
        if (!sent || !sent.ok) throw new RangeError('The file could not be sent. Nothing was saved. Check your connection and try again');
        return send('POST', `${path}/finish`, { body: { id: link.id, name: file.name || '' } });
      }
    }
    let response;
    try {
      response = await fetch(`/api/admin/${path}`, {
        method, headers: file ? { 'x-file-name': encodeURIComponent(file.name || '') } : { 'Content-Type': 'application/json' }, body: file || (body === undefined ? undefined : JSON.stringify(body)),
      });
    } catch { throw new RangeError('The server could not be reached. Nothing was saved. Check your connection and try again'); }
    const answer = await response.json().catch(() => ({}));
    if (response.status === 401 || answer.signedOut) { root.location.assign('/staff/sign-in'); throw new RangeError('Please sign in again'); }
    /* Someone else changed it first: show what is saved now, then say why this was refused. */
    if (response.status === 409 && method !== 'GET') await refresh().catch(() => {});
    if (!response.ok) throw new RangeError((answer.error && answer.error.message) || 'The server could not save that. Please try again');
    if (answer.state) {
      Object.assign(server, answer.state);
      applyAdmin(root.IFData);
      if (server.changed) server.changed();
    }
    return answer;
  }

  const refresh = () => send('GET', 'state');

  function read(storage = browserStorage(), preview = browserPreview()) {
    let saved = {};
    if (server) saved = fromServer(); else try { saved = JSON.parse((storage && storage.getItem(KEY)) || '{}') || {}; } catch { saved = {}; }
    const out = {
      books: saved.books || {}, authors: saved.authors || {}, pages: saved.pages || {},
      settings: saved.settings || {}, offers: saved.offers || {}, stock: saved.stock || {}, home: saved.home || {},
    };
    if (preview) out.books[preview.id] = { ...preview, status: 'live' };
    const Data = root.IFData || require('../js/data.js');
    Object.values(out.books).forEach((b) => { const sales = Data.cleanSales(b.sales); if (sales) b.sales = sales; else delete b.sales; });
    Object.values(out.books).forEach((b) => { if (b.cover && !IMAGE.test(b.cover)) delete b.cover; if (b.spine && !HEX.test(b.spine)) delete b.spine; if (b.stage && !cleanStage(b.stage)) delete b.stage; else if (b.stage) b.stage = cleanStage(b.stage); });
    Object.values(out.authors).forEach((a) => { if (a.photo && !IMAGE.test(a.photo)) delete a.photo; });
    return out;
  }

  /* Throws when the browser's storage is full, so the screen can say so. */
  function save(kind, record, storage = browserStorage()) {
    if (server) return send('PUT', `${kind}/${record.id}`, { body: record });
    if (!storage) throw new RangeError('This browser is not allowing anything to be saved');
    const all = read(storage);
    all[kind][record.id] = record;
    try {
      storage.setItem(KEY, JSON.stringify(all));
    } catch {
      throw new RangeError('This browser’s storage is full. Use a smaller image.');
    }
  }

  function remove(kind, id, storage = browserStorage()) {
    if (server) return send('DELETE', `${kind}/${id}`);
    if (!storage) return undefined;
    const all = read(storage);
    delete all[kind][id];
    storage.setItem(KEY, JSON.stringify(all));
    return undefined;
  }

  /* ---- e-book files: kept in the browser under their own key, so they never slow the catalogue down ---- */
  const EBOOK_KEY = 'if-ebooks';
  const EBOOK_MAX = 2 * 1024 * 1024;
  const EBOOK_URL = /^\/api\/files\/ebook\/[a-z0-9-]{1,80}(\?v=\d+)?$/;
  const EBOOK_DATA = /^data:(application\/epub\+zip|application\/pdf|application\/octet-stream);base64,[A-Za-z0-9+/=]+$/;

  function ebookErrors({ name, type, size }, max = EBOOK_MAX) {
    const errors = [];
    if (!/\.(epub|pdf)$/i.test(String(name || ''))) errors.push('The file must be an EPUB or PDF');
    else if (type && !['application/epub+zip', 'application/pdf', 'application/octet-stream'].includes(type)) errors.push('The file must be an EPUB or PDF');
    if (size > max) errors.push(`The file must be under ${Math.round(max / 1048576)} MB${max === EBOOK_MAX ? ' in this preview' : ''}`);
    return errors;
  }

  function readEbooks(storage) {
    try { return JSON.parse((storage && storage.getItem(EBOOK_KEY)) || '{}') || {}; } catch { return {}; }
  }
  function ebookFile(id, storage = browserStorage()) {
    if (server) { const book = server.books.find((b) => b.id === id); return (book && book.ebook) || null; }
    const file = readEbooks(storage)[id];
    return file && typeof file.name === 'string' && (EBOOK_DATA.test(String(file.data)) || EBOOK_URL.test(String(file.url))) ? file : null;
  }
  function saveEbook(id, file, storage = browserStorage()) {
    if (!storage) throw new RangeError('This browser is not allowing anything to be saved');
    const all = readEbooks(storage);
    all[id] = file;
    try { storage.setItem(EBOOK_KEY, JSON.stringify(all)); } catch { throw new RangeError('This browser’s storage is full. Use a smaller file.'); }
  }
  /* Which formats a customer gets: the one that was uploaded, or both until a file is. */
  function ebookKinds(id, storage = browserStorage()) {
    const file = ebookFile(id, storage);
    if (!file) return ['EPUB', 'PDF'];
    return /\.pdf$/i.test(file.name) ? ['PDF'] : ['EPUB'];
  }
  function removeEbook(id, storage = browserStorage()) {
    if (server) return send('DELETE', `ebooks/${id}`);
    if (!storage) return undefined;
    const all = readEbooks(storage);
    delete all[id];
    storage.setItem(EBOOK_KEY, JSON.stringify(all));
    return undefined;
  }

  /* ---- backup: everything this app keeps in the browser, as one file ---- */
  const BACKUP_KEYS = ['if-published', 'if-mock-db', 'if-ebooks', 'if-admin-activity', 'if-roles'];
  const BACKUP_MAX = 4 * 1024 * 1024;

  function makeBackup(storage = browserStorage(), at = new Date()) {
    const data = {};
    BACKUP_KEYS.forEach((key) => { const value = storage && storage.getItem(key); if (value !== null && value !== undefined) data[key] = value; });
    return { app: 'inked-feather', version: 1, at: at.toISOString(), data };
  }

  /* Everything is checked first, so a bad file changes nothing. */
  function restoreBackup(storage, text) {
    let file;
    try { file = JSON.parse(text); } catch { file = null; }
    if (!file || file.app !== 'inked-feather' || file.version !== 1 || typeof file.data !== 'object' || !file.data) throw new RangeError('That file is not a backup from this dashboard');
    const entries = Object.entries(file.data);
    if (entries.some(([key]) => !BACKUP_KEYS.includes(key))) throw new RangeError('The backup holds something unexpected, so it was not used');
    if (entries.reduce((n, [, v]) => n + String(v).length, 0) > BACKUP_MAX) throw new RangeError('The backup is too large for this browser');
    entries.forEach(([, value]) => { try { JSON.parse(value); } catch { throw new RangeError('The backup is damaged, so it was not used'); } });
    BACKUP_KEYS.forEach((key) => { if (key in file.data) storage.setItem(key, file.data[key]); else storage.removeItem(key); });
    return { keys: entries.length, at: file.at };
  }

  /* Changes the list in place, because other scripts keep a reference to it. */
  function upsert(list, records) {
    Object.values(records).forEach((record) => {
      const at = list.findIndex((item) => item.id === record.id);
      if (at < 0) list.push({ ...record });
      else list[at] = { ...list[at], ...record };
    });
  }

  function take(list, unwanted) {
    const removed = [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (unwanted(list[i])) removed.push(...list.splice(i, 1));
    }
    return removed;
  }

  /* Copies counted in the admin or taken by an order: written into the arrays other code already holds. */
  function saveStock(D, storage = browserStorage()) {
    /* The server keeps the real counts, and changes them itself. */
    if (server || !storage) return;
    const all = read(storage);
    D.BOOKS.forEach((b) => { all.stock[b.id] = Object.fromEntries(Object.entries(b.stock || {}).map(([format, copies]) => [format, [...copies]])); });
    try { storage.setItem(KEY, JSON.stringify(all)); } catch { /* full storage: the counts stay for this visit only */ }
  }

  function applyStock(D, saved) {
    Object.entries(saved.stock).forEach(([id, formats]) => {
      const book = D.BOOKS.find((b) => b.id === id);
      if (!book) return;
      Object.entries(formats).forEach(([format, copies]) => {
        if (!Array.isArray(copies)) return;
        if (!book.stock[format]) book.stock[format] = [];
        /* A count beyond the warehouses in the list belongs to one that has gone. */
        copies.slice(0, D.WAREHOUSES.length).forEach((n, i) => { if (Number.isInteger(n) && n >= 0) book.stock[format][i] = n; });
      });
    });
  }

  /* Delivery charges and what each warehouse serves. */
  function applySettings(D, saved) {
    const s = saved.settings.main;
    if (!s) return;
    /* Warehouses added in the admin join the list once, and every book gets an empty shelf there. */
    (s.extraWarehouses || []).forEach((w) => {
      if (!D.WAREHOUSES.some((x) => x.id === w.id)) D.WAREHOUSES.push({ id: w.id, city: w.city, state: w.state, zones: [...w.zones], cutoff: w.cutoff });
    });
    D.BOOKS.forEach((b) => Object.values(b.stock || {}).forEach((copies) => { while (copies.length < D.WAREHOUSES.length) copies.push(0); }));
    if (Number.isInteger(s.shippingFee)) D.SHIPPING_FEE = s.shippingFee;
    if (Number.isInteger(s.freeFrom)) D.FREE_SHIPPING_FROM = s.freeFrom;
    if (Number.isInteger(s.codLimit)) D.COD_LIMIT = s.codLimit;
    D.WAREHOUSES.forEach((w) => {
      if (s.zones && Array.isArray(s.zones[w.id])) w.zones = [...s.zones[w.id]];
      if (s.cutoff && s.cutoff[w.id]) w.cutoff = s.cutoff[w.id];
    });
  }

  /* A code is usable until its last day is over, and only while it is switched on. */
  /* An offer in plain words: a short headline for banners, the scope, and the full line for the admin's list. */
  function describeOffer(o) {
    const kind = o.kind || 'percent';
    const min = o.minOrder ? ` over ₹${Number(o.minOrder).toLocaleString('en-IN')}` : '';
    const headline = kind === 'delivery' ? 'Free delivery' : kind === 'amount' ? `₹${Number(o.amount).toLocaleString('en-IN')} off` : `${Math.round(o.rate * 100)}% off`;
    const scope = kind === 'delivery' ? `on orders${min}` : `${o.subject ? `${o.subject} books` : o.firstOrder ? 'your first order' : 'your order'}${min}`;
    const detail = kind === 'delivery' ? `${headline} ${scope}` : `${headline}${o.subject || o.minOrder || o.firstOrder ? ` ${scope}` : ''}`;
    return { headline, scope, detail };
  }

  function applyOffers(D, saved) {
    if (!D.OFFERS) return;
    Object.values(saved.offers).forEach((o) => {
      const over = o.endsOn && new Date(`${o.endsOn}T23:59:59`) < D.TODAY;
      const record = { code: o.code, kind: o.kind || 'percent', rate: o.rate, amount: o.amount, minOrder: o.minOrder || 0, subject: o.subject || '', active: Boolean(o.active) && !over };
      const at = D.OFFERS.findIndex((x) => x.code === o.code);
      if (at < 0) D.OFFERS.push(record); else D.OFFERS[at] = record;
    });
    /* The website advertises one offer. It goes back to the usual one if that offer ends or is switched off. */
    if (D.OFFER && D.DEFAULT_OFFER) {
      const promoted = Object.values(saved.offers).find((o) => o.promote && D.OFFERS.some((x) => x.code === o.code && x.active));
      const said = promoted ? describeOffer(promoted) : null;
      Object.assign(D.OFFER, promoted ? { code: promoted.code, rate: promoted.rate || 0, kind: promoted.kind || 'percent', headline: said.headline, scope: said.scope, firstOrder: Boolean(promoted.firstOrder) } : D.DEFAULT_OFFER);
    }
  }

  function applyAdmin(D, storage, preview) {
    const saved = read(storage, preview);
    if (server) {
      /* The database is the whole catalogue: the built-in samples go. The lists are emptied in place, because other scripts hold them. */
      [D.BOOKS, D.AUTHORS, D.OFFERS].forEach((list) => list.splice(0));
      D.WAREHOUSES.splice(0, D.WAREHOUSES.length, ...server.warehouses.map((w) => ({ ...w, zones: [...w.zones] })));
      if (preview && preview.writer && !saved.authors[preview.writer.id]) saved.authors[preview.writer.id] = preview.writer;
    }
    upsert(D.AUTHORS, saved.authors);
    upsert(D.BOOKS, saved.books);
    applySettings(D, saved);
    applyStock(D, saved);
    applyOffers(D, saved);
  }

  /* The store lists only what is live. Hidden records can still be looked up, so old carts and orders keep working. */
  function applyStore(D, storage, preview = browserPreview()) {
    applyAdmin(D, storage, preview);
    /* A draft author would hide the book being previewed. */
    const writer = preview && D.AUTHORS.find((a) => a.name === preview.author);
    if (writer) writer.status = 'live';
    const hiddenBooks = take(D.BOOKS, (b) => b.status === 'draft');
    const hiddenAuthors = take(D.AUTHORS, (a) => a.status === 'draft' || !D.BOOKS.some((b) => b.author === a.name));
    const everyBook = () => D.BOOKS.concat(hiddenBooks);
    const everyAuthor = () => D.AUTHORS.concat(hiddenAuthors);
    D.bookById = (id) => everyBook().find((b) => b.id === id);
    D.authorById = (id) => everyAuthor().find((a) => a.id === id);
    D.authorByName = (name) => everyAuthor().find((a) => a.name === name);
  }

  /* New books have no catalogue artwork: give them their uploaded cover, a binding colour and their free pages. */
  function applyArtwork(D, Covers, Samples, storage = browserStorage(), preview = browserPreview()) {
    const { books } = read(storage, preview);
    const style = Covers.style;
    const photo = Covers.photo;
    /* A book with its own cover takes its colours from it; any other new book gets the plain navy. */
    const base = (id) => style(id) || (books[id] && books[id].spine ? styleFromColour(hexToRgb(books[id].spine)) : NEW_BOOK_STYLE);
    Covers.style = (id) => {
      const own = base(id);
      const chosen = books[id] && cleanStage(books[id].stage);
      return chosen && chosen.color ? { ...own, stage: chosen.color } : own;
    };
    /* The backdrop picture and where the book sits on it, or null when the publisher has not set them. */
    Covers.layout = (id) => { const chosen = books[id] && cleanStage(books[id].stage); return chosen || null; };
    Covers.photo = (id) => (books[id] && books[id].cover) || photo(id);
    Object.values(books).forEach((b) => {
      const paragraphs = String(b.sample || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
      if (paragraphs.length) Samples[b.id] = { dedication: '', chapters: ['Opening pages'], paragraphs, imprint: [`First published ${b.year} by Inked Feather Publication.`] };
    });
  }

  function hexToRgb(hex) {
    return HEX.test(hex) ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null;
  }

  function authorErrors(author, others, books) {
    const errors = [];
    const name = String(author.name || '').trim();
    if (!name) errors.push('Enter the author’s name');
    if (others.some((a) => a.id !== author.id && a.name.toLowerCase() === name.toLowerCase())) errors.push('Another author already has that name');
    if (!String(author.from || '').trim()) errors.push('Say where they are from');
    if (!String(author.writes || '').trim()) errors.push('Say what they write');
    const live = books.filter((b) => b.author === name && b.status !== 'draft').length;
    if (author.status === 'draft' && live) errors.push(`Move their ${live} live ${live === 1 ? 'book' : 'books'} to draft before hiding this author`);
    if (author.status === 'live' && !author.photo) errors.push('Add a photo before making this author live');
    return errors;
  }

  const liveBlockers = (book, authors) => (book.status === 'live' && authors.some((a) => a.name === book.author && a.status === 'draft')
    ? ['Make the author live first, or save this book as a draft'] : []);

  const api = { clothColour, dominantColour, applyArtwork, frameRect, cleanStage, coverAdvice, styleFromColour, hexToRgb, NEW_BOOK_STYLE, read, save, remove, describeOffer, makeBackup, restoreBackup, BACKUP_KEYS, saveStock, ebookErrors, ebookFile, saveEbook, ebookKinds, removeEbook, send, refresh, online: Boolean(server), previewRecord, PREVIEW_KEY, applyAdmin, applyStore, authorErrors, liveBlockers };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFPublish = api;
  /* On the store, apply as soon as this file loads. The admin calls what it needs itself. */
  if (!document.querySelector('[data-admin]')) {
    applyStore(root.IFData);
    applyArtwork(root.IFData, root.IFCovers, root.IFSamples);
    /* Words in the page's own HTML that name the free-delivery level. */
    document.querySelectorAll('[data-offer-code]').forEach((el) => { el.textContent = root.IFData.OFFER.code; });
    document.querySelectorAll('[data-free-from]').forEach((el) => { el.textContent = `₹${root.IFData.FREE_SHIPPING_FROM.toLocaleString('en-IN')}`; });
  }
})(typeof window !== 'undefined' ? window : globalThis);
