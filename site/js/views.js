/* Page templates. Each returns { title, html, tab, buyBar?, mount? }. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const { state, esc, money, dayText, icon, cover, volume, bookCard } = U;

  const GENRES = ['All', ...new Set(D.BOOKS.map((b) => b.genre))];

  const readButton = (book, className) => (root.IFReader.has(book.id)
    ? `<button type="button" class="${className}" data-action="read" data-book="${book.id}">Read ${root.IFReader.FREE_PAGES} pages free</button>` : '');

  function reviewCard(review, compact = false) {
    return `<article class="review-card${compact ? ' review-card-compact' : ''}">
      <div class="review-card-head">
        <span class="review-rating" role="img" aria-label="${review.rating} out of 5 stars">${review.rating}<span aria-hidden="true">★</span></span>
        <time datetime="${review.date}">${esc(review.dateLabel)}</time>
      </div>
      <h4>${esc(review.title)}</h4><p>${esc(review.text)}</p>
      <span class="review-by">${esc(review.reviewer)}</span>
    </article>`;
  }

  function ratingsPreview(book, feedback) {
    const path = `#/book/${book.id}/reviews`;
    return `<section class="book-ratings wrap" aria-labelledby="ratings-title-${book.id}">
      <h2 id="ratings-title-${book.id}">Ratings &amp; Reviews</h2>
      <a class="ratings-summary" href="${path}" aria-label="View all ratings and reviews for ${esc(book.title)}">
        <span class="ratings-score"><strong>${feedback.average.toFixed(1)}</strong><span aria-hidden="true">★</span></span>
        <span class="ratings-meta"><span>${feedback.ratingCount} ratings</span><span class="ratings-divider" aria-hidden="true"></span><span>${feedback.reviewCount} reviews</span></span>
        <span class="ratings-chevron" aria-hidden="true">${icon('arrow')}</span>
      </a>
      <div class="customer-reviews-heading">
        <h3>Customer Reviews (${feedback.reviewCount})</h3>
        <a href="${path}">View All<span class="sr-only"> reviews for ${esc(book.title)}</span></a>
      </div>
      <p class="reviews-note">Sample ratings and review copy for this local preview only; not customer feedback.</p>
      <div class="review-preview-list">${feedback.reviews.map((review) => reviewCard(review, true)).join('')}</div>
    </section>`;
  }

  const hash = (text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const isLight = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150;
  };
  const MOODS = { Fiction: 'Reflective', Travel: 'Wandering', Poetry: 'Quiet', Children: 'Playful', Memoir: 'Warm', 'Non-fiction': 'Curious', History: 'Absorbing' };
  const FEATURED = 'salt-road';
  const NIGHT_FROM = 8;

  /* One book on the shelf: its spine, and its cover for when it is pulled forward. */
  function shelfBook(b, i) {
    const s = root.IFCovers.style(b.id);
    return `<li class="shelf-item" data-book="${b.id}" style="--i:${i};--h:${90 + (hash(b.id) % 9)}%;--w:${34 + Math.round(b.pages / 9)}px;--spine:${s.spine};--on-spine:${isLight(s.spine) ? '#2b1d10' : '#e6c67f'};--book:${s.stage}">
      <button type="button" class="spine" data-action="shelf-pick" data-book="${b.id}" aria-pressed="false" aria-label="${esc(b.title)}, ${esc(b.author)}">
        <span class="spine-title">${esc(b.title)}</span><span class="spine-author">${esc(b.author)}</span></button>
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
    return `<section class="shelf-hero" data-view="shelf" aria-label="Our books on the shelf">
      <div class="scene"><img class="scene-art" src="assets/room.webp" alt="" decoding="sync" fetchpriority="high"><img class="scene-art scene-art-night" src="assets/room-night.webp" alt="" decoding="async"></div>
      <button type="button" class="scene-back" data-action="shelf-back" aria-label="Back to the shelf" tabindex="-1">${icon('arrow')}</button>
      <div class="shelf-view">
        <div class="wrap shelf-head"><h1>Books worth keeping.</h1><p>New writing from India in hardcover, paperback and e-book.</p>
          <p class="now" aria-live="polite" data-shelf-now></p></div>
        <div class="shelf-scroll"><ul class="shelf">${[...D.BOOKS.slice(12, 16), ...D.BOOKS.slice(0, 12)].map(shelfBook).join('')}</ul></div>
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
    let current = FEATURED;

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

    const first = itemFor(FEATURED);
    first.classList.add('is-out');
    first.querySelector('.spine').setAttribute('aria-pressed', 'true');
    box.dataset.pulled = 'yes';
    box.dataset.mode = items.indexOf(first) >= NIGHT_FROM ? 'night' : 'day';
    now.innerHTML = nowLine(D.bookById(FEATURED));
    requestAnimationFrame(() => {
      centre(first, 'auto');
    });
    return () => clearTimeout(timer);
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
    const list = D.BOOKS.filter((b) => (genre === 'All' || b.genre === genre)
      && (!genres.length || genres.includes(b.genre))
      && (formats.length ? formats.some((f) => b.prices[f]) : (format === 'all' || b.prices[format]))
      && (!authors.length || authors.includes(b.author))
      && (!free || root.IFReader.has(b.id))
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
    aria-pressed="${state.filters.genres.length ? state.filters.genres.includes(genre) : state.filters.genre === genre}">${genre === 'All' ? 'All subjects' : genre}</button>`;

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
    const chip = (group, value, label, on, photo = '') => `<button type="button" class="fs-chip${photo ? ' fs-chip-person' : ''}" data-action="fchip" data-group="${group}" data-value="${esc(value)}" aria-pressed="${on}">${photo ? `<img src="${photo}" alt="" width="28" height="28" loading="lazy" decoding="async">` : ''}${esc(label)}</button>`;
    const f = state.filters;
    const n = filteredBooks().length;
    return `<div class="fs">
      <section class="fs-group"><h3>Subject</h3><div class="fs-chips">${GENRES.filter((g) => g !== 'All').map((g) => chip('genres', g, g, f.genres.includes(g))).join('')}</div></section>
      <section class="fs-group"><h3>Format</h3><div class="fs-chips">${Object.entries(D.FORMATS).map(([key, fm]) => chip('formats', key, fm.label, f.formats.includes(key))).join('')}</div></section>
      <section class="fs-group"><h3>Author</h3><div class="fs-chips">${D.AUTHORS.map((a) => chip('authors', a.name, a.name, f.authors.includes(a.name), `assets/authors/${a.id}.webp`)).join('')}</div></section>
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

  function book(id, format) {
    const b = D.bookById(id);
    if (!b) return notFound();
    const chosen = b.prices[format] ? format : (b.prices.paperback ? 'paperback' : Object.keys(b.prices)[0]);
    const soldOut = chosen !== 'ebook' && D.totalStock(b, chosen) === 0;
    const related = D.BOOKS.filter((o) => o.id !== b.id && (o.genre === b.genre || o.author === b.author)).slice(0, 4);
    const details = [['Author', b.author], ['Subject', b.genre], ['Pages', b.pages], ['Published', b.year], ['Language', 'English'], ['Publisher', 'Inked Feather']];
    const style = root.IFCovers.style(b.id);
    const sample = root.IFSamples?.[b.id];
    const excerpt = sample?.paragraphs?.[0] || b.blurb;
    const feedback = D.reviewData(b);
    const slides = [
      `<div class="stage-slide" data-slide-kind="volume"><span class="stage-book">${volume(b)}</span></div>`,
      `<div class="stage-slide" data-slide-kind="flat"><span class="stage-book stage-flat">${cover(b)}</span></div>`,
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
      <div class="stage" style="--stage:${style.stage}">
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
        <p class="format-note">${D.FORMATS[chosen].note}</p>
        <div class="product-purchase-actions">
          <button type="button" class="btn btn-solid btn-block buy-main" data-action="add" data-book="${b.id}" data-format="${chosen}" ${soldOut ? 'disabled' : ''}>
            ${soldOut ? 'Out of stock' : `Add to cart ${money(b.prices[chosen])}`}</button>
          ${readButton(b, 'btn btn-line btn-block look')}
        </div>
        <h2>About the book</h2><p>${esc(b.blurb)}</p>
        <h2>Details</h2><dl class="details">${details.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </div></div>
      ${ratingsPreview(b, feedback)}
      ${related.length ? shelf('Read next', related) : ''}`;
    const buyBar = soldOut ? '' : `
      <button type="button" class="btn btn-line" data-action="add" data-book="${b.id}" data-format="${chosen}">Add to cart</button>
      <button type="button" class="btn btn-solid" data-action="buy-now" data-book="${b.id}" data-format="${chosen}">Buy now</button>`;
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
    const feedback = D.reviewData(b);
    const filters = ['all', '5', '4', '3', '2', '1'];
    const selectedFilter = filters.includes(String(ratingFilter)) ? String(ratingFilter) : 'all';
    const sortOptions = [['helpful', 'Most helpful'], ['highest', 'Highest rating'], ['lowest', 'Lowest rating'], ['newest', 'Newest']];
    const selectedSort = sortOptions.some(([value]) => value === sort) ? sort : 'helpful';
    const compare = {
      helpful: (a, c) => c.helpful - a.helpful,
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
          <span style="--bar-width:${count / feedback.ratingCount * 100}%"></span></span>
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
        <section class="rating-overview" aria-label="Ratings summary">
          <div class="rating-overview-score">
            <strong>${feedback.average.toFixed(1)} <span aria-hidden="true">★</span></strong>
            <span>${feedback.ratingCount} ratings</span>
            <span>${feedback.reviewCount} reviews</span>
          </div>
          <div class="rating-distribution" aria-label="Rating breakdown">${distribution}</div>
        </section>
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
            <p class="reviews-note">Sample ratings and review copy for this local preview only; not customer feedback.</p>
            <p class="review-results-count" aria-live="polite">Showing ${matchingReviews.length} of ${feedback.reviewCount}</p></div>
          <div class="review-list-full">${matchingReviews.length
            ? matchingReviews.map((review) => reviewCard(review)).join('')
            : '<p class="reviews-empty">No sample reviews for this rating yet.</p>'}</div>
        </section>
      </div>`,
    };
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

  /* Every book with free pages, each opening the reader. */
  function freeList() {
    const free = D.BOOKS.filter((b) => root.IFReader.has(b.id));
    return `<p class="free-note">The first ${root.IFReader.FREE_PAGES} pages of these books are free to read, no account needed.</p>
      <ul class="free-list">${free.map((b) => `<li class="free-row">
        <span class="suggest-cover">${cover(b)}</span>
        <span class="suggest-text"><strong>${esc(b.title)}</strong><span class="suggest-by">${U.face(b.author)}${esc(b.author)} · ${esc(b.genre)}</span>${U.rating(b)}</span>
        <button type="button" class="btn btn-line btn-small" data-action="read" data-book="${b.id}">Read</button></li>`).join('')}</ul>`;
  }

  function favouritesLines() {
    const saved = state.favourites.map((id) => D.bookById(id)).filter(Boolean);
    if (!saved.length) {
      return `<div class="empty"><p>No favourite books yet.</p><a class="btn btn-solid" href="#/books" data-action="close-sheet">Browse the books</a></div>`;
    }
    return `<ul class="free-list fav-list">${saved.map((b, i) => `<li class="free-row fav-row">
      <span class="fav-num">${i + 1}</span>
      <a class="suggest-cover" href="#/book/${b.id}" data-action="close-sheet">${cover(b)}</a>
      <a class="suggest-text fav-link" href="#/book/${b.id}" data-action="close-sheet"><strong>${esc(b.title)}</strong><span class="suggest-by">${U.face(b.author)}${esc(b.author)} · ${money(Math.min(...Object.values(b.prices)))}</span>${U.rating(b)}</a>
      <button type="button" class="icon-btn fav-remove" data-action="toggle-fav" data-book="${b.id}" aria-label="Remove ${esc(b.title)} from favourites">${icon('close')}</button>
    </li>`).join('')}</ul>`;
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
    return `<ul class="mini">${state.cart.map((l, i) => {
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
      ${totals(state.cart)}`;
  }

  function checkout() {
    if (!state.cart.length) {
      return { title: 'Checkout', tab: 'orders', html: `<div class="wrap page narrow"><h1>Checkout</h1>${cartLines()}</div>` };
    }
    const physical = state.cart.some((l) => l.format !== 'ebook');
    const html = `<div class="wrap page checkout">
      <nav class="checkout-nav" aria-label="Checkout navigation">
        <button type="button" class="checkout-back" data-action="go-back">${icon('arrow')}<span>Back</span></button>
        <span class="checkout-divider" aria-hidden="true"></span>
        <span class="checkout-crumb"><strong>Checkout</strong></span>
        <a class="checkout-brand" href="#/" aria-label="Inked Feather Publication home">
          <img src="assets/wordmark.webp?v=2" alt="Inked Feather Publication" width="760" height="196">
        </a>
      </nav>
      <form data-form="checkout" novalidate>
        <section class="checkout-section">
          <p class="checkout-eyebrow">Introduction</p>
          <p class="checkout-lede">Please enter your details to complete your purchase.</p>
          <div class="checkout-fields">
            ${field('email', 'Email', 'type="email" autocomplete="email" placeholder="Enter your email here"')}
            ${field('phone', 'Phone number', 'type="tel" autocomplete="tel" placeholder="+91 98765 43210"')}
            ${physical ? `
              <fieldset class="pay">
                <legend>Billing details</legend>
                <p>Choose your preferred payment option.</p>
                ${['UPI', 'Card', ...(physical ? ['Cash on delivery'] : [])].map((m, i) => `
                  <label><input type="radio" name="payment" value="${m}" ${i === 1 ? 'checked' : ''}>
                    <span class="pay-mark">${m === 'UPI' ? '<img src="assets/pay/upi.svg" alt="UPI">' : m === 'Card' ? '<img src="assets/pay/visa.svg" alt="Visa">' : '<span class="cod-mark" aria-label="Cash on delivery">₹</span>'}</span><span>${m}</span></label>`).join('')}
              </fieldset>
              <div class="payment-fields">
                ${field('card', 'Card number', 'inputmode="numeric" maxlength="19" placeholder="1234 5678 9012 3456"')}
                <div class="field-row">
                  ${field('expiry', 'Expiration', 'placeholder="MM/YY" maxlength="5"')}
                  ${field('cvv', 'Security code', 'inputmode="numeric" maxlength="4" placeholder="CVV"')}
                </div>
              </div>
              ${field('country', 'Country or region', 'autocomplete="country-name" placeholder="India"')}
              ${field('address', 'Address line 1', 'autocomplete="address-line1" placeholder="House number and street"')}
              ${field('address2', 'Address line 2', 'autocomplete="address-line2" placeholder="Apartment, suite, etc. (optional)"')}
              ${field('name', 'Full name', 'autocomplete="name" placeholder="Full name"')}
              <div class="field-row">
                ${field('city', 'City', 'autocomplete="address-level2" placeholder="City"')}
                ${field('pincode', 'Pincode', `inputmode="numeric" maxlength="6" autocomplete="postal-code" data-action="checkout-pin" value="${esc(state.pincode)}" placeholder="Pincode"`)}
              </div>` : `
              <fieldset class="pay">
                <legend>Payment</legend>
                ${['UPI', 'Card'].map((m, i) => `
                  <label><input type="radio" name="payment" value="${m}" ${i === 1 ? 'checked' : ''}>
                    <span class="pay-mark">${m === 'UPI' ? '<img src="assets/pay/upi.svg" alt="UPI">' : '<img src="assets/pay/visa.svg" alt="Visa">'}</span><span>${m}</span></label>`).join('')}
              </fieldset>
              ${field('name', 'Full name', 'autocomplete="name" placeholder="Full name"')}`}
          </div>
          <p class="hint">This is a mockup. No payment is taken and nothing is sent.</p>
          <button type="submit" class="btn btn-solid btn-block checkout-submit">Place order</button>
        </section>
      </form>
      <aside class="summary"><h2>Summary</h2><p>Review your items before proceeding to checkout.</p><div id="summary">${summaryHtml()}</div></aside>
    </div>`;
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

  const face = (a) => `<img src="assets/authors/${a.id}.webp" alt="" width="480" height="480" loading="lazy" decoding="async">`;

  /* A public author page: who they are, their books, and the other authors. */
  function author(id) {
    const a = D.authorById(id);
    if (!a) return notFound();
    const own = D.booksBy(a);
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
      <div class="offer-frame" aria-hidden="true"><span class="snowfall"></span>${shown}</div>
      <h2 id="offer-title">Start your shelf with Inked Feather</h2>
      <p>Use code <strong class="offer-code">${D.OFFER.code}</strong> to get ${D.OFFER.rate * 100}% off your first order.</p>
      <p><strong>+ Free delivery over ${money(D.FREE_SHIPPING_FROM)}</strong></p>
      <button type="button" class="btn btn-solid" data-action="take-offer">Start reading</button>`;
  }

  const notFound = () => ({
    title: 'Page not found', tab: 'home',
    html: `<div class="wrap page narrow"><h1>Page not found</h1><div class="empty"><a class="btn btn-solid" href="#/books">Browse the books</a></div></div>`,
  });

  root.IFViews = { authors, author, home, books, book, reviews, checkout, orders, track, info, offer, notFound, resultsHtml, countText, summaryHtml, cartLines, freeList, filterSheet, favouritesLines };
})(window);
