/* Sample catalogue, warehouses and delivery routing. Titles, prices and stock are illustrative. */
(function (root) {
  'use strict';

  const TODAY = new Date(2026, 11, 11);
  const FREE_SHIPPING_FROM = 499;
  const SHIPPING_FEE = 49;
  const OFFER = { code: 'FIRSTPAGE10', rate: 0.10 };

  const FORMATS = {
    hardcover: { label: 'Hardcover', note: 'Cloth-bound, sewn pages' },
    paperback: { label: 'Paperback', note: 'Soft cover with flaps' },
    ebook: { label: 'E-book', note: 'EPUB and PDF download' },
  };

  /* zones: first digit of the pincodes each warehouse serves. */
  const WAREHOUSES = [
    { id: 'del', city: 'Delhi NCR', area: 'Kundli, Sonipat', zones: ['1', '2', '9'], cutoff: '2 pm', serves: 'North India' },
    { id: 'bom', city: 'Mumbai', area: 'Bhiwandi', zones: ['3', '4'], cutoff: '1 pm', serves: 'West and Central India' },
    { id: 'blr', city: 'Bengaluru', area: 'Nelamangala', zones: ['5', '6'], cutoff: '3 pm', serves: 'South India' },
    { id: 'ccu', city: 'Kolkata', area: 'Dankuni', zones: ['7', '8'], cutoff: '12 noon', serves: 'East and North-East India' },
  ];

  /* prices in rupees. stock: copies at [Delhi, Mumbai, Bengaluru, Kolkata]. */
  const BOOKS = [
    { id: 'salt-road', title: 'The Salt Road', author: 'Meera Raghavan', genre: 'Fiction', pages: 312, year: 2026, seed: 12,
      blurb: 'Three generations of a salt-pan family in Kutch, and the one daughter who leaves to count what the others only carried.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [64, 41, 18, 9], paperback: [220, 185, 140, 76] } },
    { id: 'night-ferry', title: 'Night Ferry to Majuli', author: 'Arjun Sen', genre: 'Travel', pages: 248, year: 2026, seed: 5,
      blurb: 'A year on the Brahmaputra with ferrymen, mask makers and a river that moves the map every monsoon.',
      prices: { hardcover: 799, paperback: 449, ebook: 249 }, stock: { hardcover: [22, 17, 0, 31], paperback: [96, 84, 61, 143] } },
    { id: 'attar', title: 'A Measure of Attar', author: 'Farah Qureshi', genre: 'Fiction', pages: 336, year: 2026, seed: 63,
      blurb: 'In a Kannauj distillery, a widow and her apprentice try to bottle the smell of first rain before the lease runs out.',
      prices: { hardcover: 749, paperback: 449, ebook: 229 }, stock: { hardcover: [40, 36, 25, 14], paperback: [175, 120, 98, 66] } },
    { id: 'tide-table', title: 'The Tide Table', author: 'Devan Pillai', genre: 'Fiction', pages: 264, year: 2026, seed: 90,
      blurb: 'A lighthouse keeper in Kollam keeps two logbooks: one for the ships, one for the people who never came ashore.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [8, 19, 44, 6], paperback: [58, 72, 160, 34] } },
    { id: 'monsoon-ledger', title: 'Monsoon Ledger', author: 'Meera Raghavan', genre: 'Poetry', pages: 96, year: 2025, seed: 27,
      blurb: 'Poems kept like accounts through one long rainy season: what was spent, what was owed, what the water took.',
      prices: { paperback: 299, ebook: 149 }, stock: { paperback: [38, 0, 52, 11] } },
    { id: 'small-gods', title: 'Field Guide to Small Gods', author: 'Devan Pillai', genre: 'Children', pages: 128, year: 2025, seed: 53,
      blurb: 'The god of lost slippers, the god of the last biscuit and thirty others, drawn from life.',
      prices: { hardcover: 549, paperback: 325 }, stock: { hardcover: [30, 26, 41, 18], paperback: [84, 90, 112, 45] } },
    { id: 'old-city', title: 'Letters from the Old City', author: 'Farah Qureshi', genre: 'Memoir', pages: 208, year: 2025, seed: 19,
      blurb: 'Recipes, debts and lullabies found in a tin trunk behind a house in Hyderabad.',
      prices: { paperback: 350, ebook: 175 }, stock: { paperback: [12, 28, 90, 7] } },
    { id: 'quiet-courts', title: 'Quiet Courts', author: 'Arjun Sen', genre: 'Non-fiction', pages: 280, year: 2024, seed: 42,
      blurb: 'What happens in the district court after the cameras leave, told by the clerks who stay.',
      prices: { paperback: 499, ebook: 299 }, stock: { paperback: [47, 33, 29, 21] } },
    { id: 'pepper-road', title: 'The Pepper Road', author: 'Nisha Menon', genre: 'Non-fiction', pages: 296, year: 2026,
      blurb: 'Following one sack of black pepper from a hill farm in Wayanad to the docks that once made it worth sailing for.',
      prices: { hardcover: 725, paperback: 425, ebook: 219 }, stock: { hardcover: [22, 17, 31, 9], paperback: [74, 58, 96, 33] } },
    { id: 'rain-kitchen', title: 'Rain Kitchen', author: 'Nisha Menon', genre: 'Memoir', pages: 224, year: 2025,
      blurb: 'Four monsoons in a grandmother’s kitchen in Kochi, and the recipes nobody wrote down.',
      prices: { paperback: 399, ebook: 199 }, stock: { paperback: [81, 63, 92, 36] } },
    { id: 'stepwell', title: 'The Stepwell', author: 'Kabir Anand', genre: 'History', pages: 352, year: 2026,
      blurb: 'What the old stepwells of Rajasthan knew about water, and who was allowed to draw it.',
      prices: { hardcover: 899, paperback: 549, ebook: 299 }, stock: { hardcover: [24, 21, 29, 11], paperback: [88, 68, 88, 39] } },
    { id: 'blue-hour', title: 'Blue Hour in Jodhpur', author: 'Kabir Anand', genre: 'Poetry', pages: 88, year: 2025,
      blurb: 'Poems written from rooftops in the half hour when the old city turns the colour of its walls.',
      prices: { paperback: 275, ebook: 129 }, stock: { paperback: [95, 73, 84, 42] } },
    { id: 'cloud-collector', title: 'The Cloud Collector', author: 'Ritu Bora', genre: 'Children', pages: 64, year: 2026,
      blurb: 'Mimi keeps clouds in jam jars, until the village runs short of rain.',
      prices: { hardcover: 499, paperback: 299 }, stock: { hardcover: [26, 25, 27, 13], paperback: [102, 78, 80, 45] } },
    { id: 'orange-season', title: 'Orange Season', author: 'Ritu Bora', genre: 'Fiction', pages: 272, year: 2025,
      blurb: 'Two sisters return to Shillong to sell their father’s orchard and cannot agree on a single tree.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [27, 27, 26, 14], paperback: [109, 83, 76, 48] } },
    { id: 'last-local', title: 'Last Local to Virar', author: 'Imran Shaikh', genre: 'Fiction', pages: 304, year: 2026,
      blurb: 'Nine strangers share the last train home every night, and one evening one of them does not board.',
      prices: { hardcover: 699, paperback: 399, ebook: 209 }, stock: { hardcover: [28, 29, 25, 15], paperback: [116, 88, 72, 51] } },
    { id: 'tiffin', title: 'Tiffin', author: 'Imran Shaikh', genre: 'Non-fiction', pages: 208, year: 2024,
      blurb: 'A year with the people who carry two hundred thousand lunches across Mumbai and rarely lose one.',
      prices: { paperback: 350, ebook: 175 }, stock: { paperback: [123, 93, 68, 54] } },
  ];

  /* Sample profiles, to be replaced with each author's own words and photograph. */
  const AUTHORS = [
    { id: 'meera-raghavan', name: 'Meera Raghavan', from: 'Bhuj, Gujarat', writes: 'Fiction and poetry',
      quote: 'I write about work that is counted by someone else.',
      bio: ['Meera Raghavan grew up near the salt flats of Kutch and spent eight years keeping accounts for a cooperative before writing about them.', 'Her fiction and poems return to the same question: who does the counting, and who is only counted.'] },
    { id: 'arjun-sen', name: 'Arjun Sen', from: 'Guwahati, Assam', writes: 'Travel and reportage',
      quote: 'A river does not agree to stay on the map.',
      bio: ['Arjun Sen reported from district courts and river islands for a regional daily for twelve years.', 'His books follow people whose daily work rarely makes the news: ferrymen, clerks and mask makers.'] },
    { id: 'farah-qureshi', name: 'Farah Qureshi', from: 'Hyderabad, Telangana', writes: 'Fiction and memoir',
      quote: 'Smell is the memory that does not ask permission.',
      bio: ['Farah Qureshi trained as a chemist and worked with perfume makers in Kannauj before turning to fiction.', 'She writes about families, recipes and the trades that survive in the back rooms of old cities.'] },
    { id: 'devan-pillai', name: 'Devan Pillai', from: 'Kollam, Kerala', writes: 'Fiction and children’s books',
      quote: 'Children notice the small gods first.',
      bio: ['Devan Pillai taught at a coastal primary school and drew its lost slippers and last biscuits in the margins of attendance books.', 'He writes for adults and children, usually about the sea.'] },
    { id: 'nisha-menon', name: 'Nisha Menon', from: 'Kochi, Kerala', writes: 'Food and memoir',
      quote: 'Every recipe is a letter somebody forgot to sign.',
      bio: ['Nisha Menon cooked in hotel kitchens for ten years before she started writing down what her family never did.', 'Her books follow ingredients and the people who grow, trade and cook them.'] },
    { id: 'kabir-anand', name: 'Kabir Anand', from: 'Jaipur, Rajasthan', writes: 'History and poetry',
      quote: 'Old water remembers who it was kept from.',
      bio: ['Kabir Anand is a conservation architect who has spent his weekends measuring stepwells.', 'He writes history from the buildings outward, and poetry when the facts run out.'] },
    { id: 'ritu-bora', name: 'Ritu Bora', from: 'Shillong, Meghalaya', writes: 'Fiction and picture books',
      quote: 'A child will believe in a jar full of weather.',
      bio: ['Ritu Bora ran a small lending library in Shillong and read aloud there every Saturday.', 'She writes picture books for those listeners and novels for their parents.'] },
    { id: 'imran-shaikh', name: 'Imran Shaikh', from: 'Mumbai, Maharashtra', writes: 'Fiction and reportage',
      quote: 'A city is the people you see daily and never meet.',
      bio: ['Imran Shaikh commuted ninety minutes each way for fourteen years and took notes.', 'His novels and reportage are about the working city and the hours it keeps.'] },
  ];

  const authorByName = (name) => AUTHORS.find((a) => a.name === name);
  const authorById = (id) => AUTHORS.find((a) => a.id === id);
  const booksBy = (author) => BOOKS.filter((b) => b.author === author.name);

  const bookById = (id) => BOOKS.find((b) => b.id === id);
  const warehouseById = (id) => WAREHOUSES.find((w) => w.id === id);
  const isPincode = (value) => /^[1-9]\d{5}$/.test(value);
  const homeWarehouse = (pincode) => WAREHOUSES.find((w) => w.zones.includes(pincode[0])) || WAREHOUSES[0];

  const totalStock = (book, format) => (book.stock[format] || []).reduce((sum, n) => sum + n, 0);

  /* Pick the warehouse that serves a pincode: the zone's own if it holds enough, else the next with stock. */
  function route(book, format, pincode, qty = 1) {
    if (!isPincode(pincode)) throw new RangeError(`Invalid pincode: "${pincode}"`);
    if (!book.prices[format]) throw new RangeError(`${book.title} has no ${format} edition`);
    if (format === 'ebook') return { digital: true, warehouse: null, days: 0 };
    const stock = book.stock[format];
    const home = homeWarehouse(pincode);
    const ordered = [home, ...WAREHOUSES.filter((w) => w !== home)];
    const warehouse = ordered.find((w) => stock[WAREHOUSES.indexOf(w)] >= qty);
    if (!warehouse) return { digital: false, warehouse: null, days: null };
    return { digital: false, warehouse, days: warehouse === home ? 3 : 6 };
  }

  const subtotal = (lines) => lines.reduce((sum, l) => sum + bookById(l.bookId).prices[l.format] * l.qty, 0);

  /* Shipping is charged only when something physical is in the order and it is under the free threshold. */
  function shippingFor(lines) {
    const physical = lines.some((l) => l.format !== 'ebook');
    return physical && subtotal(lines) < FREE_SHIPPING_FROM ? SHIPPING_FEE : 0;
  }

  const discountFor = (lines, code) => (code === OFFER.code ? Math.round(subtotal(lines) * OFFER.rate) : 0);

  const api = {
    AUTHORS, authorByName, authorById, booksBy, OFFER, discountFor, TODAY, FREE_SHIPPING_FROM, SHIPPING_FEE, FORMATS, WAREHOUSES, BOOKS,
    bookById, warehouseById, isPincode, homeWarehouse, totalStock, route, subtotal, shippingFor,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFData = api;
})(typeof window !== 'undefined' ? window : globalThis);
