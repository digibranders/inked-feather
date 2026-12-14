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

  function read(storage = browserStorage()) {
    let saved = {};
    try { saved = JSON.parse((storage && storage.getItem(KEY)) || '{}') || {}; } catch { saved = {}; }
    const out = { books: saved.books || {}, authors: saved.authors || {}, pages: saved.pages || {} };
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

  function applyAdmin(D, storage) {
    const saved = read(storage);
    upsert(D.AUTHORS, saved.authors);
    upsert(D.BOOKS, saved.books);
  }

  /* The store lists only what is live. Hidden records can still be looked up, so old carts and orders keep working. */
  function applyStore(D, storage) {
    applyAdmin(D, storage);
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

  const api = { read, save, applyAdmin, applyStore, applyArtwork, authorErrors, liveBlockers };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFPublish = api;
  /* On the store, apply as soon as this file loads. The admin calls what it needs itself. */
  if (!document.querySelector('[data-admin]')) {
    applyStore(root.IFData);
    applyArtwork(root.IFData, root.IFCovers, root.IFSamples);
  }
})(typeof window !== 'undefined' ? window : globalThis);
