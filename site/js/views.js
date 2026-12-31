/* Page templates. Each returns { title, html, tab, buyBar?, mount? }. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { state, esc, money, dayText, icon, cover, volume, bookCard } = U;

  const GENRES = ['All', ...new Set(D.BOOKS.map((b) => b.genre))];

  const readButton = (book, className) => (root.IFReader.has(book.id)
    ? `<button type="button" class="${className}" data-action="read" data-book="${book.id}">Read ${root.IFReader.FREE_PAGES} pages free</button>` : '');

  /* True on the real server. The design files run on a mock with a few demo controls, which the real shop never shows. */
  const onServer = () => Boolean(root.IFApi && root.IFApi.remote);
  /* An order keeps the names of its books, so it still reads well after a book has left the shop. */
  const lineBook = (line) => D.bookById(line.bookId) || { id: '', title: line.title || 'A book we no longer sell', author: '' };
  const lineCover = (line) => (D.bookById(line.bookId) ? cover(D.bookById(line.bookId))
    : `<span class="cover frame-round" style="--cloth:#162b52;--cover-ink:#f7f4ec"><span class="cover-body"><span class="cover-top"><span class="cover-title">${esc(lineBook(line).title)}</span></span></span></span>`);

  /* The amounts for the ticked books. The server's own answer is used when it is for exactly this cart; until it arrives,
     and in the design files, the same sums are made here. */
  const quoteKey = () => JSON.stringify([U.chosen().map((l) => [l.bookId, l.format, l.qty]), state.coupon, state.pincode]);
  const freshQuote = () => (state.quote && state.quote.key === quoteKey() ? state.quote : null);
  function amounts() {
    const quote = freshQuote();
    if (quote) return { sub: quote.subtotal, off: quote.discount, ship: quote.shipping, total: quote.total, code: quote.discount ? quote.coupon.code : '' };
    const lines = U.chosen();
    const sub = D.subtotal(lines);
    const off = D.discountFor(lines, state.coupon);
    const ship = D.shippingFor(lines, state.coupon);
    return { sub, off, ship, total: sub + ship - off, code: off ? state.coupon : '' };
  }

  function reviewCard(review, compact = false) {
    return `<article class="review-card${compact ? ' review-card-compact' : ''}">
      <div class="review-card-head">
        <span class="review-rating" role="img" aria-label="${review.rating} out of 5 stars">${review.rating}<span aria-hidden="true">★</span></span>
        <time datetime="${review.date}">${esc(review.dateLabel)}</time>
      </div>
      <h4>${esc(review.title)}</h4><p>${esc(review.text)}</p>
      <span class="review-by">${esc(review.reviewer)}${review.verified ? '<span class="verified">Verified buyer</span>' : ''}</span>
    </article>`;
  }

  /* Real data from the API once loaded; sample data until then. */
  const feedbackFor = (book) => state.feedback[book.id] || D.reviewData(book);

  const STARS = [5, 4, 3, 2, 1];
  const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* Who may review: only people who bought this book. The server enforces it; this tells them where they stand. */
  function reviewCta(book) {
    const gate = state.eligibility[book.id];
    /* Someone who has not bought the book is not told they cannot review it; the box only appears when it is useful. */
    if (!gate || gate.state === 'not_purchased') return '';
    const action = {
      signed_out: `<button type="button" class="btn btn-line btn-small" data-action="open-signin" data-then="review:${book.id}">Sign in</button>`,
      eligible: `<button type="button" class="btn btn-solid btn-small" data-action="write-review" data-book="${book.id}">Write a review</button>`,
      awaiting_delivery: '<a class="btn btn-line btn-small" href="#/orders">Your orders</a>',
    }[gate.state] || '';
    return `<div class="review-cta" data-state="${gate.state}"><span class="review-cta-mark" aria-hidden="true">${icon(gate.state === 'eligible' ? 'star' : 'check')}</span><p>${esc(gate.message)}</p>${action}</div>`;
  }

  function reviewForm(book, fieldsErrors = {}) {
    const err = (name) => (fieldsErrors[name] ? `<p class="field-error" id="e-r-${name}">${esc(fieldsErrors[name])}</p>` : `<p class="field-error" id="e-r-${name}" hidden></p>`);
    return `<form data-form="review" data-book="${book.id}" novalidate class="review-form">
      <p class="sheet-lede">${esc(book.title)}, by ${esc(book.author)}. You bought this book, so your review is marked <strong>Verified buyer</strong>.</p>
      <fieldset class="star-pick"><legend>Your rating</legend>
        <div class="star-row">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="rating" id="star-${n}" value="${n}"><label for="star-${n}" title="${n} out of 5"><span aria-hidden="true">★</span><span class="sr-only">${n} out of 5</span></label>`).join('')}</div>
        ${err('rating')}</fieldset>
      <div class="field"><label for="r-title">Headline</label><input id="r-title" name="title" maxlength="80" placeholder="In a few words" aria-describedby="e-r-title">${err('title')}</div>
      <div class="field"><label for="r-text">Your review</label><textarea id="r-text" name="text" rows="5" maxlength="1000" placeholder="What did you think of it?" aria-describedby="e-r-text"></textarea>${err('text')}</div>
      <button type="submit" class="btn btn-solid btn-block">Post review</button></form>`;
  }

  /* For a sold-out edition. One email, once. */
  function stockAlertForm(book, format) {
    return `<form data-form="stock-alert" data-book="${book.id}" data-format="${format}" novalidate>
      <p class="sheet-lede">${esc(book.title)}, ${D.FORMATS[format].label.toLowerCase()}, is out of stock. We will send you one email when you can buy it again.</p>
      <div class="field"><label for="sa-email">Email</label><input id="sa-email" name="email" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" value="${esc(state.session.email || '')}" aria-describedby="e-sa-email">
        <p class="field-error" id="e-sa-email" role="alert" hidden></p></div>
      <button type="submit" class="btn btn-solid btn-block">Email me</button></form>`;
  }

  function ratingsPreview(book, feedback) {
    const path = `#/book/${book.id}/reviews`;
    return `<section class="book-ratings wrap" aria-labelledby="ratings-title-${book.id}">
      <h2 id="ratings-title-${book.id}">Ratings &amp; Reviews</h2>
      <a class="ratings-summary" href="${path}" aria-label="View all ratings and reviews for ${esc(book.title)}">
        ${feedback.ratingCount ? `<span class="ratings-score"><strong>${feedback.average.toFixed(1)}</strong><span aria-hidden="true">★</span></span>` : ''}
        <span class="ratings-meta">${feedback.ratingCount ? `<span>${counted(feedback.ratingCount, 'rating')}</span><span class="ratings-divider" aria-hidden="true"></span><span>${counted(feedback.reviewCount, 'review')}</span>` : '<span>No ratings yet</span>'}</span>
        <span class="ratings-chevron" aria-hidden="true">${icon('arrow')}</span>
      </a>
      <div class="customer-reviews-heading">
        <h3>Customer Reviews (${feedback.reviewCount})</h3>
        <a href="${path}">View All<span class="sr-only"> reviews for ${esc(book.title)}</span></a>
      </div>
      ${feedback.isDemo ? '<p class="reviews-note">Sample ratings and review copy for this local preview only; not customer feedback.</p>' : ''}
      ${reviewCta(book)}
      <div class="review-preview-list">${feedback.reviews.map((review) => reviewCard(review, true)).join('')}</div>
    </section>`;
  }

  const hash = (text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const isLight = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150;
  };
  const MOODS = { Fiction: 'Reflective', Travel: 'Wandering', Poetry: 'Quiet', Children: 'Playful', Memoir: 'Warm', 'Non-fiction': 'Curious', History: 'Absorbing' };
  const FEATURED_DEFAULT = 'that-opd-patient';
  /* What the publisher chose in the admin for the home page: the featured book, New this season, and extra shelves. */
  const homeSettings = () => (root.IFPublish ? root.IFPublish.read().home.main || {} : {});
  const featuredId = () => homeSettings().featured || FEATURED_DEFAULT;
  const NIGHT_FROM = 8;

  /* Three ways a printed spine is made: the cover art wraps round it, art above a plain colour, or ivory paper. Mixed as on a real shelf.
     A book without a cover picture is bound in plain cloth. */
  const JACKETS = ['wrap', 'panel', 'wrap', 'paper', 'panel'];
  const LONG_TITLE = 18;
  const THICKEST = 800;
  /* One book on the shelf: its spine, and its cover for when it is pulled forward. */
  function shelfBook(b, i) {
    const s = root.IFCovers.style(b.id);
    const photo = root.IFCovers.photo(b.id);
    const title = b.title.replace(/\u2019/g, "'");
    const by = b.author.length > 11 ? b.author.split(' ').pop() : b.author;
    const jacket = s.spineArt ? 'has-art' : `is-${photo ? s.jacket || JACKETS[i % JACKETS.length] : 'cloth'}${s.lowArt ? ' is-low' : ''}`;
    const thickness = s.spineArt ? 36 : 40 + Math.round(Math.min(b.pages || 200, THICKEST) / 11);
    const style = s.spineArt ? `--spine-art:url(../${s.spineArt})` : `--len:${title.length};--by:${by.length}`;
    return `<li class="shelf-item" data-book="${b.id}" style="--i:${i};--h:${88 + (hash(b.id) % 11)}%;--w:${thickness}px;--spine:${s.spine};--on-spine:${isLight(s.spine) ? '#2b1d10' : '#f3e6c8'};--book:${s.stage}">
      <button type="button" class="spine ${jacket}" style="${style}" data-action="shelf-pick" data-book="${b.id}" aria-pressed="false" aria-label="${esc(b.title)}, ${esc(b.author)}">
        ${photo && !s.spineArt ? `<span class="spine-art"><img class="spine-pic" src="${photo}" alt="" decoding="async" draggable="false"></span>` : ''}
        <span class="spine-title${title.length > LONG_TITLE ? ' is-long' : ''}">${esc(title)}</span><span class="spine-author">${esc(by)}</span><span class="spine-mark"></span></button>
      <a class="shelf-cover" href="#/book/${b.id}" tabindex="-1" aria-hidden="true">${cover(b)}</a></li>`;
  }

  const nowLine = (b) => `<span class="now-rule"></span><span class="now-text"><strong>${esc(b.title)}</strong><span aria-hidden="true">·</span><span class="now-by">${U.face(b.author)}${esc(b.author)}</span></span><span class="now-rule"></span>`;

  /* The opened book: a title page and an illustrated page, with the facts beside it. */
  function openBook(b) {
    const author = D.authorByName(b.author);
    const hours = Math.max(1, Math.round(b.pages / 45));
    const stats = [['Pages', b.pages], ['Reading time', `${hours} ${hours === 1 ? 'hr' : 'hrs'}`], ['Mood', MOODS[b.genre] || b.genre]];
    return `<div class="spread" aria-hidden="true">
        <div class="leaf-left"><div class="frame"><small>From the library of</small><strong>${esc(b.title)}</strong><span>${esc(b.author)}</span></div></div>
        <div class="leaf-right"><span class="vignette">${root.IFCovers.photo(b.id) ? `<img src="${root.IFCovers.photo(b.id)}" alt="">` : root.IFCovers.art(b.id)}</span><p>“${esc(b.blurb.split('. ')[0].replace(/\.$/, ''))}.”</p><small>${esc(b.genre)} · ${b.year}</small></div>
      </div>
      <div class="panel">
        <h2>${esc(b.title)}</h2>
        <p class="panel-by">${U.face(b.author)}<span>by <a href="#/author/${author.id}">${esc(b.author)}</a></span></p>
        ${U.rating(b)}
        <p class="panel-blurb">${esc(b.blurb)}</p>
        <dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        <div class="panel-actions"><a class="btn btn-cream" href="#/book/${b.id}">Get this book ${icon('arrow')}</a>${readButton(b, 'btn btn-glass')}</div>
        <p class="panel-from">From ${money(Math.min(...Object.values(b.prices)))} · ${Object.keys(b.prices).map((f) => D.FORMATS[f].label).join(', ')}</p>
      </div>`;
  }

  /* The hero: a sunlit reading room with every book on one shelf. Pull one forward, then open it. */
  function hero() {
    /* The shelf holds sixteen books: the ones the publisher picked for the home page, then the newest they added, then the catalogue.
       The featured one is added if the publisher picked a book outside them. */
    const chosenBooks = (homeSettings().picks || []).map((id) => D.bookById(id)).filter((b) => b && D.BOOKS.includes(b));
    const recent = [...new Set([...chosenBooks, ...D.BOOKS.filter(D.isAdded).sort(D.newestFirst)])].slice(0, 10);
    const onShelf = [...recent, ...[...D.BOOKS.slice(12, 16), ...D.BOOKS.slice(0, 12)].filter((b) => !recent.includes(b))].slice(0, 16);
    const featured = D.bookById(featuredId());
    if (featured && D.BOOKS.includes(featured) && !onShelf.includes(featured)) onShelf.unshift(featured);
    return `<section class="shelf-hero" data-view="shelf" aria-label="Our books on the shelf">
      <div class="scene"><img class="scene-art" src="assets/room.webp" alt="" decoding="sync" fetchpriority="high"><img class="scene-art scene-art-night" src="assets/room-night.webp" alt="" decoding="async"></div>
      <button type="button" class="scene-back" data-action="shelf-back" aria-label="Back to the shelf" tabindex="-1">${icon('arrow')}</button>
      <div class="shelf-view">
        <div class="wrap shelf-head"><h1>Books worth keeping.</h1><p>New writing from India in hardcover, paperback and e-book.</p>
          <p class="now" aria-live="polite" data-shelf-now></p></div>
        <div class="shelf-scroll"><ul class="shelf">${onShelf.map(shelfBook).join('')}</ul></div>
      </div>
      <div class="detail-view" data-detail inert></div></section>`;
  }

  function mountHero(el) {
    const box = el.querySelector('.shelf-hero');
    const items = [...box.querySelectorAll('.shelf-item')];
    const now = box.querySelector('[data-shelf-now]');
    const detail = box.querySelector('[data-detail]');
    const shelfView = box.querySelector('.shelf-view');
    const scroller = box.querySelector('.shelf-scroll');
    const back = box.querySelector('.scene-back');
    let timer = 0;
    let current = featuredId();

    const itemFor = (id) => items.find((item) => item.dataset.book === id);
    const centre = (item, behavior) => {
      scroller.scrollTo({ left: item.offsetLeft + item.offsetWidth / 2 - scroller.clientWidth / 2, behavior });
    };

    const pick = (id, behavior = 'smooth', recentre = true) => {
      if (id === current && box.dataset.pulled === 'yes') {
        openDetail(id);
        return;
      }
      current = id;
      box.dataset.pulled = 'yes';
      box.dataset.mode = items.indexOf(itemFor(id)) >= NIGHT_FROM ? 'night' : 'day';
      items.forEach((item) => {
        const on = item.dataset.book === id;
        item.classList.toggle('is-out', on);
        item.querySelector('.spine').setAttribute('aria-pressed', String(on));
      });
      const b = D.bookById(id);
      now.innerHTML = nowLine(b);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (recentre) centre(itemFor(id), behavior);
      }, behavior === 'auto' ? 0 : 640);
    };

    function openDetail(id) {
      detail.innerHTML = openBook(D.bookById(id));
      detail.scrollTop = 0;
      box.dataset.view = 'detail';
      shelfView.inert = true;
      detail.inert = false;
      back.tabIndex = 0;
      back.focus({ preventScroll: true });
      if (root.matchMedia('(max-width: 719px)').matches) {
        document.body.dataset.heroDetail = 'true';
        root.scrollTo({ top: root.scrollY + box.getBoundingClientRect().top, behavior: 'smooth' });
      }
    }

    function closeDetail() {
      box.dataset.view = 'shelf';
      document.body.removeAttribute('data-hero-detail');
      shelfView.inert = false;
      detail.inert = true;
      back.tabIndex = -1;
      itemFor(current).querySelector('.spine').focus({ preventScroll: true });
    }

    box.pick = pick;
    box.back = closeDetail;
    let hoverTimer = 0;
    box.addEventListener('pointerover', (event) => {
      const item = event.target.closest('.shelf-item');
      if (event.pointerType !== 'mouse' || !item || item.dataset.book === current) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (item.matches(':hover')) pick(item.dataset.book, 'smooth', false);
      }, 120);
    });
    box.addEventListener('click', (event) => {
      const link = event.target.closest('.shelf-cover');
      if (!link) return;
      event.preventDefault();
      openDetail(link.closest('.shelf-item').dataset.book);
    });
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && box.dataset.view === 'detail') {
        closeDetail();
        return;
      }
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const spines = [...box.querySelectorAll('.spine')];
      const at = spines.indexOf(document.activeElement);
      if (at < 0) return;
      event.preventDefault();
      spines[(at + (event.key === 'ArrowRight' ? 1 : -1) + spines.length) % spines.length].focus();
    });

    /* The featured book may have been moved to draft in the admin. */
    const first = itemFor(featuredId()) || items[0];
    current = first.dataset.book;
    first.classList.add('is-out');
    first.querySelector('.spine').setAttribute('aria-pressed', 'true');
    box.dataset.pulled = 'yes';
    box.dataset.mode = items.indexOf(first) >= NIGHT_FROM ? 'night' : 'day';
    now.innerHTML = nowLine(D.bookById(first.dataset.book));
    requestAnimationFrame(() => {
      centre(first, 'auto');
    });
    return () => clearTimeout(timer);
  }

  /* Every "view all" is the same quiet outline button, centred under its row. */
  const viewAll = (href, label) => `<p class="view-all"><a class="btn btn-line" href="${href}" data-action="clear-filters">${label}</a></p>`;

  const recentBooks = (except = '') => (state.recent || []).filter((id) => id !== except).map((id) => D.bookById(id)).filter((b) => b && b.status !== 'draft').slice(0, 4);
  const shelf = (title, books, all = false) => `<section class="wrap block">
    <h2 class="block-title">${title}</h2><div class="grid">${books.map(bookCard).join('')}</div>
    ${all ? viewAll('#/books', `View all ${D.BOOKS.length} books`) : ''}</section>`;

  /* One panel per author, in the colour of their book, which rises from the foot of the panel. */
  const authorPanel = (a) => {
    const book = D.booksBy(a)[0];
    return `<li><a class="voice" href="#/author/${a.id}" style="--stage:${root.IFCovers.style(book.id).stage}">
          <span class="voice-photo" aria-hidden="true">${face(a)}</span>
          <span class="voice-body">
            <span class="voice-writes">${esc(a.writes)}</span>
            <span class="voice-name">${esc(a.name)}</span>
            <span class="voice-quote">“${esc(a.quote)}”</span></span></a></li>`;
  };

  const authorPanels = () => `<section class="wrap block">
      <h2 class="block-title">Our authors</h2>
      <ul class="voices">${D.AUTHORS.slice(0, 4).map(authorPanel).join('')}</ul>
      ${viewAll('#/authors', `View all ${D.AUTHORS.length} authors`)}</section>`;

  /* On phones the authors are laid out like the books: two across, a portrait, then the name and a line about them. */
  const authorCard = (a) => {
    const count = D.booksBy(a).length;
    return `<li class="card"><a class="acard" href="#/author/${a.id}">
        <span class="acard-photo">${face(a)}</span>
        <span class="acard-name">${esc(a.name)}</span>
        <span class="acard-writes">${esc(a.writes)}</span>
        <span class="acard-count">${count} ${count === 1 ? 'book' : 'books'}</span></a></li>`;
  };

  function authors() {
    return { title: 'Authors', tab: 'authors', html: `<div class="wrap page">
      <header class="listing-head"><h1>Authors</h1><p>${D.AUTHORS.length} writers</p></header>
      <ul class="grid authors-grid">${D.AUTHORS.map(authorCard).join('')}</ul>
      <ul class="voices voices-all">${D.AUTHORS.map(authorPanel).join('')}</ul></div>` };
  }

  function home() {
    const chosen = homeSettings();
    const books = (ids) => (ids || []).map((id) => D.bookById(id)).filter((b) => b && D.BOOKS.includes(b));
    const picked = books(chosen.picks);
    const fresh = picked.length ? picked : D.BOOKS.filter((b) => b.year === 2026).sort(D.newestFirst).slice(0, 4);
    const earlier = D.BOOKS.filter((b) => b.year !== 2026).slice(0, 4);
    const html = `${hero()}
    ${shelf('New this season', fresh, true)}
    <section class="banner">
      <h2>A book for every reader</h2>
      <div class="banner-row" aria-hidden="true">${D.BOOKS.slice(0, 8).map((b) => volume(b)).join('')}</div>
      <p>Hardcover, paperback and e-book. Free delivery over ${money(D.FREE_SHIPPING_FROM)}.</p>
      <a class="btn btn-light" href="#/books">See all books</a>
    </section>
    ${(chosen.collections || []).map((c) => (books(c.ids).length ? shelf(esc(c.title), books(c.ids)) : '')).join('')}
    ${authorPanels()}
    ${recentBooks().length > 1 ? shelf('Recently viewed', recentBooks()) : ''}
    ${shelf('Still being read', earlier, true)}
    <section class="wrap block discover">
      <h2 class="block-title">Discover more</h2>
      <div class="tiles">
        <button type="button" class="tile" data-action="read-list">
          <span class="tile-art tile-pages" aria-hidden="true"><svg viewBox="0 0 240 160" fill="none">
            <defs>
              <linearGradient id="pg-l" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#e9dec6"/><stop offset="75%" stop-color="#f7f0df"/><stop offset="100%" stop-color="#dfd2b8"/></linearGradient>
              <linearGradient id="pg-r" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#dfd2b8"/><stop offset="25%" stop-color="#f7f0df"/><stop offset="100%" stop-color="#e5d9bf"/></linearGradient>
            </defs>
            <g transform="rotate(-5 120 84)">
              <path d="M36 32 L120 44 L204 32 L212 128 Q166 118 120 132 Q74 118 28 128 Z" fill="#6b442a"/>
              <path d="M40 28 Q80 18 120 34 L120 126 Q80 112 36 122 Z" fill="url(#pg-l)"/>
              <path d="M200 28 Q160 18 120 34 L120 126 Q160 112 204 122 Z" fill="url(#pg-r)"/>
              <line x1="120" y1="34" x2="120" y2="126" stroke="#c8baa0" stroke-width="1.2"/>
              <g stroke="#b2a68e" stroke-width="1.4" stroke-linecap="round">
                <path d="M51 42 Q80 34 109 44"/><path d="M51 50 Q80 42 109 52"/><path d="M50 58 Q80 50 109 60"/>
                <path d="M50 66 Q80 58 109 68"/><path d="M49 74 Q80 66 109 76"/><path d="M49 82 Q80 74 109 84"/>
                <path d="M48 90 Q80 82 109 92"/><path d="M48 98 Q80 90 109 100"/><path d="M47 106 Q78 99 104 108"/>
                <path d="M131 44 Q160 34 189 42"/><path d="M131 52 Q160 42 189 50"/><path d="M131 60 Q160 50 190 58"/>
                <path d="M131 68 Q160 58 190 66"/><path d="M131 76 Q160 66 191 74"/><path d="M131 84 Q160 74 191 82"/>
                <path d="M131 92 Q160 82 192 90"/><path d="M131 100 Q160 90 192 98"/><path d="M131 108 Q158 100 184 106"/>
              </g>
              <path d="M158 24 L174 23 L174 68 L166 61 L158 68 Z" fill="#8c4433"/>
            </g>
          </svg></span>
          <strong>Read before you buy</strong><span>The first ${root.IFReader.FREE_PAGES} pages are free.</span></button>
        <a class="tile" href="#/books" data-action="pick-format" data-format="ebook">
          <span class="tile-art tile-ebook" aria-hidden="true"><svg viewBox="0 0 240 170" fill="none">
            <g transform="rotate(9 120 85)">
              <rect x="66" y="14" width="108" height="142" rx="12" fill="#2c3530"/>
              <rect x="75" y="25" width="90" height="114" rx="3" fill="#efe8d8"/>
              <text x="120" y="42" text-anchor="middle" fill="#6f6759" font-family="Georgia, serif" font-size="9.5" letter-spacing="1">CHAPTER I</text>
              <g stroke="#9b9282" stroke-width="1.4" stroke-linecap="round">
                <line x1="85" y1="53" x2="155" y2="53"/><line x1="85" y1="60" x2="155" y2="60"/>
                <line x1="85" y1="67" x2="155" y2="67"/><line x1="85" y1="74" x2="128" y2="74"/>
                <line x1="85" y1="84" x2="155" y2="84"/><line x1="85" y1="91" x2="155" y2="91"/>
                <line x1="85" y1="98" x2="155" y2="98"/><line x1="85" y1="105" x2="132" y2="105"/>
                <line x1="85" y1="115" x2="155" y2="115"/><line x1="85" y1="122" x2="155" y2="122"/>
                <line x1="85" y1="129" x2="124" y2="129"/>
              </g>
              <rect x="112" y="146" width="16" height="3" rx="1.5" fill="#828882"/>
            </g>
          </svg></span>
          <strong>E-books</strong><span>EPUB and PDF, ready when you pay.</span></a>
      </div>
    </section>`;
    return { title: 'Inked Feather Publication', tab: 'home', html, mount: mountHero };
  }

  function filteredBooks() {
    const { genre, format, sort, query, free, genres, formats, authors } = state.filters;
    const q = query.trim().toLowerCase();
    const price = (b) => {
      const selectedFormats = formats.length ? formats : (format === 'all' ? Object.keys(b.prices) : [format]);
      return Math.min(...selectedFormats.filter((f) => b.prices[f]).map((f) => b.prices[f]));
    };
    const list = D.search(D.BOOKS, q, (b) => `${b.title} ${b.author}`).filter((b) => (genre === 'All' || b.genre === genre)
      && (!genres.length || genres.includes(b.genre))
      && (formats.length ? formats.some((f) => b.prices[f]) : (format === 'all' || b.prices[format]))
      && (!authors.length || authors.includes(b.author))
      && (!free || root.IFReader.has(b.id)));
    const sorters = { new: D.newestFirst, low: (a, b) => price(a) - price(b), high: (a, b) => price(b) - price(a) };
    return list.sort(sorters[sort]);
  }

  const countText = () => {
    const total = filteredBooks().length;
    return `${total} ${total === 1 ? 'title' : 'titles'}`;
  };

  /* A long list comes a page at a time, so the foot of the page stays within reach on a phone. */
  const BOOKS_PAGE = 24;

  const resultsHtml = () => {
    const wanted = JSON.stringify(state.filters);
    if (state.booksFor !== wanted) Object.assign(state, { booksFor: wanted, booksShown: BOOKS_PAGE });
    const list = filteredBooks();
    if (!list.length) {
      return `<div class="empty"><p>No book matches that.</p><button type="button" class="btn btn-line" data-action="clear-filters">Show all books</button></div>`;
    }
    const left = list.length - state.booksShown;
    const more = left > 0 ? `<p class="more-books"><button type="button" class="btn btn-line" data-action="more-books">Show ${Math.min(left, BOOKS_PAGE)} more books</button></p>` : '';
    return `<div class="grid">${list.slice(0, state.booksShown).map(bookCard).join('')}</div>${more}`;
  };

  const HEADINGS = { all: 'Books', hardcover: 'Hardcovers', paperback: 'Paperbacks', ebook: 'E-books' };

  const subjectTab = (genre) => `<button type="button" class="subject" data-action="filter" data-group="genre" data-value="${genre}"
    aria-pressed="${state.filters.genres.length ? state.filters.genres.includes(genre) : state.filters.genre === genre}">${U.genreIcon(genre)}${genre === 'All' ? 'All subjects' : genre}</button>`;

  /* A menu button with its own list, in place of the system select. */
  const dropdown = (name, label, options) => {
    const current = options.find(([value]) => value === state.filters[name]) || options[0];
    const selectedFormats = name === 'format' ? state.filters.formats : [];
    const currentLabel = selectedFormats.length > 1
      ? `${selectedFormats.length} formats`
      : selectedFormats.length === 1 ? D.FORMATS[selectedFormats[0]].label : current[1];
    return `<div class="dropdown" data-dropdown="${name}">
      <button type="button" class="dropdown-button" data-action="dropdown" aria-haspopup="listbox" aria-expanded="false" aria-label="${label}: ${currentLabel}">
        <span>${currentLabel}</span></button>
      <div class="dropdown-menu" role="listbox" aria-label="${label}" hidden>${options.map(([value, text]) => `
        <button type="button" class="dropdown-option" role="option" tabindex="-1" data-action="choose" data-value="${value}"
          aria-selected="${selectedFormats.length ? selectedFormats.includes(value) : state.filters[name] === value}">${text}</button>`).join('')}</div></div>`;
  };

  const activeFilters = () => state.filters.genres.length + state.filters.formats.length + state.filters.authors.length + (state.filters.free ? 1 : 0);

  /* The filter sheet: raised chips that press in when chosen, and a live count on the button. */
  function filterSheet() {
    const chip = (group, value, label, on, photo = '', icon = '') => `<button type="button" class="fs-chip${photo ? ' fs-chip-person' : ''}" data-action="fchip" data-group="${group}" data-value="${esc(value)}" aria-pressed="${on}">${photo ? `<img src="${photo}" alt="" width="28" height="28" loading="lazy" decoding="async">` : icon}${esc(label)}</button>`;
    const f = state.filters;
    const n = filteredBooks().length;
    return `<div class="fs">
      <section class="fs-group"><h3>Subject</h3><div class="fs-chips">${GENRES.filter((g) => g !== 'All').map((g) => chip('genres', g, g, f.genres.includes(g), '', U.genreIcon(g))).join('')}</div></section>
      <section class="fs-group"><h3>Format</h3><div class="fs-chips">${Object.entries(D.FORMATS).map(([key, fm]) => chip('formats', key, fm.label, f.formats.includes(key))).join('')}</div></section>
      <section class="fs-group"><h3>Author</h3><div class="fs-chips">${D.AUTHORS.map((a) => chip('authors', a.name, a.name, f.authors.includes(a.name), a.photo || `assets/authors/${a.id}.webp`)).join('')}</div></section>
      <section class="fs-group"><h3>Reading</h3><div class="fs-chips">${chip('free', 'free', 'Free to read', f.free)}</div></section>
      <div class="fs-foot">
        <button type="button" class="fs-clear" data-action="filters-clear">Clear all</button>
        <button type="button" class="fs-show" data-action="filters-show" ${n ? '' : 'disabled'}>${n ? `Show ${n} ${n === 1 ? 'book' : 'books'}` : 'No books match'}</button>
      </div></div>`;
  }

  /* One heading, one bar: subjects on the left, format and order on the right. */
  function books() {
    const formats = [['all', 'All formats'], ...Object.entries(D.FORMATS).map(([key, f]) => [key, f.label])];
    const orders = [['new', 'Newest first'], ['low', 'Price: low to high'], ['high', 'Price: high to low']];
    const filterSummary = [
      state.filters.genres.length ? `Genres: ${state.filters.genres.join(', ')}` : '',
      state.filters.formats.length ? `Formats: ${state.filters.formats.map((f) => D.FORMATS[f].label).join(', ')}` : '',
      state.filters.authors.length ? `Authors: ${state.filters.authors.join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    const html = `<div class="wrap page">
      <header class="listing-head"><h1>${HEADINGS[state.filters.format]}</h1><p id="count" aria-live="polite">${countText()}</p></header>
      ${state.filters.query ? `<p class="query">Results for “${esc(state.filters.query)}”
        <button type="button" class="link" data-action="clear-filters">Clear search</button></p>` : ''}
      ${filterSummary ? `<p class="query">Filtered by ${esc(filterSummary)}</p>` : ''}
      <div class="filterbar">
        <div class="subjects" aria-label="Subject">${GENRES.map(subjectTab).join('')}</div>
        <div class="selects">${dropdown('format', 'Format', formats)}${dropdown('sort', 'Sort by', orders)}
          <button type="button" class="filters-btn" data-action="open-filters" aria-haspopup="dialog">Filters${activeFilters() ? `<b>${activeFilters()}</b>` : ''}</button></div>
      </div>
      <div id="results">${resultsHtml()}</div></div>`;
    return { title: 'Books', tab: 'books', html };
  }

  /* What a buyer wants to know about an e-book before paying, as e-book stores set it out. */
  /* The stage colour, plus the publisher's backdrop picture and where the book sits, when they chose them. */
  function stageVars(style, layout) {
    const parts = [`--stage:${style.stage}`];
    if (layout) {
      if (layout.image) parts.push(`--stage-image:url('${layout.image}')`);
      parts.push(`--book-scale:${layout.scale / 100}`, `--book-x:${layout.x}%`, `--book-y:${layout.y}%`);
    }
    return parts.join(';');
  }

  /* "EPUB", "PDF" or "EPUB and PDF", from the file the publisher uploaded. */
  const kindsOf = (b) => (root.IFPublish ? root.IFPublish.ebookKinds(b.id) : ['EPUB', 'PDF']).join(' and ');

  function ebookInfo(b, shown) {
    const rows = [
      ['Format', `${kindsOf(b)}. The text reflows, so you can change the size.`],
      ['Delivery', 'Instantly, in My library once you pay. A link is also emailed to you.'],
      ['Read on', 'Your phone, tablet or computer, here in the browser. You can also download it for another e-reader.'],
      ['Print length', `${b.pages || 'The same'} ${b.pages ? 'pages in print' : 'as the print edition'}`],
      ['Returns', 'E-books cannot be returned once bought.'],
    ];
    return `<section class="ebook-info" ${shown ? '' : 'hidden'} aria-label="About this e-book"><h2>About this e-book</h2>
      <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>`;
  }

  /* A flat cover with its height and width marked, so the size of the printed book is clear. */
  function sizeSlide(b, format) {
    const [w, h] = D.FORMATS[format].trim;
    const cm = (inches) => (Math.round(inches * 25.4) / 10).toString();
    return `<div class="stage-slide" data-slide-kind="size"><figure class="size-fig" style="--w:${w};--h:${h}">
      <span class="size-h"><b>${h} in</b></span>
      <span class="size-cover">${cover(b)}</span>
      <span class="size-w"><b>${w} in</b></span>
      <figcaption>${D.FORMATS[format].label} · ${w} × ${h} in (${cm(w)} × ${cm(h)} cm)</figcaption></figure></div>`;
  }

  /* The printed price and what is saved on it, only when the shop sells below it. */
  /* "Buy on Amazon", for a format sold on another website. It opens in a new tab. */
  const outsideLink = (out, classes) => `<a class="${classes}${out.shop ? ` shop-${out.shop}` : ''}" href="${esc(out.url)}" target="_blank" rel="noopener noreferrer">${U.shopMark(out.shop)}Buy on ${esc(out.label)}<span class="sr-only"> (opens in a new tab)</span></a>`;
  const isSoldOut = (b, format) => format !== 'ebook' && !D.outsideSale(b, format) && D.totalStock(b, format) === 0;

  /* The main button under the formats. */
  function buyButton(b, format) {
    const out = D.outsideSale(b, format);
    if (out) return outsideLink(out, 'btn btn-solid btn-block buy-main');
    const soldOut = isSoldOut(b, format);
    return `<button type="button" class="btn btn-solid btn-block buy-main" data-action="${soldOut ? 'stock-alert' : 'add'}" data-book="${b.id}" data-format="${format}">
            ${soldOut ? 'Email me when it is back' : `Add to cart ${money(b.prices[format])}`}</button>`;
  }

  /* The bar that stays at the foot of a phone screen. */
  function buyBarHtml(b, format) {
    const out = D.outsideSale(b, format);
    if (out) return outsideLink(out, 'btn btn-solid buy-outside');
    if (isSoldOut(b, format)) return '';
    return `
      <button type="button" class="btn btn-line" data-action="add" data-book="${b.id}" data-format="${format}">Add to cart</button>
      <button type="button" class="btn btn-solid" data-action="buy-now" data-book="${b.id}" data-format="${format}">Buy now</button>`;
  }

  /* The short line under the formats. */
  function formatNote(b, format) {
    const out = D.outsideSale(b, format);
    if (out) return `Sold on ${out.label}. Price and delivery are set there.`;
    if (isSoldOut(b, format)) return 'Out of stock right now';
    return format === 'ebook' ? `${kindsOf(b)} download` : D.FORMATS[format].note;
  }

  function priceLine(b, format) {
    const mrp = b.mrps ? Number(b.mrps[format]) : 0;
    const price = b.prices[format];
    if (!(mrp > price)) return '';
    return `<strong>${money(price)}</strong> <span>MRP <s>${money(mrp)}</s></span> <em>Save ${money(mrp - price)} (${Math.round((100 * (mrp - price)) / mrp)}%)</em>`;
  }

  const deliverKey = (bookId, format) => `${bookId}|${format}|${state.pincode}`;
  /* Delivery on a book's page: a pincode, then the day the book arrives. */
  function deliverBox(b, format) {
    if (D.outsideSale(b, format)) return '';
    const answer = (mark, title, note, button = '') => `<div class="dl-answer" role="status"><span class="dl-mark">${icon(mark)}</span><p><strong>${title}</strong><small>${note}</small></p>${button}</div>`;
    if (format === 'ebook') return answer('download', 'Yours as soon as you pay', 'It goes straight to your library');
    const key = deliverKey(b.id, format);
    const found = state.deliver && state.deliver.key === key ? state.deliver : null;
    if (found && found.serviceable && !found.error && state.deliverEdit !== key) {
      const day = esc(found.arrivesBy ? dayLabel(asDay(found.arrivesBy)) : dayText(found.days));
      return answer('truck', `Get it by ${day}`, `Delivering to ${esc([found.city, state.pincode].filter(Boolean).join(' '))}`,
        '<button type="button" class="link dl-change" data-action="deliver-change" aria-label="Change pincode">Change</button>');
    }
    const problem = !found ? '' : found.error ? esc(found.error) : found.serviceable ? '' : 'There are not enough copies to send right now.';
    return `<form class="dl-pin" data-form="deliver" data-book="${b.id}" data-format="${format}" novalidate>
        <label for="dl-pin">When will it reach you?</label>
        <div class="dl-field">${icon('pin')}<input id="dl-pin" name="pincode" inputmode="numeric" maxlength="6" autocomplete="postal-code" placeholder="Enter your pincode" value="${esc(state.pincode)}"${problem ? ' aria-invalid="true" aria-describedby="e-dl-pin"' : ''}>
          <button type="submit" class="btn btn-solid">Check</button></div>
        ${problem ? `<p class="dl-problem" id="e-dl-pin" role="alert">${problem}</p>` : ''}</form>`;
  }

  function book(id, format) {
    const b = D.bookById(id);
    if (!b || b.status === 'draft') return notFound();
    const chosen = b.prices[format] ? format : (b.prices.paperback ? 'paperback' : Object.keys(b.prices)[0]);
    const soldOut = isSoldOut(b, chosen);
    const related = D.recommend(b, state.recent);
    const viewed = recentBooks(b.id);
    const details = [['Author', b.author], ['Subject', b.genre], ['Pages', b.pages], ['Published', b.year], ['Language', 'English'], ['Publisher', b.publisher || 'Inked Feather'], ...(b.isbn ? [['ISBN', b.isbn]] : [])];
    const style = root.IFCovers.style(b.id);
    const sample = root.IFSamples?.[b.id];
    const excerpt = sample?.paragraphs?.[0] || b.blurb;
    const feedback = feedbackFor(b);
    const layout = root.IFCovers.layout ? root.IFCovers.layout(b.id) : null;
    const sizeFormat = ['paperback', 'hardcover'].find((f) => b.prices[f]);
    const slides = [
      `<div class="stage-slide" data-slide-kind="volume"><span class="stage-book">${volume(b)}</span></div>`,
      `<div class="stage-slide" data-slide-kind="flat"><span class="stage-book stage-flat">${cover(b)}</span></div>`,
      ...(sizeFormat ? [sizeSlide(b, sizeFormat)] : []),
      `<div class="stage-slide" data-slide-kind="spread"><div class="stage-spread">
        <div class="stage-leaf">
          <small>${esc(b.genre)}</small>
          <strong>${esc(b.title)}</strong>
          <span>${esc(b.author)}</span>
        </div>
        <div class="stage-leaf stage-leaf-r">
          <small>${sample ? esc(sample.chapter || 'Chapter One') : 'About'}</small>
          <p>${esc(excerpt)}</p>
        </div>
      </div></div>`,
      ...(b.prices.ebook ? [`<div class="stage-slide" data-slide-kind="ebook"><span class="stage-book is-ebook">${cover(b)}</span></div>`] : []),
    ];
    const startSlide = chosen === 'ebook' && b.prices.ebook ? slides.length - 1 : 0;
    const html = `<div class="wrap page product">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="#/books">Books</a><span aria-hidden="true">/</span><span>${esc(b.genre)}</span></nav>
      <div class="stage${layout && layout.image ? ' has-backdrop' : ''}" style="${stageVars(style, layout)}">
        <button type="button" class="stage-arrow stage-prev" data-stage-step="-1" aria-label="Previous view">${icon('arrow')}</button>
        <div class="stage-track" role="region" aria-label="Book views">${slides.join('')}</div>
        <button type="button" class="stage-arrow stage-next" data-stage-step="1" aria-label="Next view">${icon('arrow')}</button>
        <div class="stage-dots" role="tablist" aria-label="Choose view">${slides.map((_, i) => `<button type="button" role="tab" aria-selected="${i === startSlide}" aria-label="View ${i + 1} of ${slides.length}" data-slide="${i}"></button>`).join('')}</div>
      </div>
      <div class="buy">
        <div class="product-actions" aria-label="Quick actions">
          <button type="button" class="action-pill" data-action="toggle-fav" data-book="${b.id}" aria-pressed="${state.favourites.includes(b.id)}">${icon('heart')}<span>${state.favourites.includes(b.id) ? 'Saved' : 'Save'}</span></button>
          <button type="button" class="action-pill" data-action="share-book" data-book="${b.id}">${icon('share')}<span>Share</span></button>
        </div>
        <h1>${esc(b.title)}</h1>
        <p class="by">${U.face(b.author)}<a href="#/author/${D.authorByName(b.author).id}">${esc(b.author)}</a></p>
        ${U.rating(b)}
        <fieldset class="formats"><legend>Format</legend>${Object.keys(b.prices).map((f) => `
          <label class="format"><input type="radio" name="format" value="${f}" data-action="format" data-book="${b.id}" ${f === chosen ? 'checked' : ''}>
          <span><span class="format-name">${D.FORMATS[f].label}</span><span class="format-price">${money(b.prices[f])}</span></span></label>`).join('')}
        </fieldset>
        <p class="price-line">${priceLine(b, chosen)}</p>
        <p class="format-note">${esc(formatNote(b, chosen))}</p>
        <div class="product-purchase-actions">
          ${buyButton(b, chosen)}
          ${readButton(b, 'btn btn-line btn-block look')}
        </div>
        <div class="deliver">${deliverBox(b, chosen)}</div>
        ${b.prices.ebook ? ebookInfo(b, chosen === 'ebook' && !D.outsideSale(b, 'ebook')) : ''}
        <h2>About the book</h2><p>${esc(b.blurb)}</p>
        <h2>Details</h2><dl class="details">${details.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </div></div>
      ${ratingsPreview(b, feedback)}
      ${related.length ? shelf('Read next', related) : ''}
      ${viewed.length ? shelf('Recently viewed', viewed) : ''}`;
    const buyBar = buyBarHtml(b, chosen);
    const mount = (rootEl) => {
      const track = rootEl.querySelector('.stage-track');
      const dots = [...rootEl.querySelectorAll('.stage-dots button')];
      if (!track || !dots.length) return undefined;
      if (startSlide > 0) track.scrollLeft = startSlide * track.clientWidth;
      const prevBtn = rootEl.querySelector('.stage-prev');
      const nextBtn = rootEl.querySelector('.stage-next');
      const sync = () => {
        const w = track.clientWidth || 1;
        const idx = Math.max(0, Math.min(dots.length - 1, Math.round(track.scrollLeft / w)));
        dots.forEach((d, i) => d.setAttribute('aria-selected', String(i === idx)));
        if (prevBtn) prevBtn.disabled = idx === 0;
        if (nextBtn) nextBtn.disabled = idx === dots.length - 1;
      };
      const onDot = (e) => {
        const btn = e.target.closest('[data-slide]');
        if (!btn) return;
        track.scrollTo({ left: Number(btn.dataset.slide) * track.clientWidth, behavior: 'smooth' });
      };
      const onStep = (e) => {
        const btn = e.target.closest('[data-stage-step]');
        if (!btn) return;
        const w = track.clientWidth || 1;
        const cur = Math.round(track.scrollLeft / w);
        const next = Math.max(0, Math.min(dots.length - 1, cur + Number(btn.dataset.stageStep)));
        track.scrollTo({ left: next * w, behavior: 'smooth' });
      };
      sync();
      track.addEventListener('scroll', sync, { passive: true });
      rootEl.querySelector('.stage-dots')?.addEventListener('click', onDot);
      rootEl.querySelector('.stage')?.addEventListener('click', onStep);
      return () => { track.removeEventListener('scroll', sync); };
    };
    return { title: b.title, tab: 'books', html, buyBar, mount };
  }

  function reviews(id, ratingFilter = 'all', sort = 'helpful') {
    const b = D.bookById(id);
    if (!b) return notFound();
    const feedback = feedbackFor(b);
    const filters = ['all', '5', '4', '3', '2', '1'];
    const selectedFilter = filters.includes(String(ratingFilter)) ? String(ratingFilter) : 'all';
    const sortOptions = [['helpful', 'Most helpful'], ['highest', 'Highest rating'], ['lowest', 'Lowest rating'], ['newest', 'Newest']];
    const selectedSort = sortOptions.some(([value]) => value === sort) ? sort : 'helpful';
    const compare = {
      helpful: (a, c) => Number(Boolean(c.verified)) - Number(Boolean(a.verified)) || c.helpful - a.helpful,
      highest: (a, c) => c.rating - a.rating || c.helpful - a.helpful,
      lowest: (a, c) => a.rating - c.rating || c.helpful - a.helpful,
      newest: (a, c) => c.date.localeCompare(a.date),
    };
    const matchingReviews = feedback.reviews
      .filter((review) => selectedFilter === 'all' || review.rating === Number(selectedFilter))
      .sort(compare[selectedSort]);
    const compactCount = (n) => (n >= 1000 ? `${(n / 1000).toFixed(2).replace(/\.?0+$/, '')}k` : String(n));
    const distribution = feedback.distribution.map(({ rating, count }) => `
      <div class="rating-bar-row">
        <span>${rating}<span aria-hidden="true">★</span></span>
        <span class="rating-bar-track" role="meter" aria-valuemin="0" aria-valuemax="${feedback.ratingCount}" aria-valuenow="${count}" aria-label="${rating} star ratings">
          <span style="--bar-width:${count / (feedback.ratingCount || 1) * 100}%"></span></span>
        <span>${compactCount(count)}</span>
      </div>`).join('');
    const reviewFilters = [['all', 'All'], ...[5, 4, 3, 2, 1].map((rating) => [String(rating), `${rating} ★`])];
    return {
      title: `${b.title} Ratings & Reviews`,
      tab: 'books',
      html: `<div class="review-page wrap page">
        <header class="review-page-head">
          <a class="review-back" href="#/book/${b.id}" aria-label="Back to ${esc(b.title)}">${icon('arrow')}</a>
          <h1>Ratings &amp; Reviews</h1>
        </header>
        <div class="review-side"><section class="rating-overview" aria-label="Ratings summary">
          <div class="rating-overview-score">
            <strong>${feedback.ratingCount ? `${feedback.average.toFixed(1)} <span aria-hidden="true">★</span>` : '–'}</strong>
            <span>${counted(feedback.ratingCount, 'rating')}</span>
            <span>${counted(feedback.reviewCount, 'review')}</span>
          </div>
          <div class="rating-distribution" aria-label="Rating breakdown">${distribution}</div>
        </section>
        ${reviewCta(b)}</div>
        <div class="review-controls">
          <div class="review-filters" role="group" aria-label="Filter reviews by rating">
            ${reviewFilters.map(([value, label]) => `<button type="button" class="chip review-filter" data-action="review-filter" data-rating="${value}" aria-pressed="${selectedFilter === value}">${label}</button>`).join('')}
          </div>
          <div class="review-sort">
            <div class="dropdown" data-dropdown="sort" data-scope="reviews">
              <button type="button" class="dropdown-button" data-action="dropdown" aria-haspopup="listbox" aria-expanded="false" aria-label="Sort by: ${sortOptions.find(([value]) => value === selectedSort)[1]}"><span class="sort-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 20V4M8 4 4.5 7.5M8 4l3.5 3.5M16 4v16M16 20l-3.5-3.5M16 20l3.5-3.5"/></svg></span><span>${sortOptions.find(([value]) => value === selectedSort)[1]}</span></button>
              <div class="dropdown-menu" role="listbox" aria-label="Sort by" hidden>${sortOptions.map(([value, label]) => `
                <button type="button" class="dropdown-option" role="option" tabindex="-1" data-action="choose" data-value="${value}" aria-selected="${selectedSort === value}">${label}</button>`).join('')}</div>
            </div>
          </div>
        </div>
        <section class="reviews-full" aria-labelledby="customer-reviews-title">
          <div class="reviews-full-head"><h2 id="customer-reviews-title">Customer Reviews (${feedback.reviewCount})</h2>
            ${feedback.isDemo ? '<p class="reviews-note">Sample ratings and review copy for this local preview only; not customer feedback.</p>' : ''}
            <p class="review-results-count" aria-live="polite">Showing ${matchingReviews.length} of ${feedback.reviewCount}</p></div>
          <div class="review-list-full">${matchingReviews.length
            ? matchingReviews.map((review) => reviewCard(review)).join('')
            : '<p class="reviews-empty">No reviews for this rating yet.</p>'}</div>
        </section>
      </div>`,
    };
  }

  const lineMeta = (line) => {
    const b = D.bookById(line.bookId);
    if (line.format === 'ebook') return 'Instant download';
    if (!state.pincode) return '';
    const r = D.route(b, line.format, state.pincode, line.qty);
    return r.warehouse ? `Arrives by ${dayText(r.days)}` : 'Not enough stock for this quantity';
  };

  function totals() {
    const { sub, ship, off, total, code } = amounts();
    return `<dl class="totals"><div><dt>Subtotal</dt><dd>${money(sub)}</dd></div>
      ${off ? `<div class="is-saving"><dt>${esc(code)}</dt><dd>−${money(off)}</dd></div>` : ''}
      <div><dt>Delivery</dt><dd${ship ? '' : ' class="is-free"'}>${ship ? money(ship) : 'Free'}</dd></div>
      <div class="totals-due"><dt>Total</dt><dd>${money(total)}</dd></div></dl>`;
  }

  /* Every book with free pages, each opening the reader. */
  function freeList() {
    const free = D.BOOKS.filter((b) => root.IFReader.has(b.id));
    return `<p class="free-note">The first ${root.IFReader.FREE_PAGES} pages of these books are free to read, no account needed.</p>
      <ul class="free-list">${free.map((b) => `<li class="free-row">
        <span class="suggest-cover">${cover(b)}</span>
        <span class="suggest-text"><strong>${esc(b.title)}</strong><span class="suggest-by">${U.face(b.author)}${esc(b.author)} · ${esc(b.genre)}</span>${U.rating(b)}</span>
        <button type="button" class="btn btn-line btn-small" data-action="read" data-book="${b.id}">Read</button></li>`).join('')}</ul>`;
  }

  /* The edition a saved book is added in: the one last looked at on its page, else paperback, else its first. */
  const favouriteFormat = (b, picked = {}) => (b.prices[picked[b.id]] ? picked[b.id] : (b.prices.paperback ? 'paperback' : Object.keys(b.prices)[0]));

  function favouriteAction(b, format) {
    if (state.cart.some((l) => l.bookId === b.id && l.format === format)) {
      return `<button type="button" class="btn btn-small fav-add is-added" data-action="open-cart">${icon('check')}<span>In cart · View</span></button>`;
    }
    if (format !== 'ebook' && D.totalStock(b, format) === 0) {
      return `<button type="button" class="btn btn-small fav-add" data-action="stock-alert" data-book="${b.id}" data-format="${format}"><span>Email me when back</span></button>`;
    }
    return `<button type="button" class="btn btn-small fav-add" data-action="fav-add" data-book="${b.id}" data-format="${format}">${icon('bag')}<span>Add to cart</span></button>`;
  }

  function favouritesLines(currentId, picked = {}) {
    const saved = state.favourites.map((id) => D.bookById(id)).filter((b) => b && b.status !== 'draft');
    if (!saved.length) {
      return `<div class="empty"><p>No favourite books yet.</p><a class="btn btn-solid" href="#/books" data-action="close-sheet">Browse the books</a></div>`;
    }
    return `<ul class="free-list fav-list">${saved.map((b, i) => `<li class="free-row fav-row">
      <span class="fav-num">${i + 1}</span>
      <a class="suggest-cover" href="#/book/${b.id}" data-action="close-sheet">${cover(b)}</a>
      <a class="suggest-text fav-link" href="#/book/${b.id}" data-action="close-sheet"><strong>${esc(b.title)}</strong><span class="suggest-by">${U.face(b.author)}${esc(b.author)} · ${D.FORMATS[favouriteFormat(b, picked)].label} ${money(b.prices[favouriteFormat(b, picked)])}</span>${U.rating(b)}</a>
      <button type="button" class="icon-btn fav-remove" data-action="toggle-fav" data-book="${b.id}" aria-label="Remove ${esc(b.title)} from favourites">${icon('close')}</button>
      ${favouriteAction(b, favouriteFormat(b, picked))}
    </li>`).join('')}</ul>`;
  }

  /* How close the basket is to free delivery. Only printed books ship, so an e-book basket has no bar. */
  function cartDeal({ showFree = true } = {}) {
    const picked = U.chosen();
    if (!picked.some((l) => l.format !== 'ebook')) return '';
    const sub = D.subtotal(picked);
    const left = D.FREE_SHIPPING_FROM - sub;
    if (left <= 0) return !showFree ? '' : `<p class="cart-deal is-free">${icon('check')}<span>Free delivery on this order</span></p>`;
    const pct = Math.max(6, Math.round((100 * sub) / D.FREE_SHIPPING_FROM));
    return `<div class="cart-deal"><p>${icon('truck')}<span>Add <strong>${money(left)}</strong> more for free delivery</span></p>
      <span class="cart-deal-bar" aria-hidden="true"><i style="width:${pct}%"></i></span></div>`;
  }

  function cartOffer() {
    if (state.offerUsed) return '';
    const applied = state.coupon === D.OFFER.code;
    return `<button type="button" class="cart-offer" data-action="toggle-offer" aria-pressed="${applied}">${meIcon('ticket')}
      <span class="offer-text"><strong>${applied ? `${D.OFFER.code} applied` : 'Apply promo code'}</strong><small>${applied ? `${D.offerHeadline()} on this order` : `Use ${D.OFFER.code} for ${D.offerHeadline()}`}</small></span>
      <em>${applied ? 'Remove' : '<i class="offer-chev" aria-hidden="true"></i>'}</em></button>`;
  }

  /* The deal line, the select-all row and every book in the cart: shared by the drawer and the full bag page. */
  function cartList({ showFree = true, showDeal = true } = {}) {
    const picked = U.chosen();
    const all = picked.length === state.cart.length;
    return `${showDeal ? cartDeal({ showFree }) : ''}<div class="cart-head"><label class="tick"><input type="checkbox" data-action="toggle-all" ${all ? 'checked' : ''}><span class="tick-box" aria-hidden="true">${icon('check')}</span><span>Select all</span></label><p class="cart-count">${picked.length} of ${state.cart.length} selected</p></div>
    <ul class="lines">${state.cart.map((line, i) => {
      const b = D.bookById(line.bookId);
      const price = b.prices[line.format];
      const meta = lineMeta(line);
      return `<li class="${line.selected === false ? 'is-off' : ''}"><label class="tick line-tick"><input type="checkbox" data-action="toggle-line" data-index="${i}" ${line.selected === false ? '' : 'checked'} aria-label="Include ${esc(b.title)} in this order"><span class="tick-box" aria-hidden="true">${icon('check')}</span></label><span class="line-cover">${cover(b)}</span>
        <div class="line-info"><span class="line-title">${esc(b.title)}</span><span class="line-by">${esc(b.author)}</span>
          <span class="line-sub">${D.FORMATS[line.format].label}, ${money(price)}</span>
          <span class="line-meta"><b class="line-format">${D.FORMATS[line.format].label}</b>${meta ? `<span class="line-ship">${meta}</span>` : ''}</span>
          <div class="line-controls">${line.format === 'ebook' ? '' : `<span class="stepper">
            <button type="button" data-action="qty" data-index="${i}" data-delta="-1" aria-label="One fewer copy of ${esc(b.title)}" ${line.qty === 1 ? 'disabled' : ''}>−</button>
            <output>${line.qty}</output>
            <button type="button" data-action="qty" data-index="${i}" data-delta="1" aria-label="One more copy of ${esc(b.title)}" ${line.qty === 10 ? 'disabled' : ''}>+</button></span>`}
            <span class="line-price"><strong>${money(price * line.qty)}</strong>${line.qty > 1 ? `<small>${money(price)} each</small>` : ''}</span>
            <button type="button" class="link line-remove" data-action="remove" data-index="${i}">Remove</button></div></div>
        <button type="button" class="line-x" data-action="remove" data-index="${i}" aria-label="Remove ${esc(b.title)} from your cart">${icon('close')}</button></li>`;
    }).join('')}</ul>`;
  }

  function cartLines() {
    if (!state.cart.length) {
      return `<div class="empty"><p>Your cart is empty.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div>`;
    }
    const picked = U.chosen();
    const due = amounts().total;
    return `${cartList()}${picked.length ? `${cartOffer()}${totals()}` : '<p class="cart-none">Tick the books you want to buy now.</p>'}
    <div class="cart-bar"><div class="cart-bar-total"><small>Total</small><strong>${money(due)}</strong></div>${picked.length ? `<a class="btn btn-solid btn-block" href="#/checkout">Checkout${picked.length === state.cart.length ? '' : ` (${picked.length})`}</a>` : '<button type="button" class="btn btn-solid btn-block" disabled>Checkout</button>'}</div>`;
  }

  const field = (name, label, attrs = '') => `<div class="field"><label for="f-${name}">${label}</label>
    <input id="f-${name}" name="${name}" ${attrs} aria-describedby="e-${name}"><p class="field-error" id="e-${name}" hidden></p></div>`;

  /* The names India Post uses, which the server checks the pincode against. */
  const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
  /* The site's own menu, over a real select that holds the value, so the browser can still fill in a saved address. */
  const stateField = (value) => `<div class="field"><label for="f-state" id="l-state">State</label>
    <div class="dropdown dd-field dd-select">
      <select name="state" autocomplete="address-level1" tabindex="-1" aria-hidden="true"><option value="">Choose your state</option>${STATES.map((name) => `<option${name === value ? ' selected' : ''}>${name}</option>`).join('')}</select>
      <button type="button" class="dropdown-button" id="f-state" data-action="dropdown" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="l-state f-state" aria-describedby="e-state"><span>${STATES.includes(value) ? value : 'Choose your state'}</span></button>
      <div class="dropdown-menu" role="listbox" aria-labelledby="l-state" hidden>${STATES.map((name) => `
        <button type="button" class="dropdown-option" role="option" tabindex="-1" data-action="pick-field" data-value="${name}" aria-selected="${name === value}">${name}</button>`).join('')}</div></div><p class="field-error" id="e-state" hidden></p></div>`;
  /* The same fields at checkout and in the profile. The pincode comes before the city and state, which it fills in. */
  const addressFields = (a, pinAttrs) => `${field('address', 'Address line 1', `autocomplete="address-line1" placeholder="House number and street"${valueAttr(a.line1)}`)}
      ${field('address2', 'Address line 2', `autocomplete="address-line2" placeholder="Apartment, suite, etc. (optional)"${valueAttr(a.line2)}`)}
      ${field('landmark', 'Landmark', `autocomplete="off" maxlength="120" placeholder="Near a school, temple, shop (optional)"${valueAttr(a.landmark)}`)}
      <div class="field-row">
        ${field('pincode', 'Pincode', `inputmode="numeric" maxlength="6" autocomplete="postal-code" placeholder="Pincode" ${pinAttrs}`)}
        ${field('city', 'City', `autocomplete="address-level2" placeholder="City"${valueAttr(a.city)}`)}
      </div>
      ${stateField(a.state)}`;

  function summaryHtml() {
    return `<ul class="mini">${state.cart.map((l, i) => {
      if (l.selected === false) return '';
      const b = D.bookById(l.bookId);
      return `<li>
        <span class="mini-cover">${cover(b)}</span>
        <span class="mini-info"><strong>${esc(b.title)}</strong><em>${D.FORMATS[l.format].label} · ₹${b.prices[l.format]}</em></span>
        <span class="mini-controls"><span>${money(b.prices[l.format] * l.qty)}</span>${l.format === 'ebook' ? '' : `<span class="mini-stepper">
          <button type="button" data-action="qty" data-index="${i}" data-delta="-1" aria-label="One fewer copy" ${l.qty === 1 ? 'disabled' : ''}>−</button>
          <output>${l.qty}</output>
          <button type="button" data-action="qty" data-index="${i}" data-delta="1" aria-label="One more copy" ${l.qty === 10 ? 'disabled' : ''}>+</button></span>`}</span>
      </li>`;
    }).join('')}</ul>
      <div class="coupon-row"><input id="coupon-code" name="coupon" autocomplete="off" placeholder="Discount code" value="${esc(state.coupon)}"><button type="button" class="btn btn-solid btn-small" data-action="apply-coupon">Apply</button></div>
      ${totals()}`;
  }

  /* At checkout, a signed-in buyer starts from their saved details. */
  function savedDetails() {
    const profile = signedInAs() ? state.profile : null;
    const addresses = profile ? profile.addresses : [];
    return { profile, addresses, address: addresses.find((a) => a.isDefault) || null };
  }

  const valueAttr = (value) => (value ? ` value="${esc(value)}"` : '');

  /* Phone checkout, step 1: where it goes, when it arrives, and what it costs. */
  function addressBox(v, physical) {
    const place = [v.address, v.address2, v.landmark, [v.city, v.pincode].filter(Boolean).join(' '), v.state].filter(Boolean).map(esc).join(', ');
    const complete = v.name && v.phone && (!physical || (v.address && v.city && v.state && v.pincode));
    if (!complete) return `<p class="ck-empty">${physical ? 'Add your delivery address and mobile number.' : 'Add your name, email and mobile number.'}</p>`;
    return `<p class="ck-name">${esc(v.name)}</p>${physical ? `<p class="ck-place">${place}</p>` : ''}
      <p class="ck-contact"><span>Mobile</span>${esc(v.phone)}</p>${v.email ? `<p class="ck-contact"><span>Email</span>${esc(v.email)}</p>` : ''}`;
  }

  const fullDate = (offset) => new Date(D.TODAY.getTime() + offset * 86400000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  function checkoutExtras() {
    const picked = U.chosen();
    const rows = picked.map((l) => {
      const b = D.bookById(l.bookId);
      let note;
      if (l.format === 'ebook') note = 'Download link sent by email once you pay';
      else if (!D.isPincode(state.pincode)) note = 'Add your pincode to see the delivery date';
      else {
        const r = D.route(b, l.format, state.pincode, l.qty);
        note = r.warehouse ? `Delivery by <strong>${esc(fullDate(r.days))}</strong>` : 'Not enough stock for this quantity';
      }
      return `<li><span class="ck-thumb">${cover(b)}</span><span><b>${esc(b.title)}</b><span class="ck-note">${note}</span></span></li>`;
    }).join('');
    const { sub, ship, off, total, code } = amounts();
    const count = picked.reduce((n, l) => n + l.qty, 0);
    return `<h2 class="ck-title">Delivery timelines</h2><ul class="ck-times">${rows}</ul>
      <h2 class="ck-title">Price details</h2>
      <dl class="ck-price"><div><dt>Items (${count})</dt><dd>${money(sub)}</dd></div>
        ${off ? `<div class="is-off"><dt>${esc(code)}</dt><dd>−${money(off)}</dd></div>` : ''}
        <div><dt>Delivery</dt><dd${ship ? '' : ' class="is-free"'}>${ship ? money(ship) : 'Free'}</dd></div>
        <div class="ck-total"><dt>Total amount</dt><dd>${money(total)}</dd></div></dl>`;
  }

  /* The order summary beside the bag: delivery and returns notes, a promo code line, the amounts, then Checkout. */
  function bagSummary(picked) {
    const { sub, ship, off, total } = amounts();
    const physical = picked.some((l) => l.format !== 'ebook');
    const left = D.FREE_SHIPPING_FROM - sub;
    const applied = Boolean(state.coupon) && off > 0;
    const pct = Math.max(6, Math.min(100, Math.round((100 * sub) / D.FREE_SHIPPING_FROM)));
    const shipNote = !physical ? '' : ship === 0
      ? `<div class="sum-note is-good">${icon('truck')}<span>You’ve earned free shipping</span><i style="width:100%"></i></div>`
      : `<div class="sum-note">${icon('truck')}<span>Add ${money(left)} more for free shipping</span><i style="width:${pct}%"></i></div>`;
    const promo = `<details class="promo" ${applied || state.promoOpen ? 'open' : ''}><summary>Apply a promo code</summary>
      ${applied
        ? `<p class="promo-on"><strong>${esc(state.coupon)}</strong> applied <button type="button" class="link" data-action="bag-coupon-remove">Remove</button></p>`
        : `<div class="promo-row"><input id="bag-coupon" autocomplete="off" placeholder="Enter your code" value="${esc(state.coupon)}" aria-label="Promo code"><button type="button" class="btn btn-small" data-action="bag-coupon">Apply</button></div>
           ${state.offerUsed ? '' : `<button type="button" class="link promo-hint" data-action="toggle-offer">Use ${D.OFFER.code} for ${D.offerHeadline()}</button>`}`}
    </details>`;
    return `${shipNote}${promo}
      <dl class="sum-rows"><div><dt>Subtotal</dt><dd>${money(sub)}</dd></div>
        ${off ? `<div class="is-saving"><dt>Your savings</dt><dd>−${money(off)}</dd></div>` : ''}
        <div><dt>Shipping costs</dt><dd${ship ? '' : ' class="is-free"'}>${ship ? money(ship) : 'Free'}</dd></div></dl>
      <div class="sum-total"><span>Order total <small>Prices include GST</small></span><strong>${money(total)}</strong></div>
      <a class="btn btn-solid btn-block bag-buy" href="#/checkout">Checkout${picked.length === state.cart.length ? '' : ` (${picked.length})`}</a>`;
  }

  /* The bag as a whole page. Desktop and tablet: the books on the left, a summary with the checkout button on the right.
     A phone that opens this address sees the same cart as from the bag icon. */
  /* Both cart layouts, phone and wide, carry it. */
  const remindBox = () => (onServer() && state.session.email
    ? `<label class="cart-remind"><input type="checkbox" data-action="cart-reminders" ${state.reminders ? 'checked' : ''}><span>Email me a reminder if I leave books in my cart</span></label>` : '');

  function cartPage() {
    if (!state.cart.length) {
      return { title: 'Cart', tab: 'orders', html: `<div class="wrap page narrow"><h1>Your cart</h1><div class="empty"><p>Your cart is empty.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div></div>` };
    }
    const picked = U.chosen();
    const summary = picked.length ? bagSummary(picked) : '<p class="cart-none">Tick the books you want to buy now.</p><button type="button" class="btn btn-solid btn-block bag-buy" disabled>Checkout</button>';
    return { title: 'Cart', tab: 'orders', html: `<div class="wrap page bag-page">${pageBar('Your cart', '#/books')}
      <div class="bag-phone is-full">${cartLines()}${remindBox()}</div>
      <div class="bag-main"><h1 class="bag-title">My shopping cart <span>(${state.cart.reduce((n, l) => n + l.qty, 0)})</span></h1>${cartList({ showDeal: false })}
        ${remindBox()}</div>
      <aside class="bag-summary" aria-label="Order summary">${summary}</aside></div>` };
  }

  /* Phone checkout progress: a bag, a map pin and a rupee sign on the line. */
  const stepMarks = () => [
    ['Cart', '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg>'],
    ['Address', '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.2"/></svg>'],
    ['Payment', '<svg viewBox="0 0 24 24"><path d="M7 5h10M7 9h10M7 5h3a4 4 0 0 1 0 8H7l7 7"/></svg>'],
  ].map(([label, icon]) => `<li><i aria-hidden="true">${icon}</i><span>${label}</span></li>`).join('');

  /* Phone checkout, step 2: the offer, above the ways to pay. */
  function payOffer() {
    if (state.offerUsed) return '';
    const picked = U.chosen();
    const saving = amounts().off;
    const problem = D.offerProblem(picked, D.OFFER.code);
    const [title, note, label] = saving
      ? [`${esc(state.coupon)} applied`, `You save ${money(saving)} on this order.`, 'Remove']
      : problem ? [esc(D.offerLine()), esc(problem), '']
        : [esc(D.offerLine()), `Use code ${D.OFFER.code} on this order.`, 'Apply'];
    return `<span class="pay-coin" aria-hidden="true">₹</span><div><strong>${title}</strong><span>${note}</span></div>${label ? `<button type="button" class="link" data-action="ck-offer">${label}</button>` : ''}`;
  }

  /* The bar at the foot of the payment step: the total, opening into the price details. */
  function payBar() {
    const picked = U.chosen();
    const count = picked.reduce((n, l) => n + l.qty, 0);
    const { sub, ship, off, total } = amounts();
    return `<summary><span>Price details (${count} ${count === 1 ? 'item' : 'items'})</span><span class="pay-total">Total amount: <b>${money(total)}</b></span></summary>
      <dl><div><dt>Items</dt><dd>${money(sub)}</dd></div>${off ? `<div class="is-off"><dt>Offer</dt><dd>−${money(off)}</dd></div>` : ''}
      <div><dt>Delivery</dt><dd${ship ? '' : ' class="is-free"'}>${ship ? money(ship) : 'Free'}</dd></div></dl>`;
  }

  function checkout() {
    if (!U.chosen().length) {
      return { title: 'Checkout', tab: 'orders', html: `<div class="wrap page narrow"><h1>Checkout</h1>${cartLines()}</div>` };
    }
    const physical = U.chosen().some((l) => l.format !== 'ebook');
    /* Online payment is offered only when there is a gateway to take it. */
    const ways = [...(state.gateway === null ? [] : [['UPI', 'UPI'], ['Card', 'Card']]), ...(physical ? [['COD', D.COD_LIMIT ? `Cash on delivery (up to ${money(D.COD_LIMIT)})` : 'Cash on delivery']] : [])];
    const { profile, addresses, address } = savedDetails();
    const lede = profile
      ? `Signed in as ${esc(signedInAs())}. Check your details below.`
      : 'Checking out as a guest: no account or password needed. Just your details below.';
    const picker = physical && addresses.length > 1 ? `<div class="address-pick" role="group" aria-label="Deliver to">${addresses.map((a) => `
              <button type="button" class="address-choice" data-action="use-address" data-id="${a.id}" aria-pressed="${a === address}"><strong>${esc(a.city)} ${esc(a.pincode)}</strong><span>${esc(a.line1)}</span></button>`).join('')}</div>` : '';
    const at = address || {};
    const typed = state.typedContact;
    const who = { name: profile?.name, email: profile?.email || typed.email, phone: profile?.phone || typed.phone };
    const draft = { name: who.name, email: who.email, phone: who.phone, address: at.line1, address2: at.line2, landmark: at.landmark, city: at.city, state: at.state, pincode: at.pincode };
    const ready = Boolean(draft.name && draft.phone && (!physical || (draft.address && draft.city && draft.state && draft.pincode)));
    const picked = U.chosen();
    const due = amounts().total;
    const html = `<div class="wrap page checkout">
      <nav class="checkout-nav" aria-label="Checkout navigation">
        <button type="button" class="checkout-back" data-action="go-back" aria-label="Go back">${icon('arrow')}<span>Back</span></button>
        <span class="checkout-divider" aria-hidden="true"></span>
        <span class="checkout-crumb"><strong class="crumb-review"><span class="only-wide">Checkout</span><span class="only-phone">Address</span></strong><strong class="crumb-pay">Payment</strong></span>
        <a class="checkout-brand" href="#/" aria-label="Inked Feather Publication home">
          <img src="assets/wordmark.webp?v=2" alt="Inked Feather Publication" width="760" height="196">
        </a>
      </nav>
      <form data-form="checkout" data-step="review" class="${ready ? '' : 'is-editing'}" novalidate>
        <section class="checkout-section">
          <ol class="pay-steps" aria-label="Checkout progress">${stepMarks()}</ol>
          <div class="pay-top">
            <h2 class="pay-group">Coupons and offers</h2>
            <div class="pay-offer">${payOffer()}</div>
          </div>
          <p class="checkout-eyebrow">Contact and delivery</p>
          <p class="checkout-lede">${lede}</p>
          <section class="ck-addr" aria-label="${physical ? 'Delivery address' : 'Your details'}">
            <header><h2>${physical ? 'Deliver to' : 'Send to'}</h2><button type="button" class="ck-change" data-action="ck-edit" aria-label="${ready ? 'Change' : 'Add'} ${physical ? 'delivery address' : 'your details'}">${U.editGlyph(!ready)}</button></header>
            <div class="ck-body">${addressBox(draft, physical)}</div>
          </section>
          <div class="checkout-fields">
            <div class="ck-fields">
            ${field('name', 'Full name', `autocomplete="name" placeholder="Full name"${valueAttr(who.name)}`)}
            ${field('email', 'Email', `type="email" autocomplete="email" placeholder="Enter your email here"${valueAttr(who.email)}`)}
            ${field('phone', 'Mobile number', `type="tel" inputmode="numeric" autocomplete="tel" placeholder="98765 43210"${valueAttr(who.phone)}`)}
            ${physical ? `
              ${picker}
              ${addressFields(at, `data-action="checkout-pin" value="${esc(state.pincode)}"`)}` : ''}
            <button type="button" class="btn btn-solid ck-done" data-action="ck-done">Save details</button>
            </div>
            <div class="ck-extra">${checkoutExtras()}</div>
            <fieldset class="pay">
              <legend>Payment</legend>
              <p class="pay-note"><span class="only-wide">Choose how to pay. You enter the details on the next step.</span><span class="only-phone">Choose how to pay. You enter details next.</span></p>
              <p class="pay-group">Recommended payment option</p>
              ${ways.map(([value, label], i) => `
                <div class="pay-item"><label><input type="radio" name="payment" value="${value}" ${i === 0 ? 'checked' : ''}>
                  <span class="pay-mark">${value === 'UPI' ? '<img src="assets/pay/upi.svg" alt="UPI">' : value === 'Card' ? '<img src="assets/pay/visa.svg" alt="Visa">' : '<span class="cod-mark" aria-label="Cash on delivery">₹</span>'}</span><span>${label}</span></label>
                  <button type="submit" class="btn btn-solid pay-now">${value === 'COD' ? 'Place order' : 'Pay now'}</button></div>${i === 0 && ways.length > 1 ? '<p class="pay-group">Other payment options</p>' : ''}`).join('') || '<p class="pay-note">Online payment is not open yet, so e-books cannot be bought just now.</p>'}
              <p class="field-error" id="e-payment" hidden></p>
            </fieldset>
            ${profile ? '<label class="check"><input type="checkbox" name="remember" checked> Save these details to my profile</label>' : ''}
          </div>
          ${onServer() ? (state.gateway === 'test' ? '<p class="hint">Test shop: no real payment is taken.</p>' : '')
            : '<p class="hint"><span class="only-wide">Demo checkout: no real payment is taken and nothing is sent.</span><span class="only-phone">Demo checkout: no real payment is taken.</span></p>'}
          <div class="ck-bar"><details class="pay-bar">${payBar()}</details><div class="ck-bar-total"><small>Total</small><strong>${money(due)}</strong></div>
            <button type="button" class="btn btn-solid ck-continue" data-action="ck-continue">Continue</button>
            <button type="submit" class="btn btn-solid btn-block checkout-submit">Place order</button></div>
        </section>
      </form>
      <aside class="summary"><h2>Summary</h2><p>Review your items before proceeding to checkout.</p><div id="summary">${summaryHtml()}</div></aside>
    </div>`;
    return { title: 'Checkout', tab: 'orders', html };
  }

  const STATUS = {
    pending_payment: 'Awaiting payment', confirmed: 'Confirmed, pay on delivery', paid: 'Paid', packed: 'Packed',
    shipped: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', rto: 'Came back to us',
  };
  const INDIA = { timeZone: 'Asia/Kolkata' };
  const when = (iso) => new Date(iso).toLocaleString('en-IN', { ...INDIA, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  /* How people can sign in: by email always, and by mobile number when the shop can send texts. The design files show the number. */
  const signInModes = () => (!onServer() ? ['phone'] : state.sms ? ['phone', 'email'] : ['email']);
  const signInWith = () => ({ phone: 'your mobile number', email: 'your email', 'phone,email': 'your mobile number or email' })[signInModes().join()];

  /* Sign-in: one box, then the code. The demo code is shown only on the mock. */
  function signInHtml({ step = 'phone', mode = 'phone', phone = '', email = '', error = '', demoCode = '', resendIn = 30, guest = false } = {}) {
    if (step === 'code') {
      const sentTo = mode === 'email' ? esc(email) : `+91 ${esc(phone)}`;
      /* A text message for a mobile number, an envelope for an email. Both are white on the brass medal. */
      const seal = mode === 'email'
        ? '<svg viewBox="0 0 24 24"><path fill="#fff" d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="m3.2 7.6 8.8 6.2 8.8-6.2" fill="none" stroke="#a6844a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 24 24"><path fill="#fff" d="M5.5 3.5h13A3.5 3.5 0 0 1 22 7v7a3.5 3.5 0 0 1-3.5 3.5h-6.1l-4.2 3.5a.7.7 0 0 1-1.15-.54V17.5H5.5A3.5 3.5 0 0 1 2 14V7a3.5 3.5 0 0 1 3.5-3.5z"/></svg>';
      return `<form data-form="signin-code" novalidate class="signin signin-code">
        <span class="otp-seal" aria-hidden="true">${seal}</span>
        <p class="sheet-lede">We sent a 6-digit code to <strong>${sentTo}</strong>. ${mode === 'email' ? 'Type it below.' : 'It is filled in for you when it arrives, or type it below.'}</p>
        <div class="field otp-field">
          <div class="otp" data-otp>
            <div class="otp-cells" aria-hidden="true">${'<span class="otp-cell"></span>'.repeat(6)}</div>
            <label class="sr-only" for="si-code">6-digit code</label>
            <input id="si-code" name="code" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="6" aria-describedby="e-si-code">
          </div>
          <p class="field-error" id="e-si-code" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p></div>
        <div class="resend" data-resend data-seconds="${resendIn}">
          <span class="resend-wait" data-resend-text aria-hidden="true"><svg class="resend-ring" viewBox="0 0 20 20"><circle class="track" cx="10" cy="10" r="8"/><circle class="bar" cx="10" cy="10" r="8"/></svg><span>Resend code in <b>0:${String(resendIn).padStart(2, '0')}</b></span></span>
          <button type="button" class="btn btn-small resend-go" data-action="resend-code" hidden>${meIcon('refresh')}<span>Resend code</span></button>
          <span class="sr-only" role="status" data-resend-status></span>
        </div>
        ${demoCode ? `<p class="demo-note">Demo only: use <strong>${esc(demoCode)}</strong>. A real site ${mode === 'email' ? 'emails' : 'texts'} the code.</p>`
          : state.gateway === 'test' ? '<p class="demo-note">Test shop: nothing is really sent. Read the code in the <a href="/dev/mail" target="_blank" rel="noopener">test inbox</a>.</p>' : ''}
        <button type="submit" class="btn btn-solid btn-block">Verify and sign in</button>
        <button type="button" class="link signin-back" data-action="open-signin" data-mode="${mode}">${mode === 'email' ? 'Use a different email' : 'Use a different number'}</button></form>`;
    }
    const modes = signInModes();
    const now = modes.includes(mode) ? mode : modes[0];
    const problem = (id) => `<p class="field-error" id="${id}" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>`;
    const boxes = { phone: `<div class="field" data-signin-field="phone" ${now === 'phone' ? '' : 'hidden'}><label for="si-phone">Mobile number</label><div class="phone-box"><span class="phone-prefix" aria-hidden="true">+91</span><input id="si-phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="98765 43210" value="${esc(phone)}" aria-describedby="e-si-phone"></div>
          ${problem('e-si-phone')}</div>`,
    email: `<div class="field" data-signin-field="email" ${now === 'email' ? '' : 'hidden'}><label for="si-email">Email</label><input id="si-email" name="email" type="email" autocomplete="email" placeholder="name@example.com" value="${esc(email)}" aria-describedby="e-si-email">
          ${problem('e-si-email')}</div>` };
    const tabs = modes.length > 1 ? `<div class="signin-tabs" role="tablist" aria-label="Sign in with">${[['phone', 'Mobile'], ['email', 'Email']].map(([key, label]) => `<button type="button" role="tab" class="signin-tab" data-action="signin-mode" data-mode="${key}" aria-selected="${now === key}">${label}</button>`).join('')}</div>` : '';
    return `<form data-form="signin-phone" data-mode="${now}" novalidate class="signin signin-start">
      <div class="si-brand"><img src="assets/wordmark.webp?v=2" alt="Inked Feather Publication" width="760" height="196"></div><div class="si-card">
      <p class="sheet-lede">Enter ${signInWith()} and we will send you a code. No password needed.</p>
      ${tabs}${modes.map((key) => boxes[key]).join('')}
      <button type="submit" class="btn btn-solid btn-block">Send code</button>
      <p class="signin-terms"><span class="only-wide">By continuing you agree to our </span><span class="only-phone">You agree to our </span><a href="#/info/terms">Terms</a> and <a href="#/info/privacy">Privacy policy</a>.</p>
      ${guest ? '<button type="button" class="link signin-guest" data-action="continue-guest">Continue as guest</button>' : ''}</div></form>`;
  }

  /* Stands in for the payment gateway's own window. A real gateway collects these details itself. */
  function paymentHtml(placed, { error = '', method = placed.payment.method } = {}) {
    if (placed.payment.sessionId) {
      return `<form data-form="gateway" data-order="${esc(placed.orderId)}" novalidate class="gateway">
      <p class="gateway-amount"><span>Order ${esc(placed.orderId)}</span><strong>${money(placed.payment.amount)}</strong></p>
      ${error ? `<p class="gateway-error" role="alert">${esc(error)}</p>` : ''}
      <p class="hint">${placed.payment.mode === 'sandbox' ? 'Test mode: no real money is taken.' : 'You pay in Cashfree’s secure window. We never see your card or UPI details.'}</p>
      <button type="submit" class="btn btn-solid btn-block gateway-pay">Pay ${money(placed.payment.amount)}</button></form>`;
    }
    if (onServer()) {
      return `<form data-form="gateway" data-order="${esc(placed.orderId)}" novalidate class="gateway">
      <p class="gateway-amount"><span>Order ${esc(placed.orderId)}</span><strong>${money(placed.payment.amount)}</strong></p>
      ${error ? `<p class="gateway-error" role="alert">${esc(error)}</p>` : ''}
      <p class="demo-note">Test payment. This stands in for the payment company’s own page. No money is taken and no card or UPI details are asked for.</p>
      <button type="submit" class="btn btn-solid btn-block gateway-pay">Pay ${money(placed.payment.amount)}</button>
      <button type="button" class="btn btn-line btn-block" data-action="pay-fail" data-order="${esc(placed.orderId)}">Make this payment fail</button></form>`;
    }
    const upi = method === 'UPI';
    return `<form data-form="gateway" data-order="${placed.orderId}" novalidate class="gateway">
      <p class="gateway-amount"><span>Order ${placed.orderId}</span><strong>${money(placed.payment.amount)}</strong></p>
      ${error ? `<p class="gateway-error" role="alert">${esc(error)}</p>` : ''}
      ${upi ? `<div class="field"><label for="g-upi">UPI ID</label><input id="g-upi" name="upi" placeholder="name@bank" autocomplete="off" aria-describedby="e-g-upi"><p class="field-error" id="e-g-upi" hidden></p></div>`
        : `<div class="field"><label for="g-card">Card number</label><input id="g-card" name="card" inputmode="numeric" maxlength="19" placeholder="1234 5678 9012 3456" autocomplete="off" aria-describedby="e-g-card"><p class="field-error" id="e-g-card" hidden></p></div>
        <div class="field-row"><div class="field"><label for="g-exp">Expiry</label><input id="g-exp" name="expiry" placeholder="MM/YY" maxlength="5" autocomplete="off" aria-describedby="e-g-exp"><p class="field-error" id="e-g-exp" hidden></p></div>
          <div class="field"><label for="g-cvv">CVV</label><input id="g-cvv" name="cvv" inputmode="numeric" maxlength="4" placeholder="123" autocomplete="off" aria-describedby="e-g-cvv"><p class="field-error" id="e-g-cvv" hidden></p></div></div>`}
      <button type="submit" class="btn btn-solid btn-block gateway-pay">Pay ${money(placed.payment.amount)}</button>
      <p class="demo-note">Demo gateway: any valid-looking details work, and nothing is charged.
        <button type="button" class="link" data-action="pay-fail" data-order="${placed.orderId}">Test a failed payment</button></p></form>`;
  }

  /* Who is signed in, as shown on screen: "+91 98765 43210" or the email address. */
  /* On phones the account pages swap the logo header for a back arrow and the page name. */
  const pageBar = (title, fallback = '#/account') => `<div class="pg-bar"><button type="button" class="me-back" data-action="go-back" data-fallback="${fallback}" aria-label="Go back">${icon('arrow')}</button><span class="pg-name" aria-hidden="true">${esc(title)}</span></div>`;

  const signedInAs = () => (state.session.phone ? `+91 ${state.session.phone}` : state.session.email || '');

  /* The desktop account dropdown: the two account pages, then signing in or out. */
  function accountMenu() {
    const who = signedInAs();
    const foot = who
      ? `<p>Signed in as <strong>${esc(who)}</strong></p>
        <button type="button" class="btn btn-block account-login" data-action="sign-out">Sign out</button>`
      : `<button type="button" class="account-register" data-action="open-signin" data-then="">Register</button>
        <button type="button" class="btn btn-block account-login" data-action="open-signin" data-then="">Login</button>`;
    return `<a class="account-item" href="#/account">${icon('user')}<span>Your account</span></a>
      <a class="account-item" href="#/orders">${icon('box')}<span>Your orders</span></a>
      <a class="account-item" href="#/updates">${meIcon('bell')}<span>Updates</span>${newUpdates().length ? `<b class="new-count">${newUpdates().length}<span class="sr-only"> new</span></b>` : ''}</a>
      <div class="account-foot">${foot}</div>`;
  }

  /* Asked before anyone is signed out, wherever the Sign out button is. */
  function signOutConfirm() {
    return `<div class="confirm">
      <p class="sheet-lede">You will need ${signInWith()} and a new code to sign in again. Your orders and saved details are kept.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-solid" data-action="close-sheet">Stay signed in</button>
        <button type="button" class="btn btn-signout" data-action="confirm-sign-out">Yes, sign out</button>
      </div></div>`;
  }

  function deleteConfirm() {
    return `<div class="confirm">
      <p class="sheet-lede">Your profile, addresses, saved books, reviews and e-book library are removed for good. Records of past orders and invoices are kept, as tax law requires.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-solid" data-action="close-sheet">Keep my account</button>
        <button type="button" class="btn btn-signout" data-action="confirm-delete-account">Delete account</button>
      </div></div>`;
  }

  /* Line icons used only by the phone profile screen. */
  const ME_ICONS = {
    bell: '<path d="M6 9.5a6 6 0 0 1 12 0c0 4.6 2 6 2 6H4s2-1.4 2-6z"/><path d="M10 19a2.2 2.2 0 0 0 4 0"/>',
    help: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14a2 2 0 0 1 2-2h1v7H6a2 2 0 0 1-2-2zM20 14a2 2 0 0 0-2-2h-1v7h1a2 2 0 0 0 2-2z"/><path d="M17 19c0 1.5-2 2-5 2"/>',
    details: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
    ticket: '<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/><path d="m9.5 14.5 5-5M9.5 9.5h.01M14.5 14.5h.01"/>',
    doc: '<path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    cancel: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    swap: '<path d="M7 7h11l-3-3M17 17H6l3 3"/><path d="M18 7v3M6 17v-3"/>',
    delivered: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    tick: '<path d="m5.5 12.5 4.5 4.5 8.5-9.5"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 4v4.5h-4.5"/>',
    route: '<circle cx="6" cy="19" r="2.6"/><circle cx="18" cy="5" r="2.6"/><path d="M8.6 19h8a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7h7.8"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    headset: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/><path d="M19 19c0 1.7-2 2.5-5 2.5"/>',
    starline: '<path d="m12 3.2 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.4l5.9-.9z"/>',
    cross: '<path d="M7 7l10 10M17 7 7 17"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    edit: '<path d="M4 20h4L19 9a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16zM13.5 6.5l4 4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    pinned: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  };
  const meIcon = (name) => `<svg class="me-ico" viewBox="0 0 24 24" aria-hidden="true">${ME_ICONS[name]}</svg>`;
  const meRow = (href, mark, label, note = '') => `<a class="me-row" href="${href}">${mark}<span>${label}${note ? `<small>${note}</small>` : ''}</span><i class="me-chevron" aria-hidden="true"></i></a>`;
  const meAction = (action, mark, label, note = '') => `<button type="button" class="me-row" data-action="${action}">${mark}<span>${label}${note ? `<small>${note}</small>` : ''}</span><i class="me-chevron" aria-hidden="true"></i></button>`;
  const meMore = (mark, label, links) => `<details class="me-more"><summary class="me-row">${mark}<span>${label}</span><i class="me-chevron" aria-hidden="true"></i></summary>
      <ul>${links.map(([href, text]) => `<li><a href="${href}">${text}</a></li>`).join('')}</ul></details>`;

  /* The signed-in account: an app-style screen on phones, two columns on wider screens. */
  function signedInProfile() {
    const who = signedInAs();
    const me = state.profile;
    const name = me && me.name ? me.name : '';
    const first = name ? name.split(/\s+/)[0] : '';
    const saved = state.favourites.length;
    const placed = (state.myOrders || []).length;
    return `<div class="me">
      <div class="me-bar">
        <button type="button" class="me-back" data-action="go-back" aria-label="Go back">${icon('arrow')}</button>
        <h2>My profile</h2>
        <a class="me-help" href="#/info/contact">${icon('headset')}<span>Help</span></a>
      </div>
      <div class="me-head">
        <span class="me-avatar" aria-hidden="true">${name ? esc(name[0].toUpperCase()) : icon('user')}</span>
        <p class="me-name">${esc(name || 'Welcome back')}</p>
        <span class="me-rule" aria-hidden="true"></span>
        <p class="me-id">${esc(who)}</p>
        <div class="me-pills">
          <button type="button" class="me-pill" data-action="read-list">${icon('books')}<span>Free to read</span><i class="me-chevron" aria-hidden="true"></i></button>
          <a class="me-pill" href="#/authors">${icon('user')}<span>Our authors</span><i class="me-chevron" aria-hidden="true"></i></a>
        </div>
      </div>
      <div class="me-body">
      <div class="me-card me-details">
        ${meRow('#/profile', meIcon('details'), first ? `${esc(first)}’s details` : 'Your details', 'Name, mobile, email and address')}
      </div>
      <div class="me-card">
        ${meRow('#/orders', icon('box'), 'My orders', placed ? `${placed} placed` : '')}
        ${meRow('#/updates', meIcon('bell'), 'Updates', newUpdates().length ? `${newUpdates().length} new` : 'News about your orders')}
        ${meRow('#/library', icon('books'), 'My library', (state.library || []).length ? `${state.library.length} ${state.library.length === 1 ? 'e-book' : 'e-books'}` : 'Your e-books')}
        <button type="button" class="me-row" data-action="open-favourites">${icon('heart')}<span>Saved books${saved ? `<small>${saved} saved</small>` : ''}</span><i class="me-chevron" aria-hidden="true"></i></button>
        ${meRow('#/info/shipping', icon('truck'), 'Delivery and returns')}
      </div>
      <div class="me-card me-offers">
        <p class="me-title">${meIcon('ticket')}<span>Offers for you</span></p>
        ${state.offerUsed ? '' : `<button type="button" class="me-chip" data-action="take-offer">${D.offerLine()}<i class="me-chevron" aria-hidden="true"></i></button>`}
        <a class="me-chip" href="#/info/shipping">Free delivery over ${money(D.FREE_SHIPPING_FROM)}<i class="me-chevron" aria-hidden="true"></i></a>
      </div>
      ${state.offerUsed ? '' : `<div class="me-banner">
        <p><strong>${D.offerHeadline()}</strong><span>${D.OFFER.scope}</span></p>
        <button type="button" data-action="take-offer">Shop now</button>
      </div>`}
      <div class="me-card">
        ${meRow('#/info/faqs', icon('headset'), 'Help centre')}
        ${meAction('open-feedback', icon('chat'), 'Share your feedback')}
        ${meRow('#/info/about', icon('info'), 'About us')}
        ${meMore(icon('document'), 'Legal and policies', [['#/info/terms', 'Terms of service'], ['#/info/privacy', 'Privacy policy'], ['#/info/returns', 'Returns and cancellations'], ['#/info/cookies', 'Cookie policy'], ['#/info/contact', 'Contact us']])}
      </div>
      </div>
      <button type="button" class="btn btn-block btn-signout me-logout" data-action="sign-out">Sign out</button>
    </div>`;
  }

  function account() {
    const phone = signedInAs();
    const body = phone ? signedInProfile()
      : `<section class="welcome">
        <h2 class="welcome-title">Welcome to Inked Feather</h2>
        <button type="button" class="btn btn-solid btn-block" data-action="open-signin" data-then="account">Sign in</button>
        <a class="btn btn-line btn-block" href="#/books">Browse the books</a>
        <p class="welcome-note">No account needed to buy. You can check out as a guest, and sign in later to follow orders and review books you have bought.</p>
        <ul class="perks">
          <li>${icon('bag')}<span>${D.offerLine()} with <strong>${D.OFFER.code}</strong></span></li>
          <li>${icon('truck')}<span>Free delivery on orders over ${money(D.FREE_SHIPPING_FROM)}</span></li>
          <li>${icon('swap')}<span>Easy returns on printed books</span></li>
          <li>${icon('money')}<span>Pay on delivery, or by UPI and card</span></li>
        </ul>
        <button type="button" class="link welcome-feedback" data-action="open-feedback">${icon('chat')}<span>Share your feedback</span></button>
      </section>`;
    return { title: 'Account', tab: 'account', html: `<div class="wrap page narrow ${phone ? 'fills' : 'page-welcome'}"><h1>Account</h1>${body}</div>` };
  }

  /* Profile: who you are, and where your books go. The verified number or email cannot be changed here. */
  function addressForm(address) {
    const a = address || {};
    return `<form data-form="address" data-id="${a.id || ''}" novalidate class="profile-form">
      <h3>${address ? 'Edit address' : 'New address'}</h3>
      ${addressFields(a, valueAttr(a.pincode))}
      <label class="check"><input type="checkbox" name="isDefault" ${a.isDefault ? 'checked' : ''}> Use as my default address</label>
      <div class="profile-actions"><button type="submit" class="btn btn-solid">Save address</button>
        <button type="button" class="btn btn-line" data-action="cancel-address">Cancel</button></div></form>`;
  }

  function addressBook({ addresses }) {
    const editing = state.editingAddress;
    const cards = addresses.map((a) => (editing === a.id ? `<li>${addressForm(a)}</li>` : `<li class="address-card" data-id="${a.id}">
        <address>${esc(a.line1)}<br>${a.line2 ? `${esc(a.line2)}<br>` : ''}${a.landmark ? `${esc(a.landmark)}<br>` : ''}${esc(a.city)} ${esc(a.pincode)}${a.state ? `<br>${esc(a.state)}` : ''}</address>
        ${a.isDefault ? '<span class="address-default">Default</span>' : ''}
        <div class="address-links">
          <button type="button" class="link" data-action="edit-address" data-id="${a.id}">${meIcon('edit')}<span>Edit</span></button>
          <button type="button" class="link" data-action="remove-address" data-id="${a.id}">${meIcon('trash')}<span>Remove</span></button>
          ${a.isDefault ? '' : `<button type="button" class="link" data-action="default-address" data-id="${a.id}">${meIcon('starline')}<span>Make default</span></button>`}
        </div></li>`)).join('');
    const add = editing === 'new' ? addressForm(null)
      : addresses.length < 5 ? '<button type="button" class="btn btn-line btn-block" data-action="edit-address">Add an address</button>' : '';
    return `<section class="profile-card" aria-labelledby="addresses-title"><h2 id="addresses-title">Saved addresses</h2>
      ${addresses.length ? `<ul class="address-list">${cards}</ul>` : '<p class="hint">No address saved yet. Add one and checkout fills it in for you.</p>'}
      ${add}</section>`;
  }

  function profile() {
    const who = signedInAs();
    const me = state.profile;
    if (!who || !me) {
      return { title: 'Your profile', tab: 'account', html: `<div class="wrap page narrow">${pageBar('Your profile')}<h1 class="pg-h1">Your profile</h1>
        <div class="signin-card"><p>Sign in with ${signInWith()} to see your details and saved addresses.</p>
          <button type="button" class="btn btn-solid" data-action="open-signin" data-then="profile">Sign in</button></div></div>` };
    }
    const byPhone = me.identity === 'phone';
    const verified = `<div class="field"><span class="field-label">${byPhone ? 'Mobile number' : 'Email'}</span>
        <p class="verified-id"><span>${esc(who)}</span><em>Verified</em></p></div>`;
    const other = byPhone
      ? field('email', 'Email (optional)', `type="email" autocomplete="email" placeholder="name@example.com"${valueAttr(me.email)}`)
      : field('phone', 'Mobile number (optional)', `type="tel" inputmode="numeric" autocomplete="tel" placeholder="98765 43210"${valueAttr(me.phone)}`);
    return { title: 'Your profile', tab: 'account', html: `<div class="wrap page narrow fills profile-page">${pageBar('Your profile')}<a class="profile-back" href="#/account">${icon('arrow')}<span>Account</span></a><h1 class="pg-h1">Your profile</h1>
      <section class="profile-card" aria-labelledby="details-title"><h2 id="details-title">Personal details</h2>
        <form data-form="profile" novalidate class="profile-form">
          ${field('name', 'Full name', `autocomplete="name" placeholder="Full name"${valueAttr(me.name)}`)}
          ${verified}
          ${other}
          <button type="submit" class="btn btn-solid">Save changes</button></form></section>
      ${addressBook(me)}
      <button type="button" class="btn btn-block btn-signout" data-action="sign-out">Sign out</button>
      ${onServer() ? '<p class="profile-delete"><button type="button" class="link" data-action="delete-account">Delete my account</button></p>' : ''}</div>` };
  }

  /* ---- Returns: what a customer can send back, and how a request is going ---- */
  const RETURN_STATUS = { replaced: 'Replacement sent', requested: 'Return requested', approved: 'Return approved', received: 'Book received', refunded: 'Refunded', rejected: 'Return not accepted', closed: 'Return closed' };
  const returnData = () => state.returns || { eligible: [], requests: [] };
  const returnsOf = (orderId) => returnData().requests.filter((r) => r.orderId === orderId);
  const returnableOf = (orderId) => returnData().eligible.filter((e) => e.orderId === orderId);
  const refundNote = (r) => {
    const cash = r.refund.to === 'upi_or_bank';
    const where = cash ? esc(r.refund.where || 'UPI ID or bank account') : 'original payment method';
    if (r.status === 'refunded') return `Sent to your ${where}.`;
    return `Refund to your ${where}.${cash && !r.refund.where ? ' We will ask you for it.' : ''}`;
  };

  function returnCard(r) {
    const b = lineBook(r);
    const at = (status) => (r.events.find((e) => e.status === status) || {}).at;
    const steps = (r.status === 'rejected' ? [
      ['requested', 'Return requested', ''],
      ['rejected', 'Not accepted', esc(r.rejectedReason || ''), true],
    ] : [
      ['requested', 'Return requested', ''],
      ['approved', 'Approved', 'A pickup is arranged'],
      ['received', 'Book received', 'Checked at the warehouse'],
      r.resolution === 'replacement'
        ? ['replaced', 'Replacement sent', r.replacement ? `${esc(r.replacement.courier)}, ${esc(r.replacement.tracking)}` : '']
        : ['refunded', `Refunded ${money(r.refund.amount)}`, ''],
    ]).map(([key, label, note, bad]) => [label, at(key), note, bad]);
    return `<article class="parcel return-card"><h2>Return ${r.id}</h2>
      <p class="line-sub">${esc(b.title)} · ${esc(r.reasonLabel)}</p>${stepList(steps)}${r.status === 'rejected' ? '' : `<p class="hint">${r.resolution === 'replacement' ? (r.status === 'replaced' ? 'Another copy is on its way to you.' : 'We send another copy once this one is back with us.') : refundNote(r)}</p>`}</article>`;
  }

  function returnsSection(order) {
    const requests = returnsOf(order.id);
    const eligible = returnableOf(order.id);
    if (!requests.length && !eligible.length) return '';
    const left = Math.min(...eligible.map((e) => e.daysLeft));
    const open = requests.find((r) => !['refunded', 'replaced', 'rejected', 'closed'].includes(r.status));
    return `<section class="returns" aria-label="Returns">
      ${eligible.length ? `<div class="notice"><p>Need to send a book back? You have ${left} ${left === 1 ? 'day' : 'days'} left to return it.</p>
        <button type="button" class="btn btn-line" data-action="return-item" data-order="${order.id}">Return a book</button></div>` : ''}
      ${requests.map(returnCard).join('')}
      ${open && !onServer() ? `<div class="demo-box"><p>Demo only: stands in for the shop approving, receiving and refunding the return.</p><button type="button" class="btn btn-line btn-small" data-action="return-advance" data-return="${open.id}">Move return to the next stage</button></div>` : ''}
    </section>`;
  }

  /* Cash has no payment to send money back to, so the customer gives a UPI ID or a bank account. */
  function refundFields() {
    const box = (name, label, attrs) => `<div class="field"><label for="ret-${name}">${label}</label><input id="ret-${name}" name="${name}" type="text" autocomplete="off" spellcheck="false" ${attrs} aria-describedby="e-ret-${name}"><p class="field-error" id="e-ret-${name}" hidden></p></div>`;
    return `<fieldset class="ret-group"><legend>Where should we send your refund?</legend>
        <label class="of-option"><input type="radio" name="refundKind" value="upi" checked><span>UPI ID</span></label>
        <label class="of-option"><input type="radio" name="refundKind" value="bank"><span>Bank account</span></label></fieldset>
      <div data-refund="upi">${box('upi', 'UPI ID', 'inputmode="email" autocapitalize="none" maxlength="165" placeholder="name@okaxis"')}</div>
      <div data-refund="bank" hidden>${box('accountName', 'Name on the account', 'maxlength="80"')}${box('account', 'Account number', 'inputmode="numeric" maxlength="24"')}${box('ifsc', 'IFSC code', 'autocapitalize="characters" maxlength="14" placeholder="HDFC0001234"')}</div>`;
  }

  /* The form in the pop-up: which book, why, and where the refund goes. */
  function returnForm(order, reasons) {
    const eligible = returnableOf(order.id);
    const left = Math.min(...eligible.map((e) => e.daysLeft));
    /* A book can be in the order as a hardcover and a paperback, so the choice names both. */
    const value = (e) => `${esc(e.bookId)}|${esc(e.format || '')}`;
    const name = (e) => {
      const line = order.lines.find((l) => l.bookId === e.bookId && (!e.format || l.format === e.format)) || e;
      return `${esc(lineBook(line).title)}${e.format ? `, ${D.FORMATS[e.format].label}` : ''}`;
    };
    const books = eligible.length > 1
      ? `<fieldset class="ret-group"><legend>Which book?</legend>${eligible.map((e, i) => `<label class="of-option"><input type="radio" name="book" value="${value(e)}" ${i === 0 ? 'checked' : ''}><span>${name(e)}</span></label>`).join('')}</fieldset>`
      : `<input type="hidden" name="book" value="${value(eligible[0])}"><p class="ret-book"><strong>${name(eligible[0])}</strong></p>`;
    return `<form data-form="return" data-order="${order.id}" novalidate class="return-form">
      <p class="sheet-lede">You have ${left} ${left === 1 ? 'day' : 'days'} left to return this order. Send the book back in the condition you received it.</p>
      ${books}
      <fieldset class="ret-group"><legend>Why are you returning it?</legend>${Object.entries(reasons).map(([key, label]) => `<label class="of-option"><input type="radio" name="reason" value="${key}"><span>${label}</span></label>`).join('')}
        <p class="field-error" id="e-ret-reason" hidden></p></fieldset>
      ${onServer() ? `<fieldset class="ret-group"><legend>What would you like?</legend><label class="of-option"><input type="radio" name="resolution" value="refund" checked><span>My money back</span></label><label class="of-option"><input type="radio" name="resolution" value="replacement"><span>Another copy (damaged or wrong book only)</span></label>
        <p class="field-error" id="e-ret-resolution" hidden></p></fieldset>` : ''}
      <div class="field"><label for="ret-note">Tell us more <span class="ret-opt">(optional)</span></label><textarea id="ret-note" name="note" rows="3" maxlength="300" aria-describedby="e-ret-note"></textarea><p class="field-error" id="e-ret-note" hidden></p></div>
      ${order.payment.method === 'COD' ? `${refundFields()}<p class="hint">You paid on delivery, so any refund is sent here once the book is back with us.</p>` : '<p class="hint">The refund goes back to the way you paid.</p>'}
      <button type="submit" class="btn btn-solid btn-block">Request return</button></form>`;
  }

  const CANCELLABLE = ['pending_payment', 'confirmed', 'paid', 'packed'];
  const canCancel = (order) => (order.can ? order.can.cancel : CANCELLABLE.includes(order.status));
  const ENDED = ['delivered', 'cancelled', 'rto'];
  const canPay = (order) => (order.can ? order.can.pay : order.status === 'pending_payment');
  const refundOf = (order) => (order.refund ? { amount: order.refund.amount, done: order.refund.status === 'done' }
    : order.refunded ? { amount: order.refunded, done: true } : order.refundOwed ? { amount: order.refundOwed, done: false } : null);
  const refundTo = (order) => (order.payment.method === 'COD' ? 'your UPI ID or bank account' : 'your original payment method');

  /* ---- Cancelling: its own screen, with the books, a reason and what comes back ---- */
  function cancelPage(reasons) {
    const order = state.orderView;
    const open = order && canCancel(order);
    const shell = (body) => ({ title: 'Cancel order', tab: 'orders', html: `<div class="wrap page narrow cx${open ? ' fills' : ''}">${pageBar('Cancel order', '#/orders')}<h1 class="pg-h1">Cancel order</h1>${body}</div>` });
    if (!open) {
      const why = !order ? (state.orderError || 'We could not find that order.')
        : order.status === 'cancelled' ? 'This order is already cancelled.' : 'This order has already left the warehouse, so it cannot be cancelled.';
      return shell(`<div class="empty"><p>${esc(why)}</p><a class="btn btn-solid" href="#/orders">Back to my orders</a></div>`);
    }
    const items = order.lines.map((line) => {
      const b = lineBook(line);
      return `<li><span class="cx-cover">${lineCover(line)}</span><div><strong>${esc(b.title)}</strong><span>${b.author ? `${esc(b.author)} · ` : ''}${D.FORMATS[line.format].label}${line.qty > 1 ? ` × ${line.qty}` : ''}</span><b>${money(line.total)}</b></div></li>`;
    }).join('');
    const refund = order.payment.method !== 'COD' && order.payment.status === 'paid' ? order.total : 0;
    return shell(`<form data-form="cancel" data-order="${order.id}" novalidate>
      <ul class="cx-card">${items}</ul>
      <section class="cx-why" aria-labelledby="cx-title">
        <h2 id="cx-title">Reason for cancellation</h2>
        <p>Please tell us the correct reason. This is only used to improve our service.</p>
        <fieldset aria-describedby="e-cx-reason"><legend>Select reason<i aria-hidden="true">*</i></legend>
          ${Object.entries(reasons).map(([key, label]) => `<label class="cx-option"><input type="radio" name="reason" value="${key}" required><span>${label}</span></label>`).join('')}
          <p class="field-error" id="e-cx-reason" role="alert" hidden></p></fieldset>
        <div class="field"><label class="sr-only" for="cx-note">Additional comments</label>
          <textarea id="cx-note" name="note" rows="3" maxlength="300" placeholder="Additional comments" aria-describedby="e-cx-note"></textarea>
          <p class="field-error" id="e-cx-note" role="alert" hidden></p></div>
      </section>
      <div class="cx-bar">
        <p><small>Refund details</small><strong>${refund ? money(refund) : 'Nothing charged'}</strong></p>
        <button type="submit" class="btn btn-solid cx-submit"><span>Cancel order</span>${icon('arrow')}</button>
      </div></form>`);
  }

  /* ---- My orders on phones: search, filters, one card per order, and a track sheet ---- */
  const ORDER_HEADLINE = {
    pending_payment: 'Payment pending', confirmed: 'Order confirmed', paid: 'Payment received', packed: 'Packed',
    shipped: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', rto: 'Came back to us',
  };
  const ON_THE_WAY = ['confirmed', 'paid', 'packed', 'shipped'];
  const orderFilter = () => state.ordersFilter || (state.ordersFilter = { q: '', status: 'all', time: 'all' });
  const dayLabel = (date) => date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const clockLabel = (iso) => new Date(iso).toLocaleTimeString('en-IN', { ...INDIA, hour: 'numeric', minute: '2-digit' });
  /* A plain date such as 2026-12-31 is that day everywhere, whatever the reader's clock says. */
  const asDay = (value) => { const [y, m, d] = String(value).split('-').map(Number); return new Date(y, m - 1, d); };
  const arrivesBy = (order) => {
    if (order.promisedBy) return asDay(order.promisedBy);
    const days = Math.max(0, ...order.lines.filter((l) => l.format !== 'ebook').map((l) => l.days || 0));
    return new Date(new Date(order.createdAt).getTime() + days * 86400000);
  };

  function visibleOrders() {
    const { q, status, time } = orderFilter();
    const needle = q.trim().toLowerCase();
    const since = { all: 0, '30d': Date.now() - 30 * 86400000, '6m': Date.now() - 183 * 86400000 }[time] || 0;
    return (state.myOrders || []).filter((o) => {
      if (status === 'delivered' && o.status !== 'delivered') return false;
      if (status === 'cancelled' && o.status !== 'cancelled') return false;
      if (status === 'onway' && !ON_THE_WAY.includes(o.status)) return false;
      if (new Date(o.createdAt).getTime() < since) return false;
      if (!needle) return true;
      const words = o.lines.map((l) => { const b = lineBook(l); return `${b.title} ${b.author}`; }).join(' ');
      return `${o.id} ${words}`.toLowerCase().includes(needle);
    });
  }

  function orderCard(order) {
    const done = order.status === 'delivered';
    const cancelled = order.status === 'cancelled';
    const unpaid = order.status === 'pending_payment';
    const deliveredAt = (order.events.find((e) => e.status === 'delivered') || {}).at;
    const sub = cancelled || order.status === 'rto' ? `Order ${order.id}`
      : unpaid ? `Order ${order.id} · pay to confirm it` : done ? `Order ${order.id}${deliveredAt ? ` · ${dayLabel(new Date(deliveredAt))}` : ''}`
      : order.lines.every((l) => l.format === 'ebook') ? `Order ${order.id} · ${onServer() ? 'in your library' : 'download link sent'}` : `Arriving by ${dayLabel(arrivesBy(order))}`;
    const mark = cancelled ? meIcon('cross') : done ? meIcon('tick') : unpaid ? icon('money') : icon('truck');
    const lines = order.lines.map((l) => {
      const b = lineBook(l);
      return `<a class="od-line" href="#/order/${order.id}"><span class="od-cover">${lineCover(l)}</span>
        <span class="od-text"><strong>${esc(b.title)}</strong><small>${esc(b.author)}</small><small>${D.FORMATS[l.format].label} × ${l.qty} · <b>${money(l.total)}</b></small></span><i class="me-chevron" aria-hidden="true"></i></a>`;
    }).join('');
    const reviewing = order.lines.find((l) => canReview(order, l));
    const returning = returnableOf(order.id).length > 0;
    const refund = refundOf(order);
    const refundLine = ENDED.includes(order.status) && !done && refund
      ? `<p class="od-return od-refund"><span>${refund.done ? 'Refunded' : 'Refund on its way'}</span><small>${money(refund.amount)}</small></p>` : '';
    const returned = refundLine + returnsOf(order.id).map((r) => `<a class="od-return" href="#/order/${order.id}"><span>${RETURN_STATUS[r.status]}</span><small>${esc(lineBook(r).title)}</small><i class="me-chevron" aria-hidden="true"></i></a>`).join('');
    const act = (action, mark2, label, extra = '') => `<button type="button" class="btn od-act" data-action="${action}" data-order="${order.id}"${extra}>${mark2}<span>${label}</span></button>`;
    const actions = [
      canPay(order) ? act('order-pay', icon('money'), `Pay ${money(order.total)}`) : '',
      cancelled || unpaid ? '' : act('track-order', meIcon('route'), 'Track<i> order</i>'),
      canCancel(order) ? act('order-cancel', meIcon('cancel'), 'Cancel<i> order</i>') : '',
      ENDED.includes(order.status) ? act('order-again', icon('bag'), 'Buy again') : '',
      reviewing ? act('write-review', meIcon('starline'), 'Write a&nbsp;review', ` data-book="${reviewing.bookId}"`) : '',
      returning ? act('return-item', meIcon('undo'), 'Return<i> item</i>') : '',
      `<a class="btn od-act" href="#/info/contact">${meIcon('headset')}<span><i>Need help?</i><b>Help</b></span></a>`,
    ].filter(Boolean).join('');
    return `<section class="od-card" aria-label="Order ${order.id}">
      <header class="od-head od-${order.status}"><span class="od-mark">${mark}</span><div><h2>${ORDER_HEADLINE[order.status]}</h2><p>${esc(sub)}</p></div><span class="od-total"><small>Order total</small>${money(order.total)}</span></header>
      <div class="od-box">${lines}${returned}<div class="od-acts">${actions}</div></div></section>`;
  }

  function orderCards() {
    const shown = visibleOrders();
    if (shown.length) return shown.map(orderCard).join('');
    return `<div class="od-none"><p>No orders match.</p><button type="button" class="btn btn-line btn-small" data-action="orders-filter-clear">Clear search and filters</button></div>`;
  }

  const filterCount = () => { const f = orderFilter(); return (f.status !== 'all' ? 1 : 0) + (f.time !== 'all' ? 1 : 0); };

  function orderFilterSheet(tab = 'status') {
    const f = orderFilter();
    const groups = {
      status: [['all', 'All'], ['onway', 'On the way'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']],
      time: [['all', 'All time'], ['30d', 'Last 30 days'], ['6m', 'Last 6 months']],
    };
    const nav = [['status', 'Status'], ['time', 'Time']].map(([key, label]) => `<button type="button" role="tab" class="of-tab" data-action="orders-filter-tab" data-tab="${key}" aria-selected="${tab === key}">${label}</button>`).join('');
    const options = groups[tab].map(([value, label]) => `<label class="of-option"><input type="radio" name="of-${tab}" value="${value}" data-action="orders-filter-set" data-group="${tab}" ${f[tab] === value ? 'checked' : ''}><span>${label}</span></label>`).join('');
    return `<div class="of" data-tab="${tab}"><div class="of-nav" role="tablist" aria-label="Filter by">${nav}</div>
      <div class="of-opts"><p class="of-title">${tab === 'status' ? 'Order status' : 'Order time'}</p>${options}</div></div>
      <div class="of-foot"><button type="button" class="btn btn-line" data-action="orders-filter-clear">Clear all</button><button type="button" class="btn btn-solid" data-action="orders-filter-done">Show results</button></div>`;
  }

  /* Every step of an order: what it is called, when it happened, and what to expect while it has not. */
  const stepList = (steps) => `<ol class="tk-steps">${steps.map(([label, time, note, bad]) => `<li class="${time ? 'done' : ''}${bad ? ' is-bad' : ''}"><span class="tk-dot" aria-hidden="true">${time ? icon(bad ? 'close' : 'check') : ''}</span>
        <div><strong>${label}</strong>${note ? `<small>${note}</small>` : ''}</div>${time ? `<time datetime="${esc(time)}">${when(time)}</time>` : ''}</li>`).join('')}</ol>`;

  function orderSteps(order) {
    const at = (status) => (order.events.filter((e) => e.status === status).pop() || {}).at;
    const cod = order.payment.method === 'COD';
    const cancelled = order.status === 'cancelled';
    const cameBack = order.status === 'rto';
    const paidAt = at('paid') || at('confirmed');
    const printed = order.lines.find((l) => l.format !== 'ebook');
    const from = printed && D.warehouseById(printed.warehouseId);
    const parcel = (order.shipments || [])[0];
    const failedAt = !paidAt && at('payment_failed');
    const steps = [
      ['Order placed', at('pending_payment') || at('confirmed') || order.createdAt, ''],
      ...(failedAt ? [['Payment failed', failedAt, 'You were not charged', true]] : []),
      ...(paidAt || !cancelled ? [[cod ? 'Order confirmed' : 'Payment received', paidAt, cod ? 'Pay when it arrives' : paidAt ? '' : 'Waiting for your payment']] : []),
      ...(printed && (at('packed') || !cancelled) ? [['Packed', at('packed'), from ? `${esc(from.area)}, ${esc(from.city)}` : '']] : []),
      ...(printed && (at('shipped') || !cancelled) ? [['On the way', at('shipped'), parcel ? `With ${esc(parcel.courier)}` : '']] : []),
    ];
    if (cameBack) steps.push(['Came back to us', at('rto'), 'The courier could not deliver it', true]);
    else if (cancelled) steps.push(['Cancelled', at('cancelled') || order.createdAt, order.cancellation ? esc(order.cancellation.reasonLabel || '') : '', true]);
    else if (!printed) steps.push([onServer() ? 'Added to your library' : 'Download link sent', paidAt, onServer() ? '' : esc(order.contact.email)]);
    else if (at('delivered')) steps.push(['Delivered', at('delivered'), '']);
    else steps.push(['Arriving', '', `Expected by ${dayLabel(arrivesBy(order))}`]);
    return stepList(steps);
  }

  /* The courier's real logo in place of its name. A courier without one shows its name. */
  const COURIER_LOGO = {
    'Delhivery': 'assets/couriers/delhivery.webp', 'Blue Dart': 'assets/couriers/blue-dart.svg',
    'India Post': 'assets/couriers/india-post.webp', 'Shiprocket': 'assets/couriers/shiprocket.svg',
  };
  const courierName = (name) => `<strong class="tk-courier">${COURIER_LOGO[name] ? `<img src="${COURIER_LOGO[name]}" alt="${esc(name)}" title="${esc(name)}">` : `<span>${esc(name)}</span>`}</strong>`;

  /* Who is carrying it, the number, and the courier's own page. Only a web address becomes a link. */
  function parcels(order) {
    return (order.shipments || []).map((p) => `<div class="tk-parcel"><div><small>Courier</small>${courierName(p.courier)}</div>
        <div><small>Tracking number</small><strong>${esc(p.tracking)}</strong></div>
        ${/^https?:\/\//i.test(p.url || '') ? `<a class="btn btn-solid btn-small" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><span>Track<i> parcel</i></span></a>` : ''}</div>`).join('');
  }

  /* The track sheet: when each step happened, and when the next one is expected. */
  function trackSheet(orderId) {
    const order = (state.myOrders || []).find((o) => o.id === orderId);
    if (!order) return '<p class="hint">We could not find that order.</p>';
    const items = order.lines.reduce((n, l) => n + l.qty, 0);
    return `<div class="tk-box"><span class="tk-covers">${order.lines.slice(0, 3).map((l) => `<span class="od-cover">${lineCover(l)}</span>`).join('')}</span>
        <div><small>In this order</small><strong>${items} ${items === 1 ? 'item' : 'items'}</strong></div></div>
      ${orderSteps(order)}${parcels(order)}`;
  }

  function phoneOrders() {
    const f = orderFilter();
    const count = filterCount();
    return `<div class="od">
      <div class="od-bar"><button type="button" class="me-back" data-action="go-back" aria-label="Go back">${icon('arrow')}</button><h1>My orders</h1>${signedInAs() ? `<p class="od-who">Signed in as ${esc(signedInAs())} <button type="button" class="link" data-action="sign-out">Sign out</button></p>` : ''}</div>
      <div class="od-tools">
        <label class="od-search">${meIcon('search')}<span class="sr-only">Search your orders</span><input type="search" placeholder="Search orders" value="${esc(f.q)}" autocomplete="off" enterkeyhint="search"></label>
        <button type="button" class="btn od-filter" data-action="orders-filters">${meIcon('details')}<span>Filters</span>${count ? `<b>${count}</b>` : ''}</button>
      </div>
      <div class="od-list">${orderCards()}</div>
    </div>`;
  }

  /* My library: the e-books a customer has paid for. */
  /* ---- Updates: what has happened to this customer's orders, in one list ---- */
  /* Cancelled by the shop, not by the customer. */
  const BY_SHOP = ['shop', 'unpaid'];
  const ORDER_NEWS = {
    confirmed: () => ['tick', 'Order confirmed', 'We are getting it ready.', true],
    paid: () => ['tick', 'Payment received', 'We have your order.', true],
    payment_failed: () => ['cancel', 'Payment did not go through', 'You were not charged. Open the order to try again.', true],
    packed: () => ['tick', 'Packed', 'It is waiting for the courier.'],
    shipped: (o) => ['route', 'On the way', `${(o.shipments || [])[0] ? `With ${o.shipments[0].courier}. ` : ''}${o.status === 'shipped' ? `Expected by ${dayLabel(arrivesBy(o))}.` : ''}`],
    delivered: () => ['delivered', 'Delivered', 'We hope you enjoy it.'],
    rto: () => ['undo', 'Came back to us', 'The courier could not deliver it.'],
    cancelled: (o) => ['cancel', 'Order cancelled', o.cancellation ? o.cancellation.note && o.cancellation.reason === 'shop' ? o.cancellation.note : o.cancellation.reasonLabel || '' : '', !(o.cancellation && BY_SHOP.includes(o.cancellation.reason))],
    'refund:done': () => ['undo', 'Refund sent', 'Banks usually take 5 to 7 working days to show it.'],
  };
  const RETURN_NEWS = {
    approved: () => ['swap', 'Return approved', 'The courier will collect it from your address.'],
    rejected: (r) => ['cancel', 'Return not accepted', r.rejectedReason || ''],
    received: () => ['tick', 'We have your returned book', 'Your refund is next.'],
    closed: () => ['cancel', 'Return closed', 'The book did not reach us.'],
  };
  /* "own" marks what the customer did just now themselves. It is listed, but never counted as new. */
  function updatesFrom(orders, requests) {
    const news = (say, about, at, orderId, books) => {
      if (!say) return [];
      const [glyph, title, note, own = false] = say(about);
      return [{ at, orderId, glyph, title, note, own, books }];
    };
    return [
      ...orders.flatMap((o) => o.events.flatMap((e) => news(ORDER_NEWS[e.status], o, e.at, o.id, o.lines.map((l) => l.title || lineBook(l).title).join(', ')))),
      ...requests.flatMap((r) => r.events.flatMap((e) => news(RETURN_NEWS[e.status], r, e.at, r.orderId, r.title || lineBook(r).title))),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 50);
  }
  const newUpdates = () => (state.updates || []).filter((u) => !u.own && new Date(u.at) > new Date(state.updatesSeen || 0));

  /* ---- messages on the phone or computer. state.push is what this browser can do: none, off, on, blocked or iphone ---- */
  const PUSH = {
    off: ['Get order updates', 'A message here when it ships and arrives.', '<button type="button" class="btn btn-solid btn-small" data-action="push-on">Turn on</button>'],
    on: ['Order updates are on', 'We will message you on this device.', '<button type="button" class="link" data-action="push-off">Turn off</button>'],
    blocked: ['Messages are blocked', 'Your browser is blocking messages from this shop. You can allow them in its site settings.', ''],
    iphone: ['Get order updates on your iPhone', 'Tap the Share button, choose Add to Home Screen, then open the shop from there and turn updates on.', ''],
  };
  function pushRow() {
    const say = onServer() && PUSH[state.push];
    if (!say) return '';
    const [title, note, button] = say;
    return `<section class="push-row" aria-label="Order updates on this device"><span class="up-mark" aria-hidden="true">${meIcon('bell')}</span><div><strong>${title}</strong><p>${note}</p></div>${button}</section>`;
  }
  /* On an order it is only an offer, so it is left out where there is nothing to do or nothing left to hear. */
  const orderPush = (order) => (order.can && order.can.notify && ['off', 'iphone'].includes(state.push) && ['confirmed', 'paid', 'packed', 'shipped'].includes(order.status) ? pushRow() : '');

  function updates() {
    const list = state.updates || [];
    const fresh = new Set(newUpdates());
    let body;
    if (!signedInAs()) {
      body = `<div class="signin-card"><p>Sign in with ${signInWith()} to see news about your orders, returns and refunds.</p>
        <button type="button" class="btn btn-solid" data-action="open-signin" data-then="updates">Sign in</button></div>`;
    } else if (!list.length) {
      body = '<div class="empty"><p>No updates yet. When you order a book, each step shows up here and in your email.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div>';
    } else {
      body = `<ul class="up-list">${list.map((u) => `<li${fresh.has(u) ? ' class="is-new"' : ''}><a href="#/order/${esc(u.orderId)}">
        <span class="up-mark" aria-hidden="true">${meIcon(u.glyph)}</span>
        <span class="up-text"><strong>${u.title}${fresh.has(u) ? '<span class="sr-only"> (new)</span>' : ''}</strong>${u.note ? `<span>${esc(u.note)}</span>` : ''}<small>${esc(u.books)} · ${esc(u.orderId)}</small></span>
        <time datetime="${esc(u.at)}">${when(u.at)}</time></a></li>`).join('')}</ul>`;
    }
    return { title: 'Updates', tab: 'account', html: `<div class="wrap page narrow${list.length && signedInAs() ? ' fills' : ''}">${pageBar('Updates')}<h1 class="pg-h1">Updates</h1>${signedInAs() ? pushRow() : ''}${body}</div>` };
  }

  function library() {
    const who = signedInAs();
    let body;
    if (!who) {
      body = `<div class="signin-card"><p>Sign in with ${signInWith()} to open the e-books you have bought.</p>
        <button type="button" class="btn btn-solid" data-action="open-signin" data-then="library">Sign in</button></div>`;
    } else if (!(state.library || []).length) {
      body = `<div class="empty"><p>Your e-books will appear here as soon as you buy one.</p><a class="btn btn-solid" href="#/books" data-action="pick-format" data-format="ebook">Browse e-books</a></div>`;
    } else {
      body = `<ul class="lib-list">${state.library.map((item) => {
        const b = lineBook(item);
        const day = new Date(item.boughtAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        /* The reader holds only the free pages and ends by selling the book, so it is not for people who own it. */
        const opening = !onServer() && root.IFReader.has(b.id);
        return `<li><a class="lib-cover" href="${b.id ? `#/book/${b.id}` : `#/order/${item.orderId}`}">${lineCover(item)}</a>
          <div><strong>${esc(b.title)}</strong><span>${esc(b.author)}</span>
            <span class="lib-tags">${item.formats.map((f) => `<i>${f}</i>`).join('')}${Date.now() - new Date(item.boughtAt).getTime() < 7 * 86400000 ? '<i class="is-new">New</i>' : ''}</span>
            <small>Bought ${day}</small>
            <div class="lib-acts">${opening ? `<button type="button" class="btn btn-solid btn-small" data-action="read" data-book="${b.id}">Read</button>` : ''}
              ${item.ready === false ? '<small>The file is being prepared. It will be here soon.</small>' : `<button type="button" class="btn ${opening ? 'btn-line' : 'btn-solid'} btn-small" data-action="library-download" data-book="${b.id || item.bookId}">${icon('download')}<span>Download</span></button>`}</div></div></li>`;
      }).join('')}</ul>
        <p class="hint">${onServer() ? 'Download an e-book to read it in any e-reader app. Your copy has your name in it. Once you download a book, its order can no longer be cancelled.' : 'You can read an e-book here, or download it for another e-reader app. Some e-books are protected, and open in a reader app such as Adobe Digital Editions. Read shows the opening pages. Download gives the publisher’s file, or a short placeholder if none has been uploaded yet.'}</p>`;
    }
    return { title: 'My library', tab: 'account', html: `<div class="wrap page narrow${who && (state.library || []).length ? ' fills' : ''}">${pageBar('My library')}<h1 class="pg-h1">My library</h1>${body}</div>` };
  }

  function orders() {
    let body;
    if (!signedInAs()) {
      body = `<div class="signin-card"><p>Sign in with ${signInWith()} to see every order you have placed, follow a parcel and review books you have bought.</p>
        <button type="button" class="btn btn-solid" data-action="open-signin" data-then="orders">Sign in</button>
        ${onServer() ? '<p class="hint">Bought as a guest? <a href="#/orders/find">Find my order</a> with its number and your email.</p>' : '<p class="hint">Just placed an order? Its page opened when you paid, and it stays open in this browser.</p>'}</div>`;
    } else if (!(state.myOrders || []).length) {
      body = `<div class="empty"><p>You have no orders yet. Once you buy a book, you can follow it here from the warehouse to your door.</p><a class="btn btn-solid" href="#/books">Browse the books</a></div>`;
    } else {
      /* A book is offered for review on its newest order only. */
      const offered = new Set();
      body = `<ul class="order-list">${state.myOrders.map((o) => {
        const toReview = o.lines.filter((l) => canReview(o, l) && !offered.has(l.bookId));
        toReview.forEach((l) => offered.add(l.bookId));
        return `<li><a href="#/order/${o.id}"><span><strong>${o.id}</strong>
        <span>${o.lines.map((l) => esc(lineBook(l).title)).join(', ')}</span>
        <span class="status status-${o.status}">${STATUS[o.status]}</span></span><span>${money(o.total)} ${icon('arrow')}</span></a>
        ${toReview.length ? `<div class="order-review">${toReview.map((l) => reviewButton(l.bookId, toReview.length > 1 ? `Review ${esc(lineBook(l).title)}` : 'Write a review')).join('')}</div>` : ''}</li>`;
      }).join('')}</ul>`;
    }
    const who = signedInAs() ? `<p class="signed-in">Signed in as ${esc(signedInAs())} <button type="button" class="link" data-action="sign-out">Sign out</button></p>` : '';
    const hasOrders = signedInAs() && (state.myOrders || []).length;
    return { title: 'Orders', tab: 'orders', html: `<div class="wrap page narrow${hasOrders ? ' fills' : ''}">${hasOrders ? phoneOrders() : pageBar('My orders', '#/account')}<div class="${hasOrders ? 'orders-wide' : ''}"><h1 class="${hasOrders ? '' : 'pg-h1'}">Your orders</h1>${who}${body}</div></div>` };
  }

  /* The headline of an order's own page. */
  const orderTitle = (order) => ({ pending_payment: 'Almost there', cancelled: 'Order cancelled', delivered: 'Delivered', shipped: 'On the way', packed: 'Packed', rto: 'We could not deliver it' }[order.status] || 'Order placed');

  /* An order is private. Someone without the right to see it is offered the two ways in. */
  function orderMissing() {
    const who = signedInAs();
    const find = onServer() ? `<a class="btn ${who ? 'btn-solid' : 'btn-line'}" href="#/orders/find">Find my order</a>` : '';
    return { title: 'Order', tab: 'orders', html: `<div class="wrap page narrow">${pageBar('Order', '#/orders')}<h1>Order not found</h1><p class="lede">${esc(state.orderError || 'We could not find that order.')}</p>
        <p class="hint">Orders are private. ${who ? `You are signed in as ${esc(who)}, and this order is not in that account.` : `Sign in with ${signInWith()} to see it${onServer() ? ', or ask for a new link by email' : ''}.`}</p>
        <div class="order-actions">${who ? `${find}<a class="btn btn-line" href="#/orders">My orders</a>` : `<button type="button" class="btn btn-solid" data-action="open-signin" data-then="orders">Sign in</button>${find}`}</div></div>` };
  }

  const PAID_BY = { UPI: 'UPI', Card: 'Card', COD: 'Cash on delivery' };
  function orderMoney(order) {
    return `<section class="parcel or-money"><h2>Price details</h2>
      <dl class="totals"><div><dt>Items (${order.lines.reduce((n, l) => n + l.qty, 0)})</dt><dd>${money(order.subtotal)}</dd></div>
        ${order.discount ? `<div class="is-saving"><dt>${esc(order.coupon || 'Offer')}</dt><dd>−${money(order.discount)}</dd></div>` : ''}
        <div><dt>Delivery</dt><dd${order.shipping ? '' : ' class="is-free"'}>${order.shipping ? money(order.shipping) : 'Free'}</dd></div>
        <div class="totals-due"><dt>Total</dt><dd>${money(order.total)}</dd></div></dl>
      <p class="line-sub">${order.payment.method !== 'COD' && order.payment.status === 'paid' ? 'Paid by ' : ''}${PAID_BY[order.payment.method]}${order.status === 'pending_payment' ? ', not paid yet' : ''}</p></section>`;
  }

  function orderPlace(order) {
    const a = order.address;
    const where = a ? [a.line1, a.line2, a.landmark, `${a.city} ${a.pincode}`, a.state].filter(Boolean).map(esc).join('<br>') : '';
    return `<section class="parcel"><h2>${a ? 'Delivery address' : 'Your details'}</h2><address><strong>${esc(order.contact.name)}</strong><br>${where}${where ? '<br>' : ''}${order.contact.phone ? `+91 ${esc(order.contact.phone)}<br>` : ''}${esc(order.contact.email)}</address></section>`;
  }

  /* After a guest order: the number is already filled in, so one code makes the account. The order and its details join it. */
  function saveDetails(order) {
    if (!onServer() || signedInAs() || canPay(order) || order.status === 'cancelled') return '';
    const mode = signInModes()[0];
    const field = mode === 'phone'
      ? `<label for="sd-phone">Mobile number</label><div class="phone-box"><span class="phone-prefix" aria-hidden="true">+91</span><input id="sd-phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" value="${esc(order.contact.phone)}" aria-describedby="e-sd"></div>`
      : `<label for="sd-email">Email</label><input id="sd-email" name="email" type="email" autocomplete="email" value="${esc(order.contact.email)}" aria-describedby="e-sd">`;
    return `<section class="save-details" aria-labelledby="sd-title"><div><h2 id="sd-title">Save my details and track this order</h2>
        <p>Enter the code we send you. Your order, name${order.address ? ' and address' : ''} will be saved to your account. No password needed.</p></div>
      <form data-form="signin-phone" data-mode="${mode}" data-then="save-details" novalidate>
        <div class="field">${field}<p class="field-error" id="e-sd" role="alert" hidden></p></div>
        <button type="submit" class="btn btn-solid">Send code</button></form></section>`;
  }

  function track(id) {
    const order = state.orderView;
    if (!order || order.id !== id) return orderMissing();
    const pending = canPay(order);
    const over = ENDED.includes(order.status);
    const books = order.lines.map((l) => {
      const b = lineBook(l);
      const text = `<span class="or-cover">${lineCover(l)}</span><span class="or-text"><strong>${esc(b.title)}</strong>${b.author ? `<small>${esc(b.author)}</small>` : ''}<small>${D.FORMATS[l.format].label} × ${l.qty}</small></span><b>${money(l.total)}</b>`;
      return `<li>${b.id ? `<a href="#/book/${b.id}">${text}</a>` : `<span>${text}</span>`}</li>`;
    }).join('');
    const failed = order.payment.status === 'failed' ? 'Your last payment did not go through. You were not charged.' : 'Your payment has not gone through yet, so this order is not confirmed.';
    const reviewable = order.lines.filter((l) => canReview(order, l));
    const demo = !onServer() && !over && !pending
      ? `<div class="demo-box"><p>Demo only: stands in for the warehouse and the courier.</p><button type="button" class="btn btn-line btn-small" data-action="order-advance" data-order="${order.id}">Move to the next stage</button></div>` : '';
    const html = `<div class="wrap page narrow fills or-page">${pageBar(`Order ${order.id}`, '#/orders')}<h1>${orderTitle(order)}</h1>
      <p class="lede">Order ${order.id}, ${money(order.total)}. <span class="status status-${order.status}">${STATUS[order.status]}</span></p>
      ${pending ? `<div class="notice"><p>${failed}${order.holdUntil ? ` We are holding your books until ${clockLabel(order.holdUntil)}.` : ''}</p><button type="button" class="btn btn-solid" data-action="order-pay" data-order="${order.id}">Pay ${money(order.total)}</button></div>` : ''}
      ${saveDetails(order)}
      ${orderPush(order)}
      <div class="or-cols"><div>
      <section class="or-track" aria-label="Tracking">${orderSteps(order)}${parcels(order)}</section>
      ${refundBox(order)}
      <section class="parcel"><h2>${order.lines.length === 1 ? 'Your book' : 'Your books'}</h2><ul class="or-books">${books}</ul></section>
      ${returnsSection(order)}
      ${reviewable.length ? `<section class="review-prompt" aria-label="Review your books"><h2>Enjoyed it?</h2><p>Tell other readers what you thought.</p>
        <ul>${reviewable.map((l) => `<li><span>${esc(lineBook(l).title)}</span>${reviewButton(l.bookId)}</li>`).join('')}</ul></section>` : ''}
      ${demo}</div>
      <div><div class="or-pair">${orderPlace(order)}${orderMoney(order)}</div>
      <div class="order-actions">${over ? `<button type="button" class="btn btn-solid" data-action="order-again" data-order="${order.id}">Buy again</button>` : ''}
        ${canCancel(order) ? `<button type="button" class="btn btn-line" data-action="order-cancel" data-order="${order.id}">Cancel order</button>` : ''}
        ${order.invoice ? `<a class="btn btn-line" href="/api/orders/invoice?order=${encodeURIComponent(order.id)}">Invoice</a>` : ''}
        <a class="btn btn-line" href="#/info/contact">Need help?</a></div></div></div></div>`;
    return { title: `Order ${order.id}`, tab: 'orders', html };
  }

  /* For someone who bought as a guest. The answer is the same whether or not the two match, so nobody can test for orders. */
  function findOrder() {
    const body = state.findSent
      ? `<div class="notice" role="status"><p><strong>Check your email.</strong></p><p>If an order with that number was placed with that email, a link to open it is on its way. It can take a minute or two.</p>
        ${state.gateway === 'test' ? '<p class="hint">Test shop: read it in the <a href="/dev/mail" target="_blank" rel="noopener">test inbox</a>.</p>' : ''}
        <button type="button" class="btn btn-line" data-action="find-again">Try another order</button></div>`
      : `<form class="signin-card" data-form="find-order" novalidate><p>Enter your order number and the email you used. We will email you a private link to open the order.</p>
        ${field('orderId', 'Order number', 'autocomplete="off" autocapitalize="characters" placeholder="IF-10500"')}
        ${field('email', 'Email', 'type="email" autocomplete="email" placeholder="name@example.com"')}
        <button type="submit" class="btn btn-solid btn-block">Email me the link</button></form>`;
    return { title: 'Find my order', tab: 'orders', html: `<div class="wrap page narrow">${pageBar('Find my order', '#/orders')}<h1 class="pg-h1">Find my order</h1>${body}</div>` };
  }

  /* A cancelled order that was paid online: what is coming back and where. */
  const refundBox = (order) => {
    const refund = ['cancelled', 'rto'].includes(order.status) ? refundOf(order) : null;
    if (!refund) return '';
    return `<div class="notice"><p>${refund.done ? `Refunded ${money(refund.amount)} to ${refundTo(order)}.` : `${money(refund.amount)} will go back to ${refundTo(order)} within 5 to 7 working days.`}</p></div>`;
  };

  /* A line has reached the buyer when it is delivered, or (for an e-book) paid. The server makes the real decision. */
  const lineReached = (order, line) => (line.format === 'ebook'
    ? ['paid', 'packed', 'shipped', 'delivered'].includes(order.status) : order.status === 'delivered');
  const canReview = (order, line) => lineReached(order, line)
    && Boolean(state.eligibility[line.bookId]) && state.eligibility[line.bookId].state === 'eligible';
  const reviewButton = (bookId, label = 'Write a review') => `<button type="button" class="btn btn-solid btn-small" data-action="write-review" data-book="${bookId}">${label}</button>`;

  const face = (a) => `<img src="${a.photo || `assets/authors/${a.id}.webp`}" alt="" width="480" height="480" loading="lazy" decoding="async">`;

  /* A public author page: who they are, their books, and the other authors. */
  function author(id) {
    const a = D.authorById(id);
    if (!a || a.status === 'draft') return notFound();
    const own = D.booksBy(a);
    /* Their only books may be drafts while the profile is still live. */
    if (!own.length) return notFound();
    const lead = own.find((b) => root.IFReader.has(b.id)) || own[0];
    const html = `
    <section class="writer" style="--stage:${root.IFCovers.style(lead.id).stage}">
      <div class="wrap writer-grid">
        <div class="portrait" role="img" aria-label="Portrait of ${esc(a.name)}">${face(a)}</div>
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
        <span class="writer-mark" aria-hidden="true">${face(other)}</span>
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

  /* A way to write to the publisher. Messages arrive in the admin's inbox. */
  function contactForm() {
    const note = (name) => `<p class="field-error" id="e-c-${name}" hidden></p>`;
    const topics = root.IFApi ? root.IFApi.contact.topics : [];
    return `<form data-form="contact" novalidate class="contact-form" aria-labelledby="contact-title"><h2 id="contact-title" class="pg-h2">Write to us</h2>
      <div class="field"><label for="c-name">Your name</label><input id="c-name" name="name" maxlength="80" autocomplete="name">${note('name')}</div>
      <div class="field"><label for="c-email">Email</label><input id="c-email" name="email" type="email" maxlength="120" autocomplete="email">${note('email')}</div>
      <div class="field"><label for="c-topic">What is it about?</label>${fieldDropdown('topic', 'c-topic', topics)}${note('topic')}</div>
      <div class="field"><label for="c-text">Your message</label><textarea id="c-text" name="text" rows="5" maxlength="1000"></textarea>${note('text')}</div>
      <button type="submit" class="btn btn-solid">Send message</button></form>`;
  }

  /* Writers send a manuscript in. Only the real server can keep the file, so the design files do not show this. */
  function manuscriptForm() {
    const note = (name) => `<p class="field-error" id="e-m-${name}" hidden></p>`;
    return `<form data-form="manuscript" novalidate class="contact-form" aria-labelledby="manuscript-title"><h2 id="manuscript-title" class="pg-h2">Send us your manuscript</h2>
      <div class="field"><label for="m-name">Your name</label><input id="m-name" name="name" maxlength="80" autocomplete="name">${note('name')}</div>
      <div class="field"><label for="m-email">Email</label><input id="m-email" name="email" type="email" maxlength="120" autocomplete="email">${note('email')}</div>
      <div class="field"><label for="m-title">Title of the book</label><input id="m-title" name="title" maxlength="120">${note('title')}</div>
      <div class="field-pair"><div class="field"><label for="m-genre">Kind of book</label>${fieldDropdown('genre', 'm-genre', root.IFApi.manuscripts.genres)}${note('genre')}</div>
        <div class="field"><label for="m-words">Number of words</label><input id="m-words" name="words" inputmode="numeric" maxlength="9" placeholder="70,000">${note('words')}</div></div>
      <div class="field"><label for="m-synopsis">What is it about?</label><textarea id="m-synopsis" name="synopsis" rows="6" maxlength="2000"></textarea>${note('synopsis')}</div>
      <div class="field"><label for="m-file">Your manuscript</label><input id="m-file" name="file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><p class="hint">PDF or Word (.docx), up to 15 MB. Only our editors can open it.</p>${note('file')}</div>
      <button type="submit" class="btn btn-solid">Send manuscript</button></form>`;
  }

  /* A form field built on the site's dropdown, so it looks like the other menus. The chosen value rides in a hidden input. */
  function fieldDropdown(name, id, options) {
    return `<div class="dropdown dd-field" data-dd-field>
      <input type="hidden" name="${name}" value="${esc(options[0])}">
      <button type="button" class="dropdown-button" id="${id}" data-action="dropdown" aria-haspopup="listbox" aria-expanded="false"><span>${esc(options[0])}</span></button>
      <div class="dropdown-menu" role="listbox" hidden>${options.map((o, i) => `
        <button type="button" class="dropdown-option" role="option" tabindex="-1" data-action="pick-field" data-value="${esc(o)}" aria-selected="${i === 0}">${esc(o)}</button>`).join('')}</div></div>`;
  }

  /* The side feedback tab's form: how it was, what about, and an optional note and email. */
  function feedbackForm() {
    const note = (name) => `<p class="field-error" id="e-f-${name}" hidden></p>`;
    const topics = root.IFApi ? root.IFApi.feedback.topics : [];
    const labels = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
    return `<form data-form="feedback" novalidate class="feedback-form">
      <p class="sheet-lede">Tell us how the site worked for you. It takes a minute and helps us make it better.</p>
      <fieldset class="fs-group fb-group"><legend>How was your experience?</legend>
        <div class="star-row">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="rating" id="fb-star-${n}" value="${n}"><label for="fb-star-${n}" title="${labels[n - 1]}"><span aria-hidden="true">★</span><span class="sr-only">${n} out of 5, ${labels[n - 1]}</span></label>`).join('')}</div>
        ${note('rating')}</fieldset>
      <section class="fs-group fb-group"><h3 id="fb-topic-title">What is it about?</h3><input type="hidden" name="topic" value="">
        <div class="fs-chips" role="group" aria-labelledby="fb-topic-title">${topics.map((t) => `<button type="button" class="fs-chip" data-action="feedback-topic" data-value="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('')}</div>
        ${note('topic')}</section>
      <div class="field"><label for="f-text">Anything to add? <span class="optional">Optional</span></label><textarea id="f-text" name="text" rows="4" maxlength="1000" placeholder="What worked, and what did not?"></textarea>${note('text')}</div>
      <div class="field"><label for="f-email">Email <span class="optional">Optional, only if you want a reply</span></label><input id="f-email" name="email" type="email" maxlength="120" autocomplete="email">${note('email')}</div>
      <button type="submit" class="btn btn-solid btn-block">Send feedback</button></form>`;
  }

  function info(slug) {
    if (!Object.hasOwn(INFO, slug)) return notFound();
    const form = slug === 'contact' ? contactForm() : slug === 'publishing' && root.IFApi && root.IFApi.manuscripts ? manuscriptForm() : '';
    /* Text published from the admin replaces the standard text; it is escaped as plain text. */
    const saved = root.IFPublish && root.IFPublish.read().pages[slug];
    if (saved) {
      const lines = String(saved.body).split(/\n+/).filter((p) => p.trim());
      return { title: esc(saved.title), tab: 'account', html: `<div class="wrap page narrow fills info-page" data-info="${slug}">${pageBar(saved.title, '#/')}<h1 class="pg-h1">${esc(saved.title)}</h1><div class="info-text">${lines.map((p) => `<p>${esc(p)}</p>`).join('')}</div>${form}</div>` };
    }
    const [title, paragraphs] = INFO[slug];
    return { title, tab: 'account', html: `<div class="wrap page narrow fills info-page" data-info="${slug}">${pageBar(title, '#/')}<h1 class="pg-h1">${title}</h1><div class="info-text">${paragraphs.map((p) => `<p>${p}</p>`).join('')}</div>${form}</div>` };
  }

  /* The offer card: small label, framed picture, headline, code line, bold line, one button. */
  function offer() {
    const shown = ['last-breaths', 'that-opd-patient', 'please-god'].map((id) => cover(D.bookById(id))).join('');
    return `<button type="button" class="offer-close" data-action="close-offer" aria-label="Close offer"><span>${icon('close')}</span></button>
      <p class="offer-eyebrow">Opening offer · sample</p>
      <div class="offer-frame" aria-hidden="true"><span class="snowfall"></span>${shown}</div>
      <h2 id="offer-title">Start your shelf with Inked Feather</h2>
      <p>Use code <strong class="offer-code">${D.OFFER.code}</strong> to get ${D.offerLine()}.</p>
      <p><strong>+ Free delivery over ${money(D.FREE_SHIPPING_FROM)}</strong></p>
      <button type="button" class="btn btn-solid" data-action="take-offer">Start reading</button>`;
  }

  const notFound = () => ({
    title: 'Page not found', tab: 'home',
    html: `<div class="wrap page narrow"><h1>Page not found</h1><div class="empty"><a class="btn btn-solid" href="#/books">Browse the books</a></div></div>`,
  });

  root.IFViews = { deleteConfirm, shelfBook, pushRow, updates, updatesFrom, newUpdates, BOOKS_PAGE, buyButton, buyBarHtml, formatNote, authors, author, home, books, book, reviews, library, cancelPage, payOffer, payBar, returnForm, addressBook, signOutConfirm, checkout, checkoutExtras, addressBox, profile, account, accountMenu, orderCards, orderFilterSheet, trackSheet, filterCount, orders, track, info, offer, notFound, findOrder, amounts, quoteKey, deliverBox, deliverKey, priceLine, refundOf, arrivesBy, resultsHtml, countText, summaryHtml, cartLines, freeList, filterSheet, favouritesLines, cartPage, reviewForm, stockAlertForm, feedbackForm, signInHtml, paymentHtml };
})(window);
