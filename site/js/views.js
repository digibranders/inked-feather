/* Page templates. Each returns { title, html, tab, buyBar?, mount? }. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { state, esc, money, dayText, icon, cover, volume, bookCard } = U;

  const GENRES = ['All', ...new Set(D.BOOKS.map((b) => b.genre))];

  const pinForm = (id, label) => `<form class="pin" data-form="pincode" novalidate>
    <label for="${id}">${label}</label>
    <div class="pin-row"><input id="${id}" name="pincode" inputmode="numeric" autocomplete="postal-code" maxlength="6" placeholder="6-digit pincode" value="${esc(state.pincode)}">
    <button type="submit" class="btn btn-line">Check</button></div>
    <p class="field-error" role="alert" hidden></p></form>`;

  const readButton = (book, className) => (root.IFReader.has(book.id)
    ? `<button type="button" class="${className}" data-action="read" data-book="${book.id}">Read ${root.IFReader.FREE_PAGES} pages free</button>` : '');

  const SLIDES = [
    { id: 'salt-road', line: 'Three generations of a salt-pan family, and the daughter who leaves to count what the others carried.' },
    { id: 'night-ferry', line: 'A year on the Brahmaputra with a river that moves the map every monsoon.' },
    { id: 'attar', line: 'A widow and her apprentice try to bottle the smell of first rain before the lease runs out.' },
  ];

  function hero() {
    return `<section class="hero" aria-roledescription="carousel" aria-label="Featured books">
      <div class="slides">${SLIDES.map((slide, i) => {
    const b = D.bookById(slide.id);
    return `<article class="slide" style="--stage:${root.IFCovers.style(b.id).stage}" aria-label="${i + 1} of ${SLIDES.length}" ${i ? 'inert' : ''}>
          <a class="slide-art" href="#/book/${b.id}" aria-label="${esc(b.title)}">${volume(b)}</a>
          <div class="slide-copy"><h2>${esc(b.title)}</h2><p>${slide.line}</p><p class="slide-by"><a href="#/author/${D.authorByName(b.author).id}">${esc(b.author)}</a></p>
            <div class="slide-actions"><a class="btn btn-cream" href="#/book/${b.id}">View book</a>${readButton(b, 'btn btn-light')}</div></div>
        </article>`;
  }).join('')}</div>
      <div class="hero-nav">
        ${SLIDES.map((s, i) => `<button type="button" class="dot" data-action="slide" data-index="${i}" aria-label="Show ${esc(D.bookById(s.id).title)}" aria-current="${i === 0}"></button>`).join('')}
        <button type="button" class="hero-pause" data-action="slide-pause" aria-pressed="false">Pause</button>
      </div></section>`;
  }

  /* One slide at a time; moves on by itself unless paused, hovered, focused or motion is reduced. */
  function mountHero(el) {
    const box = el.querySelector('.hero');
    const slides = [...box.querySelectorAll('.slide')];
    const dots = [...box.querySelectorAll('.dot')];
    const track = box.querySelector('.slides');
    const pause = box.querySelector('.hero-pause');
    let at = 0;
    let held = false;
    const show = (index) => {
      at = (index + slides.length) % slides.length;
      track.style.transform = `translateX(${-at * 100}%)`;
      slides.forEach((s, i) => { s.inert = i !== at; });
      dots.forEach((d, i) => d.setAttribute('aria-current', String(i === at)));
    };
    box.showSlide = show;
    if (root.matchMedia('(prefers-reduced-motion: reduce)').matches) pause.hidden = true;
    const timer = setInterval(() => {
      const paused = pause.hidden || held || pause.getAttribute('aria-pressed') === 'true' || document.querySelector('dialog[open]');
      if (!paused) show(at + 1);
    }, 6000);
    box.addEventListener('mouseenter', () => { held = true; });
    box.addEventListener('mouseleave', () => { held = false; });
    box.addEventListener('focusin', (e) => { held = e.target.matches(':focus-visible'); });
    box.addEventListener('focusout', () => { held = false; });
    let startX = 0;
    box.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', (e) => {
      const moved = e.changedTouches[0].clientX - startX;
      if (Math.abs(moved) > 50) show(at + (moved < 0 ? 1 : -1));
    });
    return () => clearInterval(timer);
  }

  /* Every "view all" is the same quiet outline button, centred under its row. */
  const viewAll = (href, label) => `<p class="view-all"><a class="btn btn-line" href="${href}" data-action="clear-filters">${label}</a></p>`;

  const shelf = (title, books, all = false) => `<section class="wrap block">
    <h2 class="block-title">${title}</h2><div class="grid">${books.map(bookCard).join('')}</div>
    ${all ? viewAll('#/books', `View all ${D.BOOKS.length} books`) : ''}</section>`;

  /* One panel per author, in the colour of their book, which rises from the foot of the panel. */
  const authorPanel = (a) => {
    const book = D.booksBy(a)[0];
    return `<li><a class="voice" href="#/author/${a.id}" style="--stage:${root.IFCovers.style(book.id).stage}">
          <span class="voice-quote">“${esc(a.quote)}”</span>
          <span class="voice-name">${esc(a.name)}</span>
          <span class="voice-writes">${esc(a.writes)}</span>
          <span class="voice-book" aria-hidden="true">${cover(book)}</span></a></li>`;
  };

  const authorPanels = () => `<section class="wrap block">
      <h2 class="block-title">Our authors</h2>
      <ul class="voices">${D.AUTHORS.slice(0, 4).map(authorPanel).join('')}</ul>
      ${viewAll('#/authors', `View all ${D.AUTHORS.length} authors`)}</section>`;

  function authors() {
    return { title: 'Authors', tab: 'authors', html: `<div class="wrap page">
      <header class="listing-head"><h1>Authors</h1><p>${D.AUTHORS.length} writers</p></header>
      <ul class="voices voices-all">${D.AUTHORS.map(authorPanel).join('')}</ul></div>` };
  }

  function home() {
    const fresh = D.BOOKS.filter((b) => b.year === 2026).slice(0, 4);
    const earlier = D.BOOKS.filter((b) => b.year !== 2026).slice(0, 4);
    const html = `${hero()}
    ${shelf('New this season', fresh, true)}
    <section class="banner">
      <h2>A book for every reader</h2>
      <div class="banner-row" aria-hidden="true">${D.BOOKS.slice(0, 8).map((b) => volume(b)).join('')}</div>
      <p>Hardcover, paperback and e-book. Free delivery over ${money(D.FREE_SHIPPING_FROM)}.</p>
      <a class="btn btn-light" href="#/books">See all books</a>
    </section>
    ${authorPanels()}
    ${shelf('Still being read', earlier, true)}
    <section class="wrap block discover">
      <h2 class="block-title">Discover more</h2>
      <div class="tiles">
        <button type="button" class="tile" data-action="read" data-book="salt-road">
          <span class="tile-art tile-pages" aria-hidden="true"><span></span><span></span></span>
          <strong>Read before you buy</strong><span>The first ${root.IFReader.FREE_PAGES} pages are free.</span></button>
        <a class="tile" href="#/warehouses">
          <span class="tile-art tile-ship" aria-hidden="true">${icon('truck')}</span>
          <strong>Packed close to you</strong><span>See which warehouse serves your pincode.</span></a>
        <a class="tile" href="#/books" data-action="pick-format" data-format="ebook">
          <span class="tile-art tile-ebook" aria-hidden="true">${icon('download')}</span>
          <strong>E-books</strong><span>EPUB and PDF, ready when you pay.</span></a>
      </div>
    </section>`;
    return { title: 'Inked Feather Publication', tab: 'home', html, mount: mountHero };
  }

  function filteredBooks() {
    const { genre, format, sort, query } = state.filters;
    const q = query.trim().toLowerCase();
    const price = (b) => (format === 'all' ? Math.min(...Object.values(b.prices)) : b.prices[format]);
    const list = D.BOOKS.filter((b) => (genre === 'All' || b.genre === genre)
      && (format === 'all' || b.prices[format])
      && (!q || `${b.title} ${b.author}`.toLowerCase().includes(q)));
    const sorters = { new: (a, b) => b.year - a.year, low: (a, b) => price(a) - price(b), high: (a, b) => price(b) - price(a) };
    return list.sort(sorters[sort]);
  }

  const countText = () => {
    const total = filteredBooks().length;
    return `${total} ${total === 1 ? 'title' : 'titles'}`;
  };

  const resultsHtml = () => {
    const list = filteredBooks();
    if (!list.length) {
      return `<div class="empty"><p>No book matches that.</p><button type="button" class="btn btn-line" data-action="clear-filters">Show all books</button></div>`;
    }
    return `<div class="grid">${list.map(bookCard).join('')}</div>`;
  };

  const HEADINGS = { all: 'Books', hardcover: 'Hardcovers', paperback: 'Paperbacks', ebook: 'E-books' };

  const subjectTab = (genre) => `<button type="button" class="subject" data-action="filter" data-group="genre" data-value="${genre}"
    aria-pressed="${state.filters.genre === genre}">${genre === 'All' ? 'All subjects' : genre}</button>`;

  /* A menu button with its own list, in place of the system select. */
  const dropdown = (name, label, options) => {
    const current = options.find(([value]) => value === state.filters[name]) || options[0];
    return `<div class="dropdown" data-dropdown="${name}">
      <button type="button" class="dropdown-button" data-action="dropdown" aria-haspopup="listbox" aria-expanded="false" aria-label="${label}: ${current[1]}">
        <span>${current[1]}</span></button>
      <div class="dropdown-menu" role="listbox" aria-label="${label}" hidden>${options.map(([value, text]) => `
        <button type="button" class="dropdown-option" role="option" tabindex="-1" data-action="choose" data-value="${value}"
          aria-selected="${state.filters[name] === value}">${text}</button>`).join('')}</div></div>`;
  };

  /* One heading, one bar: subjects on the left, format and order on the right. */
  function books() {
    const formats = [['all', 'All formats'], ...Object.entries(D.FORMATS).map(([key, f]) => [key, f.label])];
    const orders = [['new', 'Newest first'], ['low', 'Price: low to high'], ['high', 'Price: high to low']];
    const html = `<div class="wrap page">
      <header class="listing-head"><h1>${HEADINGS[state.filters.format]}</h1><p id="count" aria-live="polite">${countText()}</p></header>
      ${state.filters.query ? `<p class="query">Results for “${esc(state.filters.query)}”
        <button type="button" class="link" data-action="clear-filters">Clear search</button></p>` : ''}
      <div class="filterbar">
        <div class="subjects" aria-label="Subject">${GENRES.map(subjectTab).join('')}</div>
        <div class="selects">${dropdown('format', 'Format', formats)}${dropdown('sort', 'Sort by', orders)}</div>
      </div>
      <div id="results">${resultsHtml()}</div></div>`;
    return { title: 'Books', tab: 'books', html };
  }

  function stockNote(book, format) {
    if (format === 'ebook') return 'Download as soon as you pay.';
    if (!state.pincode) return D.totalStock(book, format) ? `In stock. Free delivery over ${money(D.FREE_SHIPPING_FROM)}.` : 'Out of stock in this format.';
    const r = D.route(book, format, state.pincode);
    if (!r.warehouse) return 'Out of stock in this format.';
    return `Ships from our <strong>${r.warehouse.city}</strong> warehouse. Arrives by <strong>${dayText(r.days)}</strong>.`;
  }

  function book(id, format) {
    const b = D.bookById(id);
    if (!b) return notFound();
    const chosen = b.prices[format] ? format : (b.prices.paperback ? 'paperback' : Object.keys(b.prices)[0]);
    const soldOut = chosen !== 'ebook' && D.totalStock(b, chosen) === 0;
    const related = D.BOOKS.filter((o) => o.id !== b.id && (o.genre === b.genre || o.author === b.author)).slice(0, 4);
    const details = [['Author', b.author], ['Subject', b.genre], ['Pages', b.pages], ['Published', b.year], ['Language', 'English'], ['Publisher', 'Inked Feather']];
    const html = `<div class="wrap page product">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="#/books">Books</a><span aria-hidden="true">/</span><span>${esc(b.genre)}</span></nav>
      <div class="stage" style="--stage:${root.IFCovers.style(b.id).stage}"><span class="stage-book is-${chosen}">${chosen === 'ebook' ? cover(b) : volume(b)}</span></div>
      <div class="buy">
        <h1>${esc(b.title)}</h1>
        <p class="by"><a href="#/author/${D.authorByName(b.author).id}">${esc(b.author)}</a></p>
        <fieldset class="formats"><legend>Format</legend>${Object.keys(b.prices).map((f) => `
          <label class="format"><input type="radio" name="format" value="${f}" data-action="format" data-book="${b.id}" ${f === chosen ? 'checked' : ''}>
          <span><span class="format-name">${D.FORMATS[f].label}</span><span class="format-price">${money(b.prices[f])}</span></span></label>`).join('')}
        </fieldset>
        <p class="format-note">${D.FORMATS[chosen].note}</p>
        <button type="button" class="btn btn-solid btn-block buy-main" data-action="add" data-book="${b.id}" data-format="${chosen}" ${soldOut ? 'disabled' : ''}>
          ${soldOut ? 'Out of stock' : `Add to cart, ${money(b.prices[chosen])}`}</button>
        ${readButton(b, 'btn btn-line btn-block look')}
        <div class="delivery">${chosen === 'ebook' ? '' : pinForm('pin-book', 'Check delivery')}<p>${stockNote(b, chosen)}</p></div>
        <h2>About the book</h2><p>${esc(b.blurb)}</p>
        <h2>Details</h2><dl class="details">${details.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </div></div>
      ${related.length ? shelf('Read next', related) : ''}`;
    const buyBar = soldOut ? '' : `<div class="buybar-info"><span class="buybar-format">${D.FORMATS[chosen].label}</span><span class="buybar-price">${money(b.prices[chosen])}</span></div>
      <button type="button" class="btn btn-solid" data-action="add" data-book="${b.id}" data-format="${chosen}">Add to cart</button>`;
    return { title: b.title, tab: 'books', html, buyBar };
  }

  const lineMeta = (line) => {
    const b = D.bookById(line.bookId);
    if (line.format === 'ebook') return 'Download';
    if (!state.pincode) return 'Warehouse set by your pincode';
    const r = D.route(b, line.format, state.pincode, line.qty);
    return r.warehouse ? `From ${r.warehouse.city}, by ${dayText(r.days)}` : 'Not enough stock for this quantity';
  };

  function totals(lines) {
    const sub = D.subtotal(lines);
    const ship = D.shippingFor(lines);
    const off = D.discountFor(lines, state.coupon);
    return `<dl class="totals"><div><dt>Subtotal</dt><dd>${money(sub)}</dd></div>
      ${off ? `<div><dt>${D.OFFER.code}</dt><dd>−${money(off)}</dd></div>` : ''}
      <div><dt>Delivery</dt><dd>${ship ? money(ship) : 'Free'}</dd></div>
      <div class="totals-due"><dt>Total</dt><dd>${money(sub + ship - off)}</dd></div></dl>`;
  }

  function cartLines() {
    if (!state.cart.length) {
      return `<div class="empty"><p>Your cart is empty.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div>`;
    }
    return `<ul class="lines">${state.cart.map((line, i) => {
      const b = D.bookById(line.bookId);
      return `<li><span class="line-cover">${cover(b)}</span>
        <div class="line-info"><span class="line-title">${esc(b.title)}</span><span class="line-sub">${D.FORMATS[line.format].label}, ${money(b.prices[line.format])}</span>
          <span class="line-ship">${lineMeta(line)}</span>
          <div class="line-controls">${line.format === 'ebook' ? '' : `<span class="stepper">
            <button type="button" data-action="qty" data-index="${i}" data-delta="-1" aria-label="One fewer copy of ${esc(b.title)}" ${line.qty === 1 ? 'disabled' : ''}>−</button>
            <output>${line.qty}</output>
            <button type="button" data-action="qty" data-index="${i}" data-delta="1" aria-label="One more copy of ${esc(b.title)}" ${line.qty === 10 ? 'disabled' : ''}>+</button></span>`}
            <button type="button" class="link" data-action="remove" data-index="${i}">Remove</button></div></div></li>`;
    }).join('')}</ul>${totals(state.cart)}<a class="btn btn-solid btn-block" href="#/checkout">Checkout</a>`;
  }

  const field = (name, label, attrs = '') => `<div class="field"><label for="f-${name}">${label}</label>
    <input id="f-${name}" name="${name}" ${attrs} aria-describedby="e-${name}"><p class="field-error" id="e-${name}" hidden></p></div>`;

  function summaryHtml() {
    return `<ul class="mini">${state.cart.map((l) => `<li><span>${esc(D.bookById(l.bookId).title)} <em>${D.FORMATS[l.format].label} × ${l.qty}</em></span>
      <span class="line-ship">${lineMeta(l)}</span></li>`).join('')}</ul>${totals(state.cart)}`;
  }

  function checkout() {
    if (!state.cart.length) {
      return { title: 'Checkout', tab: 'orders', html: `<div class="wrap page narrow"><h1>Checkout</h1>${cartLines()}</div>` };
    }
    const physical = state.cart.some((l) => l.format !== 'ebook');
    const html = `<div class="wrap page checkout"><h1>Checkout</h1>
      <form data-form="checkout" novalidate>
        <h2>Contact</h2>${field('name', 'Full name', 'autocomplete="name"')}${field('email', 'Email', 'type="email" autocomplete="email"')}
        ${physical ? `<h2>Delivery address</h2>${field('address', 'House, street, area', 'autocomplete="street-address"')}
          ${field('city', 'City', 'autocomplete="address-level2"')}
          ${field('pincode', 'Pincode', `inputmode="numeric" maxlength="6" autocomplete="postal-code" data-action="checkout-pin" value="${esc(state.pincode)}"`)}` : ''}
        <fieldset class="pay"><legend>Payment</legend>${['UPI', 'Card', ...(physical ? ['Cash on delivery'] : [])].map((m, i) => `
          <label><input type="radio" name="payment" value="${m}" ${i ? '' : 'checked'}><span>${m}</span></label>`).join('')}</fieldset>
        <p class="hint">This is a mockup. No payment is taken and nothing is sent.</p>
        <button type="submit" class="btn btn-solid btn-block">Place order</button>
      </form>
      <aside class="summary"><h2>Your order</h2><div id="summary">${summaryHtml()}</div></aside></div>`;
    return { title: 'Checkout', tab: 'orders', html };
  }

  function orders() {
    const body = state.orders.length
      ? `<ul class="order-list">${state.orders.map((o) => `<li><a href="#/order/${o.id}"><span><strong>${o.id}</strong>
          <span>${o.lines.map((l) => esc(D.bookById(l.bookId).title)).join(', ')}</span></span><span>${money(o.total)} ${icon('arrow')}</span></a></li>`).join('')}</ul>`
      : `<div class="empty"><p>You have no orders yet. Once you buy a book, you can follow it here from the warehouse to your door.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div>`;
    return { title: 'Orders', tab: 'orders', html: `<div class="wrap page narrow"><h1>Your orders</h1>${body}</div>` };
  }

  function track(id) {
    const order = state.orders.find((o) => o.id === id);
    if (!order) return orders();
    const parcels = order.lines.map((l) => {
      const b = D.bookById(l.bookId);
      const head = `<h2>${esc(b.title)}</h2><p class="line-sub">${D.FORMATS[l.format].label} × ${l.qty}</p>`;
      if (!l.warehouseId) return `<article class="parcel">${head}<p>Your download link goes to ${esc(order.email)}.</p></article>`;
      const w = D.warehouseById(l.warehouseId);
      const steps = [['Order placed', dayText(0), true], [`Packing in ${w.city}`, `${w.area} warehouse`, true],
        ['On the way', `Leaves before ${w.cutoff} tomorrow`, false], [`Delivered to ${order.city}`, `Expected ${dayText(l.days)}`, false]];
      return `<article class="parcel">${head}<ol class="timeline">${steps.map(([t, s, done]) => `<li class="${done ? 'done' : ''}"><strong>${esc(t)}</strong><span>${esc(s)}</span></li>`).join('')}</ol></article>`;
    }).join('');
    const html = `<div class="wrap page narrow"><h1>Order placed</h1>
      <p class="lede">Order ${order.id}, ${money(order.total)}, paid by ${esc(order.payment)}.</p>${parcels}
      <a class="btn btn-line btn-block" href="#/books">Keep browsing</a></div>`;
    return { title: `Order ${order.id}`, tab: 'orders', html };
  }

  function warehouses() {
    const yours = state.pincode ? D.homeWarehouse(state.pincode) : null;
    const html = `<div class="wrap page"><h1>Where your books ship from</h1>
      <p class="lede">Each print order is packed at the closest warehouse that has your book. If it has run out, the next one sends it.</p>
      ${pinForm('pin-wh', 'Find your warehouse')}
      <ul class="depot-cards">${D.WAREHOUSES.map((w, i) => `<li class="${w === yours ? 'is-yours' : ''}">
        <h2>${w.city}</h2>${w === yours ? '<p class="tag">Serves your pincode</p>' : ''}
        <dl class="details"><div><dt>Area</dt><dd>${w.area}</dd></div><div><dt>Serves</dt><dd>${w.serves}</dd></div>
        <div><dt>Same-day dispatch</dt><dd>Orders before ${w.cutoff}</dd></div>
        <div><dt>Titles in stock</dt><dd>${D.BOOKS.filter((b) => Object.values(b.stock).some((s) => s[i] > 0)).length} of ${D.BOOKS.length}</dd></div></dl></li>`).join('')}</ul></div>`;
    return { title: 'Warehouses', tab: 'warehouses', html };
  }

  const initials = (name) => name.split(' ').map((part) => part[0]).join('');

  /* A public author page: who they are, their books, and the other authors. */
  function author(id) {
    const a = D.authorById(id);
    if (!a) return notFound();
    const own = D.booksBy(a);
    const lead = own.find((b) => root.IFReader.has(b.id)) || own[0];
    const html = `
    <section class="writer" style="--stage:${root.IFCovers.style(lead.id).stage}">
      <div class="wrap writer-grid">
        <div class="portrait" role="img" aria-label="Portrait of ${esc(a.name)} to come"><span aria-hidden="true">${initials(a.name)}</span></div>
        <div class="writer-copy">
          <h1>${esc(a.name)}</h1>
          <p class="writer-meta">${esc(a.writes)} · ${esc(a.from)}</p>
          <blockquote>“${esc(a.quote)}”</blockquote>
          ${a.bio.map((p) => `<p>${esc(p)}</p>`).join('')}
          ${readButton(lead, 'btn btn-cream')}
        </div>
      </div>
    </section>
    ${shelf(`Books by ${esc(a.name)}`, own)}
    <section class="wrap block">
      <h2 class="block-title">More authors</h2>
      <ul class="writers">${D.AUTHORS.filter((other) => other !== a).slice(0, 3).map((other) => `<li><a href="#/author/${other.id}">
        <span class="writer-mark" style="--stage:${root.IFCovers.style(D.booksBy(other)[0].id).stage}" aria-hidden="true">${initials(other.name)}</span>
        <strong>${esc(other.name)}</strong><span>${esc(other.writes)}</span></a></li>`).join('')}</ul>
      ${viewAll('#/authors', `View all ${D.AUTHORS.length} authors`)}
    </section>`;
    return { title: a.name, tab: 'authors', html };
  }

  /* Footer destinations. Each says plainly what the client still has to supply. */
  const INFO = {
    about: ['About us', ['The story of Inked Feather Publication will go here, in the client’s own words.']],
    publishing: ['Getting published', ['Submission guidelines, what to send and how long a reply takes will go here.']],
    faqs: ['Questions and answers', ['Can I read before buying? Yes. Selected books offer their first ten pages free.', 'Where does my book ship from? From the closest warehouse that has it. Check your pincode on any book page.']],
    contact: ['Contact us', ['Email, phone and office address are still to come from the client.']],
    shipping: ['Shipping and delivery', [`Delivery is free on orders over ${money(D.FREE_SHIPPING_FROM)}, and ${money(D.SHIPPING_FEE)} below that.`, 'E-books are downloaded as soon as you pay.']],
    returns: ['Returns and cancellations', ['The client’s returns and cancellation policy will go here.']],
    trade: ['Sales and distribution', ['Terms for bookshops, libraries and distributors will go here.']],
    'how-to-order': ['How to order', ['Trade ordering steps and account setup will go here.']],
    catalogue: ['Trade catalogue', ['The season’s catalogue will be offered here for download.']],
    terms: ['Terms of service', ['To be supplied by the client before launch.']],
    privacy: ['Privacy policy', ['To be supplied by the client before launch.']],
    cookies: ['Cookie policy', ['To be supplied by the client before launch.']],
  };

  function info(slug) {
    if (!Object.hasOwn(INFO, slug)) return notFound();
    const [title, paragraphs] = INFO[slug];
    return { title, tab: 'home', html: `<div class="wrap page narrow"><h1>${title}</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</div>` };
  }

  /* The offer card: small label, framed picture, headline, code line, bold line, one button. */
  function offer() {
    const shown = ['night-ferry', 'salt-road', 'attar'].map((id) => cover(D.bookById(id))).join('');
    return `<button type="button" class="offer-close" data-action="close-offer" aria-label="Close offer"><span>${icon('close')}</span></button>
      <p class="offer-eyebrow">Opening offer · sample</p>
      <div class="offer-frame" aria-hidden="true">${shown}</div>
      <h2 id="offer-title">Start your shelf with Inked Feather</h2>
      <p>Use code <strong class="offer-code">${D.OFFER.code}</strong> to get ${D.OFFER.rate * 100}% off your first order.</p>
      <p><strong>+ Free delivery over ${money(D.FREE_SHIPPING_FROM)}</strong></p>
      <button type="button" class="btn btn-solid" data-action="take-offer">Start reading</button>`;
  }

  const notFound = () => ({
    title: 'Page not found', tab: 'home',
    html: `<div class="wrap page narrow"><h1>Page not found</h1><div class="empty"><a class="btn btn-solid" href="#/books">Browse the books</a></div></div>`,
  });

  root.IFViews = { authors, author, home, books, book, checkout, orders, track, warehouses, info, offer, notFound, resultsHtml, countText, summaryHtml, cartLines };
})(window);
