/* Admin screens. Changes are kept in memory only, so a reload restores the sample data. */
(function () {
  'use strict';
  const D = window.IFData;
  const A = window.IFAdmin;
  const P = window.IFPublish;
  const store = A.createStore(D);
  /* Roles the owner made earlier come back, so a reload does not lose them. */
  const ROLES_KEY = 'if-roles';
  if (!P.online) try { (JSON.parse(localStorage.getItem(ROLES_KEY)) || []).forEach((r) => A.defineRole(r)); } catch { /* damaged or missing: only the built in roles */ }
  const saveRoles = () => {
    if (P.online) return;
    const custom = Object.entries(A.ROLES).filter(([, r]) => r.custom).map(([key, r]) => ({ label: r.label, permissions: A.PERMISSIONS[key] }));
    try { localStorage.setItem(ROLES_KEY, JSON.stringify(custom)); } catch { /* full storage: the roles last for this visit */ }
  };
  /* Saved edits go on top after the sample orders are made, so past orders do not change. */
  P.applyAdmin(D);
  /* On the real server the team, roles, codes and history are its own. The sample ones are replaced now and after every save. */
  function takeFromServer() {
    const from = window.IFServer;
    Object.keys(A.ROLES).filter((key) => A.ROLES[key].custom).forEach((key) => { delete A.ROLES[key]; delete A.PERMISSIONS[key]; });
    from.roles.filter((r) => r.custom).forEach((r) => {
      const names = A.PERMISSION_LABELS.filter(([id]) => r.permissions.includes(id)).map(([, text]) => text.toLowerCase());
      A.ROLES[r.key] = { label: r.label, does: names.join(', ').replace(/^./, (c) => c.toUpperCase()), custom: true };
      A.PERMISSIONS[r.key] = [...r.permissions];
    });
    store.staff.splice(0, store.staff.length, ...from.staff.map((p) => ({ ...p })));
    store.activity = from.activity.map((a) => ({ ...a }));
    store.orders.splice(0, store.orders.length, ...from.orders);
    store.notices = from.notices;
    store.reviews.splice(0, store.reviews.length, ...from.reviews);
    Object.assign(store, { messages: from.messages, newsletter: from.newsletter, customers: from.customers, searches: from.searches, wanted: from.wanted, royalties: from.royalties, printRuns: from.printRuns, trade: from.trade, submissions: from.submissions });
    store.offers.splice(0, store.offers.length, ...from.offers.map((o) => ({
      ...o, detail: P.describeOffer(o).detail, ends: o.endsOn ? new Date(`${o.endsOn}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No end date',
    })));
  }
  if (P.online) takeFromServer();
  const $ = (selector, scope = document) => scope.querySelector(selector);

  /* ---- the store's side of things: orders, returns, reviews and messages kept in the same browser ---- */
  const Bridge = window.IFBridge;
  function pullLive() {
    /* On the real server all of this comes from the database, not from this browser. */
    if (P.online) return;
    const db = Bridge.load();
    Bridge.syncIn(store.orders, db);
    store.reviews.splice(0, store.reviews.length, ...Bridge.reviewsFrom(db), ...store.reviews.filter((r) => r.source !== 'store'));
    store.messages = Bridge.messagesFrom(db);
  }
  /* What staff just did goes back for the store to see, and stock counts are kept. */
  function pushLive() {
    const db = Bridge.load();
    const notified = Bridge.notify(db, store.orders);
    if (Bridge.writeBack(db, store.orders) || notified) Bridge.save(db);
    P.saveStock(D);
  }
  if (!P.online) store.messages = [];
  pullLive();
  /* Codes saved from here earlier come back, and sample codes stay samples. */
  if (!P.online) Object.values(P.read().offers).forEach((saved) => {
    const at = store.offers.findIndex((o) => o.code === saved.code);
    const record = { code: saved.code, kind: saved.kind || 'percent', amount: saved.amount || 0, minOrder: saved.minOrder || 0, subject: saved.subject || '', detail: P.describeOffer(saved).detail, used: 0, ends: saved.endsOn ? new Date(`${saved.endsOn}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No end date', active: saved.active, rate: saved.rate, endsOn: saved.endsOn };
    record.promote = Boolean(saved.promote);
    if (at < 0) store.offers.unshift(record); else Object.assign(store.offers[at], { active: saved.active, endsOn: saved.endsOn, ends: record.ends, promote: record.promote });
  });

  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (value) => `₹${value.toLocaleString('en-IN')}`;
  const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const sameDay = (iso, date) => new Date(iso).toDateString() === date.toDateString();
  const warehouse = (id) => (id ? D.warehouseById(id) : null);

  const { icon, twoTone } = window.IFIcons;

  const STATUS = {
    pending_payment: ['Awaiting payment', ''], paid: ['To pack', 'is-amber'], packed: ['Packed', 'is-blue'], shipped: ['Shipped', 'is-blue'],
    delivered: ['Delivered', 'is-green'], cancelled: ['Cancelled', ''], return_requested: ['Return requested', 'is-red'], refunded: ['Refunded', ''],
    return_approved: ['Return approved', 'is-blue'], return_received: ['Back, refund due', 'is-amber'], rto: ['Coming back', 'is-red'],
  };
  /* The real server hears of a failed delivery once the parcel is back. */
  if (P.online) STATUS.rto = ['Came back', ''];
  const statusTag = (status) => `<span class="status"><span class="dot ${STATUS[status][1]}"></span>${STATUS[status][0]}</span>`;

  /* An uploaded cover is a data URL; catalogue covers sit beside the storefront. */
  const coverSrc = (bookId) => {
    const book = D.bookById(bookId);
    if (book && book.cover) return book.cover;
    const src = window.IFCovers.photo(bookId);
    return src ? `../${src}` : '';
  };
  const thumb = (bookId) => {
    const src = coverSrc(bookId);
    return src ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" decoding="async">` : '<span class="thumb" aria-hidden="true"></span>';
  };
  /* The real logos of couriers and ways to pay. A card payment does not say which network it was, so it shows the three that are accepted. */
  const COURIER_LOGO = {
    'Delhivery': '../assets/couriers/delhivery.webp', 'Blue Dart': '../assets/couriers/blue-dart.svg',
    'India Post': '../assets/couriers/india-post.webp', 'Shiprocket': '../assets/couriers/shiprocket.svg',
  };
  const PAY_LOGOS = {
    'UPI': ['../assets/pay/upi.svg'], 'Card': ['../assets/pay/visa.svg', '../assets/pay/mastercard.svg', '../assets/pay/rupay.svg'],
    'Cash on delivery': ['../assets/pay/cod.png'],
  };
  const withLogos = (name, logos) => `<span class="branded">${logos.map((src) => `<img src="${src}" alt="">`).join('')}<span>${esc(name)}</span></span>`;
  /* The logo stands in for the courier's name. One we have no logo for shows its name. */
  const courierName = (name) => (COURIER_LOGO[name] ? `<span class="branded" title="${esc(name)}"><img src="${COURIER_LOGO[name]}" alt="${esc(name)}"></span>` : esc(name));
  /* The UPI and card logos already say what they are, so the name is only kept for screen readers and on hover. */
  const payName = (name) => (name === 'UPI' || name === 'Card'
    ? `<span class="branded" title="${name}">${PAY_LOGOS[name].map((src) => `<img src="${src}" alt="">`).join('')}<span class="sr-only">${name}</span></span>`
    : withLogos(name, PAY_LOGOS[name] || []));
  const courierOptions = () => A.COURIERS.map((c) => `<option${COURIER_LOGO[c] ? ` data-logo="${COURIER_LOGO[c]}"` : ''}>${c}</option>`).join('');
  const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const photoSrc = (author) => author.photo || (author.added ? '' : `../assets/authors/${author.id}.webp`);
  const face = (author) => (photoSrc(author) ? `<img class="face" src="${esc(photoSrc(author))}" alt="" width="32" height="32" loading="lazy">`
    : `<span class="face face-none" aria-hidden="true">${esc(initials(author.name))}</span>`);
  const stateTag = (record) => `<span class="status"><span class="dot ${record.status === 'draft' ? '' : 'is-green'}"></span>${record.status === 'draft' ? 'Draft' : 'Live'}</span>`;

  /* ---- who is signed in ---- */
  /* Signed-in staff stay signed in in this browser until they sign out. A real server would use a secure, expiring login. */
  const SESSION_KEY = 'if-admin-staff';
  const remembered = {
    get: () => { try { return localStorage.getItem(SESSION_KEY); } catch { return null; } },
    set: (id) => { try { localStorage.setItem(SESSION_KEY, id); } catch { /* signed in for this visit only */ } },
    clear: () => { try { localStorage.removeItem(SESSION_KEY); } catch { /* nothing to forget */ } },
  };
  const DEMO_CODE = '123456';
  /* The second step stands in for an authenticator app. */
  const SECOND_CODE = '654321';
  /* On the real server, session.js says who signed in and there are no sample sign-ins. Without a server this is the design preview. */
  const server = window.IFSession || null;
  const meFromServer = () => ({ ...server, active: true, ...(store.staff.find((p) => p.id === server.id) || {}) });
  let me = server ? meFromServer() : store.staff.find((p) => p.id === remembered.get() && p.active) || null;
  const leave = () => fetch('/api/staff/session', { method: 'DELETE' })
    .then((response) => { if (!response.ok) throw new Error(`Sign out answered ${response.status}`); window.location.assign('/staff/sign-in'); })
    .catch(() => toast('You are still signed in. Check your connection and try again.'));
  /* Where each person lands: authors have no overview, only their own books. */
  const landing = () => (me && me.role === 'author' ? 'mine' : 'overview');
  const allowed = (permission) => Boolean(me) && (!permission || A.can(me.role, permission));
  const PAGE_PERMS = { overview: 'overview', orders: 'orders.view', payments: 'payments.view', books: 'books.view', inventory: 'inventory.view', authors: 'books.view', reviews: 'reviews', offers: 'offers', staff: 'staff' };
  const ACTION_PERMS = {
    'bulk-pack': 'orders.fulfil', 'bulk-slips': 'orders.fulfil', 'order-next': 'orders.fulfil', 'order-rto': 'orders.fulfil', 'return-receive': 'orders.fulfil', 'return-refund': 'orders.manage',
    'doc-slip': 'orders.fulfil', 'doc-credit': 'orders.refund', 'doc-invoice': 'orders.view', export: 'orders.view', 'order-cancel': 'orders.manage', 'return-approve': 'orders.manage', 'return-close': 'orders.manage', 'ebook-remove': 'books.edit', 'staff-twostep': 'staff', 'role-delete': 'staff', 'backup-download': 'settings', 'restore-apply': 'settings', 'import-apply': 'books.edit', 'books-export': 'books.view', 'offer-show': 'offers',
    'order-refund': 'orders.refund', review: 'reviews', 'offer-toggle': 'offers', 'staff-toggle': 'staff', remit: 'payments.record',
  };
  const FORM_PERMS = { role: 'staff', author: 'books.edit', book: 'books.edit', move: 'inventory.move', offer: 'offers', ship: 'orders.fulfil', replacement: 'orders.fulfil', reject: 'orders.manage', invite: 'staff', remit: 'payments.record' };
  const DRAWER_PERMS = { order: 'orders.view', book: 'books.edit', 'new-book': 'books.edit', move: 'inventory.move', author: 'books.edit', 'new-author': 'books.edit', 'new-offer': 'offers', 'new-role': 'staff', backup: 'settings', import: 'books.edit', invite: 'staff', remit: 'payments.record' };

  const EXTRA_TASKS = [];
  const EXTRA_SEARCH = [];
  const LISTS = {};

  /* ---- derived figures ---- */
  const RETURNS = ['return_requested', 'return_approved', 'return_received', 'rto'];
  const live = () => store.orders.filter((o) => !['cancelled', 'refunded', 'pending_payment', 'rto', 'return_received'].includes(o.status));
  const countBy = (status) => store.orders.filter((o) => o.status === status).length;
  const pendingReviews = () => store.reviews.filter((r) => r.state === 'pending').length;
  const unitsByBook = () => {
    const units = new Map();
    live().forEach((o) => o.lines.forEach((l) => units.set(l.bookId, (units.get(l.bookId) || 0) + l.qty)));
    return units;
  };
  const lastDays = (n) => Array.from({ length: n }, (_, i) => {
    const date = new Date(D.TODAY.getFullYear(), D.TODAY.getMonth(), D.TODAY.getDate() - (n - 1 - i));
    const orders = live().filter((o) => sameDay(o.placed, date));
    return { date, orders: orders.length, revenue: orders.reduce((sum, o) => sum + o.total, 0) };
  });

  /* ---- view state ---- */
  const ui = {
    orders: { tab: 'all', q: '', warehouse: 'all', picked: new Set() },
    books: { q: '', genre: 'all' },
    stock: { format: 'paperback', q: '', lowOnly: false },
    reviews: { tab: 'pending' },
    payments: { tab: 'cod' },
  };

  const head = (title, note, actions = '') => `<div class="head"><div class="head-text"><h1>${title}</h1>${note ? `<p>${note}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
  const searchField = (key, value, label) => `<label class="field search">${icon('search')}<span class="sr-only">${label}</span>
    <input type="search" data-search="${key}" value="${esc(value)}" placeholder="${label}" autocomplete="off"></label>`;
  const select = (key, value, label, options) => `<label><span class="sr-only">${label}</span><select class="select" data-select="${key}">
    ${options.map(([v, text]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  /* The same choices are a second sidebar on wide screens and a tab row on narrow ones. */
  let subnav = null;
  const tabs = (key, current, items) => (subnav = { key, current, items }, `<div class="tabs" role="tablist">${items.map(([value, label, count]) => `
    <button type="button" role="tab" class="tab" data-action="tab" data-key="${key}" data-value="${value}" aria-selected="${value === current}">${label}${count === undefined ? '' : ` <span class="num">${count}</span>`}</button>`).join('')}</div>`);
  function renderSub(title) {
    const el = $('#sub');
    el.hidden = !subnav;
    el.innerHTML = subnav ? `<h2>${title}</h2><div role="tablist" aria-orientation="vertical">${subnav.items.map(([value, label, count]) => `
      <button type="button" role="tab" class="sub-item" data-action="tab" data-key="${subnav.key}" data-value="${value}" aria-selected="${value === subnav.current}">${label}${count === undefined ? '' : `<span class="num">${count}</span>`}</button>`).join('')}</div>` : '';
    /* Where the second sidebar stands in for the page heading, the page's buttons move there too. */
    const actions = subnav && $('#main .head .actions');
    if (actions) el.append(actions.cloneNode(true));
    $('.work-body').classList.toggle('has-sub', Boolean(subnav));
  }

  /* ---- account menu ---- */
  const accountButton = $('#account-btn');
  const accountMenu = $('#account-menu');
  const accountItems = () => [...accountMenu.querySelectorAll('[role=menuitem]')];
  const item = (glyph, label, attrs, tone = '') => `<button type="button" role="menuitem" class="account-item ${tone}" tabindex="-1" ${attrs}>${icon(glyph)}<span>${label}</span></button>`;

  function renderAccount() {
    $('.account-caret').innerHTML = icon('down');
    accountMenu.innerHTML = `<div class="account-id"><span class="who-mark big" aria-hidden="true">${esc(initials(me.name))}</span>
        <span class="account-who"><span class="account-name"><strong>${esc(me.name)}</strong><span class="role-chip">${A.ROLES[me.role].label}</span></span><small>${esc(me.email)}</small></span></div>
      <div class="account-sep" role="separator"></div>
      ${item('user', 'Your profile', 'data-action="open" data-target="profile:"')}
      <a role="menuitem" class="account-item" tabindex="-1" href="../index.html">${icon('trade')}<span>View storefront</span></a>
      <div class="account-sep" role="separator"></div>
      ${item('logout', 'Sign out', 'data-action="signout"', 'is-danger')}`;
  }

  function openAccount(from = 'first') {
    accountMenu.hidden = false;
    accountButton.setAttribute('aria-expanded', 'true');
    const items = accountItems();
    items[from === 'last' ? items.length - 1 : 0].focus();
  }

  function closeAccount(returnFocus = false) {
    if (accountMenu.hidden) return;
    accountMenu.hidden = true;
    accountButton.setAttribute('aria-expanded', 'false');
    if (returnFocus) accountButton.focus();
  }

  accountButton.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openAccount(event.key === 'ArrowUp' ? 'last' : 'first');
    }
  });
  accountMenu.addEventListener('keydown', (event) => {
    const items = accountItems();
    const at = items.indexOf(document.activeElement);
    const move = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
    if (move !== undefined) { event.preventDefault(); items[move].focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); closeAccount(true); }
    else if (event.key === 'Tab') closeAccount();
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.account') || event.target.closest('[role=menuitem]')) closeAccount();
  });

  /* ---- the bell: what is waiting, from any page ---- */
  const bellButton = $('#bell-btn');
  const bellPanel = $('#bell-panel');
  function renderBell() {
    const tasks = waiting();
    const n = tasks.filter((t) => !t.quiet).reduce((sum, t) => sum + t.count, 0);
    bellButton.innerHTML = `${icon('bell')}${n ? `<span class="bell-count num" aria-hidden="true">${n > 99 ? '99+' : n}</span>` : ''}`;
    bellButton.setAttribute('aria-label', n ? `Notifications, ${n} waiting` : 'Notifications, nothing waiting');
    bellPanel.innerHTML = `<h2>Needs attention</h2><ul class="todo">${taskList(tasks)}</ul>`;
  }
  function closeBell(returnFocus = false) {
    if (bellPanel.hidden) return;
    bellPanel.hidden = true;
    bellButton.setAttribute('aria-expanded', 'false');
    if (returnFocus) bellButton.focus();
  }
  function toggleBell() {
    if (!bellPanel.hidden) { closeBell(); return; }
    bellPanel.hidden = false;
    bellButton.setAttribute('aria-expanded', 'true');
  }
  $('.bell').addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); closeBell(true); } });
  $('.bell').addEventListener('focusout', (event) => { if (event.relatedTarget && !$('.bell').contains(event.relatedTarget)) closeBell(); });
  document.addEventListener('click', (event) => { if (!event.target.closest('.bell') || event.target.closest('#bell-panel a')) closeBell(); });

  /* ---- closing the main sidebar ---- */
  const SIDE_KEY = 'if-admin-side-closed';
  let sideClosed = false;
  try { sideClosed = localStorage.getItem(SIDE_KEY) === 'true'; } catch {}
  function applySide() {
    const button = $('.bar-collapse');
    const text = `${sideClosed ? 'Open' : 'Close'} sidebar`;
    button.setAttribute('aria-label', text);
    button.setAttribute('aria-expanded', String(!sideClosed));
    button.title = text;
    $('.app').classList.toggle('side-closed', sideClosed);
    /* Icons alone need their names on hover. */
    document.querySelectorAll('.side-link').forEach((link) => { link.title = sideClosed ? $('.side-label', link).textContent : ''; });
  }
  function toggleSide() {
    sideClosed = !sideClosed;
    /* Private browsing can refuse storage; the sidebar still closes for this visit. */
    try { localStorage.setItem(SIDE_KEY, String(sideClosed)); } catch {}
    applySide();
  }

  /* ---- overview ---- */
  /* Small amounts in full, thousands shortened: ₹250, ₹2.5k. */
  const axisMoney = (rupees) => (rupees < 1000 ? `₹${Math.round(rupees)}` : `₹${Number((rupees / 1000).toFixed(1))}k`);
  function salesChart() {
    const days = lastDays(30);
    const total = days.reduce((sum, d) => sum + d.revenue, 0);
    const series = days.map((d) => ({ value: d.revenue, label: day(d.date), short: day(d.date) }));
    return `<section class="panel"><div class="panel-head"><h2>Sales, last 30 days</h2><p class="num">${money(total)}</p></div>
      ${window.IFChart.place('sales', { series, open: true, height: 220, name: 'Sales', format: money, axis: axisMoney })}</section>`;
  }

  /* What needs someone, for the overview and the bell. "quiet" is worth knowing but not worth a number on the bell. */
  function waiting() {
    const toPack = store.orders.filter((o) => o.status === 'paid');
    const overdue = store.orders.filter((o) => A.payment(o, D.TODAY).state === 'overdue');
    return [
      ...D.WAREHOUSES.map((w) => ({ w, n: toPack.filter((o) => o.warehouse === w.id).length })).filter((t) => t.n)
        .map(({ w, n }) => ({ need: 'orders.fulfil', tone: 'is-amber', title: `Pack ${plural(n, 'order')} in ${w.city}`, note: `Courier cut-off ${w.cutoff}`, count: n, href: `#/orders?tab=paid&warehouse=${w.id}` })),
      { need: 'orders.fulfil', tone: 'is-blue', title: 'Packed parcels to hand over', note: 'Add the courier and tracking number', count: countBy('packed'), href: '#/orders?tab=packed' },
      { need: 'orders.manage', tone: 'is-red', title: 'Returns waiting for a decision', note: 'Approve or reply within two days', count: countBy('return_requested'), href: '#/orders?tab=returns' },
      { need: 'orders.refund', tone: 'is-amber', title: 'Refunds due', note: 'Returned parcels and cancelled paid orders', count: store.orders.filter((o) => A.amountToRefund(o)).length, href: '#/payments?tab=refunds' },
      { need: 'payments.view', tone: 'is-red', title: 'Cash overdue from couriers', note: 'Delivered more than a week ago', count: overdue.length, href: '#/payments' },
      ...['paperback', 'hardcover'].map((format) => ({ need: 'inventory.view', quiet: true, tone: 'is-red', title: `${D.FORMATS[format].label}s running low`, note: `Fewer than ${A.LOW_STOCK} copies in a warehouse`, count: new Set(A.lowStock(D.BOOKS).filter((r) => r.format === format).map((r) => r.bookId)).size, href: `#/inventory?low=1&format=${format}` })),
      { need: 'reviews', tone: 'is-blue', title: 'Reviews to approve', note: 'Waiting for a decision', count: pendingReviews(), href: '#/reviews' },
      { need: 'books.edit', tone: 'is-amber', title: 'Draft books', note: 'Hidden from the store', count: D.BOOKS.filter((b) => b.status === 'draft').length, quiet: true, href: '#/books' },
      ...EXTRA_TASKS.map((task) => task()),
    ].filter((t) => t.count && allowed(t.need));
  }
  const taskList = (tasks) => tasks.map((t) => `<li><a href="${t.href}"><span class="dot ${t.tone}"></span><span><strong>${t.title}</strong><small>${t.note}</small></span><b class="num">${t.count}</b>${icon('chevron')}</a></li>`).join('') || '<li class="empty">Nothing is waiting.</li>';

  /* A figure in its own card. "count" makes a number roll up when the page arrives. */
  const stat = (label, value, note, { count, format = 'count', tone = '' } = {}) => `<div class="ov-stat"><p>${label}</p><div class="ov-stat-body">
    <strong class="num" ${count === undefined ? '' : `data-count="${count}" data-format="${format}"`}>${value}</strong><small class="num ${tone}">${note}</small></div></div>`;
  function against(now, before) {
    const change = window.IFFigures.percentChange(now, before);
    if (change === null) return ['No sales the week before', ''];
    if (!change) return ['Same as the week before', ''];
    return [`<b>${change > 0 ? '↑' : '↓'} ${Math.abs(change)}%</b> on the week before`, change > 0 ? 'ov-up' : 'ov-down'];
  }
  function figureCards() {
    const toPack = store.orders.filter((o) => o.status === 'paid');
    if (allowed('sales.view')) {
      const days = lastDays(14);
      const sum = (list, key) => list.reduce((total, d) => total + d[key], 0);
      const [before, week] = [days.slice(0, 7), days.slice(7)];
      const average = (list) => Math.round(sum(list, 'revenue') / Math.max(1, sum(list, 'orders')));
      const [weekNote, weekTone] = against(sum(week, 'revenue'), sum(before, 'revenue'));
      const [averageNote, averageTone] = against(average(week), average(before));
      const today = days.at(-1);
      return [
        stat('Orders today', today.orders, money(today.revenue), { count: today.orders }),
        stat('Sales this week', money(sum(week, 'revenue')), weekNote, { count: sum(week, 'revenue'), format: 'money', tone: weekTone }),
        stat('Average order', money(average(week)), averageNote, { count: average(week), format: 'money', tone: averageTone }),
        stat('Waiting to be packed', toPack.length, toPack.length ? `Across ${plural(new Set(toPack.map((o) => o.warehouse)).size, 'warehouse')}` : 'Nothing to pack', { count: toPack.length }),
      ];
    }
    const counted = (label, value, note) => stat(label, value, note, { count: value });
    if (allowed('orders.fulfil')) {
      return [counted('Waiting to be packed', toPack.length, 'Paid orders'), counted('To hand over', countBy('packed'), 'Packed parcels'),
        counted('On the way', countBy('shipped'), 'Shipped'), counted('Coming back', countBy('return_approved') + countBy('rto'), 'Returns and failed deliveries')];
    }
    const drafts = D.BOOKS.filter((b) => b.status === 'draft').length;
    return [counted('Titles', D.BOOKS.length - drafts, 'Live on the store'), counted('Drafts', drafts, 'Not yet visible'),
      counted('Reviews waiting', pendingReviews(), 'To approve'), counted('Live offers', store.offers.filter((o) => o.active).length, 'Discount codes')];
  }

  /* Where the orders stand, from packing to the door. */
  function orderFlow() {
    const delivered = store.orders.filter((o) => o.status === 'delivered' && D.TODAY - new Date(o.placed) < 30 * 86400000).length;
    const steps = [['To pack', 'paid', countBy('paid')], ['Packed', 'packed', countBy('packed')], ['Shipped', 'shipped', countBy('shipped')], ['Delivered', 'delivered', delivered]];
    return `<section class="panel ov-flow" aria-label="Where orders are, delivered counted over 30 days"><ol>${steps.map(([label, tab, count]) => `
      <li><a href="#/orders?tab=${tab}"><b class="num">${count}</b><span>${label}</span></a></li>`).join('')}</ol></section>`;
  }

  /* Returns and reviews that need a yes or no, answered from here. A return comes first: someone is waiting. */
  function approvals() {
    if (!allowed('orders.manage') && !allowed('reviews')) return '';
    const asked = !allowed('orders.manage') ? [] : store.orders.flatMap((o) => (P.online
      ? (o.returns || []).filter((r) => r.status === 'requested').map((r) => ({ o, key: r.key, why: r.reason }))
      : o.status === 'return_requested' ? [{ o, key: '', why: (o.return && o.return.reason) || 'No reason given' }] : []));
    const returns = asked.map(({ o, key, why }) => ({
      title: `Return from ${o.customer}`, note: `${o.id} · ${money(o.total)} · ${why}`,
      buttons: `<button type="button" class="btn btn-primary" data-action="return-approve" data-id="${esc(o.id)}" data-key="${esc(key)}">Approve return</button><a class="btn" href="#/orders?open=${esc(o.id)}">Look first</a>`,
    }));
    const reviews = !allowed('reviews') ? [] : store.reviews.filter((r) => r.state === 'pending').map((r) => ({
      title: `${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)} from ${r.reviewer}`, note: r.text,
      buttons: `<button type="button" class="btn" data-action="review" data-state="approved" data-id="${esc(r.id)}">Approve</button><button type="button" class="btn" data-action="review" data-state="hidden" data-id="${esc(r.id)}">Hide</button>`,
    }));
    const all = [...returns, ...reviews];
    const cards = all.slice(0, 3).map((c) => `<li class="ov-card"><p><strong>${esc(c.title)}</strong><small>${esc(c.note)}</small></p><div>${c.buttons}</div></li>`).join('');
    return `<section class="panel"><div class="panel-head"><h2>Needs your OK</h2><p class="num">${all.length}</p></div>
      <ul class="ov-cards">${cards || '<li class="empty">All done.</li>'}</ul></section>`;
  }

  function latestOrders() {
    if (!allowed('orders.view')) return '';
    const rows = store.orders.slice(0, 6).map((o) => `<li><a href="#/orders?open=${o.id}"><span class="dot ${STATUS[o.status][1]}"></span>
      <span><strong>${esc(o.customer)}</strong><small class="num">${o.id} · ${time(o.placed)}</small></span><b class="num">${money(o.total)}</b>${icon('chevron')}</a></li>`).join('');
    return `<section class="panel"><div class="panel-head"><h2>Latest orders</h2><a class="link" href="#/orders">All orders</a></div>
      <ul class="todo">${rows || '<li class="empty">No orders yet.</li>'}</ul></section>`;
  }

  function sellingBest() {
    if (!allowed('sales.view') && !allowed('books.view')) return '';
    const best = [...unitsByBook()].filter(([id]) => D.bookById(id)).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const rows = best.map(([id, units]) => { const b = D.bookById(id); return `<tr><td><span class="thumb-cell">${thumb(id)}<span><span class="cell-main">${esc(b.title)}</span><span class="cell-sub">${esc(b.author)}</span></span></span></td><td class="r num">${units}</td></tr>`; }).join('');
    return `<section class="panel"><div class="panel-head"><h2>Selling best</h2><p>30 days</p></div>
      ${rows ? `<table class="best"><tbody>${rows}</tbody></table>` : '<p class="empty">Nothing has sold yet.</p>'}</section>`;
  }

  function overview() {
    return `${head('Overview', D.TODAY.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}
      <div class="ov-stats">${figureCards().join('')}</div>
      ${allowed('orders.view') ? orderFlow() : ''}
      <div class="cols">
        <div class="stack">
          <section class="panel"><div class="panel-head"><h2>To do</h2></div>
            <ul class="todo">${taskList(waiting())}</ul></section>
          ${allowed('sales.view') ? salesChart() : ''}
        </div>
        <div class="stack">${approvals()}${latestOrders()}${sellingBest()}</div>
      </div>`;
  }

  /* ---- orders ---- */
  const shipsFrom = (o) => o.warehouses || [o.warehouse].filter(Boolean);
  /* A cancelled order stays under Cancelled once its money is sent back. */
  const isCancelled = (o) => o.status === 'cancelled' || Boolean(o.cancelled);
  const inTab = (o, tab) => tab === 'all' || (tab === 'returns' ? RETURNS.includes(o.status) || o.replacementDue : tab === 'cancelled' ? isCancelled(o) : o.status === tab);
  function filteredOrders() {
    const { tab, q, warehouse: wh } = ui.orders;
    const needle = q.trim().toLowerCase();
    return store.orders.filter((o) => inTab(o, tab)
      && (wh === 'all' || shipsFrom(o).includes(wh))
      && (!needle || `${o.id} ${o.customer} ${o.city} ${o.phone || ''} ${o.email || ''}`.toLowerCase().includes(needle)));
  }

  function ordersList() {
    const list = filteredOrders();
    const rows = list;
    const picked = ui.orders.picked;
    const allPicked = rows.length > 0 && rows.every((o) => picked.has(o.id));
    const ready = [...picked].filter((id) => store.orders.find((o) => o.id === id).status === 'paid').length;
    const bulk = picked.size ? `<div class="bulk"><span class="num">${picked.size} selected</span>
      ${allowed('orders.fulfil') ? `<button type="button" class="btn" data-action="bulk-pack" ${ready ? '' : 'disabled'}>Mark ${ready} packed</button>
      <button type="button" class="btn" data-action="bulk-slips">Print packing slips</button>` : ''}
      <button type="button" class="link" data-action="bulk-clear">Clear</button></div>` : '';
    if (!store.orders.length) return '<div class="table-wrap"><p class="empty">No orders yet. New ones appear here by themselves.</p></div>';
    if (!list.length) return `<div class="table-wrap"><p class="empty">No order matches these filters. <button type="button" class="link" data-action="reset-orders">Show all orders</button></p></div>`;
    return `${bulk}<div class="table-wrap"><table>
      <thead><tr><th class="check"><input type="checkbox" data-pick-all ${allPicked ? 'checked' : ''} aria-label="Select all orders on this page"></th>
        <th>Order</th><th>Customer</th><th class="hide-md">Items</th><th class="hide-md">Ships from</th><th class="hide-md">Payment</th><th class="hide-sm">Status</th><th class="r">Total</th></tr></thead>
      <tbody>${rows.map((o) => `<tr data-open="order:${o.id}" class="${picked.has(o.id) ? 'is-picked' : ''}">
        <td class="check"><input type="checkbox" data-pick="${o.id}" ${picked.has(o.id) ? 'checked' : ''} aria-label="Select ${o.id}"></td>
        <td><button type="button" class="row-btn num" data-action="open" data-target="order:${o.id}">${o.id}</button><span class="cell-sub num">${day(o.placed)}, ${time(o.placed)}</span></td>
        <td class="buyer"><span class="cell-main">${esc(o.customer)}</span><span class="cell-sub">${esc(o.city)}</span><span class="cell-sub status-sm">${statusTag(o.status)}</span></td>
        <td class="hide-md num">${o.lines.reduce((s, l) => s + l.qty, 0)}</td>
        <td class="hide-md">${shipsFrom(o).map((id) => (warehouse(id) || { city: id }).city).join(', ') || 'Download'}</td>
        <td class="hide-md">${o.payment === 'Cash on delivery' ? '<abbr title="Cash on delivery">COD</abbr>' : payName(o.payment)}</td>
        <td class="hide-sm">${statusTag(o.status)}</td>
        <td class="r num">${money(o.total)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function orders() {
    const items = [['all', 'All', store.orders.length], ...['paid', 'packed', 'shipped', 'delivered'].map((s) => [s, STATUS[s][0], countBy(s)]),
      ['returns', 'Returns', store.orders.filter((o) => RETURNS.includes(o.status) || o.replacementDue).length], ['cancelled', STATUS.cancelled[0], store.orders.filter(isCancelled).length]];
    return `${head('Orders', P.online ? 'The last 90 days, and older ones that still need something' : 'The last 30 days', '<button type="button" class="btn" data-action="export">Export CSV</button>')}
      ${tabs('orders', ui.orders.tab, items)}
      <div class="tools">${searchField('orders', ui.orders.q, P.online ? 'Search order, name, phone or city' : 'Search order, customer or city')}
        ${select('orders.warehouse', ui.orders.warehouse, 'Warehouse', [['all', 'All warehouses'], ...D.WAREHOUSES.map((w) => [w.id, w.city])])}</div>
      <div id="list">${ordersList()}</div>`;
  }

  /* ---- books ---- */
  const totalCopies = (b) => Object.values(b.stock).reduce((sum, copies) => sum + copies.reduce((a, n) => a + n, 0), 0);

  function booksList() {
    const { q, genre } = ui.books;
    const needle = q.trim().toLowerCase();
    const units = unitsByBook();
    const list = D.BOOKS.filter((b) => (genre === 'all' || b.genre === genre) && (!needle || `${b.title} ${b.author}`.toLowerCase().includes(needle)));
    if (!list.length) return '<div class="table-wrap"><p class="empty">No book matches that.</p></div>';
    return `<div class="table-wrap"><table><thead><tr><th>Book</th><th class="hide-md">Subject</th><th class="r hide-sm">Hardcover</th><th class="r">Paperback</th><th class="r hide-sm">E-book</th><th class="r hide-md">Sold, 30 days</th><th class="r">Copies</th><th class="hide-sm">State</th></tr></thead>
      <tbody>${list.map((b) => `<tr data-open="book:${b.id}">
        <td><span class="thumb-cell">${thumb(b.id)}<span><button type="button" class="row-btn" data-action="open" data-target="book:${b.id}">${esc(b.title)}</button><span class="cell-sub">${esc(b.author)}</span></span></span></td>
        <td class="hide-md">${esc(b.genre)}</td>
        <td class="r num hide-sm">${b.prices.hardcover ? money(b.prices.hardcover) : '–'}</td>
        <td class="r num">${b.prices.paperback ? money(b.prices.paperback) : '–'}</td>
        <td class="r num hide-sm">${b.prices.ebook ? money(b.prices.ebook) : '–'}</td>
        <td class="r num hide-md">${units.get(b.id) || 0}</td>
        <td class="r num">${totalCopies(b).toLocaleString('en-IN')}</td>
        <td class="hide-sm">${stateTag(b)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function books() {
    const genres = [['all', 'All subjects'], ...[...new Set(D.BOOKS.map((b) => b.genre))].map((g) => [g, g])];
    return `${head('Books', `${D.BOOKS.length} titles in the catalogue`, `${allowed('books.edit') ? '<button type="button" class="btn" data-action="open" data-target="import:">Import CSV</button>' : ''}<button type="button" class="btn" data-action="books-export">Export CSV</button><button type="button" class="btn btn-primary" data-action="open" data-target="new-book:">${icon('plus')}Add book</button>`)}
      <div class="tools">${searchField('books', ui.books.q, 'Search title or author')}${select('books.genre', ui.books.genre, 'Subject', genres)}</div>
      <div id="list">${booksList()}</div>`;
  }

  /* ---- inventory ---- */
  const stockCell = (n) => `<span class="stock num ${n === 0 ? 'is-out' : n < A.LOW_STOCK ? 'is-low' : ''}">${n}</span>`;

  function stockList() {
    const { format, q, lowOnly } = ui.stock;
    const needle = q.trim().toLowerCase();
    const list = D.BOOKS.filter((b) => b.stock[format]
      && (!needle || b.title.toLowerCase().includes(needle))
      && (!lowOnly || (!D.outsideSale(b, format) && b.stock[format].some((n) => n < A.LOW_STOCK))));
    if (!list.length) return '<div class="table-wrap"><p class="empty">Nothing is low for this format.</p></div>';
    return `<div class="table-wrap"><table class="stock-table"><thead><tr><th>Book</th>${D.WAREHOUSES.map((w) => `<th class="r"><span class="city-full">${w.city.replace(' NCR', '')}</span><abbr class="city-short" title="${w.city}">${w.id.toUpperCase()}</abbr></th>`).join('')}<th class="r hide-sm">Total</th><th class="hide-sm"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${list.map((b) => `<tr><td><span class="thumb-cell">${thumb(b.id)}<span><span class="cell-main">${esc(b.title)}</span>${D.outsideSale(b, format) ? `<span class="cell-sub">Sold on ${esc(D.outsideSale(b, format).label)}</span>` : ''}</span></span></td>
        ${b.stock[format].map((n) => `<td class="r">${D.outsideSale(b, format) ? `<span class="num">${n}</span>` : stockCell(n)}</td>`).join('')}
        <td class="r num hide-sm">${b.stock[format].reduce((s, n) => s + n, 0)}</td>
        <td class="r hide-sm">${allowed('inventory.move') ? `<button type="button" class="link" data-action="open" data-target="move:${b.id}">Move</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function inventory() {
    return `${head('Inventory', `Copies in each warehouse. Amber is under ${A.LOW_STOCK}, red is none.`)}
      ${tabs('stock', ui.stock.format, [['paperback', 'Paperback'], ['hardcover', 'Hardcover']])}
      <div class="tools">${searchField('stock', ui.stock.q, 'Search title')}
        <label class="btn"><input type="checkbox" data-low ${ui.stock.lowOnly ? 'checked' : ''}> Low stock only</label></div>
      <div id="list">${stockList()}</div>`;
  }

  /* ---- authors, reviews, offers ---- */
  function authors() {
    const units = unitsByBook();
    return `${head('Authors', `${D.AUTHORS.length} in the catalogue. An author shows on the store once they have a live book.`, `<button type="button" class="btn btn-primary" data-action="open" data-target="new-author:">${icon('plus')}Add author</button>`)}
      <div class="table-wrap"><table><thead><tr><th>Author</th><th class="hide-md">Writes</th><th class="hide-md">From</th><th class="r">Books</th><th class="r hide-sm">Sold, 30 days</th><th>State</th></tr></thead>
      <tbody>${D.AUTHORS.map((a) => { const list = D.booksBy(a); return `<tr data-open="author:${a.id}">
        <td><span class="thumb-cell">${face(a)}<button type="button" class="row-btn" data-action="open" data-target="author:${a.id}">${esc(a.name)}</button></span></td>
        <td class="hide-md">${esc(a.writes)}</td><td class="hide-md">${esc(a.from)}</td>
        <td class="r num">${list.length}</td><td class="r num hide-sm">${list.reduce((n, b) => n + (units.get(b.id) || 0), 0)}</td><td>${stateTag(a)}</td></tr>`; }).join('')}</tbody></table></div>`;
  }

  function reviews() {
    const tab = ui.reviews.tab;
    const list = store.reviews.filter((r) => r.state === tab);
    const count = (state) => store.reviews.filter((r) => r.state === state).length;
    return `${head('Reviews', 'Reviews from the store are live the moment they are written. Hide one to take it off the store.')}
      ${tabs('reviews', tab, [['pending', 'Waiting', count('pending')], ['approved', 'Approved', count('approved')], ['hidden', 'Hidden', count('hidden')]])}
      <div class="table-wrap"><table><tbody>${list.map((r) => { const b = D.bookById(r.bookId); return `<tr>
        <td><span class="thumb-cell">${thumb(b.id)}<span><span class="cell-main">${esc(b.title)}</span><span class="cell-sub">${esc(r.reviewer)} · ${r.hoursAgo} h ago</span></span></span></td>
        <td class="hide-sm"><span class="stars" role="img" aria-label="${r.rating} out of 5">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span></td>
        <td class="hide-sm">${esc(r.text)}</td>
        <td class="r"><div class="actions" style="justify-content:flex-end;flex-wrap:nowrap">
          ${r.state === 'approved' ? '' : `<button type="button" class="btn" data-action="review" data-id="${r.id}" data-state="approved">Approve</button>`}
          ${r.state === 'hidden' ? '' : `<button type="button" class="btn" data-action="review" data-id="${r.id}" data-state="hidden">Hide</button>`}</div></td></tr>`; }).join('') || '<tr><td class="empty">Nothing here.</td></tr>'}</tbody></table></div>`;
  }

  /* Uses at the store are counted from its real orders, on top of the sample figure. */
  const usedCount = (o) => (o.sample ? o.used : (o.code === D.OFFER.code ? o.used : 0) + store.orders.filter((x) => x.source === 'store' && x.coupon === o.code).length);

  function offers() {
    return `${head('Offers', P.online ? 'Codes you make here work at the store straight away.' : 'Codes you make here work at the store straight away. Sample codes are marked and are not connected.', `<button type="button" class="btn btn-primary" data-action="open" data-target="new-offer:">${icon('plus')}New code</button>`)}
      <div class="table-wrap"><table><thead><tr><th>Code</th><th>What it gives</th><th class="r hide-sm">Used</th><th class="hide-sm">Ends</th><th>State</th><th class="hide-sm">On website</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>${store.offers.map((o) => `<tr><td class="cell-main">${esc(o.code)}${o.sample ? ' <span class="cell-sub">Sample</span>' : ''}</td><td>${esc(o.detail)}</td><td class="r num hide-sm">${usedCount(o)}</td><td class="hide-sm">${esc(o.ends)}</td>
        <td><span class="status"><span class="dot ${o.active ? 'is-green' : ''}"></span>${o.active ? 'Live' : 'Off'}</span></td>
        <td class="hide-sm">${o.sample ? '–' : o.active && o.code === D.OFFER.code ? '<span class="status"><span class="dot is-blue"></span>Shown</span>' : o.active ? `<button type="button" class="link" data-action="offer-show" data-code="${esc(o.code)}">Show</button>` : '–'}</td>
        <td class="r"><button type="button" class="link" data-action="offer-toggle" data-code="${esc(o.code)}">${o.active ? 'Turn off' : 'Turn on'}</button></td></tr>`).join('')}</tbody></table></div>
      <p class="hint">The website shows one offer at a time: in the top strip, the welcome pop-up and the cart. ${P.online ? 'Show another one before turning it off.' : `If it ends or is turned off, the website goes back to ${esc(D.DEFAULT_OFFER.code)}.`}</p>`;
  }

  /* ---- payments ---- */
  const MONEY_STATE = { to_collect: ['Not yet delivered', ''], with_courier: ['With courier', 'is-amber'], overdue: ['Overdue', 'is-red'], received: ['In bank', 'is-green'], due: ['Due from gateway', 'is-amber'], refunded: ['Refunded', ''], refund_due: ['Refund due', 'is-red'] };
  const moneyTag = (state) => `<span class="status"><span class="dot ${MONEY_STATE[state][1]}"></span>${MONEY_STATE[state][0]}</span>`;
  const paymentRows = () => store.orders.map((o) => ({ o, ...A.payment(o, D.TODAY) })).filter((r) => r.state !== 'none');
  const outstanding = (courier) => store.orders.filter((o) => o.shipment && o.shipment.courier === courier && ['with_courier', 'overdue'].includes(A.payment(o, D.TODAY).state));
  const total = (rows, key = 'amount') => rows.reduce((sum, r) => sum + r[key], 0);
  const orderCell = (o) => `<button type="button" class="row-btn num" data-action="open" data-target="order:${o.id}">${o.id}</button><span class="cell-sub">${esc(o.customer)}</span>`;

  function paymentsList() {
    const all = paymentRows();
    const tab = ui.payments.tab;
    let rows;
    if (tab === 'cod') rows = all.filter((r) => r.o.payment === 'Cash on delivery' && ['overdue', 'with_courier', 'received'].includes(r.state)).sort((a, b) => ['overdue', 'with_courier', 'received'].indexOf(a.state) - ['overdue', 'with_courier', 'received'].indexOf(b.state));
    else if (tab === 'online') rows = all.filter((r) => r.o.payment !== 'Cash on delivery' && ['due', 'received'].includes(r.state));
    else rows = store.orders.filter((o) => o.status === 'refunded' || A.amountToRefund(o)).map((o) => (o.status === 'refunded'
      ? { o, state: 'refunded', amount: o.refunded ?? A.refundDue(o) } : { o, state: 'refund_due', amount: A.amountToRefund(o) }))
      .sort((a, b) => (a.state === 'refunded') - (b.state === 'refunded'));
    if (!rows.length) return '<div class="table-wrap"><p class="empty">Nothing here yet.</p></div>';
    const extra = tab === 'cod' ? '<th class="hide-sm">Courier</th><th class="hide-md">Bank reference</th>' : tab === 'online' ? '<th class="hide-sm">Method</th><th class="r hide-md">Gateway fee</th>' : '<th class="hide-sm">Method</th><th></th>';
    const cells = (r) => (tab === 'cod' ? `<td class="hide-sm">${r.o.shipment ? courierName(r.o.shipment.courier) : '–'}</td><td class="hide-md num">${r.o.remittance ? esc(r.o.remittance.reference) : '–'}</td>`
      : tab === 'online' ? `<td class="hide-sm">${payName(r.o.payment)}</td><td class="r hide-md num">${r.fee ? money(r.fee) : '–'}</td>` : `<td class="hide-sm">${payName(r.o.payment)}</td><td></td>`);
    return `<div class="table-wrap"><table><thead><tr><th>Order</th><th class="hide-md">Placed</th>${extra}<th class="hide-sm">State</th><th class="r">Amount</th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-open="order:${r.o.id}"><td>${orderCell(r.o)}<span class="cell-sub status-sm">${moneyTag(r.state)}</span></td><td class="hide-md num">${day(r.o.placed)}</td>${cells(r)}<td class="hide-sm">${moneyTag(r.state)}</td><td class="r num">${money(r.amount)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function payments() {
    const all = paymentRows();
    const by = (state) => all.filter((r) => r.state === state);
    const cell = (label, rows, key, note) => `<div class="strip-cell"><dt>${label}</dt><dd class="num">${money(total(rows, key))}</dd><small class="num">${note}</small></div>`;
    const couriers = [...new Set([...A.COURIERS, ...store.orders.flatMap((o) => (o.shipment ? [o.shipment.courier] : []))])].map((c) => { const list = outstanding(c); return { c, list, late: list.filter((o) => A.payment(o, D.TODAY).state === 'overdue') }; }).filter((x) => x.list.length);
    const sum = (list) => list.reduce((n, o) => n + o.total, 0);
    return `${head('Payments', 'What has reached the bank, and what has not. Fees and timings are assumed terms.')}
      <dl class="strip">${cell('Received', by('received'), 'net', 'Last 30 days, after fees')}${cell('Due from gateway', by('due'), 'net', 'Online payments not yet settled')}
        ${cell('Cash with couriers', by('with_courier'), 'amount', plural(by('with_courier').length, 'order'))}${cell('Cash overdue', by('overdue'), 'amount', plural(by('overdue').length, 'order'))}</dl>
      <section class="panel" style="margin:16px 0"><div class="panel-head"><h2>Cash owed by courier</h2></div>
        <table><thead><tr><th>Courier</th><th class="r hide-sm">Orders</th><th class="r">Owed</th><th class="r">Overdue</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${couriers.map(({ c, list, late }) => `<tr><td class="cell-main">${courierName(c)}</td><td class="r num hide-sm">${list.length}</td><td class="r num">${money(sum(list))}</td><td class="r num">${late.length ? `<span class="stock is-out">${money(sum(late))}</span>` : '–'}</td>
          <td class="r">${allowed('payments.record') ? `<button type="button" class="link" data-action="open" data-target="remit:${esc(c)}">Record payment</button>` : ''}</td></tr>`).join('') || '<tr><td class="empty" colspan="5">Every courier has paid up.</td></tr>'}</tbody></table></section>
      ${tabs('payments', ui.payments.tab, [['cod', 'Cash on delivery'], ['online', 'Online'], ['refunds', 'Refunds']])}
      <div id="list">${paymentsList()}</div>`;
  }

  /* ---- staff ---- */
  function staffPage() {
    return `${head('Staff', 'Each person sees only what their role needs.', `<button type="button" class="btn" data-action="open" data-target="new-role:">New role</button><button type="button" class="btn btn-primary" data-action="open" data-target="invite:">${icon('plus')}Invite</button>`)}
      <div class="table-wrap"><table class="staff-table"><thead><tr><th>Person</th><th>Role</th><th class="hide-sm">Access</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${store.staff.map((p) => `<tr><td><span class="cell-main">${esc(p.name)}${p.id === me.id ? ' (you)' : ''}</span><span class="cell-sub">${esc(p.email)}</span></td>
          <td><select class="select" data-role="${p.id}" aria-label="Role for ${esc(p.name)}">${Object.entries(A.ROLES).map(([key, r]) => `<option value="${key}" ${key === p.role ? 'selected' : ''}>${r.label}</option>`).join('')}</select></td>
          <td class="hide-sm"><span class="status"><span class="dot ${p.active ? 'is-green' : ''}"></span>${p.active ? 'Active' : 'Switched off'}</span><span class="cell-sub">Two-step ${p.twoStep ? 'on' : 'off'}</span></td>
          <td class="r"><button type="button" class="link" data-action="staff-twostep" data-id="${p.id}">${p.twoStep ? 'Two-step off' : 'Two-step on'}</button> <button type="button" class="link" data-action="staff-toggle" data-id="${p.id}">${p.active ? 'Switch off' : 'Switch on'}</button></td></tr>`).join('')}</tbody></table></div>
      <section class="panel" style="margin-top:16px"><div class="panel-head"><h2>What each role can do</h2></div>
        <table><tbody>${Object.entries(A.ROLES).map(([key, r]) => `<tr><td class="cell-main">${esc(r.label)}</td><td>${esc(r.does)}</td><td class="r">${r.custom ? `<button type="button" class="link" data-action="role-delete" data-key="${esc(key)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></section>`;
  }

  /* ---- sign in ---- */
  const gate = $('#signin');
  let pending = null;

  function showGate(step = 'email') {
    if (server) { window.location.replace('/staff/sign-in'); return; }
    const fields = step === 'email'
      ? `<form class="form" data-form="signin-email" novalidate><label>Work email<span class="field"><input type="email" name="email" autocomplete="username" required></span></label>
          <p class="error" role="alert"></p><button type="submit" class="btn btn-primary">Send code</button></form>
        <div class="signin-demo"><p>Or look around as one of the sample staff:</p>${store.staff.filter((p) => p.active).map((p) => `<button type="button" class="demo-account" data-action="signin-demo" data-id="${p.id}"><span class="who-mark">${initials(p.name)}</span><span><strong>${esc(p.name)}</strong><small>${A.ROLES[p.role].label}</small></span></button>`).join('')}</div>`
      : step === 'second'
        ? `<form class="form" data-form="signin-second" novalidate><p>Two-step sign-in is on for <strong>${esc(pending.email)}</strong>. Enter the code from your authenticator app. In this preview it is <strong class="num">${SECOND_CODE}</strong>.</p>
          <label>Authenticator code<span class="field"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></span></label>
          <p class="error" role="alert"></p><button type="submit" class="btn btn-primary">Sign in</button><button type="button" class="link" data-action="signin-back">Start again</button></form>`
      : `<form class="form" data-form="signin-code" novalidate><p>Enter the code sent to <strong>${esc(pending.email)}</strong>. In this preview it is <strong class="num">${DEMO_CODE}</strong>.</p>
          <label>6-digit code<span class="field"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></span></label>
          <p class="error" role="alert"></p><button type="submit" class="btn btn-primary">Sign in</button><button type="button" class="link" data-action="signin-back">Use another email</button></form>`;
    gate.innerHTML = `<div class="signin-card"><img src="../assets/logo-feather.webp" alt="" width="40" height="40"><h1>Sign in to Inked Feather</h1>${fields}</div>`;
    gate.hidden = false;
    $('.app').hidden = true;
    document.title = 'Sign in · Inked Feather admin';
    const first = $('input', gate);
    if (first) first.focus();
  }

  function signIn(person) {
    me = person;
    recordActivity('Signed in', 'Sign in');
    pending = null;
    remembered.set(person.id);
    gate.hidden = true;
    gate.innerHTML = '';
    $('.app').hidden = false;
    if (location.hash && location.hash !== `#/${landing()}`) location.hash = `#/${landing()}`;
    else navigate();
  }

  function signOut() {
    if (server) { leave(); return; }
    recordActivity('Signed out', 'Account menu');
    me = null;
    remembered.clear();
    /* Ends the analytics session on the server too. Without a server there is none to end. */
    fetch('/api/session', { method: 'DELETE' }).catch(() => {});
    [drawer, doc, palette].forEach((d) => { if (d.open) d.close(); });
    $('#main').innerHTML = '';
    $('#sub').innerHTML = '';
    $('#print-root').innerHTML = '';
    showGate();
  }

  /* ---- side panel ---- */
  const drawer = $('#drawer');
  function showDrawer(title, body, foot = '', wide = false) {
    drawer.classList.toggle('drawer-wide', wide);
    drawer.innerHTML = `<div class="drawer-head"><h2 id="drawer-title">${title}</h2><button type="button" class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
      <div class="drawer-body">${body}</div>${foot ? `<div class="drawer-foot">${foot}</div>` : ''}`;
    if (!drawer.open) drawer.showModal();
  }

  const emptyBook = () => ({ id: '', title: '', author: D.AUTHORS[0].name, genre: 'Fiction', pages: '', year: D.TODAY.getFullYear(), blurb: '', prices: {}, stock: {}, isbn: '', hsn: '4901', sample: '', status: 'draft' });
  const textField = (label, name, value, extra = '') => `<label>${label}<span class="field"><input name="${name}" value="${esc(value)}" autocomplete="off" ${extra}></span></label>`;
  const choice = (label, name, value, options) => `<label>${label}<select class="select" name="${name}">${options.map((o) => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;

  const kb = (bytes) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
  const ebookNote = (id) => { const f = id && P.ebookFile(id); return f ? `${esc(f.name)} · ${kb(f.size)}` : P.online ? 'No file yet. The e-book is not on sale until you add one.' : 'No file yet. Customers get a sample text file.'; };
  const pendingEbooks = new WeakMap();

  function readEbook(input) {
    const file = input.files[0];
    const form = input.form;
    const errors = P.ebookErrors(file, SERVER_EBOOK_MAX);
    if (errors.length) { $('.error', form).textContent = errors.join('. '); input.value = ''; return; }
    const mime = /\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/epub+zip';
    /* The file is sent to the server when the book is saved. */
    pendingEbooks.set(form, { file, name: file.name, mime, size: file.size });
    $('.error', form).textContent = '';
    if (mime === 'application/epub+zip' && !form.elements.sample.value.trim()) fillFreePages(form, file, { quiet: true });
    $('#ebook-name', form).textContent = `${file.name} · ${kb(file.size)}, saved with the book`;
  }

  /* Fills the free pages box from the opening of an EPUB or a text file. Returns true when it did. */
  async function fillFreePages(form, file, { quiet = false } = {}) {
    const note = $('#sample-note', form);
    try {
      const isEpub = /\.epub$/i.test(file.name);
      const found = isEpub ? await window.IFEpub.freePages(await file.arrayBuffer()) : window.IFEpub.textPages(await file.text());
      if (!found.paragraphs.length) throw new RangeError('That file has no readable text');
      form.elements.sample.value = found.paragraphs.join('\n');
      const count = found.paragraphs.reduce((n, p) => n + p.split(' ').length, 0);
      note.textContent = `Took ${found.paragraphs.length} paragraphs, about ${count.toLocaleString('en-IN')} words, from ${file.name}`;
      return true;
    } catch (error) {
      if (!quiet) $('.error', form).textContent = error instanceof RangeError ? error.message : 'That file could not be read';
      return false;
    }
  }

  const SERVER_EBOOK_MAX = 50 * 1024 * 1024;
  const BROWSER_EBOOK_MAX = 2 * 1024 * 1024;

  /* Sends one file to the server. Returns what the server says, or throws: a RangeError for something the publisher can fix,
     and the browser's own TypeError when the server cannot be reached at all. */
  async function upload(kind, id, body, form) {
    if (P.online) return P.send('POST', `files/${kind}`, { file: body });
    const send = () => fetch(`/api/files/${kind}/${id}`, { method: 'PUT', body });
    let response = await send();
    if (response.status === 401) {
      const row = $('#server-row', form);
      const given = $('#server-pass', form).value;
      row.hidden = false;
      if (!given) throw new RangeError('Enter the server password below, then save again');
      const signed = await fetch('/api/session', { method: 'POST', body: JSON.stringify({ password: given }) });
      if (!signed.ok) throw new RangeError(signed.status === 429 ? 'Too many tries. Wait 15 minutes' : 'That server password is not right');
      response = await send();
    }
    if (!response.ok) throw new RangeError(({ 415: 'That file is not an accepted type', 413: 'That file is too large' })[response.status] || 'The server could not keep that file');
    return response.json();
  }

  const readAsDataUrl = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });

  /* Files chosen in the form are kept on the server. Without a server, a small one stays in the browser. */
  async function attachFiles(form, record) {
    const blobOf = async (dataUrl) => (await fetch(dataUrl)).blob();
    if (form.dataset.cover) {
      try { record.cover = (await upload('cover', record.id, await blobOf(form.dataset.cover), form)).url; } catch (error) { if (error instanceof RangeError) throw error; }
    }
    if (record.stage && String(record.stage.image).startsWith('data:')) {
      try { record.stage.image = (await upload('backdrop', record.id, await blobOf(record.stage.image), form)).url; } catch (error) { if (error instanceof RangeError) throw error; }
    }
    const pending = pendingEbooks.get(form);
    if (!pending) return;
    if (P.online) {
      record.ebook = await upload('ebook', record.id, pending.file, form);
      pendingEbooks.delete(form);
      return;
    }
    try {
      const saved = await upload('ebook', record.id, pending.file, form);
      P.saveEbook(record.id, { name: pending.name, mime: pending.mime, size: pending.size, url: saved.url });
    } catch (error) {
      if (error instanceof RangeError) throw error;
      if (pending.size > BROWSER_EBOOK_MAX) throw new RangeError('The server is not running, and this file is over 2 MB, too big to keep in the browser');
      const data = await readAsDataUrl(pending.file);
      P.saveEbook(record.id, { name: pending.name, mime: pending.mime, size: pending.size, data: `data:${pending.mime};base64,${data.split(',')[1]}` });
    }
    pendingEbooks.delete(form);
  }

  /* ---- the picture on the store: framing, backdrop and where the book sits ---- */
  const SWATCHES = ['#162b52', '#0f3d3a', '#4a1f2e', '#3b2a1c', '#23232b', '#e9dfc9'];
  const ART_DEFAULTS = { zoom: 100, panx: 0, pany: 0, color: '', image: '', scale: 100, x: 0, y: 0 };
  const arts = new WeakMap();
  const slider = (label, key, min, max, value, unit) => `<label class="slider"><span>${label}</span><input type="range" min="${min}" max="${max}" value="${value}" data-art="${key}" data-unit="${unit}"><output>${value}${unit}</output></label>`;

  function artSection() {
    return `<div class="section form art"><h3>Picture on the store</h3>
      <p class="hint" id="cover-note" hidden></p>
      <div class="art-wrap">
        <div class="art-preview" id="art-preview" aria-label="How the book page will look"><span class="art-book"><img alt=""></span></div>
        <div class="art-controls">
          <fieldset><legend>Frame the cover</legend>${slider('Zoom', 'zoom', 50, 250, 100, '%')}${slider('Left or right', 'panx', -100, 100, 0, '')}${slider('Up or down', 'pany', -100, 100, 0, '')}</fieldset>
          <fieldset><legend>Backdrop</legend>
            <div class="swatches" role="group" aria-label="Backdrop colour"><button type="button" class="swatch is-auto" data-action="art-colour" data-value="" aria-label="Automatic, from the cover" title="Automatic, from the cover">A</button>${SWATCHES.map((c) => `<button type="button" class="swatch" data-action="art-colour" data-value="${c}" style="--c:${c}" aria-label="Colour ${c}"></button>`).join('')}
              <label class="swatch is-custom" title="Pick any colour"><input type="color" data-art="color" aria-label="Custom backdrop colour" value="#162b52"></label></div>
            <div class="ebook-pick"><label class="btn">Backdrop picture<input type="file" name="stagepic" accept="image/png,image/jpeg,image/webp" class="sr-only"></label>
              <button type="button" class="btn" data-action="art-clear-picture">Remove picture</button></div>
          </fieldset>
          <fieldset><legend>Place the book</legend>${slider('Size', 'scale', 60, 140, 100, '%')}${slider('Left or right', 'x', -60, 60, 0, '')}${slider('Up or down', 'y', -60, 60, 0, '')}</fieldset>
          <button type="button" class="btn" data-action="art-reset">Reset picture settings</button>
        </div>
      </div></div>`;
  }

  const loadImage = (src) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src; });

  /* The colour the backdrop has when it is left on automatic. */
  function autoStage(form) {
    const state = arts.get(form);
    if (state.avg) return P.styleFromColour(state.avg).stage;
    const id = form.dataset.id;
    /* Only the first books have a hand-made style. The rest take theirs from the spine colour, as in the store. */
    const drawn = id && window.IFCovers?.style(id);
    if (drawn) return drawn.stage;
    const spine = id && D.bookById(id)?.spine;
    return (spine ? P.styleFromColour(P.hexToRgb(spine)) : P.NEW_BOOK_STYLE).stage;
  }

  function drawArt(form) {
    const state = arts.get(form);
    if (!state) return;
    const box = $('#art-preview', form);
    const picture = state.image ? `linear-gradient(rgb(0 0 0 / 22%), rgb(0 0 0 / 22%)), url('${state.image}') center / cover, ` : '';
    box.style.background = `${picture}${state.color || autoStage(form)}`;
    const book = $('.art-book', box);
    book.style.translate = `${state.x}% ${state.y}%`;
    book.style.scale = String(state.scale / 100);
    const src = form.dataset.cover || (form.dataset.id ? coverSrc(form.dataset.id) : '');
    const img = $('img', book);
    if (src) img.src = src; else img.removeAttribute('src');
    form.querySelectorAll('[data-art]').forEach((input) => {
      if (state[input.dataset.art] !== undefined && input.type === 'range') {
        input.value = state[input.dataset.art];
        input.nextElementSibling.textContent = `${input.value}${input.dataset.unit}`;
      }
    });
    form.querySelectorAll('.swatch[data-action="art-colour"]').forEach((s) => s.setAttribute('aria-pressed', String((s.dataset.value || '') === state.color)));
    if (state.color) $('input[type=color]', form).value = state.color;
  }

  /* Cuts the cover to the store's shape at the chosen framing, and notes its average colour for the spine. */
  function frameCover(form) {
    const state = arts.get(form);
    if (!state.source) return;
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 1200;
    const context = canvas.getContext('2d');
    /* Zoomed out, the bars around the picture take its own average colour. */
    const one = document.createElement('canvas');
    one.width = 1;
    one.height = 1;
    const dot = one.getContext('2d');
    dot.drawImage(state.source, 0, 0, 1, 1);
    const [red, green, blue] = dot.getImageData(0, 0, 1, 1).data;
    context.fillStyle = `rgb(${red} ${green} ${blue})`;
    context.fillRect(0, 0, 800, 1200);
    const r = P.frameRect(state.source.naturalWidth, state.source.naturalHeight, 800, 1200, state.zoom, state.panx, state.pany);
    context.drawImage(state.source, r.x, r.y, r.w, r.h);
    form.dataset.cover = canvas.toDataURL('image/jpeg', 0.85);
    const tiny = document.createElement('canvas');
    tiny.width = 8;
    tiny.height = 12;
    const small = tiny.getContext('2d');
    small.drawImage(canvas, 0, 0, 8, 12);
    const px = small.getImageData(0, 0, 8, 12).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; }
    state.avg = sum.map((n) => n / (px.length / 4));
    /* The spine takes the cover's strongest colour, looked for above the title band. */
    const upper = document.createElement('canvas');
    upper.width = 24;
    upper.height = 25;
    const sample = upper.getContext('2d');
    sample.drawImage(canvas, 0, 0, 800, 840, 0, 0, 24, 25);
    form.dataset.spine = P.styleFromColour(P.clothColour(P.dominantColour(sample.getImageData(0, 0, 24, 25).data)) || state.avg).spine;
    const shown = $('.cover-pick img, .cover-pick .cover-none', form);
    if (shown) shown.outerHTML = `<img src="${form.dataset.cover}" alt="New cover">`;
    drawArt(form);
  }

  function initArt(form, book) {
    const stage = P.cleanStage(book.stage) || {};
    arts.set(form, { ...ART_DEFAULTS, color: stage.color || '', image: stage.image || '', scale: stage.scale || 100, x: stage.x || 0, y: stage.y || 0, source: null, avg: null });
    drawArt(form);
  }

  /* The picture being framed: the one just chosen, or else the cover the book has now. */
  async function artSource(form) {
    const state = arts.get(form);
    if (!state.source) {
      const src = form.dataset.cover || (form.dataset.id ? coverSrc(form.dataset.id) : '');
      if (!src) return false;
      try { state.source = await loadImage(src); } catch { return false; }
    }
    return true;
  }

  /* For each edition: sold in this shop's checkout, or a link to another website. */
  function sellingSection(b) {
    const group = (key, title) => {
      const saved = (b.sales && b.sales[key]) || null;
      return `<fieldset class="sale"><legend>${title}</legend>
        <div class="actions"><label class="check-line"><input type="radio" name="sale-${key}" value="here" ${saved ? '' : 'checked'}> Sell here, with our checkout</label>
          <label class="check-line"><input type="radio" name="sale-${key}" value="link" ${saved ? 'checked' : ''}> Link to another website</label></div>
        <div class="sale-link"><label>Shop<select class="select" name="shop-${key}">${[['', 'Recognise from the web address'], ['amazon', 'Amazon (their colours and logo)'], ['flipkart', 'Flipkart (their colours and logo)'], ['other', 'Another shop (our colours)']]
          .map(([value, name]) => `<option value="${value}" ${value === ((saved && saved.shop) || '') ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
          ${textField('Web address', `url-${key}`, saved ? saved.url : '', 'type="url" inputmode="url" placeholder="https://www.amazon.in/dp/…" maxlength="500"')}
          ${textField('Shop name on the button', `label-${key}`, saved ? saved.label : '', 'placeholder="Filled in from the address" maxlength="30"')}</div></fieldset>`;
    };
    return `<div class="section form"><h3>Where it is sold</h3>${group('print', 'Hardcover and paperback')}${group('ebook', 'E-book')}
      <p class="hint">A linked edition shows a “Buy on …” button that opens the other website. It cannot be added to the cart, and needs no stock or e-book file here.</p></div>`;
  }

  function editor(existing) {
    const b = existing || emptyBook();
    const src = existing ? coverSrc(b.id) : '';
    const genres = [...new Set(D.BOOKS.map((x) => x.genre))];
    const stock = Object.entries(b.stock);
    showDrawer(existing ? esc(b.title) : 'Add book', `<form id="book-form" data-form="book" data-id="${b.id}" novalidate>
        <p class="error editor-error" role="alert"></p>
        <div class="section editor-top">
          <div class="cover-pick">${src ? `<img src="${esc(src)}" alt="Current cover">` : '<span class="cover-none">No cover</span>'}
            <label class="btn">Upload cover<input type="file" name="cover" accept="image/png,image/jpeg,image/webp" class="sr-only"></label></div>
          <div class="form">${textField('Title', 'title', b.title, 'maxlength="120"')}
            <div class="form-row">${choice('Author', 'author', b.author, D.AUTHORS.map((a) => a.name))}${choice('Subject', 'genre', b.genre, genres)}</div>
            <div class="form-row">${textField('Pages', 'pages', b.pages, 'inputmode="numeric"')}${textField('Year', 'year', b.year, 'inputmode="numeric"')}</div></div>
        </div>
        ${artSection()}
        <div class="section form"><label>Description<textarea name="blurb" rows="4" maxlength="1200">${esc(b.blurb)}</textarea></label></div>
        <div class="section form"><h3>Price in rupees</h3><div class="form-row three">${Object.keys(D.FORMATS).map((f) => textField(D.FORMATS[f].label, f, b.prices[f] || '', 'inputmode="numeric" placeholder="Not sold"')).join('')}</div>
          ${P.online ? `<div class="form-row three">${['hardcover', 'paperback'].map((f) => textField(`${D.FORMATS[f].label} printed price (MRP)`, `mrp-${f}`, (b.mrps && b.mrps[f]) || '', 'inputmode="numeric" placeholder="Same as price"')).join('')}</div>
            <p class="hint">Fill in the MRP when you sell below the price printed on the book. The store shows the saving.</p>` : ''}
          ${existing ? '' : `<label class="opening">Copies in each warehouse, for hardcover and paperback<span class="field"><input name="opening" inputmode="numeric" placeholder="0" autocomplete="off"></span></label>
            <p class="hint">How many printed copies are already in each of the ${D.WAREHOUSES.length} warehouses. You can add more later with a print run.</p>`}
          ${stock.length && existing ? `<dl class="kv">${stock.map(([f, copies]) => `<dt>${D.FORMATS[f].label} stock</dt><dd class="num">${D.WAREHOUSES.map((w, i) => `${w.city.replace(' NCR', '')} ${copies[i]}`).join(' · ')}</dd>`).join('')}</dl>` : ''}</div>
        ${sellingSection(b)}
        <div class="section form"><h3>E-book file</h3>
          <div class="ebook-pick"><span class="ebook-name" id="ebook-name">${ebookNote(b.id)}</span>
            <label class="btn">Choose EPUB or PDF<input type="file" name="ebookfile" accept=".epub,.pdf,application/epub+zip,application/pdf" class="sr-only"></label>
            ${existing && P.ebookFile(b.id) ? `<button type="button" class="btn" data-action="ebook-remove" data-id="${b.id}">Remove file</button>` : ''}</div>
          <p class="hint">Customers who buy the e-book download this file from their library. Up to 50 MB.</p></div>
        <div class="section form"><h3>Identifiers</h3><div class="form-row">${textField('ISBN-13', 'isbn', b.isbn || '', 'placeholder="978…" maxlength="17"')}${textField('HSN code', 'hsn', b.hsn || A.hsnFor(b.genre), 'inputmode="numeric" maxlength="8"')}</div></div>
        <div class="section form"><label>Free pages<textarea name="sample" rows="6" placeholder="Paste the opening pages readers may see before buying">${esc(b.sample || '')}</textarea></label>
          <div class="ebook-pick"><label class="btn">Take from a file<input type="file" name="samplefile" accept=".epub,.txt,.md,text/plain,application/epub+zip" class="sr-only"></label>
            <span class="ebook-name" id="sample-note">The first pages of an EPUB or a text file, about 1,000 words.</span></div>
          <p class="hint">Readers can read about ten pages free. You can edit the text after it is filled in.</p></div>
        <div class="section form" id="server-row" hidden><label>Server password<span class="field"><input type="password" id="server-pass" autocomplete="current-password"></span></label>
          <p class="hint">Pictures and e-book files are kept on the server, which asks for its password once. It is in the file server/.env.</p></div>
        <div class="section form"><h3>Visibility</h3><div class="actions">
          <label class="check-line"><input type="radio" name="status" value="draft" ${b.status === 'draft' ? 'checked' : ''}> Draft, hidden from the store</label>
          <label class="check-line"><input type="radio" name="status" value="live" ${b.status === 'draft' ? '' : 'checked'}> Live</label></div></div>
      </form>`, `<span class="foot-start"><button type="button" class="btn" data-action="book-preview" form="book-form">${icon('eye')}Preview on store</button></span><button type="button" class="btn" data-action="close">Discard</button><button type="submit" class="btn btn-primary" form="book-form">Save book</button>`, true);
    initArt($('#book-form'), b);
  }

  function authorEditor(existing) {
    const a = existing || { id: '', name: '', from: '', writes: '', quote: '', bio: [], status: 'draft' };
    const own = existing ? D.booksBy(existing) : [];
    const src = existing ? photoSrc(existing) : '';
    showDrawer(existing ? esc(a.name) : 'Add author', `<form id="author-form" data-form="author" data-id="${a.id}" novalidate>
        <p class="error editor-error" role="alert"></p>
        <div class="section editor-top">
          <div class="cover-pick is-face">${src ? `<img src="${esc(src)}" alt="Current photo">` : '<span class="cover-none">No photo</span>'}
            <label class="btn">Upload photo<input type="file" name="photo" accept="image/png,image/jpeg,image/webp" class="sr-only"></label></div>
          <div class="form">${textField('Name', 'name', a.name, 'maxlength="60"')}
            ${textField('From', 'from', a.from, 'maxlength="60" placeholder="City, state"')}
            ${textField('Writes', 'writes', a.writes, 'maxlength="60" placeholder="Fiction and poetry"')}</div>
        </div>
        <div class="section form">${textField('One line in their own words', 'quote', a.quote || '', 'maxlength="140"')}
          <label>Biography<textarea name="bio" rows="5" maxlength="2000" placeholder="One paragraph per line">${esc((a.bio || []).join('\n'))}</textarea></label></div>
        ${own.length ? `<div class="section"><h3>Books</h3>${own.map((b) => `<div class="line-item">${thumb(b.id)}<span><span class="cell-main">${esc(b.title)}</span><span class="cell-sub">${esc(b.genre)} · ${b.year}</span></span><span>${stateTag(b)}</span></div>`).join('')}</div>` : ''}
        <div class="section form"><h3>Visibility</h3><div class="actions">
          <label class="check-line"><input type="radio" name="status" value="draft" ${a.status === 'draft' ? 'checked' : ''}> Draft, hidden from the store</label>
          <label class="check-line"><input type="radio" name="status" value="live" ${a.status === 'draft' ? '' : 'checked'}> Live</label></div></div>
      </form>`, '<button type="button" class="btn" data-action="close">Discard</button><button type="submit" class="btn btn-primary" form="author-form">Save author</button>', true);
  }

  const savedNote = (status) => (status === 'draft' ? 'Saved as draft, hidden from the store' : P.online ? 'Saved. Customers can see it now' : 'Saved. Reload the store to see it');

  const slugIn = (title, taken, fallback) => {
    const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback;
    let id = base;
    for (let n = 2; taken(id); n += 1) id = `${base}-${n}`;
    return id;
  };

  const slug = (title) => {
    const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 70).replace(/^-|-$/g, '') || 'book';
    let id = base;
    for (let n = 2; D.bookById(id); n += 1) id = `${base}-${n}`;
    return id;
  };

  const drawers = {
    order(id) {
      const o = store.orders.find((x) => x.id === id);
      if (!o) return;
      const reached = A.FLOW.indexOf(o.status);
      const next = A.nextStatus(o.status);
      const printed = Boolean(o.warehouse);
      const steps = reached >= 0 ? `<div class="section"><div class="steps">${A.FLOW.map((step, i) => `<span class="step ${i <= reached ? 'done' : ''}">${step}</span>`).join('')}</div></div>` : '';
      const button = (action, label, tone = '') => (allowed(ACTION_PERMS[action]) ? `<button type="button" class="btn ${tone}" data-action="${action}" data-id="${o.id}">${label}</button>` : '');

      const shipping = o.status === 'packed' && allowed('orders.fulfil') ? `<form class="section form" data-form="ship" data-id="${o.id}" novalidate><h3>Hand over to courier</h3>
          <div class="form-row"><label>Courier<select class="select" name="courier">${courierOptions()}</select></label>
          <label>Tracking number<span class="field"><input name="tracking" autocomplete="off" maxlength="24"></span></label></div>
          <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Mark shipped</button></div></form>`
        : o.shipment ? `<div class="section"><h3>Shipment</h3><dl class="kv"><dt>Courier</dt><dd>${courierName(o.shipment.courier)}</dd><dt>Tracking</dt><dd class="num">${esc(o.shipment.tracking)}</dd></dl></div>` : '';

      let back = '';
      if (o.status === 'return_requested') {
        back = `<div class="section"><h3>Return request</h3><dl class="kv"><dt>Reason</dt><dd>${esc(o.return.reason)}</dd><dt>Coming back</dt><dd>${esc(returnedNames(o))}</dd></dl></div>
          ${allowed('orders.manage') ? `<form class="section form" data-form="reject" data-id="${o.id}" novalidate><label>Reply, if you are rejecting it<span class="field"><input name="reason" autocomplete="off" maxlength="160"></span></label>
          <p class="error" role="alert"></p><div class="actions"><button type="submit" class="btn btn-danger">Reject return</button>${button('return-approve', 'Approve return', 'btn-primary')}</div></form>` : ''}`;
      } else if (o.status === 'return_approved' || o.status === 'rto') {
        back = `<div class="section form"><h3>${o.status === 'rto' ? 'Delivery failed, parcel on its way back' : 'Waiting for the parcel'}</h3>
          ${allowed('orders.fulfil') ? `<label class="check-line"><input type="checkbox" id="restock" checked> Put the copies back into ${warehouse(o.warehouse).city} stock</label>
          <div>${button('return-receive', 'Parcel received', 'btn-primary')}</div>` : '<p>The warehouse marks it received.</p>'}
          ${o.status === 'return_approved' && allowed('orders.manage') ? `<div>${button('return-close', 'Close without a parcel')}</div>` : ''}</div>`;
      } else if (o.status === 'return_received' || (o.status === 'cancelled' && o.refundOwed)) {
        const due = o.status === 'cancelled' ? o.refundOwed : A.refundDue(o);
        back = `<div class="section form"><h3>${due ? 'Refund' : 'Nothing to refund'}</h3><p>${due ? `${money(due)} to the original ${esc(o.payment)} payment.` : 'Cash on delivery was never collected.'}</p>
          <div>${button('order-refund', due ? `Refund ${money(due)}` : 'Close order', 'btn-primary')}</div></div>`;
      } else if (o.return && o.return.rejected) {
        back = `<div class="section"><h3>Return rejected</h3><p>${esc(o.return.rejected)}</p></div>`;
      }

      const foot = [
        `<span class="foot-start">${billable(o) ? button('doc-invoice', 'Invoice') : ''}${o.status === 'refunded' && allowed('orders.refund') ? button('doc-credit', 'Credit note') : ''}${packable(o) ? button('doc-slip', 'Packing slip') : ''}</span>`,
        A.CANCELLABLE.includes(o.status) ? button('order-cancel', 'Cancel order', 'btn-danger') : '',
        o.status === 'shipped' && printed ? button('order-rto', 'Came back') : '',
        next && next !== 'shipped' ? button('order-next', `Mark ${next}`, 'btn-primary') : '',
      ].join('');

      showDrawer(o.id, `<div class="section">${statusTag(o.status)}</div>${steps}${back}${shipping}
        <div class="section"><h3>Items</h3>${o.lines.map((l) => { const b = D.bookById(l.bookId); return `<div class="line-item">${thumb(b.id)}<span><span class="cell-main">${esc(b.title)}</span><span class="cell-sub">${D.FORMATS[l.format].label} · Qty ${l.qty}</span></span><span class="num">${money(l.unit * l.qty)}</span></div>`; }).join('')}
          <div class="totals num"><span>Subtotal</span><span>${money(o.subtotal)}</span>${o.discount ? `<span>Discount</span><span>−${money(o.discount)}</span>` : ''}<span>Shipping</span><span>${o.shipping ? money(o.shipping) : 'Free'}</span><span class="grand">Total</span><span class="grand">${money(o.total)}</span></div></div>
        <div class="section"><h3>Delivery</h3><dl class="kv"><dt>Customer</dt><dd>${esc(o.customer)}</dd><dt>Address</dt><dd class="num">${esc(o.street)}, ${esc(o.city)}, ${esc(o.state)} ${o.pincode}</dd>
          <dt>Ships from</dt><dd>${o.warehouse ? `${warehouse(o.warehouse).city}, ${warehouse(o.warehouse).area}` : 'E-book download'}</dd></dl></div>
        <div class="section"><h3>Payment</h3><dl class="kv"><dt>Method</dt><dd>${payName(o.payment)}</dd><dt>Placed</dt><dd class="num">${day(o.placed)}, ${time(o.placed)}</dd></dl></div>`, foot);
    },
    book(id) {
      const b = D.bookById(id);
      if (b) editor(b);
    },
    author(id) {
      const a = D.authorById(id);
      if (a) authorEditor(a);
    },
    'new-author'() {
      authorEditor(null);
    },
    move(id) {
      const b = D.bookById(id);
      if (!b) return;
      const format = ui.stock.format;
      const options = (selected) => D.WAREHOUSES.map((w, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${w.city} (${b.stock[format][i]})</option>`).join('');
      const most = b.stock[format].indexOf(Math.max(...b.stock[format]));
      const least = b.stock[format].indexOf(Math.min(...b.stock[format]));
      showDrawer('Move stock', `<form class="section form" data-form="move" data-id="${b.id}" novalidate><p class="cell-main">${esc(b.title)}, ${D.FORMATS[format].label.toLowerCase()}</p>
        <label>From<select class="select" name="from">${options(most)}</select></label><label>To<select class="select" name="to">${options(least)}</select></label>
        <label>Copies<span class="field"><input inputmode="numeric" name="qty" value="10"></span></label><p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Move copies</button></div></form>`);
    },
    'new-book'() {
      editor(null);
    },
    profile() {
      const pages = PAGES.filter(([id]) => allowed(PAGE_PERMS[id])).map(([, label]) => label);
      showDrawer('Your profile', `<form class="section form" data-form="profile" novalidate>${textField('Name', 'name', me.name, 'maxlength="60"')}
          <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Save name</button></div></form>
        <div class="section"><dl class="kv"><dt>Email</dt><dd>${esc(me.email)}</dd><dt>Role</dt><dd>${A.ROLES[me.role].label}<span class="cell-sub">${A.ROLES[me.role].does}</span></dd>
          <dt>You can open</dt><dd>${pages.join(', ')}</dd></dl>
          <p class="hint">Your email and role are changed by an owner, under Staff.</p></div>`);
    },
    invite() {
      showDrawer('Invite someone', `<form class="section form" data-form="invite" novalidate>${textField('Name', 'name', '')}${textField('Work email', 'email', '', 'type="email"')}
        <label>Role<select class="select" name="role">${Object.entries(A.ROLES).filter(([k]) => k !== 'owner').map(([k, r]) => `<option value="${k}">${r.label}: ${r.does}</option>`).join('')}</select></label>
        <label>Which author, for the Author role<select class="select" name="authorId">${D.AUTHORS.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></label>
        <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Add to team</button></div></form>`);
    },
    remit(courier) {
      const list = outstanding(courier);
      if (!list.length) return;
      showDrawer(`Payment from ${esc(courier)}`, `<form class="section form" data-form="remit" data-courier="${esc(courier)}" novalidate>
        <p>Untick anything the courier has not paid for.</p>
        <div class="remit-list">${list.map((o) => `<label class="remit-row"><input type="checkbox" name="order" value="${o.id}" data-amount="${o.total}" checked><span><span class="num">${o.id}</span><span class="cell-sub">${esc(o.customer)} · ${day(o.placed)}</span></span><span class="num">${money(o.total)}</span></label>`).join('')}</div>
        <p class="remit-sum">Ticked orders add up to <strong class="num" id="remit-sum">${money(list.reduce((n, o) => n + o.total, 0))}</strong></p>
        <div class="form-row">${textField('Amount received, ₹', 'amount', '', 'inputmode="numeric"')}${textField('Bank reference (UTR)', 'reference', '', 'maxlength="30"')}</div>
        <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Record payment</button></div></form>`);
    },
    'new-role'() {
      showDrawer('New role', `<form class="section form" data-form="role" novalidate>${textField('Role name', 'label', '', 'maxlength="30" placeholder="Warehouse lead"')}
        <fieldset class="perm-list"><legend>What this role can do</legend>${A.PERMISSION_LABELS.map(([id, text]) => `<label class="check-line"><input type="checkbox" name="permission" value="${id}"> ${esc(text)}</label>`).join('')}</fieldset>
        <p class="hint">Staff, settings and the activity history stay with the owner and cannot be given to a role.</p>
        <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Create role</button></div></form>`);
    },
    backup() {
      showDrawer('Backup and restore', `<div class="section form"><h3>Back up</h3><p>One file with everything this dashboard and the store keep in this browser: orders, books, settings, offers, messages, e-book files and roles.</p>
        <div><button type="button" class="btn btn-primary" data-action="backup-download">Download a backup</button></div></div>
        <div class="section form"><h3>Restore</h3><p>Replace what is here with a backup file. Anything made since the backup will be lost.</p>
          <div class="ebook-pick"><label class="btn">Choose a backup file<input type="file" id="restore-file" accept=".json,application/json" class="sr-only"></label><span class="ebook-name" id="restore-name">No file chosen</span></div>
          <p class="error" role="alert" id="restore-error"></p><div id="restore-result"></div></div>`);
    },
    import() {
      showDrawer('Import books', `<div class="section form"><p>Add or update many books from a spreadsheet. Nothing changes until you have seen what the file would do.</p>
        <p class="hint">Columns: title, author, subject, pages, year, isbn, hsn, hardcover, paperback, ebook. Rows that match an existing title or ISBN update that book; all others are added as drafts. Authors must already exist. Export the catalogue to see the layout.</p>
        <div class="ebook-pick"><label class="btn">Choose a CSV file<input type="file" id="import-file" accept=".csv,text/csv" class="sr-only"></label><span class="ebook-name" id="import-name">No file chosen</span></div>
        <p class="error" role="alert" id="import-error"></p></div><div id="import-result"></div>`);
    },
    'new-offer'() {
      showDrawer('New discount code', `<form class="section form" data-form="offer" novalidate><label>Code<span class="field"><input name="code" autocomplete="off" placeholder="DIWALI20"></span></label>
        <div class="form-row"><label>What it gives<select class="select" name="kind"><option value="percent">Percent off</option><option value="amount">Rupees off</option><option value="delivery">Free delivery</option></select></label>
          <label>Percent or rupees<span class="field"><input inputmode="numeric" name="value" value="10"></span></label></div>
        <div class="form-row"><label>Minimum order, ₹<span class="field"><input inputmode="numeric" name="minOrder" value="0"></span></label>
          <label>Only for one subject<select class="select" name="subject"><option value="">Any book</option>${[...new Set(D.BOOKS.map((b) => b.genre))].map((g) => `<option>${esc(g)}</option>`).join('')}</select></label></div>
        <label>Ends on<span class="field"><input type="date" name="ends"></span></label>
        ${P.online ? '<label class="check-line"><input type="checkbox" name="firstOrder"> Only for a customer’s first order</label>' : ''}
        <label class="check-line"><input type="checkbox" name="promote" checked> Show this offer on the website, in the top strip, the welcome pop-up and the cart</label>
        <p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">Create code</button></div></form>`);
    },
  };
  /* ---- bulk import and export of books ---- */
  const downloadFile = (name, text, type) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    Object.assign(document.createElement('a'), { href: url, download: name }).click();
    URL.revokeObjectURL(url);
  };
  let importPlan = null;
  let pendingRestore = null;

  function previewRestore(input) {
    const file = input.files[0];
    const fail = (message) => { $('#restore-error').textContent = message; $('#restore-result').innerHTML = ''; pendingRestore = null; };
    $('#restore-error').textContent = '';
    if (file.size > 6 * 1024 * 1024) { fail('That file is too large to be a backup'); return; }
    const reader = new FileReader();
    reader.onerror = () => fail('That file could not be read');
    reader.onload = () => {
      try {
        /* A dry run: checked in full, nothing written. */
        const summary = P.restoreBackup({ setItem() {}, removeItem() {} }, reader.result);
        pendingRestore = reader.result;
        $('#restore-name').textContent = file.name;
        $('#restore-result').innerHTML = `<dl class="kv"><dt>Made</dt><dd>${esc(new Date(summary.at).toLocaleString('en-IN'))}</dd><dt>Holds</dt><dd>${plural(summary.keys, 'group')} of saved data</dd></dl>
          <div><button type="button" class="btn btn-danger" data-action="restore-apply">Replace everything with this backup</button></div>`;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        fail(error.message);
      }
    };
    reader.readAsText(file);
  }

  function previewImport(input) {
    const file = input.files[0];
    const fail = (message) => { $('#import-error').textContent = message; $('#import-result').innerHTML = ''; importPlan = null; };
    $('#import-error').textContent = '';
    if (file.size > 512 * 1024) { fail('Keep the file under 500 KB'); return; }
    const reader = new FileReader();
    reader.onerror = () => fail('That file could not be read');
    reader.onload = () => {
      try {
        const rows = window.IFBusiness.parseCsv(reader.result);
        if (rows.length > 500) throw new RangeError('Import up to 500 books at a time');
        importPlan = window.IFBusiness.planImport(rows, D.BOOKS, D.AUTHORS, A.bookErrors);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        fail(error.message);
        return;
      }
      $('#import-name').textContent = file.name;
      const { create, update, unchanged, rejected } = importPlan;
      $('#import-result').innerHTML = `<div class="section"><dl class="kv"><dt>New books</dt><dd class="num">${create.length}, added as drafts</dd><dt>Updated</dt><dd class="num">${update.length}</dd><dt>Already the same</dt><dd class="num">${unchanged}</dd><dt>Cannot be used</dt><dd class="num">${rejected.length}</dd></dl></div>
        ${rejected.length ? `<div class="section"><h3>Problems</h3>${rejected.slice(0, 10).map((r) => `<div class="line-item"><span><span class="cell-main">Line ${r.line}: ${esc(r.row.title || 'No title')}</span><span class="cell-sub">${esc(r.problems.join('. '))}</span></span></div>`).join('')}${rejected.length > 10 ? `<p class="hint">and ${rejected.length - 10} more</p>` : ''}</div>` : ''}
        ${create.length + update.length ? `<div class="section"><button type="button" class="btn btn-primary" data-action="import-apply">Apply ${plural(create.length + update.length, 'change')}</button></div>` : ''}`;
    };
    reader.readAsText(file);
  }

  const openTarget = (target) => {
    const at = target.indexOf(':');
    const kind = target.slice(0, at);
    if (drawers[kind] && allowed(DRAWER_PERMS[kind])) drawers[kind](target.slice(at + 1));
  };

  /* What the book form describes, without saving it. Preview and Save both start here. */
  function readBook(form) {
    const existing = D.bookById(form.dataset.id);
    const field = (name) => (form.elements[name] ? form.elements[name].value.trim() : '');
    const prices = {};
    for (const format of Object.keys(D.FORMATS)) if (field(format)) prices[format] = Number(field(format));
    const mrps = {};
    for (const format of ['hardcover', 'paperback']) if (prices[format] && field(`mrp-${format}`)) mrps[format] = Number(field(`mrp-${format}`));
    const book = {
      title: field('title'), author: field('author'), genre: field('genre'), pages: Number(field('pages')), year: Number(field('year')),
      blurb: field('blurb'), isbn: field('isbn'), hsn: field('hsn'), sample: field('sample'), prices, ...(P.online ? { mrps } : {}),
      status: form.elements.status.value,
      cover: form.dataset.cover || (existing ? coverSrc(existing.id) : ''),
    };
    const chosen = {};
    for (const [key, title, formats] of [['print', 'printed copies', ['hardcover', 'paperback']], ['ebook', 'e-book', ['ebook']]]) {
      if (field(`sale-${key}`) !== 'link' || !formats.some((f) => prices[f])) continue;
      if (!D.webAddress(field(`url-${key}`))) throw new RangeError(`Enter the full web address for the ${title}, starting with https://`);
      chosen[key] = { url: field(`url-${key}`), label: field(`label-${key}`), shop: field(`shop-${key}`) };
    }
    const sales = D.cleanSales(chosen);
    const art = arts.get(form);
    const stage = art && P.cleanStage({ color: art.color, image: art.image, scale: art.scale, x: art.x, y: art.y });
    const spine = form.dataset.spine || (existing && existing.spine) || undefined;
    /* Catalogue covers stay as files; only a new upload is kept on the record. */
    const cover = form.dataset.cover || (existing ? existing.cover : undefined);
    const stock = existing ? { ...existing.stock } : {};
    const opening = existing ? 0 : Number(field('opening') || 0);
    if (!Number.isInteger(opening) || opening < 0 || opening > 100000) throw new RangeError('Copies in each warehouse must be a whole number, 0 or more');
    for (const format of Object.keys(prices)) if (format !== 'ebook' && !stock[format]) stock[format] = D.WAREHOUSES.map(() => opening);
    const record = { ...(existing || { id: slug(book.title), seed: 0, added: true, addedAt: new Date().toISOString() }), ...book, cover, stock, spine, stage, sales };
    if (!record.sales) record.sales = undefined;
    if (!record.cover) delete record.cover;
    if (!record.spine) delete record.spine;
    if (!record.stage) delete record.stage;
    return { existing, book, record };
  }

  const publishOffer = (o, isNew = false) => P.save('offers', { ...(P.online ? { isNew, firstOrder: Boolean(o.firstOrder) } : {}), id: o.code, code: o.code, kind: o.kind || 'percent', rate: o.rate, amount: o.amount || 0, minOrder: o.minOrder || 0, subject: o.subject || '', active: o.active, endsOn: o.endsOn || '', promote: Boolean(o.promote) });
  /* The website advertises one offer at a time. */
  function showOnWebsite(code) {
    if (P.online) return publishOffer({ ...store.offers.find((o) => o.code === code), promote: true });
    store.offers.filter((o) => !o.sample).forEach((o) => { o.promote = o.code === code; publishOffer(o); });
    P.applyAdmin(D);
    return undefined;
  }

  const forms = {
    async book(form) {
      const { existing, book, record } = readBook(form);
      const errors = [...A.bookErrors(book), ...P.liveBlockers(book, D.AUTHORS)];
      if (book.status === 'live') {
        const missing = A.missingToPublish(book);
        if (missing.length) errors.push(`Add a ${missing.join(' and a ')} before making it live, or save it as a draft`);
      }
      if (errors.length) throw new RangeError(errors.join('. '));
      await attachFiles(form, record);
      await P.save('books', record);
      if (!P.online) { if (existing) Object.assign(existing, record); else D.BOOKS.push(record); }
      /* A new printed edition has no copies until a print run is received into stock. */
      const empty = record.status !== 'draft' && ['hardcover', 'paperback'].some((f) => record.prices[f] && !D.outsideSale(record, f) && D.totalStock(record, f) === 0);
      return empty ? `${savedNote(record.status)}. Printed copies stay out of stock until a print run is received` : savedNote(record.status);
    },
    async author(form) {
      const existing = D.authorById(form.dataset.id);
      const field = (name) => form.elements[name].value.trim();
      const author = {
        ...(existing || { id: slugIn(field('name'), (id) => D.authorById(id), 'author'), added: true }),
        name: field('name'), from: field('from'), writes: field('writes'), quote: field('quote'),
        bio: field('bio').split(/\n+/).map((p) => p.trim()).filter(Boolean), status: form.elements.status.value,
      };
      if (form.dataset.cover) author.photo = form.dataset.cover;
      const renamed = existing && existing.name !== author.name ? D.booksBy(existing) : [];
      const errors = P.authorErrors({ ...author, photo: photoSrc(author) }, D.AUTHORS, renamed.length ? renamed.map((b) => ({ ...b, author: author.name })) : D.BOOKS);
      if (errors.length) throw new RangeError(errors.join('. '));
      if (P.online) {
        if (form.dataset.cover) author.photo = (await upload('photo', author.id, await (await fetch(form.dataset.cover)).blob())).url;
        await P.save('authors', author);
        return savedNote(author.status);
      }
      P.save('authors', author);
      /* Books point to their author by name, so a new name is carried to each of them. */
      renamed.forEach((b) => { b.author = author.name; P.save('books', b); });
      if (existing) Object.assign(existing, author);
      else D.AUTHORS.push(author);
      return savedNote(author.status);
    },
    ship(form) {
      A.ship(store.orders.find((o) => o.id === form.dataset.id), { courier: form.elements.courier.value, tracking: form.elements.tracking.value }, D.BOOKS, D.WAREHOUSES);
      return 'Marked shipped';
    },
    reject(form) {
      A.rejectReturn(store.orders.find((o) => o.id === form.dataset.id), form.elements.reason.value);
      return 'Return rejected';
    },
    async profile(form) {
      if (P.online) {
        await P.send('PATCH', 'me', { body: { name: form.elements.name.value } });
        server.name = form.elements.name.value.trim();
        Object.assign(me, { name: server.name });
        return 'Your name is updated';
      }
      A.rename(store.staff, me.id, form.elements.name.value);
      return 'Your name is updated';
    },
    async role(form) {
      const wanted = { label: form.elements.label.value, permissions: [...form.querySelectorAll('input[name=permission]:checked')].map((i) => i.value) };
      if (P.online) { await P.send('POST', 'roles', { body: wanted }); return `${wanted.label.trim()} role created`; }
      const role = A.defineRole(wanted);
      saveRoles();
      return `${role.label} role created`;
    },
    async invite(form) {
      const role = form.elements.role.value;
      if (P.online) {
        const name = form.elements.name.value.trim();
        await P.send('POST', 'staff', { body: { name, email: form.elements.email.value, role, ...(role === 'author' ? { authorId: form.elements.authorId.value } : {}) } });
        return `${name} added. They have been sent an email`;
      }
      const person = A.invite(store.staff, { name: form.elements.name.value, email: form.elements.email.value, role, authorId: role === 'author' ? form.elements.authorId.value : '' });
      return `${person.name} added`;
    },
    remit(form) {
      const ids = [...form.querySelectorAll('input[name=order]:checked')].map((i) => i.value);
      const raw = form.elements.amount.value.replace(/[,₹\s]/g, '');
      const amount = A.recordRemittance(store.orders.filter((o) => ids.includes(o.id)), { amount: Number(raw), reference: form.elements.reference.value });
      return `${money(amount)} recorded`;
    },
    'signin-email'(form) {
      const email = form.elements.email.value.trim().toLowerCase();
      const person = store.staff.find((p) => p.email === email && p.active);
      if (!person) throw new RangeError('No active staff member uses that email');
      pending = person;
      showGate('code');
      return '';
    },
    'signin-code'(form) {
      if (form.elements.code.value.trim() !== DEMO_CODE) throw new RangeError('That code is not right');
      if (pending.twoStep) { showGate('second'); return ''; }
      signIn(pending);
      return '';
    },
    'signin-second'(form) {
      if (form.elements.code.value.trim() !== SECOND_CODE) throw new RangeError('That code is not right');
      signIn(pending);
      return '';
    },
    async move(form) {
      const book = D.bookById(form.dataset.id);
      if (P.online) {
        const at = (name) => (D.WAREHOUSES[Number(form.elements[name].value)] || {}).id;
        await P.send('POST', 'stock-moves', { body: { bookId: book.id, format: ui.stock.format, from: at('from'), to: at('to'), qty: Number(form.elements.qty.value) } });
        return 'Stock moved';
      }
      A.transfer(book.stock, ui.stock.format, Number(form.elements.from.value), Number(form.elements.to.value), Number(form.elements.qty.value));
      return 'Stock moved';
    },
    async offer(form) {
      const code = form.elements.code.value.trim().toUpperCase();
      const kind = form.elements.kind.value;
      const value = Number(form.elements.value.value);
      const minOrder = Number(form.elements.minOrder.value || 0);
      const subject = form.elements.subject.value;
      const errors = window.IFBusiness.offerErrors({ code, kind, value: kind === 'delivery' ? 0 : value, minOrder, subject });
      if (errors.length) throw new RangeError(errors.join('. '));
      if (store.offers.some((o) => o.code === code)) throw new RangeError('That code already exists');
      const endsOn = form.elements.ends.value;
      if (endsOn && new Date(`${endsOn}T23:59`) < D.TODAY) throw new RangeError('The end date is in the past');
      const ends = endsOn ? day(endsOn) : 'No end date';
      const terms = { kind, rate: kind === 'percent' ? value / 100 : 0, amount: kind === 'amount' ? value : 0, minOrder, subject, firstOrder: Boolean(form.elements.firstOrder && form.elements.firstOrder.checked) };
      const offer = { code, ...terms, detail: P.describeOffer(terms).detail, used: 0, ends, active: true, endsOn, promote: false };
      if (P.online) {
        await publishOffer({ ...offer, promote: form.elements.promote.checked }, true);
        return form.elements.promote.checked ? `${code} is live, and shown on the website` : `${code} is live at the store`;
      }
      publishOffer(offer);
      store.offers.unshift(offer);
      if (form.elements.promote.checked) showOnWebsite(code);
      return form.elements.promote.checked ? `${code} is live, and shown on the website` : `${code} is live at the store`;
    },
  };

  /* ---- invoice and packing slip ---- */
  const billable = (o) => !['pending_payment', 'cancelled'].includes(o.status) && !o.voided;
  const packable = (o) => Boolean(o.warehouse) && ['paid', 'packed'].includes(o.status);

  const doc = $('#doc');
  const paise = (value) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const address = (o) => `${esc(o.customer)}<br>${esc(o.street)}<br>${esc(o.city)}, ${esc(o.state)} ${o.pincode}`;

  /* The titles a customer has asked to send back, so staff know exactly what to expect. */
  const returnedNames = (o) => A.returnedLines(o).map((l) => `${(D.bookById(l.bookId) || { title: l.bookId }).title} (${D.FORMATS[l.format].label}${l.qty > 1 ? ` × ${l.qty}` : ''})`).join(', ');

  function creditSheet(o) {
    const note = A.creditNote(D, o);
    const taxRows = note.intraState ? [['CGST', note.cgst], ['SGST', note.sgst]] : [['IGST', note.igst]];
    return `<article class="sheet">
      <header class="sheet-top"><div><h2>Credit note</h2><p class="num">${note.number}<br>Corrects invoice ${note.invoiceNumber}<br>Order ${o.id}</p></div>
        <div class="sheet-seller"><strong>${esc(note.seller.name)}</strong><br>${esc(store.business.settings.address || note.seller.address)}<br>${esc(store.business.settings.gstin || note.seller.gstin)}</div></header>
      <div class="sheet-parties"><div><h3>Credited to</h3><p>${address(o)}</p></div><div><h3>Place of supply</h3><p>${esc(note.to)}<br>${note.partial ? 'Part of the order was returned' : 'The whole order was returned'}</p></div></div>
      <table><thead><tr><th>Item returned</th><th>HSN</th><th class="r">Qty</th><th class="r">Taxable</th><th class="r">GST</th><th class="r">Amount</th></tr></thead>
        <tbody>${note.lines.map((l) => `<tr><td>${esc(l.title)}<br><small>${D.FORMATS[l.format].label}</small></td><td>${l.hsn}</td><td class="r">${l.qty}</td><td class="r">${paise(l.taxable)}</td><td class="r">${paise(l.tax)}</td><td class="r">${paise(l.amount)}</td></tr>`).join('')}</tbody></table>
      <dl class="sheet-sum num">${taxRows.map(([name, value]) => `<dt>${name} reversed</dt><dd>${paise(value)}</dd>`).join('')}${note.shipping ? `<dt>Delivery charge returned</dt><dd>${paise(note.shipping)}</dd>` : ''}<dt class="grand">Total credited</dt><dd class="grand">${paise(note.total)}</dd></dl>
      <p class="sheet-note">Tax rates and HSN codes to be confirmed by your accountant before use.</p></article>`;
  }

  function invoiceSheet(o) {
    const bill = A.invoice(D, o);
    const taxRows = bill.intraState ? [['CGST', bill.cgst], ['SGST', bill.sgst]] : [['IGST', bill.igst]];
    return `<article class="sheet">
      <header class="sheet-top"><div><h2>Tax invoice</h2><p class="num">${bill.number}<br>Order ${o.id} · ${day(o.placed)} ${new Date(o.placed).getFullYear()}</p></div>
        <div class="sheet-seller"><strong>${esc(bill.seller.name)}</strong><br>${esc(store.business.settings.address || bill.seller.address)}<br>${esc(store.business.settings.gstin || bill.seller.gstin)}</div></header>
      <div class="sheet-parties"><div><h3>Billed and shipped to</h3><p>${address(o)}</p></div>
        <div><h3>Supply</h3><p>From ${esc(bill.from)}<br>Place of supply: ${esc(bill.to)}<br>Paid by ${esc(o.payment)}</p></div></div>
      <table><thead><tr><th>Item</th><th>HSN</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Discount</th><th class="r">Taxable</th><th class="r">GST</th><th class="r">Amount</th></tr></thead>
        <tbody>${bill.lines.map((l) => `<tr><td>${esc(l.title)}<br><small>${D.FORMATS[l.format].label}</small></td><td>${l.hsn}</td><td class="r">${l.qty}</td><td class="r">${paise(l.unit)}</td><td class="r">${l.discount ? paise(l.discount) : '–'}</td><td class="r">${paise(l.taxable)}</td><td class="r">${l.rate * 100}%</td><td class="r">${paise(l.amount)}</td></tr>`).join('')}</tbody></table>
      <dl class="sheet-sum num">${taxRows.map(([name, value]) => `<dt>${name} included</dt><dd>${paise(value)}</dd>`).join('')}<dt>Shipping</dt><dd>${paise(bill.shipping)}</dd><dt class="grand">Total</dt><dd class="grand">${paise(bill.total)}</dd></dl>
      <p class="sheet-note">Prices include GST. Tax rates and HSN codes to be confirmed by your accountant before use.</p></article>`;
  }

  /* One slip for each warehouse the order leaves from. Cash is collected with the first parcel only. */
  const slipSheets = (o) => shipsFrom(o).map((id, i, all) => slipSheet(o, id, i, all.length)).join('');
  function slipSheet(o, id, at, parcels) {
    const from = warehouse(id);
    const parcel = o.shipments ? o.shipments.find((p) => p.warehouseId === id) : o.shipment;
    const cash = at ? 'Cash is collected with the first parcel' : `<strong>Collect ${money(o.total)} cash</strong>`;
    return `<article class="sheet">
      <header class="sheet-top"><div><h2>Packing slip</h2><p class="num">Order ${o.id} · ${day(o.placed)}${parcels > 1 ? `<br>Parcel ${at + 1} of ${parcels}` : ''}</p></div><div class="sheet-seller"><strong>From ${esc(from.city)}</strong><br>${esc(from.area)}</div></header>
      <div class="sheet-parties"><div><h3>Deliver to</h3><p class="sheet-big">${address(o)}${o.phone ? `<br><span class="num">${esc(o.phone)}</span>` : ''}</p></div>
        <div><h3>Courier</h3><p>${parcel ? `${courierName(parcel.courier)}<br><span class="num">${esc(parcel.tracking)}</span>` : 'Not booked yet'}<br>${o.payment === 'Cash on delivery' ? cash : 'Paid online'}</p></div></div>
      <table><thead><tr><th class="check">Packed</th><th>Book</th><th>Format</th><th class="r">Copies</th></tr></thead>
        <tbody>${o.lines.filter((l) => l.format !== 'ebook' && (l.warehouseId || o.warehouse) === id).map((l) => `<tr><td class="check"><span class="tick"></span></td><td>${esc(l.title || D.bookById(l.bookId).title)}</td><td>${D.FORMATS[l.format].label}</td><td class="r">${l.qty}</td></tr>`).join('')}</tbody></table></article>`;
  }

  function showDoc(title, sheets) {
    doc.innerHTML = `<div class="drawer-head"><h2>${title}</h2><div class="actions"><button type="button" class="btn btn-primary" data-action="print">Print</button>
      <button type="button" class="icon-btn" data-action="doc-close" aria-label="Close">${icon('close')}</button></div></div><div class="doc-body">${sheets}</div>`;
    doc.showModal();
  }

  /* Printing a modal dialog clips long documents, so the sheets are copied to a plain block first. */
  function print() {
    $('#print-root').innerHTML = $('.doc-body', doc).innerHTML;
    window.print();
  }

  /* ---- search palette ---- */
  const palette = $('#palette');
  const PAGES = [['overview', 'Overview'], ['orders', 'Orders'], ['payments', 'Payments'], ['books', 'Books'], ['inventory', 'Inventory'], ['authors', 'Authors'], ['reviews', 'Reviews'], ['offers', 'Offers'], ['staff', 'Staff']];
  let paletteAt = 0;
  /* A result wears the icon of the page it opens: the sidebar's for a page, its kind's for a record. */
  const RECORD_GLYPHS = { book: 'books', order: 'orders', customer: 'customers', trade: 'trade', script: 'submissions' };
  const glyphOf = (to) => {
    const [kind, id] = to.split(':');
    if (kind !== 'page') return RECORD_GLYPHS[kind];
    return (NAV.flatMap(([, links]) => links).find(([page]) => page === id) || [])[2];
  };

  function paletteResults(query) {
    const q = query.trim().toLowerCase();
    const match = (text) => text.toLowerCase().includes(q);
    const groups = [
      ['Pages', PAGES.filter(([id, label]) => allowed(PAGE_PERMS[id]) && (!q || match(label))).map(([id, label]) => ({ go: `page:${id}`, label, note: '' }))],
      ['Books', q && allowed('books.edit') ? D.BOOKS.filter((b) => match(`${b.title} ${b.author}`)).slice(0, 5).map((b) => ({ go: `book:${b.id}`, label: b.title, note: b.author })) : []],
      ['Orders', q && allowed('orders.view') ? store.orders.filter((o) => match(`${o.id} ${o.customer}`)).slice(0, 5).map((o) => ({ go: `order:${o.id}`, label: `${o.id} ${o.customer}`, note: money(o.total) })) : []],
      ...EXTRA_SEARCH.map((find) => find(q, match)),
    ].filter(([, items]) => items.length);
    let i = -1;
    return groups.map(([title, items]) => `<h3>${title}</h3>${items.map((item) => { i += 1; return `<button type="button" role="option" class="palette-item" data-action="go" data-go="${esc(item.go)}" aria-selected="${i === paletteAt}">${icon(glyphOf(item.go))}<span>${esc(item.label)}</span><small>${esc(item.note)}</small></button>`; }).join('')}`).join('')
      || '<p class="empty">Nothing matches that.</p>';
  }

  function openPalette() {
    if (palette.open || !me) return;
    closeNav();
    paletteAt = 0;
    palette.innerHTML = `<div class="palette-field">${icon('search')}<input id="palette-q" type="search" placeholder="Search orders, books and pages" aria-label="Search orders, books and pages" autocomplete="off"></div>
      <div class="palette-list" role="listbox" id="palette-list">${paletteResults('')}</div>`;
    palette.showModal();
    $('#palette-q').focus();
  }

  function go(target) {
    palette.close();
    if (target.startsWith('page:')) location.hash = `#/${target.slice(5)}`;
    else openTarget(target);
  }

  /* ---- shell ---- */
  const PAGE_VIEWS = { overview, orders, payments, books, inventory, authors, reviews, offers, staff: staffPage };
  const NAV = [
    ['', [['overview', 'Overview', 'grid']]],
    ['Sell', [['orders', 'Orders', 'orders'], ['payments', 'Payments', 'payments'], ['offers', 'Offers', 'offers'], ['reviews', 'Reviews', 'reviews']]],
    ['Catalogue', [['books', 'Books', 'books'], ['inventory', 'Inventory', 'stock'], ['authors', 'Authors', 'authors']]],
    ['Team', [['staff', 'Staff', 'staff']]],
  ];
  const route = () => {
    const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
    return { page: PAGE_VIEWS[path] && allowed(PAGE_PERMS[path]) ? path : landing(), params: new URLSearchParams(query) };
  };

  function renderNav() {
    const { page } = route();
    const counts = { orders: countBy('paid'), reviews: pendingReviews(), inbox: store.messages.filter((m) => m.status === 'new').length };
    $('#nav').innerHTML = NAV.map(([group, links]) => [group, links.filter(([id]) => allowed(PAGE_PERMS[id]))]).filter(([, links]) => links.length).map(([group, links]) => `<div class="side-group">${group ? `<h2>${group}</h2>` : ''}${links.map(([id, label, glyph]) => `
      <a class="side-link" href="#/${id}" ${id === page ? 'aria-current="page"' : ''}>${twoTone(glyph)}<span class="side-label">${label}</span>${counts[id] ? `<span class="side-count num">${counts[id]}</span>` : ''}</a>`).join('')}</div>`).join('');
    applySide();
    /* The list scrolls on its own, so the open page is brought into view. */
    const current = $('#nav [aria-current="page"]');
    if (current) current.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    const { page } = route();
    const label = PAGES.find(([id]) => id === page)[1];
    $('.who-mark', $('.who')).textContent = initials(me.name);
    $('.who-name').innerHTML = `${esc(me.name)}<small>${A.ROLES[me.role].label}</small>`;
    renderAccount();
    renderBell();
    subnav = null;
    $('#main').innerHTML = PAGE_VIEWS[page]();
    renderSub(label);
    $('#crumbs').innerHTML = `Inked Feather / <strong>${label}</strong>`;
    document.title = `${label} · Inked Feather admin`;
    renderNav();
  }

  /* Re-draw only the list, so the search box keeps its focus and caret. */
  function renderList() {
    const list = LISTS[route().page];
    if (list) $('#list').innerHTML = list();
  }

  function navigate() {
    if (!me) { showGate(); return; }
    /* A restored session arrives with the shell still hidden. */
    gate.hidden = true;
    $('.app').hidden = false;
    pullLive();
    const { page, params } = route();
    closeNav();
    closeAccount();
    closeBell();
    if (drawer.open) drawer.close();
    if (page === 'orders') {
      Object.assign(ui.orders, { tab: params.get('tab') || 'all', warehouse: params.get('warehouse') || 'all', q: '' });
      ui.orders.picked.clear();
    }
    if (page === 'inventory') { ui.stock.lowOnly = params.has('low'); ui.stock.format = params.get('format') === 'hardcover' ? 'hardcover' : 'paperback'; }
    if (page === 'payments' && params.get('tab') === 'refunds') ui.payments.tab = 'refunds';
    render();
    window.scrollTo(0, 0);
    if (params.get('open')) openTarget(`order:${params.get('open')}`);
  }

  function openNav() {
    $('#side').classList.add('open');
    $('.scrim').hidden = false;
    $('.bar-menu').setAttribute('aria-expanded', 'true');
    $('#side a').focus();
  }
  function closeNav() {
    $('#side').classList.remove('open');
    $('.scrim').hidden = true;
    $('.bar-menu').setAttribute('aria-expanded', 'false');
  }

  let toastTimer = 0;
  /* ---- activity history: who did what, kept in this browser for the owner ---- */
  const ACTIVITY_KEY = 'if-admin-activity';
  if (!P.online) store.activity = (() => { try { return JSON.parse(localStorage.getItem(ACTIVITY_KEY)) || []; } catch { return []; } })();
  /* The drawer's title (an order, a book) when one is open, otherwise the page. */
  const whereNow = () => (drawer.open ? ($('.drawer-head h2, h2', drawer) || {}).textContent || '' : (PAGES.find(([id]) => id === route().page) || ['', ''])[1]);
  function recordActivity(what, where) {
    /* The server writes its own history, with the change itself. */
    if (!me || !what || P.online) return;
    window.IFBusiness.logActivity(store.activity, { who: me.name, what, where });
    try { localStorage.setItem(ACTIVITY_KEY, JSON.stringify(store.activity)); } catch { /* full storage: the history still shows for this visit */ }
  }
  let toasts = 0;

  function toast(message) {
    toasts += 1;
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function orderChange(id, change, message) {
    change(store.orders.find((o) => o.id === id));
    render();
    if (drawer.open) drawers.order(id);
    toast(message);
  }

  /* ---- preview on the store ---- */
  const previewDialog = $('#preview');
  let previewDevice = 'desktop';

  function setPreviewDevice(device) {
    previewDevice = device;
    previewDialog.dataset.device = device;
    previewDialog.querySelectorAll('[data-device]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.device === device)));
  }

  function openBookPreview(form) {
    const error = $('.editor-error', form);
    error.textContent = '';
    try {
      const { book, record } = readBook(form);
      /* Everything a customer would need to see the page; the rest can be filled in later. */
      const errors = A.bookErrors(book);
      if (errors.length) throw new RangeError(errors.join('. '));
      /* The author goes along: the store does not list one who is still a draft. */
      sessionStorage.setItem(P.PREVIEW_KEY, JSON.stringify({ ...record, writer: D.authorByName(record.author) }));
      previewDialog.innerHTML = `<header class="preview-bar"><div><strong>${esc(record.title)}</strong><small>How it will look on the store. Nothing is saved or shown to customers.</small></div>
          <div class="preview-devices" role="group" aria-label="Screen size"><button type="button" class="btn" data-action="preview-device" data-device="desktop">${icon('panel')}Computer</button><button type="button" class="btn" data-action="preview-device" data-device="phone">${icon('phone')}Phone</button></div>
          <button type="button" class="icon-btn" data-action="preview-close" aria-label="Close preview">${icon('close')}</button></header>
        <div class="preview-stage"><iframe class="preview-frame" title="Store page for ${esc(record.title)}" src="../index.html?preview=1&amp;t=${Date.now()}#/book/${encodeURIComponent(record.id)}"></iframe></div>`;
      setPreviewDevice(previewDevice);
      if (!previewDialog.open) previewDialog.showModal();
    } catch (failure) {
      if (!(failure instanceof RangeError)) throw failure;
      error.textContent = failure.message;
      error.scrollIntoView({ block: 'nearest' });
    }
  }
  /* The unsaved copy never outlives the dialog it was made for. */
  previewDialog.addEventListener('close', () => { sessionStorage.removeItem(P.PREVIEW_KEY); previewDialog.innerHTML = ''; });

  function exportCsv() {
    const cell = (value) => {
      const text = String(value);
      /* A leading =, +, - or @ would run as a formula in a spreadsheet. */
      return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    const rows = [['Order', 'Placed', 'Customer', 'City', 'Status', 'Total'],
      ...filteredOrders().map((o) => [o.id, o.placed, o.customer, o.city, STATUS[o.status][0], o.total])];
    const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: 'inked-feather-orders.csv' });
    link.click();
    URL.revokeObjectURL(url);
  }

  const actions = {
    palette: openPalette,
    'open-nav': openNav,
    'close-nav': closeNav,
    'toggle-side': toggleSide,
    close: () => drawer.close(),
    account: () => (accountMenu.hidden ? openAccount() : closeAccount()),
    bell: toggleBell,
    signout: signOut,
    'signin-demo': (el) => signIn(store.staff.find((p) => p.id === el.dataset.id && p.active)),
    'signin-back': () => showGate(),
    'staff-toggle': (el) => {
      const person = store.staff.find((p) => p.id === el.dataset.id);
      if (P.online) {
        return P.send('PATCH', `staff/${person.id}`, { body: { active: !person.active } }).then(() => { render(); toast(`${person.name} is switched ${person.active ? 'off' : 'on'}`); });
      }
      try {
        A.setActive(store.staff, person.id, !person.active);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        toast(error.message);
        return undefined;
      }
      if (person.id === me.id && !person.active) { signOut(); return undefined; }
      render();
      return undefined;
    },
    'doc-close': () => doc.close(),
    'book-preview': (el) => openBookPreview(el.form || $('#book-form')),
    'preview-close': () => $('#preview').close(),
    'offer-show': async (el) => { await showOnWebsite(el.dataset.code); render(); toast(`${el.dataset.code} is now shown on the website`); },
    'books-export': () => downloadFile('inked-feather-books.csv', window.IFBusiness.booksCsv(D.BOOKS), 'text/csv'),
    'import-apply': async () => {
      if (!importPlan) return;
      const { create, update } = importPlan;
      if (P.online) {
        const row = (b, isNew) => ({ id: b.id, isNew, title: b.title, author: b.author, genre: b.genre, pages: b.pages, year: b.year, blurb: b.blurb || '', isbn: b.isbn || '', hsn: b.hsn, sample: b.sample || '', prices: b.prices, status: b.status, ...(b.savedAt ? { savedAt: b.savedAt } : {}) });
        await P.send('POST', 'import', { body: { books: [...create.map((b) => row(b, true)), ...update.map(({ book }) => row(book, false))] } });
        importPlan = null;
        drawer.close();
        render();
        toast(`${plural(create.length, 'book')} added, ${update.length} updated`);
        return;
      }
      create.forEach((book) => {
        const stock = {};
        Object.keys(book.prices).filter((f) => f !== 'ebook').forEach((f) => { stock[f] = D.WAREHOUSES.map(() => 0); });
        const record = { ...book, stock };
        P.save('books', record);
        D.BOOKS.push(record);
      });
      update.forEach(({ book }) => {
        const existing = D.bookById(book.id);
        P.save('books', book);
        Object.assign(existing, book);
      });
      importPlan = null;
      drawer.close();
      render();
      toast(`${plural(create.length, 'book')} added, ${update.length} updated`);
    },
    'staff-twostep': async (el) => {
      if (P.online) {
        const person = store.staff.find((p) => p.id === el.dataset.id);
        await P.send('PATCH', `staff/${person.id}`, { body: { twoStep: !person.twoStep } });
        render();
        toast(person.twoStep ? `Two-step sign-in is off for ${person.name}` : `${person.name} will set up an authenticator app at their next sign-in`);
        return;
      }
      const person = A.setTwoStep(store.staff, el.dataset.id, !store.staff.find((p) => p.id === el.dataset.id).twoStep);
      render();
      toast(`Two-step sign-in is ${person.twoStep ? 'on' : 'off'} for ${person.name}`);
    },
    'role-delete': async (el) => { if (P.online) { await P.send('DELETE', `roles/${el.dataset.key}`); render(); toast('Role removed'); return; } A.removeRole(store.staff, el.dataset.key); saveRoles(); render(); toast('Role removed'); },
    'backup-download': () => downloadFile(`inked-feather-backup-${D.TODAY.getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}.json`, JSON.stringify(P.makeBackup()), 'application/json'),
    'restore-apply': () => {
      if (!pendingRestore) return;
      P.restoreBackup(localStorage, pendingRestore);
      pendingRestore = null;
      location.reload();
    },
    'art-colour': (el) => { const form = el.form || $('#book-form'); arts.get(form).color = el.dataset.value; drawArt(form); },
    'art-clear-picture': (el) => { const form = el.form || $('#book-form'); arts.get(form).image = ''; const input = form.elements.stagepic; if (input) input.value = ''; drawArt(form); },
    'art-reset': (el) => {
      const form = el.form || $('#book-form');
      const state = arts.get(form);
      Object.assign(state, ART_DEFAULTS);
      if (state.source) frameCover(form); else drawArt(form);
    },
    'ebook-remove': async (el) => { await P.removeEbook(el.dataset.id); if (!P.online) fetch(`/api/files/ebook/${el.dataset.id}`, { method: 'DELETE' }).catch(() => {}); drawers.book(el.dataset.id); toast('E-book file removed'); },
    'preview-device': (el) => setPreviewDevice(el.dataset.device),
    print,
    'doc-credit': (el) => { const o = store.orders.find((x) => x.id === el.dataset.id); showDoc('Credit note', creditSheet(o)); },
    'doc-invoice': (el) => { const o = store.orders.find((x) => x.id === el.dataset.id); showDoc('Invoice', invoiceSheet(o)); },
    'doc-slip': (el) => { const o = store.orders.find((x) => x.id === el.dataset.id); showDoc('Packing slip', slipSheets(o)); },
    'bulk-slips': () => {
      const list = store.orders.filter((o) => ui.orders.picked.has(o.id) && packable(o));
      if (!list.length) { toast('None of those orders is waiting to be packed or shipped'); return; }
      showDoc(`${plural(list.length, 'packing slip')}`, list.map(slipSheets).join(''));
    },
    open: (el) => openTarget(el.dataset.target),
    go: (el) => go(el.dataset.go),
    export: exportCsv,
    tab: (el) => {
      const { key, value } = el.dataset;
      if (key === 'orders') { ui.orders.tab = value; ui.orders.picked.clear(); }
      if (key === 'stock') ui.stock.format = value;
      if (key === 'reviews') ui.reviews.tab = value;
      if (key === 'payments') ui.payments.tab = value;
      else if (!['orders', 'stock', 'reviews'].includes(key)) ui[key].tab = value;
      render();
    },
    'reset-orders': () => { Object.assign(ui.orders, { tab: 'all', q: '', warehouse: 'all' }); render(); },
    'bulk-clear': () => { ui.orders.picked.clear(); renderList(); },
    'bulk-pack': () => {
      const ready = store.orders.filter((o) => ui.orders.picked.has(o.id) && o.status === 'paid');
      ready.forEach(A.advance);
      ui.orders.picked.clear();
      render();
      toast(`${plural(ready.length, 'order')} marked packed`);
    },
    'order-next': (el) => orderChange(el.dataset.id, A.advance, 'Order updated'),
    'order-cancel': (el) => orderChange(el.dataset.id, (order) => A.cancel(order, D.BOOKS, D.WAREHOUSES), 'Order cancelled'),
    'order-refund': (el) => orderChange(el.dataset.id, A.refund, 'Refund recorded'),
    'order-rto': (el) => orderChange(el.dataset.id, A.markUndelivered, 'Marked as coming back'),
    'return-approve': (el) => orderChange(el.dataset.id, A.approveReturn, 'Return approved'),
    'return-close': (el) => orderChange(el.dataset.id, A.closeReturn, 'Return closed'),
    'return-receive': (el) => {
      const restock = $('#restock', drawer).checked;
      orderChange(el.dataset.id, (order) => {
        A.receiveReturn(order);
        if (restock) A.restock(D.BOOKS, order, D.WAREHOUSES, A.returnedLines(order));
      }, restock ? 'Received and back in stock' : 'Received');
    },
    review: (el) => {
      const review = store.reviews.find((r) => r.id === el.dataset.id);
      if (review.source === 'store') {
        const db = Bridge.load();
        Bridge.moderate(db, review.id, el.dataset.state);
        Bridge.save(db);
      }
      review.state = el.dataset.state;
      render();
      toast(el.dataset.state === 'approved' ? 'Review approved' : 'Review hidden');
    },
    'offer-toggle': async (el) => {
      const offer = store.offers.find((o) => o.code === el.dataset.code);
      if (offer.sample) throw new RangeError('This is a sample code and is not connected to the store');
      if (!offer.active && (offer.expired || (offer.endsOn && new Date(`${offer.endsOn}T23:59`) < D.TODAY))) throw new RangeError('That code has ended. Create a new one.');
      if (P.online) { await publishOffer({ ...offer, active: !offer.active }); render(); toast(`${offer.code} is ${offer.active ? 'off' : 'on'}`); return; }
      offer.active = !offer.active;
      publishOffer(offer);
      P.applyAdmin(D);
      render();
    },
  };

  /* A second tap while the first is still being saved is ignored. */
  const busy = new WeakSet();
  document.addEventListener('click', async (event) => {
    const control = event.target.closest('[data-action]');
    if (control) {
      const name = control.dataset.action;
      if (allowed(ACTION_PERMS[name]) || name.startsWith('signin-')) {
        const where = whereNow();
        const before = toasts;
        if (busy.has(control)) return;
        busy.add(control);
        try {
          const waiting = actions[name](control);
          if (waiting) await waiting;
          pushLive();
          if (toasts !== before && !name.startsWith('signin-')) recordActivity($('#toast').textContent, where);
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          toast(error.message);
        } finally { busy.delete(control); }
      }
      else toast('Your role cannot do that');
      return;
    }
    if (event.target === drawer || event.target === palette || event.target === doc || event.target === previewDialog) { event.target.close(); return; }
    const row = event.target.closest('tr[data-open]');
    if (row && !event.target.closest('input, a, button, label')) openTarget(row.dataset.open);
  });

  function readCover(input) {
    const file = input.files[0];
    const form = input.form;
    const portrait = input.name === 'photo';
    const fail = (message) => { $('.error', form).textContent = message; input.value = ''; };
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return fail('The picture must be a PNG, JPG or WebP image');
    if (file.size > 8 * 1024 * 1024) return fail('The picture must be under 8 MB');
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onerror = () => { URL.revokeObjectURL(url); fail('That image could not be read'); };
    if (!portrait) {
      image.onload = () => {
        const state = arts.get(form);
        Object.assign(state, { source: image, zoom: 100, panx: 0, pany: 0 });
        const note = $('#cover-note', form);
        note.textContent = P.coverAdvice(image.naturalWidth, image.naturalHeight);
        note.hidden = !note.textContent;
        $('.error', form).textContent = '';
        frameCover(form);
      };
      image.src = url;
      return undefined;
    }
    image.onload = () => {
      /* Cropped to the shape the store uses and kept small, so it fits in browser storage. */
      const [width, height] = portrait ? [480, 480] : [480, 720];
      const scale = Math.max(width / image.width, height / image.height);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
      URL.revokeObjectURL(url);
      form.dataset.cover = canvas.toDataURL('image/jpeg', 0.85);
      $('.cover-pick img, .cover-pick .cover-none', form).outerHTML = `<img src="${form.dataset.cover}" alt="New picture">`;
      $('.error', form).textContent = '';
    };
    image.src = url;
    return undefined;
  }

  /* A backdrop picture is cut to the store's stage shape and kept small. */
  async function readBackdrop(input) {
    const file = input.files[0];
    const form = input.form;
    const slot = $('.error', form);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { slot.textContent = 'The picture must be a PNG, JPG or WebP image'; input.value = ''; return; }
    if (file.size > 8 * 1024 * 1024) { slot.textContent = 'The picture must be under 8 MB'; input.value = ''; return; }
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 1000;
      const scale = Math.max(1280 / image.naturalWidth, 1000 / image.naturalHeight);
      canvas.getContext('2d').drawImage(image, (1280 - image.naturalWidth * scale) / 2, (1000 - image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale);
      arts.get(form).image = canvas.toDataURL('image/jpeg', 0.8);
      slot.textContent = '';
      drawArt(form);
    } catch { slot.textContent = 'That image could not be read'; input.value = ''; }
    URL.revokeObjectURL(url);
  }

  /* Sliders and the colour box change the preview as they move. */
  document.addEventListener('input', async (event) => {
    const el = event.target;
    const form = el.form;
    if (!el.dataset || !el.dataset.art || !form || !arts.has(form)) return;
    const state = arts.get(form);
    state[el.dataset.art] = el.type === 'color' ? el.value : Number(el.value);
    if (['zoom', 'panx', 'pany'].includes(el.dataset.art)) { if (await artSource(form)) frameCover(form); } else drawArt(form);
  });

  document.addEventListener('change', async (event) => {
    const el = event.target;
    if (el.matches('[data-pick]')) {
      ui.orders.picked[el.checked ? 'add' : 'delete'](el.dataset.pick);
      renderList();
    } else if (el.matches('[data-pick-all]')) {
      /* Only the rows on this page, not the ones the pager has hidden. */
      document.querySelectorAll('#list tbody tr:not([hidden]) [data-pick]').forEach((box) => ui.orders.picked[el.checked ? 'add' : 'delete'](box.dataset.pick));
      renderList();
    } else if (el.matches('[data-select]')) {
      const [view, key] = el.dataset.select.split('.');
      ui[view][key] = el.value;
      if (['reports', 'gst', 'analytics'].includes(view)) render();
      else renderList();
    } else if (el.id === 'restore-file' && el.files && el.files.length) {
      previewRestore(el);
    } else if (el.id === 'import-file' && el.files && el.files.length) {
      previewImport(el);
    } else if (el.name === 'samplefile' && el.files && el.files.length) {
      $('.error', el.form).textContent = '';
      fillFreePages(el.form, el.files[0]);
    } else if (el.name === 'stagepic' && el.files && el.files.length) {
      readBackdrop(el);
    } else if (el.name === 'ebookfile' && el.files && el.files.length) {
      readEbook(el);
    } else if ((el.name === 'cover' || el.name === 'photo') && el.files && el.files.length) {
      readCover(el);
    } else if (el.name === 'genre' && el.form && el.form.dataset.form === 'book' && ['4901', '4903'].includes(el.form.elements.hsn.value)) {
      el.form.elements.hsn.value = A.hsnFor(el.value);
    } else if (el.matches('[data-role]') && allowed('staff')) {
      try {
        if (P.online) await P.send('PATCH', `staff/${el.dataset.role}`, { body: { role: el.value } });
        else A.setRole(store.staff, el.dataset.role, el.value);
        toast('Role changed');
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        toast(error.message);
      }
      if (route().page !== 'staff') location.hash = `#/${landing()}`; else render();
    } else if (el.name === 'order' && el.form && el.form.dataset.form === 'remit') {
      const sum = [...el.form.querySelectorAll('input[name=order]:checked')].reduce((n, i) => n + Number(i.dataset.amount), 0);
      $('#remit-sum', el.form).textContent = money(sum);
    } else if (el.matches('[data-low]')) {
      ui.stock.lowOnly = el.checked;
      renderList();
    }
  });

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-search]')) {
      ui[el.dataset.search].q = el.value;
      renderList();
    } else if (el.id === 'palette-q') {
      paletteAt = 0;
      $('#palette-list').innerHTML = paletteResults(el.value);
    }
  });

  document.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const kind = form.dataset.form;
    const handler = forms[kind];
    const signing = kind.startsWith('signin-');
    if (!handler || (!signing && !allowed(FORM_PERMS[kind])) || busy.has(form)) return;
    busy.add(form);
    const send = form.querySelector('[type=submit]') || (form.id && document.querySelector(`[type=submit][form="${form.id}"]`));
    if (send) send.disabled = true;
    try {
      const where = whereNow();
      const message = await handler(form);
      if (signing) return;
      pushLive();
      recordActivity(message, where);
      drawer.close();
      render();
      toast(message);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      const slot = $('.error', form);
      slot.textContent = error.message;
      slot.scrollIntoView({ block: 'nearest' });
    } finally {
      busy.delete(form);
      if (send) send.disabled = false;
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openPalette();
      return;
    }
    if (event.key === 'Escape') closeNav();
    if (!palette.open) return;
    const items = [...palette.querySelectorAll('.palette-item')];
    if (!items.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      paletteAt = (paletteAt + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((item, i) => item.setAttribute('aria-selected', String(i === paletteAt)));
      items[paletteAt].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(items[paletteAt].dataset.go);
    }
  });

  Object.assign(LISTS, { orders: ordersList, books: booksList, inventory: stockList, payments: paymentsList });
  window.IFScreens({
    A, D, B: window.IFBusiness, Bridge, me: () => me, P, store, ui, esc, money, day, time, icon, head, tabs, select, searchField, thumb, textField, showDrawer, showDoc, allowed, toast, render,
    PAGE_VIEWS, NAV, PAGES, PAGE_PERMS, ACTION_PERMS, FORM_PERMS, DRAWER_PERMS, drawers, forms, actions, LISTS, EXTRA_TASKS, EXTRA_SEARCH,
  });

  if (P.online) {
    window.IFServer.changed = () => { takeFromServer(); ui.orders.picked.forEach((id) => { if (!store.orders.some((o) => o.id === id)) ui.orders.picked.delete(id); }); me = meFromServer(); $('.who-name').innerHTML = `${esc(me.name)}<small>${A.ROLES[me.role].label}</small>`; };
    $('.side-foot p').textContent = 'Everything here is saved on the shop’s own server.';
    window.IFLiveOrders({ A, D, P, store, ui, esc, courierName, courierOptions, payName, money, day, time, thumb, textField, showDrawer, allowed, toast, render, statusTag, warehouse, billable, packable, drawers, forms, actions, DRAWER_PERMS, FORM_PERMS, ACTION_PERMS });
    window.IFLiveReaders({ B: window.IFBusiness, D, P, store, ui, esc, money, day, time, thumb, head, tabs, searchField, showDrawer, allowed, toast, render, PAGE_VIEWS, LISTS, drawers, forms, actions, ACTION_PERMS });
    window.IFLiveBusiness({ A, D, P, me: () => me, store, ui, esc, money, day, icon, head, tabs, select, thumb, textField, showDrawer, closeDrawer: () => drawer.close(), showDoc, allowed, toast, render, PAGE_VIEWS, LISTS, drawers, forms, actions, ACTION_PERMS, FORM_PERMS });
  }
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  $('.side-store').innerHTML = `${twoTone('external')}<span class="side-label">View storefront</span>`;
  $('.bar-menu').innerHTML = icon('menu');
  $('.bar-collapse').innerHTML = icon('panel');
  $('.bar-search').innerHTML = `${icon('search')}<span>Search orders, books and pages</span><kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd>`;
  window.addEventListener('hashchange', () => { if (me) navigate(); });
  /* The store is open in another tab: an order or review arrives, or stock changes. */
  let reload = 0;
  window.addEventListener('storage', (event) => {
    if (!me || !['if-mock-db', 'if-published'].includes(event.key)) return;
    clearTimeout(reload);
    reload = setTimeout(() => { P.applyAdmin(D); pullLive(); if (!drawer.open) render(); }, 250);
  });
  navigate();
})();
