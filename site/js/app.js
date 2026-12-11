/* Routing and events. */
(function (root) {
  'use strict';
  const D = root.IFData;
  const U = root.IFUI;
  const V = root.IFViews;
  const { state } = U;

  const $ = (selector) => document.querySelector(selector);
  const main = $('#main');
  const buybar = $('#buybar');
  const chosenFormat = {};
  let cleanup = null;
  let buyObserver = null;

  function resolve() {
    const [page = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/');
    const routes = {
      '': V.home, books: V.books, book: () => V.book(id, chosenFormat[id]),
      checkout: V.checkout, orders: V.orders, order: () => V.track(id), warehouses: V.warehouses, info: () => V.info(id), author: () => V.author(id), authors: V.authors,
    };
    return (routes[page] || V.notFound)();
  }

  /* keepPlace: re-render in place (a format or pincode change) without jumping to the top. */
  function render({ keepPlace = false } = {}) {
    if (cleanup) cleanup();
    if (buyObserver) buyObserver.disconnect();
    const view = resolve();
    const scroll = root.scrollY;
    main.innerHTML = view.html;
    document.title = view.title === 'Inked Feather Publication' ? view.title : `${view.title} | Inked Feather`;
    cleanup = view.mount ? view.mount(main) : null;
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === view.tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    buybar.innerHTML = view.buyBar || '';
    buybar.classList.remove('show');
    const mainButton = main.querySelector('.buy-main');
    if (view.buyBar && mainButton) {
      /* The pinned bar appears only once the page's own button has scrolled away. */
      buyObserver = new IntersectionObserver(([entry]) => {
        buybar.classList.toggle('show', !entry.isIntersecting);
        buybar.inert = entry.isIntersecting;
      });
      buyObserver.observe(mainButton);
    }
    root.scrollTo(0, keepPlace ? scroll : 0);
  }

  function updateCount() {
    const count = state.cart.reduce((sum, l) => sum + l.qty, 0);
    document.querySelectorAll('[data-count]').forEach((el) => {
      el.textContent = count;
      el.hidden = count === 0;
    });
  }

  const showCart = () => U.openSheet('Your cart', V.cartLines());

  function runSearch(query) {
    Object.assign(state.filters, { query, genre: 'All', format: 'all' });
    U.closeSheet();
    if (location.hash === '#/books') render();
    else location.hash = '#/books';
  }

  function cartChanged() {
    updateCount();
    if ($('#sheet').open) showCart();
    if (location.hash === '#/checkout') render({ keepPlace: true });
  }

  function add(bookId, format) {
    const line = state.cart.find((l) => l.bookId === bookId && l.format === format);
    if (!line) state.cart.push({ bookId, format, qty: 1 });
    else if (format === 'ebook') U.toast('That e-book is already in your cart.');
    else line.qty = Math.min(10, line.qty + 1);
    updateCount();
    showCart();
  }

  const offerBox = $('#offer');
  let offerTimer = 0;

  /* Shown once per visit, and only on the home page, so it never interrupts a purchase. */
  function scheduleOffer() {
    clearTimeout(offerTimer);
    const onHome = ['', '#/', '#'].includes(location.hash);
    if (!onHome || sessionStorage.getItem('offer-seen')) return;
    offerTimer = setTimeout(() => {
      if ($('#sheet').open) return;
      offerBox.innerHTML = V.offer();
      offerBox.showModal();
      sessionStorage.setItem('offer-seen', '1');
    }, 2800);
  }

  function closeDropdowns(except) {
    document.querySelectorAll('.dropdown').forEach((box) => {
      if (box === except) return;
      box.querySelector('.dropdown-menu').hidden = true;
      box.querySelector('.dropdown-button').setAttribute('aria-expanded', 'false');
    });
  }

  function openDropdown(box) {
    closeDropdowns(box);
    box.querySelector('.dropdown-menu').hidden = false;
    box.querySelector('.dropdown-button').setAttribute('aria-expanded', 'true');
    box.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
  }

  /* Arrow keys move through an open menu; Escape returns to its button. */
  function dropdownKeys(event) {
    const box = event.target.closest?.('.dropdown');
    if (!box) return;
    const button = box.querySelector('.dropdown-button');
    const menu = box.querySelector('.dropdown-menu');
    const options = [...menu.querySelectorAll('.dropdown-option')];
    const at = options.indexOf(event.target);
    const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 };
    if (event.key in moves) {
      event.preventDefault();
      if (menu.hidden) openDropdown(box);
      else options[(moves[event.key] + options.length) % options.length].focus();
    } else if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();
      closeDropdowns();
      button.focus();
    } else if (event.key === 'Tab') {
      closeDropdowns();
    }
  }
  document.addEventListener('keydown', dropdownKeys);

  const actions = {
    dropdown: (el) => {
      const box = el.closest('.dropdown');
      if (box.querySelector('.dropdown-menu').hidden) openDropdown(box);
      else closeDropdowns();
    },
    choose: (el) => {
      const name = el.closest('.dropdown').dataset.dropdown;
      state.filters[name] = el.dataset.value;
      render({ keepPlace: true });
      $(`[data-dropdown="${name}"] .dropdown-button`)?.focus({ preventScroll: true });
    },
    read: (el) => root.IFReader.open(el.dataset.book),
    'close-reader': () => root.IFReader.close(),
    turn: (el) => root.IFReader.turn(Number(el.dataset.step)),
    'buy-from-reader': (el) => {
      root.IFReader.close();
      add(el.dataset.book, el.dataset.format);
    },
    slide: (el) => el.closest('.hero').showSlide(Number(el.dataset.index)),
    'slide-pause': (el) => {
      const paused = el.getAttribute('aria-pressed') !== 'true';
      el.setAttribute('aria-pressed', String(paused));
      el.textContent = paused ? 'Play' : 'Pause';
    },
    'close-offer': () => offerBox.close(),
    'take-offer': () => {
      state.coupon = D.OFFER.code;
      offerBox.close();
      location.hash = '#/books';
      U.toast(`${D.OFFER.code} applied. It comes off at checkout.`);
    },
    add: (el) => add(el.dataset.book, el.dataset.format),
    'open-cart': showCart,
    'close-sheet': U.closeSheet,
    qty: (el) => {
      const line = state.cart[Number(el.dataset.index)];
      line.qty = Math.max(1, Math.min(10, line.qty + Number(el.dataset.delta)));
      cartChanged();
    },
    remove: (el) => {
      state.cart.splice(Number(el.dataset.index), 1);
      cartChanged();
    },
    filter: (el) => {
      const { group, value } = el.dataset;
      state.filters[group] = value;
      document.querySelectorAll(`[data-group="${group}"]`).forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.value === value)));
      $('#results').innerHTML = V.resultsHtml();
      $('#count').textContent = V.countText();
    },
    'clear-filters': (el) => {
      Object.assign(state.filters, { genre: 'All', format: 'all', query: '' });
      $('#header-q').value = '';
      if (el.tagName !== 'A') render();
    },
    'open-search': () => {
      U.openSheet('Search', root.IFSearch.markup('sheet-q'));
      const form = $('#sheet [data-search]');
      root.IFSearch.attach(form, runSearch, { persistent: true });
      form.elements.q.focus();
    },
    'pick-genre': (el) => {
      Object.assign(state.filters, { genre: el.dataset.genre, format: 'all', query: '' });
    },
    'pick-format': (el) => {
      Object.assign(state.filters, { format: el.dataset.format, genre: 'All', query: '' });
    },
  };

  document.addEventListener('click', (event) => {
    const sheet = $('#sheet');
    if (!event.target.closest('.dropdown')) closeDropdowns();
    if (event.target === offerBox) return offerBox.close();
    if (event.target === sheet) return U.closeSheet(); // tap on the dimmed backdrop
    if (event.target.closest('#sheet a[href]')) U.closeSheet();
    const el = event.target.closest('[data-action]');
    if (el && el.tagName !== 'INPUT') actions[el.dataset.action]?.(el);
    if (el?.tagName === 'A' && el.getAttribute('href') === location.hash) render();
    return undefined;
  });

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.action !== 'format') return;
    chosenFormat[el.dataset.book] = el.value;
    render({ keepPlace: true });
    $(`input[name="format"][value="${el.value}"]`)?.focus({ preventScroll: true });
  });

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset.action === 'checkout-pin' && D.isPincode(el.value)) {
      state.pincode = el.value;
      $('#summary').innerHTML = V.summaryHtml();
    }
  });

  function showError(input, message) {
    const error = input.closest('.field, .pin').querySelector('.field-error');
    error.textContent = message;
    error.hidden = !message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
  }

  function submitPincode(form) {
    const input = form.elements.pincode;
    const value = input.value.trim();
    if (!D.isPincode(value)) {
      showError(input, 'Enter a 6-digit pincode, such as 560038.');
      input.focus();
      return;
    }
    state.pincode = value;
    render({ keepPlace: true });
    U.toast(`Your nearest warehouse is ${D.homeWarehouse(value).city}.`);
  }

  function subscribe(form) {
    const input = form.elements.email;
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim());
    showError(input, ok ? '' : 'Enter an email such as name@example.com.');
    if (!ok) return input.focus();
    form.reset();
    return U.toast('This is a mockup, so nothing was sent.');
  }

  function placeOrder(form) {
    const checks = {
      name: [(v) => v.length > 1, 'Enter your name.'],
      email: [(v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter an email such as name@example.com.'],
      address: [(v) => v.length > 5, 'Enter your house, street and area.'],
      city: [(v) => v.length > 1, 'Enter your city.'],
      pincode: [D.isPincode, 'Enter a 6-digit pincode.'],
    };
    const values = {};
    let firstBad = null;
    for (const [name, [valid, message]] of Object.entries(checks)) {
      const input = form.elements[name];
      if (!input) continue;
      values[name] = input.value.trim();
      const ok = valid(values[name]);
      showError(input, ok ? '' : message);
      if (!ok) firstBad = firstBad || input;
    }
    if (firstBad) return firstBad.focus();
    if (values.pincode) state.pincode = values.pincode;
    const lines = state.cart.map((l) => {
      if (l.format === 'ebook') return { ...l, warehouseId: null, days: 0 };
      const r = D.route(D.bookById(l.bookId), l.format, state.pincode, l.qty);
      return { ...l, warehouseId: r.warehouse?.id ?? null, days: r.days };
    });
    if (lines.some((l) => l.format !== 'ebook' && !l.warehouseId)) {
      return U.toast('One title does not have enough stock. Lower its quantity.');
    }
    const order = {
      id: `IF-${10481 + state.orders.length}`, lines, email: values.email, city: values.city ?? '',
      payment: form.elements.payment.value,
      total: D.subtotal(lines) + D.shippingFor(lines) - D.discountFor(lines, state.coupon),
    };
    state.orders.unshift(order);
    state.cart = [];
    state.coupon = '';
    updateCount();
    location.hash = `#/order/${order.id}`;
    return undefined;
  }

  document.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    if (form.dataset.form === 'pincode') submitPincode(form);
    if (form.dataset.form === 'checkout') placeOrder(form);
    if (form.dataset.form === 'news') subscribe(form);
  });

  /* The top bar steps aside while reading down and returns on the first scroll up. */
  let lastY = 0;
  root.addEventListener('scroll', () => {
    const y = root.scrollY;
    if (Math.abs(y - lastY) < 6) return;
    $('#topbar').classList.toggle('hidden', y > lastY && y > 120);
    lastY = y;
  }, { passive: true });

  root.addEventListener('hashchange', () => {
    U.closeSheet();
    root.IFReader.close();
    $('#topbar').classList.remove('hidden');
    render();
    main.focus({ preventScroll: true });
    scheduleOffer();
  });

  document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', U.icon(el.dataset.icon)));
  $('[data-footer-book]').innerHTML = U.volume(D.bookById('night-ferry'));
  $('[data-header-search]').innerHTML = root.IFSearch.markup('header-q');
  root.IFSearch.attach($('[data-header-search] form'), runSearch);
  root.IFReader.bind();
  render();
  updateCount();
  scheduleOffer();
})(window);
