/* Carries what is saved in the admin over to the store preview, in this browser only.
   A real launch replaces this with the backend: nothing here is shared with customers. */
(function (root) {
  'use strict';

  const KEY = 'if-published';
  const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
  const NEW_BOOK_STYLE = { cloth: '#2c3a5a', ink: '#f3e7c8', frame: 'round', spine: '#2c3a5a', stage: '#162b52' };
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
      return record;
    } catch { return null; }
  }
  const browserPreview = () => {
    try { return previewRecord(root.sessionStorage, root.location); } catch { return null; }
  };

  function read(storage = browserStorage(), preview = browserPreview()) {
    let saved = {};
    try { saved = JSON.parse((storage && storage.getItem(KEY)) || '{}') || {}; } catch { saved = {}; }
    const out = {
      books: saved.books || {}, authors: saved.authors || {}, pages: saved.pages || {},
      settings: saved.settings || {}, offers: saved.offers || {}, stock: saved.stock || {}, home: saved.home || {},
    };
    if (preview) out.books[preview.id] = { ...preview, status: 'live' };
    Object.values(out.books).forEach((b) => { if (b.cover && !IMAGE.test(b.cover)) delete b.cover; });
    Object.values(out.authors).forEach((a) => { if (a.photo && !IMAGE.test(a.photo)) delete a.photo; });
    return out;
  }

  /* Throws when the browser's storage is full, so the screen can say so. */
  function save(kind, record, storage = browserStorage()) {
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
    if (!storage) return;
    const all = read(storage);
    delete all[kind][id];
    storage.setItem(KEY, JSON.stringify(all));
  }

  /* ---- e-book files: kept in the browser under their own key, so they never slow the catalogue down ---- */
  const EBOOK_KEY = 'if-ebooks';
  const EBOOK_MAX = 2 * 1024 * 1024;
  const EBOOK_DATA = /^data:(application\/epub\+zip|application\/pdf|application\/octet-stream);base64,[A-Za-z0-9+/=]+$/;

  function ebookErrors({ name, type, size }) {
    const errors = [];
    if (!/\.(epub|pdf)$/i.test(String(name || ''))) errors.push('The file must be an EPUB or PDF');
    else if (type && !['application/epub+zip', 'application/pdf', 'application/octet-stream'].includes(type)) errors.push('The file must be an EPUB or PDF');
    if (size > EBOOK_MAX) errors.push('The file must be under 2 MB in this preview');
    return errors;
  }

  function readEbooks(storage) {
    try { return JSON.parse((storage && storage.getItem(EBOOK_KEY)) || '{}') || {}; } catch { return {}; }
  }
  function ebookFile(id, storage = browserStorage()) {
    const file = readEbooks(storage)[id];
    return file && typeof file.name === 'string' && EBOOK_DATA.test(String(file.data)) ? file : null;
  }
  function saveEbook(id, file, storage = browserStorage()) {
    if (!storage) throw new RangeError('This browser is not allowing anything to be saved');
    const all = readEbooks(storage);
    all[id] = file;
    try { storage.setItem(EBOOK_KEY, JSON.stringify(all)); } catch { throw new RangeError('This browser’s storage is full. Use a smaller file.'); }
  }
  function removeEbook(id, storage = browserStorage()) {
    if (!storage) return;
    const all = readEbooks(storage);
    delete all[id];
    storage.setItem(EBOOK_KEY, JSON.stringify(all));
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
    if (!storage) return;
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
    const scope = kind === 'delivery' ? `on orders${min}` : `${o.subject ? `${o.subject} books` : 'your order'}${min}`;
    const detail = kind === 'delivery' ? `${headline} ${scope}` : `${headline}${o.subject || o.minOrder ? ` ${scope}` : ''}`;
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
      Object.assign(D.OFFER, promoted ? { code: promoted.code, rate: promoted.rate || 0, kind: promoted.kind || 'percent', headline: said.headline, scope: said.scope } : D.DEFAULT_OFFER);
    }
  }

  function applyAdmin(D, storage, preview) {
    const saved = read(storage, preview);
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
  function applyArtwork(D, Covers, Samples) {
    const { books } = read();
    const style = Covers.style;
    const photo = Covers.photo;
    Covers.style = (id) => style(id) || NEW_BOOK_STYLE;
    Covers.photo = (id) => (books[id] && books[id].cover) || photo(id);
    Object.values(books).forEach((b) => {
      const paragraphs = String(b.sample || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
      if (paragraphs.length) Samples[b.id] = { dedication: '', chapters: ['Opening pages'], paragraphs };
    });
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

  const api = { read, save, remove, describeOffer, makeBackup, restoreBackup, BACKUP_KEYS, saveStock, ebookErrors, ebookFile, saveEbook, removeEbook, previewRecord, PREVIEW_KEY, applyAdmin, applyStore, applyArtwork, authorErrors, liveBlockers };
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
