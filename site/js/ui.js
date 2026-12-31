/* Shared state, formatting and small components. */
(function (root) {
  'use strict';
  const D = root.IFData;

  /* The author's photograph, round, for use beside their name. */
  const face = (name) => {
    const a = D.authorByName(name);
    return a ? `<img class="face" src="${a.photo || `assets/authors/${a.id}.webp`}" alt="" width="96" height="96" loading="lazy" decoding="async">` : '';
  };

  const loadFavs = () => {
    try {
      const raw = JSON.parse(localStorage.getItem('if-favourites') || '[]');
      return Array.isArray(raw) ? raw.filter((id) => D.bookById(id)) : [];
    } catch { return []; }
  };

  /* The cart survives a refresh. Only the choices are kept; the server decides prices. */
  const loadBasket = () => {
    try {
      const raw = JSON.parse(localStorage.getItem('if-basket') || '{}');
      const cart = Array.isArray(raw.cart) ? raw.cart.filter((l) => {
        const b = D.bookById(l && l.bookId);
        return b && b.status !== 'draft' && b.prices[l.format] && !D.outsideSale(b, l.format) && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 10;
      }).map(({ bookId, format, qty, selected }) => (selected === false ? { bookId, format, qty, selected } : { bookId, format, qty })) : [];
      return { cart, coupon: typeof raw.coupon === 'string' ? raw.coupon : '', pincode: D.isPincode(raw.pincode || '') ? raw.pincode : '' };
    } catch { return { cart: [], coupon: '', pincode: '' }; }
  };
  const basket = loadBasket();

  /* Books this device has looked at, newest first. */
  const loadRecent = () => {
    try {
      const raw = JSON.parse(localStorage.getItem('if-recent') || '[]');
      return Array.isArray(raw) ? raw.filter((id) => D.bookById(id)) : [];
    } catch { return []; }
  };

  const state = {
    cart: basket.cart, // { bookId, format, qty, selected? }; selected is false when the book is unticked
    favourites: loadFavs(),
    recent: loadRecent(),
    reminders: false,
    pincode: basket.pincode,
    coupon: basket.coupon,
    session: { phone: '', email: '' },
    /* What was typed in the sign-in box, so checkout does not ask for it again. Kept until the tab is closed. */
    typedContact: { phone: '', email: '' },
    feedback: {}, // bookId -> ratings and reviews from the API
    eligibility: {}, // bookId -> may this person review it
    myOrders: null, // null until loaded; needs a phone sign-in
    orderView: null,
    orderError: '',
    orders: [],
    filters: { genre: 'All', format: 'all', genres: [], formats: [], authors: [], sort: 'new', query: '', free: false },
    reviews: { rating: 'all', sort: 'helpful' },
    booksShown: 0, // how far down the book list the reader has asked to see
    booksFor: '', // the filters that number belongs to
  };

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
  const money = (n) => `₹${n.toLocaleString('en-IN')}`;
  const dayText = (offset) => new Date(D.TODAY.getTime() + offset * 86400000)
    .toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

  /* Phosphor Icons (MIT), light weight; the dock swaps in the filled twin for the current page. */
  const ICONS = {
    home: ['M217.9,110.1l-80-80a14,14,0,0,0-19.8,0l-80,80A13.92,13.92,0,0,0,34,120v96a6,6,0,0,0,6,6h64a6,6,0,0,0,6-6V158h36v58a6,6,0,0,0,6,6h64a6,6,0,0,0,6-6V120A13.92,13.92,0,0,0,217.9,110.1ZM210,210H158V152a6,6,0,0,0-6-6H104a6,6,0,0,0-6,6v58H46V120a2,2,0,0,1,.58-1.42l80-80a2,2,0,0,1,2.84,0l80,80A2,2,0,0,1,210,120Z',
      'M224,120v96a8,8,0,0,1-8,8H160a8,8,0,0,1-8-8V164a4,4,0,0,0-4-4H108a4,4,0,0,0-4,4v52a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V120a16,16,0,0,1,4.69-11.31l80-80a16,16,0,0,1,22.62,0l80,80A16,16,0,0,1,224,120Z'],
    books: ['M104,34H56A14,14,0,0,0,42,48V208a14,14,0,0,0,14,14h48a14,14,0,0,0,14-14V48A14,14,0,0,0,104,34ZM54,78h52V178H54Zm2-32h48a2,2,0,0,1,2,2V66H54V48A2,2,0,0,1,56,46Zm48,164H56a2,2,0,0,1-2-2V190h52v18A2,2,0,0,1,104,210Zm125.7-15L196.51,37.16a14,14,0,0,0-16.63-10.85L133.07,36.37A14.09,14.09,0,0,0,122.3,53l33.19,157.81a14,14,0,0,0,6.1,8.9,13.85,13.85,0,0,0,7.57,2.26,13.55,13.55,0,0,0,3-.32l46.81-10.05A14.09,14.09,0,0,0,229.7,195Zm-82.81-83.32,50.73-10.9,14.12,67.16L161,178.81Zm-6.63-31.56L191,69.19,195.15,89l-50.73,10.9Zm-4.66-32,46.8-10.05a2.18,2.18,0,0,1,.42,0,1.89,1.89,0,0,1,1.05.32,2,2,0,0,1,.89,1.31l3.75,17.82L137.79,68.34l-3.74-17.78A2.07,2.07,0,0,1,135.6,48.1Zm80.81,151.8L169.6,210a1.92,1.92,0,0,1-1.47-.27,2,2,0,0,1-.89-1.31l-3.75-17.82,50.72-10.9L218,197.43A2.07,2.07,0,0,1,216.41,199.9Z',
      'M231.65,194.55,198.46,36.75a16,16,0,0,0-19-12.39L132.65,34.42a16.08,16.08,0,0,0-12.3,19l33.19,157.8A16,16,0,0,0,169.16,224a16.25,16.25,0,0,0,3.38-.36l46.81-10.06A16.09,16.09,0,0,0,231.65,194.55ZM136,50.15c0-.06,0-.09,0-.09l46.8-10,3.33,15.87L139.33,66Zm10,47.38-3.35-15.9,46.82-10.06,3.34,15.9Zm70,100.41-46.8,10-3.33-15.87L212.67,182,216,197.85C216,197.91,216,197.94,216,197.94ZM104,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V48A16,16,0,0,0,104,32ZM56,48h48V64H56Zm48,160H56V192h48v16Z'],
    pin: ['M128,66a38,38,0,1,0,38,38A38,38,0,0,0,128,66Zm0,64a26,26,0,1,1,26-26A26,26,0,0,1,128,130Zm0-112a86.1,86.1,0,0,0-86,86c0,30.91,14.34,63.74,41.47,94.94a252.32,252.32,0,0,0,41.09,38,6,6,0,0,0,6.88,0,252.32,252.32,0,0,0,41.09-38c27.13-31.2,41.47-64,41.47-94.94A86.1,86.1,0,0,0,128,18Zm0,206.51C113,212.93,54,163.62,54,104a74,74,0,0,1,148,0C202,163.62,143,212.93,128,224.51Z',
      'M128,16a88.1,88.1,0,0,0-88,88c0,75.3,80,132.17,83.41,134.55a8,8,0,0,0,9.18,0C136,236.17,216,179.3,216,104A88.1,88.1,0,0,0,128,16Zm0,56a32,32,0,1,1-32,32A32,32,0,0,1,128,72Z'],
    user: ['M230.92,212c-15.23-26.33-38.7-45.21-66.09-54.16a72,72,0,1,0-73.66,0C63.78,166.78,40.31,185.66,25.08,212a6,6,0,1,0,10.38,6C50.39,192.39,87,170,128,170s77.61,22.39,92.54,48a6,6,0,1,0,10.38-6ZM70,96a58,58,0,1,1,58,58A58.07,58.07,0,0,1,70,96Z',
      'M230.93,220a8,8,0,0,1-6.93,4H32a8,8,0,0,1-6.92-12c15.23-26.33,38.7-45.21,66.09-54.16a72,72,0,1,1,73.66,0c27.39,8.95,50.86,27.83,66.09,54.16A8,8,0,0,1,230.93,220Z'],
    box: ['M222.72,67.91l-88-48.18a13.9,13.9,0,0,0-13.44,0l-88,48.18A14,14,0,0,0,26,80.18v95.64a14,14,0,0,0,7.28,12.27l88,48.18a13.92,13.92,0,0,0,13.44,0l88-48.18A14,14,0,0,0,230,175.82V80.18A14,14,0,0,0,222.72,67.91ZM127,30.25a2,2,0,0,1,1.92,0L212.51,76,178.57,94.57,94.05,48.31ZM122,223,39,177.57a2,2,0,0,1-1-1.75V86.66l84,46ZM43.49,76,81.56,55.15l84.51,46.26L128,122.24ZM218,175.82a2,2,0,0,1-1,1.75h0L134,223V132.64l36-19.71V152a6,6,0,0,0,12,0V106.37l36-19.71Z',
      'M223.68,66.15,135.68,18a15.88,15.88,0,0,0-15.36,0l-88,48.17a16,16,0,0,0-8.32,14v95.64a16,16,0,0,0,8.32,14l88,48.17a15.88,15.88,0,0,0,15.36,0l88-48.17a16,16,0,0,0,8.32-14V80.18A16,16,0,0,0,223.68,66.15ZM128,32l80.35,44L178.57,92.29l-80.35-44Zm0,88L47.65,76,81.56,57.43l80.35,44Zm88,55.85h0l-80,43.79V133.83l32-17.51V152a8,8,0,0,0,16,0V107.56l32-17.51v85.76Z'],
    search: ['M228.24,219.76l-51.38-51.38a86.15,86.15,0,1,0-8.48,8.48l51.38,51.38a6,6,0,0,0,8.48-8.48ZM38,112a74,74,0,1,1,74,74A74.09,74.09,0,0,1,38,112Z'],
    bag: ['M237.9,198.36l-14.25-120a14.06,14.06,0,0,0-14-12.36H174V64a46,46,0,0,0-92,0v2H46.33a14.06,14.06,0,0,0-14,12.36l-14.25,120a14,14,0,0,0,14,15.64H223.92a14,14,0,0,0,14-15.64ZM94,64a34,34,0,0,1,68,0v2H94ZM225.5,201.3a2.07,2.07,0,0,1-1.58.7H32.08a2.07,2.07,0,0,1-1.58-.7,1.92,1.92,0,0,1-.49-1.53l14.26-120A2,2,0,0,1,46.33,78H82v26a6,6,0,0,0,12,0V78h68v26a6,6,0,0,0,12,0V78h35.67a2,2,0,0,1,2.06,1.77l14.26,120A1.92,1.92,0,0,1,225.5,201.3Z'],
    close: ['M204.24,195.76a6,6,0,1,1-8.48,8.48L128,136.49,60.24,204.24a6,6,0,0,1-8.48-8.48L119.51,128,51.76,60.24a6,6,0,0,1,8.48-8.48L128,119.51l67.76-67.75a6,6,0,0,1,8.48,8.48L136.49,128Z'],
    arrow: ['M220.24,132.24l-72,72a6,6,0,0,1-8.48-8.48L201.51,134H40a6,6,0,0,1,0-12H201.51L139.76,60.24a6,6,0,0,1,8.48-8.48l72,72A6,6,0,0,1,220.24,132.24Z'],
    truck: ['M253.57,117.78l-14-35a13.93,13.93,0,0,0-13-8.8H190V64a6,6,0,0,0-6-6H32A14,14,0,0,0,18,72V184a14,14,0,0,0,14,14H50.6a30,30,0,0,0,58.8,0h53.2a30,30,0,0,0,58.8,0H240a14,14,0,0,0,14-14V120A6,6,0,0,0,253.57,117.78ZM190,86h36.58a2,2,0,0,1,1.86,1.26L239.14,114H190ZM30,72a2,2,0,0,1,2-2H178v68H30ZM80,210a18,18,0,1,1,18-18A18,18,0,0,1,80,210Zm82.6-24H109.4a30,30,0,0,0-58.8,0H32a2,2,0,0,1-2-2V150H178v15.48A30.1,30.1,0,0,0,162.6,186ZM192,210a18,18,0,1,1,18-18A18,18,0,0,1,192,210Zm50-26a2,2,0,0,1-2,2H221.4A30.05,30.05,0,0,0,192,162c-.67,0-1.34,0-2,.07V126h52Z'],
    money: ['M128,166a38,38,0,1,0-38-38A38,38,0,0,0,128,166Zm0-64a26,26,0,1,1-26,26A26,26,0,0,1,128,102ZM240,58H16a6,6,0,0,0-6,6V192a6,6,0,0,0,6,6H240a6,6,0,0,0,6-6V64A6,6,0,0,0,240,58ZM22,108.82A54.73,54.73,0,0,0,60.82,70H195.18A54.73,54.73,0,0,0,234,108.82v38.36A54.73,54.73,0,0,0,195.18,186H60.82A54.73,54.73,0,0,0,22,147.18ZM234,96.29A42.8,42.8,0,0,1,207.71,70H234ZM48.29,70A42.8,42.8,0,0,1,22,96.29V70ZM22,159.71A42.8,42.8,0,0,1,48.29,186H22ZM207.71,186A42.8,42.8,0,0,1,234,159.71V186Z'],
    download: ['M222,144v64a6,6,0,0,1-6,6H40a6,6,0,0,1-6-6V144a6,6,0,0,1,12,0v58H210V144a6,6,0,0,1,12,0Zm-98.24,4.24a6,6,0,0,0,8.48,0l40-40a6,6,0,0,0-8.48-8.48L134,129.51V32a6,6,0,0,0-12,0v97.51L92.24,99.76a6,6,0,0,0-8.48,8.48Z'],
    sun: ['M122,40V16a6,6,0,0,1,12,0V40a6,6,0,0,1-12,0Zm68,88a62,62,0,1,1-62-62A62.07,62.07,0,0,1,190,128Zm-12,0a50,50,0,1,0-50,50A50.06,50.06,0,0,0,178,128ZM59.76,68.24a6,6,0,1,0,8.48-8.48l-16-16a6,6,0,0,0-8.48,8.48Zm0,119.52-16,16a6,6,0,1,0,8.48,8.48l16-16a6,6,0,1,0-8.48-8.48ZM192,70a6,6,0,0,0,4.24-1.76l16-16a6,6,0,0,0-8.48-8.48l-16,16A6,6,0,0,0,192,70Zm4.24,117.76a6,6,0,0,0-8.48,8.48l16,16a6,6,0,0,0,8.48-8.48ZM46,128a6,6,0,0,0-6-6H16a6,6,0,0,0,0,12H40A6,6,0,0,0,46,128Zm82,82a6,6,0,0,0-6,6v24a6,6,0,0,0,12,0V216A6,6,0,0,0,128,210Zm112-88H216a6,6,0,0,0,0,12h24a6,6,0,0,0,0-12Z'],
    moon: ['M232.13,143.64a6,6,0,0,0-6-1.49A90.07,90.07,0,0,1,113.86,29.85a6,6,0,0,0-7.49-7.48A102.88,102.88,0,0,0,54.48,58.68,102,102,0,0,0,197.32,201.52a102.88,102.88,0,0,0,36.31-51.89A6,6,0,0,0,232.13,143.64Zm-42,48.29a90,90,0,0,1-126-126A90.9,90.9,0,0,1,99.65,37.66,102.06,102.06,0,0,0,218.34,156.35,90.9,90.9,0,0,1,190.1,191.93Z'],
    swap: ['M222,48V96a6,6,0,0,1-6,6H168a6,6,0,0,1,0-12h33.52L183.47,72a81.51,81.51,0,0,0-57.53-24h-.46A81.5,81.5,0,0,0,68.19,71.28a6,6,0,1,1-8.38-8.58,93.38,93.38,0,0,1,65.67-26.76H126a93.45,93.45,0,0,1,66,27.53l18,18V48a6,6,0,0,1,12,0ZM187.81,184.72a81.5,81.5,0,0,1-57.29,23.34h-.46a81.51,81.51,0,0,1-57.53-24L54.48,166H88a6,6,0,0,0,0-12H40a6,6,0,0,0-6,6v48a6,6,0,0,0,12,0V174.48l18,18.05a93.45,93.45,0,0,0,66,27.53h.52a93.38,93.38,0,0,0,65.67-26.76,6,6,0,1,0-8.38-8.58Z'],
    heart: ['M178,34c-20.65,0-38.73,8.88-50,23.89C116.73,42.88,98.65,34,78,34A60.07,60.07,0,0,0,18,94c0,29.2,18.2,59.59,54.1,90.31a334.68,334.68,0,0,0,53.06,37,6,6,0,0,0,5.68,0,334.68,334.68,0,0,0,53.06-37C219.8,153.59,238,123.2,238,94A60.07,60.07,0,0,0,178,34ZM128,209.11C111.59,199.64,30,149.72,30,94A48.05,48.05,0,0,1,78,46c20.28,0,37.31,10.83,44.45,28.27a6,6,0,0,0,11.1,0C140.69,56.83,157.72,46,178,46a48.05,48.05,0,0,1,48,48C226,149.72,144.41,199.64,128,209.11Z',
      'M240,94c0,70-103.79,126.66-108.21,129a8,8,0,0,1-7.58,0C119.79,220.66,16,164,16,94A62.07,62.07,0,0,1,78,32c20.65,0,38.73,8.88,50,23.89C139.27,40.88,157.35,32,178,32A62.07,62.07,0,0,1,240,94Z'],
    share: ['M176,160a39.89,39.89,0,0,0-28.62,12.09l-46.1-29.63a39.8,39.8,0,0,0,0-28.92l46.1-29.63a40,40,0,1,0-8.66-13.45l-46.1,29.63a40,40,0,1,0,0,55.82l46.1,29.63A40,40,0,1,0,176,160Zm0-128a24,24,0,1,1-24,24A24,24,0,0,1,176,32ZM64,152a24,24,0,1,1,24-24A24,24,0,0,1,64,152Zm112,72a24,24,0,1,1,24-24A24,24,0,0,1,176,224Z'],
    headset: ['M201.89,54.66A103.43,103.43,0,0,0,128.79,24H128A104,104,0,0,0,24,128v56a24,24,0,0,0,24,24H64a24,24,0,0,0,24-24V144a24,24,0,0,0-24-24H40.36A88.12,88.12,0,0,1,190.54,65.93,87.39,87.39,0,0,1,215.65,120H192a24,24,0,0,0-24,24v40a24,24,0,0,0,24,24h24a24,24,0,0,1-24,24H136a8,8,0,0,0,0,16h56a40,40,0,0,0,40-40V128A103.41,103.41,0,0,0,201.89,54.66ZM64,136a8,8,0,0,1,8,8v40a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V136Zm128,56a8,8,0,0,1-8-8V144a8,8,0,0,1,8-8h24v56Z'],
    info: ['M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm16-40a8,8,0,0,1-8,8,16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40A8,8,0,0,1,144,176ZM112,84a12,12,0,1,1,12,12A12,12,0,0,1,112,84Z'],
    document: ['M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z'],
    pen: ['M128,20L204,128L172,192H84L52,128ZM122,44V112H134V44ZM128,108a22,22,0,1,0,0.1,0ZM84,208H172V236H84Z'],
    chat: ['M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z'],
    check: ['M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z'],
    star: ['M128,34L153.9,102.4L226.9,105.9L169.8,151.6L189.1,222.1L128,182L66.9,222.1L86.2,151.6L29.1,105.9L102.1,102.4Z'],
  };
  /* The speech bubble's dots are separate circles so they can bounce one after another. */
  const CHAT_DOTS = [84, 128, 172].map((x) => `<circle class="chat-dot" cx="${x}" cy="128" r="13"/>`).join('');
  const icon = (name) => ICONS[name].map((path, i) => `<svg class="icon${ICONS[name].length > 1 ? (i ? ' icon-solid' : ' icon-line') : ''}" viewBox="0 0 256 256" aria-hidden="true"><path d="${path}"/>${name === 'chat' ? CHAT_DOTS : ''}</svg>`).join('');

  /* The small pencil (change) or plus (add) on the delivery card; thin strokes to match the line icons. */
  const editGlyph = (adding) => `<svg class="icon-edit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${adding ? '<path d="M12 5v14M5 12h14"/>' : '<path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><path d="M17.6 3.4a2.05 2.05 0 0 1 2.9 2.9L12.5 14.3l-3.8.9.9-3.8z"/>'}</svg>`;

  const KINDS = { Fiction: 'A Novel', Poetry: 'Poems', Children: 'A Picture Book', Memoir: 'A Memoir', Travel: 'A Journey', 'Non-fiction': 'Non-fiction', History: 'A History' };

  /* The front of a book, bound in cloth: title, a framed picture, then author and kind. */
  function cover(book) {
    const style = root.IFCovers.style(book.id);
    const photo = root.IFCovers.photo(book.id);
    if (photo) {
      return `<span class="cover cover-photo" style="--cloth:${style.cloth}"><img src="${photo}" alt="${esc(book.title)} by ${esc(book.author)}" loading="lazy" decoding="async" draggable="false"></span>`;
    }
    return `<span class="cover frame-${style.frame}" style="--cloth:${style.cloth};--cover-ink:${style.ink}">
      <span class="cover-body"><span class="cover-top"><span class="cover-title">${esc(book.title)}</span></span>
      <span class="cover-window">${root.IFCovers.art(book.id)}</span>
      <span class="cover-foot"><span class="cover-author">${esc(book.author)}</span><span class="cover-kind">${KINDS[book.genre] || book.genre}</span></span></span></span>`;
  }

  /* A standing copy: front, spine and page edge. */
  function volume(book) {
    return `<span class="volume" style="--spine:${root.IFCovers.style(book.id).spine}"><span class="volume-spine"></span>
      <span class="volume-front">${cover(book)}</span><span class="volume-edge"></span></span>`;
  }

  const fromPrice = (book) => Math.min(...Object.values(book.prices));
  const rating = (book) => {
    const feedback = D.reviewData(book);
    if (!feedback.ratingCount) return '<span class="rating-line is-none"><span class="rating-count">No ratings yet</span></span>';
    const average = feedback.average.toFixed(1);
    return `<span class="rating-line" aria-label="${feedback.isDemo ? 'Demo ' : ''}rating ${average} out of 5, ${feedback.ratingCount} ${feedback.ratingCount === 1 ? 'rating' : 'ratings'}">
      <span class="rating-stars" style="--rating-fill:${feedback.average / 5 * 100}%" aria-hidden="true">★★★★★</span>
      <strong>${average}</strong><span class="rating-count">(${feedback.ratingCount})</span></span>`;
  };

  /* On hover the front cover swings open to show the first lines inside. */
  function bookCard(book) {
    const sample = root.IFSamples[book.id];
    const peek = sample ? sample.paragraphs[0] : book.blurb;
    return `<article class="card">
      <div class="card-stage">
        <a class="card-book" href="#/book/${book.id}" tabindex="-1" aria-hidden="true">
          <span class="card-page"><span>${esc(peek)}</span></span><span class="card-front">${cover(book)}</span></a>
        ${book.year === 2026 ? '<span class="card-new">New</span>' : ''}
        ${sample ? `<button type="button" class="card-read" data-action="read" data-book="${book.id}">Read free pages</button>` : ''}
      </div>
      <a class="card-info" href="#/book/${book.id}">
        <span class="card-title">${esc(book.title)}</span>
        <span class="card-author">${face(book.author)}<span>${esc(book.author)}</span></span>
        ${rating(book)}
        <span class="card-price">From ${money(fromPrice(book))}</span></a>
    </article>`;
  }

  let returnFocus = null;

  /* One sheet at a time: a bottom sheet on phones, a side drawer on wide screens.
     `popup` shows it as a centred box on every screen instead; `full` fills a phone screen. */
  function openSheet(title, body, { popup = false, full = false } = {}) {
    const host = document.getElementById('sheet');
    if (!host.open) returnFocus = document.activeElement;
    host.classList.toggle('is-popup', popup);
    host.classList.toggle('is-full', full);
    host.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2>
      <button type="button" class="icon-btn" data-action="close-sheet" aria-label="Close">${icon('close')}</button></div>
      <div class="sheet-body">${body}</div>`;
    host.setAttribute('aria-label', title);
    if (!host.open) host.showModal();
  }

  function closeSheet() {
    const host = document.getElementById('sheet');
    if (!host.open) return;
    host.close();
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
  }

  let toastTimer = 0;
  function toast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function persist() {
    try { localStorage.setItem('if-basket', JSON.stringify({ cart: state.cart, coupon: state.coupon, pincode: state.pincode })); } catch { /* storage is full or blocked */ }
    root.IFOnCartSaved?.();
  }

  function viewed(id) {
    state.recent = D.remember(state.recent, id);
    try { localStorage.setItem('if-recent', JSON.stringify(state.recent)); } catch { /* storage is full or blocked */ }
  }

  /* The books that are ticked in the cart: only these are priced, checked out and removed after an order. */
  const chosen = () => state.cart.filter((l) => l.selected !== false);

  /* Small flat icons for each subject, drawn in the shop's colours. */
  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
  const GENRE_ICONS = {
    All: svg('<rect x="3" y="14.5" width="18" height="5.5" rx="1.2" fill="#162b52"/><rect x="5" y="9" width="15" height="5.5" rx="1.2" fill="#9a7b45"/><rect x="4" y="3.5" width="13" height="5.5" rx="1.2" fill="#c0392b"/><path d="M6 17.3h5M8 11.8h5M7 6.3h4" stroke="#fff" stroke-opacity=".7" stroke-width="1.2" stroke-linecap="round"/>'),
    Fiction: svg('<rect x="5" y="2.5" width="14" height="19" rx="2.2" fill="#3b82c4"/><rect x="5" y="2.5" width="3" height="19" rx="1.4" fill="#1d5a96"/><path d="m13.5 7.5.9 2.2 2.3.2-1.8 1.5.6 2.3-2-1.3-2 1.3.6-2.3-1.8-1.5 2.3-.2z" fill="#f4b400"/>'),
    Travel: svg('<path d="M21.5 2.8 2.8 10.4l6.6 2.6z" fill="#3b82c4"/><path d="M21.5 2.8 9.4 13l2.6 8z" fill="#1d5a96"/><path d="m9.4 13 3.2 3.4" stroke="#fff" stroke-opacity=".6" stroke-width="1.2" stroke-linecap="round"/>'),
    Poetry: svg('<path d="M20.5 2.5C13 2.5 7.8 7.6 6.8 15.4l2.3.6c.9-3.6 3.6-6.2 8-7.3-3 2-5 4.6-6 7.7l2.2.6c1.2-4.7 4.2-8.3 7.2-14.5z" fill="#1f9d68"/><path d="M6.8 15.4 3.5 21.5" stroke="#162b52" stroke-width="1.8" stroke-linecap="round"/>'),
    Children: svg('<ellipse cx="12" cy="9.5" rx="6.3" ry="7.2" fill="#e5484d"/><path d="m10 16.3 2 2.4 2-2.4z" fill="#c43a3f"/><path d="M12 18.7c-1.6 1.3 1.6 2.1 0 3.4" fill="none" stroke="#162b52" stroke-width="1.2" stroke-linecap="round"/><ellipse cx="9.4" cy="6.6" rx="1.4" ry="2.2" transform="rotate(25 9.4 6.6)" fill="#fff" fill-opacity=".4"/>'),
    Memoir: svg('<rect x="5" y="2.5" width="14" height="19" rx="2" fill="#8a5a3c"/><rect x="5" y="2.5" width="2.6" height="19" rx="1.2" fill="#6e4529"/><rect x="10" y="8" width="6" height="1.7" rx=".85" fill="#f1d9a0"/><rect x="10" y="11.5" width="4" height="1.7" rx=".85" fill="#f1d9a0"/><path d="M15 2.5v7l1.7-1.3 1.7 1.3v-7z" fill="#e5484d"/>'),
    'Non-fiction': svg('<path d="M12 2.2a6.6 6.6 0 0 0-3.7 12c.7.5 1.1 1.3 1.1 2.1h5.2c0-.8.4-1.6 1.1-2.1A6.6 6.6 0 0 0 12 2.2z" fill="#f4b400"/><path d="M9.6 6.2a3.6 3.6 0 0 1 2.6-1.4" stroke="#fff" stroke-opacity=".7" stroke-width="1.3" stroke-linecap="round" fill="none"/><rect x="9" y="17.6" width="6" height="1.9" rx=".95" fill="#162b52"/><rect x="10" y="20.2" width="4" height="1.6" rx=".8" fill="#162b52"/>'),
    History: svg('<path d="M6.5 3.5h11v2c0 3-3 4.4-4 6.5 1 2.1 4 3.5 4 6.5v2h-11v-2c0-3 3-4.4 4-6.5-1-2.1-4-3.5-4-6.5z" fill="#f1d9a0" stroke="#162b52" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.2 19.5c.5-2 2-3 3.8-3s3.3 1 3.8 3z" fill="#c9962b"/><rect x="5" y="2" width="14" height="2.2" rx="1.1" fill="#162b52"/><rect x="5" y="19.8" width="14" height="2.2" rx="1.1" fill="#162b52"/>'),
  };
  const genreIcon = (genre) => (GENRE_ICONS[genre] ? `<span class="genre-icon">${GENRE_ICONS[genre]}</span>` : '');

  /* The shops' own logos, drawn here so nothing is fetched from them. Amazon: Font Awesome Free (CC BY 4.0).
     Flipkart: Simple Icons (CC0). Both names and logos belong to their owners. */
  const SHOP_MARKS = {
    amazon: ['0 0 448 512', 'M257.7 162.7c-48.7 1.8-169.5 15.5-169.5 117.5 0 109.5 138.3 114 183.5 43.2 6.5 10.2 35.4 37.5 45.3 46.8l56.8-56s-32.3-25.3-32.3-52.8l0-147.1C341.5 89 317 32 229.2 32 141.2 32 94.5 87 94.5 136.3l73.5 6.8c16.3-49.5 54.2-49.5 54.2-49.5 40.7-.1 35.5 29.8 35.5 69.1zm0 86.8c0 80-84.2 68-84.2 17.2 0-47.2 50.5-56.7 84.2-57.8l0 40.6zM393.7 413c-7.7 10-70 67-174.5 67S34.7 408.5 10.2 379c-6.8-7.7 1-11.3 5.5-8.3 73.3 44.5 187.8 117.8 372.5 30.3 7.5-3.7 13.3 2 5.5 12zm39.8 2.2c-6.5 15.8-16 26.8-21.2 31-5.5 4.5-9.5 2.7-6.5-3.8s19.3-46.5 12.7-55c-6.5-8.3-37-4.3-48-3.2-10.8 1-13 2-14-.3-2.3-5.7 21.7-15.5 37.5-17.5 15.7-1.8 41-.8 46 5.7 3.7 5.1 0 27.1-6.5 43.1z'],
    flipkart: ['0 0 24 24', 'M3.833 1.333a.993.993 0 0 0-.333.061V1c0-.551.449-1 1-1h14.667c.551 0 1 .449 1 1v.333H3.833zm17.334 2.334H2.833c-.551 0-1 .449-1 1V23c0 .551.449 1 1 1h7.3l1.098-5.645h-2.24c-.051 0-5.158-.241-5.158-.241l4.639-.327-.078-.366-1.978-.285 1.882-.158-.124-.449-3.075-.467s3.341-.373 3.392-.373h3.232l.247-1.331c.289-1.616.945-2.807 1.973-3.693 1.033-.892 2.344-1.332 3.937-1.332.643 0 1.053.151 1.231.463.118.186.201.516.279.859.074.352.14.671.095.903-.057.345-.461.465-1.197.465h-.253c-1.327 0-2.134.763-2.405 2.31l-.243 1.355h1.54c.574 0 .781.402.622 1.306-.17.941-.539 1.36-1.111 1.36H14.9L13.804 24h7.362c.551 0 1-.449 1-1V4.667a1 1 0 0 0-.999-1zM20.5 2.333A.334.334 0 0 0 20.167 2H3.833a.334.334 0 0 0-.333.333V3h17v-.667z'],
  };
  const shopMark = (shop) => (SHOP_MARKS[shop] ? `<svg class="shop-mark" viewBox="${SHOP_MARKS[shop][0]}" aria-hidden="true" focusable="false"><path fill="currentColor" d="${SHOP_MARKS[shop][1]}"/></svg>` : '');

  root.IFUI = { shopMark, persist, viewed, chosen, state, esc, face, money, dayText, icon, editGlyph, cover, volume, bookCard, rating, openSheet, closeSheet, toast, genreIcon };
})(window);
