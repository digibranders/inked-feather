/* Sample catalogue, warehouses and delivery routing. Titles, prices and stock are illustrative. */
(function (root) {
  'use strict';

  /* The real date, at midnight, so delivery estimates and the admin figures are counted from today. */
  const now = new Date();
  const TODAY = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const FREE_SHIPPING_FROM = 499;
  const SHIPPING_FEE = 49;
  /* The most that can be paid in cash at the door. 0 means no limit. */
  const COD_LIMIT = 2000;
  /* The offer the website advertises. The admin can swap it for another code, so the wording follows it. */
  const OFFER = { code: 'FIRSTPAGE10', rate: 0.10, kind: 'percent', headline: '10% off', scope: 'your first order', firstOrder: true };
  const DEFAULT_OFFER = { ...OFFER };

  const FORMATS = {
    hardcover: { label: 'Hardcover', note: 'Cloth-bound, sewn pages', trim: [6, 9] },
    paperback: { label: 'Paperback', note: 'Soft cover with flaps', trim: [5.5, 8.5] },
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
    { id: 'that-opd-patient', title: 'That OPD Patient', author: 'Syeda Farhana Firdous Razvi', genre: 'Fiction', pages: 288, year: 2026, seed: 45, latest: true,
      blurb: 'A doctor in a hospital outpatient clinic, a patient she cannot forget, and a note that says: Stop treating him.',
      prices: { hardcover: 599, paperback: 349, ebook: 149 }, stock: { hardcover: [40, 36, 22, 14], paperback: [160, 140, 120, 80] } },
    { id: 'last-breaths', title: 'The Last Breaths That We Shared', author: 'Syeda Farhana Firdous Razvi', genre: 'Fiction', pages: 264, year: 2026, seed: 46, latest: true,
      isbn: '9789347975745', publisher: 'Caitanya Publishing House', mrp: 495,
      blurb: 'What if love finds us when time has already begun to leave? A story of borrowed identities and fragile bodies, of truth that arrives too late and grief that sits beside devotion, where life begins just as endings feel most final.',
      prices: { paperback: 395 }, stock: { paperback: [150, 130, 110, 70] } },
    { id: 'please-god', title: 'Please God, One Chance!', author: 'Syeda Farhana Firdous Razvi', genre: 'Fiction', pages: 302, year: 2026, seed: 47, latest: true,
      blurb: 'A novel of a woman on her knees on an empty bridge, asking for one more chance to put things right.',
      prices: { hardcover: 619, paperback: 369, ebook: 149 }, stock: { hardcover: [34, 28, 18, 10], paperback: [140, 120, 100, 64] } },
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
    { id: 'seven-windows', title: 'A House of Seven Windows', author: 'Meera Raghavan', genre: 'Fiction', pages: 344, year: 2026, seed: 45,
      blurb: 'Seven windows, seven tenants, and one monsoon that forces a Calcutta family to finally open every door.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [87, 0, 107, 72], paperback: [90, 179, 83, 161] } },
    { id: 'weight-of-rain', title: 'The Weight of Rain', author: 'Meera Raghavan', genre: 'Poetry', pages: 88, year: 2025, seed: 44,
      blurb: 'Poems for the weeks when the sky sits on the roof and every letter takes a month to dry.',
      prices: { paperback: 299, ebook: 149 }, stock: { paperback: [61, 66, 87, 38] } },
    { id: 'threads-of-kutch', title: 'Threads of Kutch', author: 'Meera Raghavan', genre: 'Non-fiction', pages: 216, year: 2025, seed: 7,
      blurb: 'A year with the embroiderers of Kutch, and the patterns that carry whole family histories.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [101, 13, 84, 63], paperback: [178, 70, 76, 36] } },
    { id: 'what-sea-returned', title: 'What the Sea Returned', author: 'Meera Raghavan', genre: 'Fiction', pages: 298, year: 2024, seed: 37,
      blurb: 'A fishing village on the Konkan coast wakes to find the tide has returned things it never took.',
      prices: { paperback: 399, ebook: 199 }, stock: { paperback: [28, 58, 75, 146] } },
    { id: 'last-tea-garden', title: 'The Last Tea Garden', author: 'Arjun Sen', genre: 'Travel', pages: 264, year: 2026, seed: 8,
      blurb: 'Four seasons on a Darjeeling estate that its owners are trying, and failing, to sell.',
      prices: { hardcover: 749, paperback: 425, ebook: 229 }, stock: { hardcover: [55, 45, 14, 26], paperback: [0, 0, 0, 86] } },
    { id: 'grand-trunk', title: 'Walking the Grand Trunk Road', author: 'Arjun Sen', genre: 'Travel', pages: 372, year: 2025, seed: 17,
      blurb: 'Fifteen hundred miles on foot along the oldest road in South Asia, one dhaba at a time.',
      prices: { hardcover: 799, paperback: 449, ebook: 249 }, stock: { hardcover: [52, 119, 0, 82], paperback: [95, 0, 16, 183] } },
    { id: 'night-train', title: 'Notes from a Night Train', author: 'Arjun Sen', genre: 'Travel', pages: 208, year: 2024, seed: 92,
      blurb: 'Overnight journeys across India, and the strangers who make the dark carriages feel like a village.',
      prices: { paperback: 349, ebook: 179 }, stock: { paperback: [104, 20, 26, 173] } },
    { id: 'clerks-daughter', title: 'The Clerk\'s Daughter', author: 'Arjun Sen', genre: 'Fiction', pages: 286, year: 2026, seed: 49,
      blurb: 'A district-court clerk\'s daughter decides to read every file her father was told to forget.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [160, 95, 23, 71], paperback: [0, 174, 152, 145] } },
    { id: 'biryani-years', title: 'The Biryani Years', author: 'Farah Qureshi', genre: 'Memoir', pages: 232, year: 2026, seed: 69,
      blurb: 'A Hyderabad kitchen, three generations of cooks, and the argument about the right way to seal the pot.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [75, 109, 66, 62], paperback: [124, 80, 65, 44] } },
    { id: 'paper-kites', title: 'Paper Kites over Lucknow', author: 'Farah Qureshi', genre: 'Fiction', pages: 318, year: 2025, seed: 46,
      blurb: 'Two rival kite-makers, one festival, and a rooftop that belongs to neither of them.',
      prices: { paperback: 425, ebook: 219 }, stock: { paperback: [69, 75, 77, 0] } },
    { id: 'ghazal-dying-city', title: 'Ghazal for a Dying City', author: 'Farah Qureshi', genre: 'Poetry', pages: 104, year: 2024, seed: 55,
      blurb: 'Couplets for a lane in old Delhi that is being slowly renamed out of existence.',
      prices: { paperback: 299, ebook: 149 }, stock: { paperback: [117, 58, 0, 181] } },
    { id: 'backwater-hours', title: 'Backwater Hours', author: 'Devan Pillai', genre: 'Fiction', pages: 276, year: 2025, seed: 97,
      blurb: 'Six houseboat guests, one cook, and a week the backwaters refuse to end.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [0, 92, 68, 56], paperback: [13, 22, 16, 0] } },
    { id: 'cinema-kozhikode', title: 'The Cinema at Kozhikode', author: 'Devan Pillai', genre: 'Fiction', pages: 330, year: 2024, seed: 23,
      blurb: 'The last single-screen cinema in a coastal town runs one more reel before the bulldozers arrive.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [85, 85, 47, 72], paperback: [0, 80, 0, 90] } },
    { id: 'counting-fireflies', title: 'Counting Fireflies', author: 'Devan Pillai', genre: 'Children', pages: 40, year: 2025, seed: 95,
      blurb: 'A counting book for the first dark evenings of the year, from one firefly to ten.',
      prices: { paperback: 299, ebook: 149 }, stock: { paperback: [166, 163, 0, 81] } },
    { id: 'coconut-almanac', title: 'The Coconut Almanac', author: 'Nisha Menon', genre: 'Non-fiction', pages: 224, year: 2026, seed: 50,
      blurb: 'A coastal year told through the tree that feeds, shelters and furnishes it.',
      prices: { hardcover: 599, paperback: 349, ebook: 179 }, stock: { hardcover: [75, 155, 30, 184], paperback: [60, 31, 48, 14] } },
    { id: 'mango-letters', title: 'Mango Letters', author: 'Nisha Menon', genre: 'Memoir', pages: 196, year: 2025, seed: 8,
      blurb: 'Letters between two sisters, written across twenty summers and one very contested mango tree.',
      prices: { paperback: 375, ebook: 189 }, stock: { paperback: [93, 0, 83, 69] } },
    { id: 'seven-spices', title: 'Seven Spices', author: 'Nisha Menon', genre: 'Non-fiction', pages: 248, year: 2024, seed: 31,
      blurb: 'Seven spices, seven trade routes, and the kitchens that still depend on them.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [26, 44, 0, 35], paperback: [187, 0, 31, 0] } },
    { id: 'table-chettinad', title: 'A Table in Chettinad', author: 'Nisha Menon', genre: 'Memoir', pages: 212, year: 2026, seed: 58,
      blurb: 'Lunch in a mansion with ninety rooms and one very long table.',
      prices: { hardcover: 649, paperback: 375, ebook: 189 }, stock: { hardcover: [57, 115, 0, 161], paperback: [0, 102, 0, 0] } },
    { id: 'boy-painted-boats', title: 'The Boy Who Painted Boats', author: 'Devan Pillai', genre: 'Children', pages: 48, year: 2026, seed: 78,
      blurb: 'A boy in Alappuzha paints a face on every boat in the harbour, and the boats begin to answer.',
      prices: { paperback: 325, ebook: 159 }, stock: { paperback: [145, 47, 147, 46] } },
    { id: 'ghats-of-banaras', title: 'The Ghats of Banaras', author: 'Kabir Anand', genre: 'History', pages: 356, year: 2026, seed: 35,
      blurb: 'Eighty-eight ghats, a thousand years, and the people who keep the river\'s steps alive.',
      prices: { hardcover: 799, paperback: 449, ebook: 229 }, stock: { hardcover: [136, 80, 0, 117], paperback: [117, 64, 67, 29] } },
    { id: 'forgotten-kingdoms', title: 'Maps of Forgotten Kingdoms', author: 'Kabir Anand', genre: 'History', pages: 412, year: 2025, seed: 77,
      blurb: 'A cartographer\'s guide to the kingdoms that vanished from every map but the oldest.',
      prices: { hardcover: 849, paperback: 475, ebook: 249 }, stock: { hardcover: [133, 85, 14, 136], paperback: [132, 187, 56, 0] } },
    { id: 'desert-hours', title: 'Desert Hours', author: 'Kabir Anand', genre: 'Poetry', pages: 92, year: 2024, seed: 37,
      blurb: 'Poems for the long afternoon of the Thar, when even the shadows stop moving.',
      prices: { paperback: 299, ebook: 149 }, stock: { paperback: [107, 58, 88, 173] } },
    { id: 'fort-and-river', title: 'The Fort and the River', author: 'Kabir Anand', genre: 'History', pages: 388, year: 2024, seed: 43,
      blurb: 'How one riverside fort outlived six dynasties by learning when to bow.',
      prices: { hardcover: 799, paperback: 449, ebook: 229 }, stock: { hardcover: [42, 172, 73, 158], paperback: [186, 20, 0, 76] } },
    { id: 'monsoon-fox', title: 'The Monsoon Fox', author: 'Ritu Bora', genre: 'Children', pages: 44, year: 2026, seed: 85,
      blurb: 'A small red fox learns to love the rain, one puddle at a time.',
      prices: { paperback: 325, ebook: 159 }, stock: { paperback: [102, 0, 180, 67] } },
    { id: 'tea-leaves-thunder', title: 'Tea Leaves and Thunder', author: 'Ritu Bora', genre: 'Fiction', pages: 302, year: 2025, seed: 76,
      blurb: 'A storm-bound Assam tea estate, a stolen ledger and three women who each know a different half.',
      prices: { hardcover: 699, paperback: 399, ebook: 199 }, stock: { hardcover: [155, 95, 159, 92], paperback: [0, 86, 16, 46] } },
    { id: 'hornbill-sleeps', title: 'Where the Hornbill Sleeps', author: 'Ritu Bora', genre: 'Children', pages: 52, year: 2024, seed: 92,
      blurb: 'A child follows a great hornbill through a Nagaland forest to find where it spends the night.',
      prices: { paperback: 325, ebook: 159 }, stock: { paperback: [53, 169, 46, 57] } },
    { id: 'chai-before-dawn', title: 'Chai Before Dawn', author: 'Imran Shaikh', genre: 'Non-fiction', pages: 204, year: 2026, seed: 70,
      blurb: 'The tea-stall owners who open before the city does, and the first customers who keep them going.',
      prices: { hardcover: 599, paperback: 349, ebook: 179 }, stock: { hardcover: [0, 23, 33, 174], paperback: [110, 84, 153, 0] } },
    { id: 'platform-poet', title: 'The Platform Poet', author: 'Imran Shaikh', genre: 'Fiction', pages: 268, year: 2025, seed: 27,
      blurb: 'A railway-platform busker writes one line a day on a station wall, and the city starts to answer.',
      prices: { paperback: 399, ebook: 199 }, stock: { paperback: [19, 164, 95, 142] } },
  ];

  /* Newest first: by year, then books the publisher added, the latest save first. */
  const isAdded = (b) => Boolean(b.added) || b.seed === 0;
  const newestFirst = (a, b) => b.year - a.year || Number(Boolean(b.latest)) - Number(Boolean(a.latest)) || Number(isAdded(b)) - Number(isAdded(a)) || String(b.addedAt || '').localeCompare(String(a.addedAt || ''));

  /* A book's rating from how many gave 1, 2, 3, 4 and 5 stars. */
  function ratingFrom(counts) {
    const ratingCount = counts.reduce((sum, n) => sum + n, 0);
    const average = ratingCount ? Number((counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / ratingCount).toFixed(1)) : 0;
    return { average, ratingCount, reviewCount: ratingCount, distribution: [5, 4, 3, 2, 1].map((rating) => ({ rating, count: counts[rating - 1] })), isDemo: false, reviews: [] };
  }

  /* A publisher may sell an edition on another website. Printed copies and the e-book are chosen separately. */
  const SHOPS = { amazon: { name: 'Amazon', address: /(^|\.)(amazon\.[a-z.]+|amzn\.(in|to))$/ }, flipkart: { name: 'Flipkart', address: /(^|\.)flipkart\.com$/ } };
  /* What the publisher may choose: a shop with its own colours, or 'other' for ours. Left unset, the address decides. */
  const SHOP_CHOICES = [...Object.keys(SHOPS), 'other'];
  const saleGroup = (format) => (format === 'ebook' ? 'ebook' : 'print');

  /* A full web address with no sign-in details in it, or ''. Anything else is never turned into a link. */
  function webAddress(text) {
    try {
      const url = new URL(String(text || '').trim());
      return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  /* Where this format is bought when it is not bought here, or null. */
  function outsideSale(book, format) {
    const saved = book && book.sales && book.sales[saleGroup(format)];
    const url = saved ? webAddress(saved.url) : '';
    if (!url) return null;
    const host = new URL(url).hostname.replace(/^www\./, '');
    const found = Object.keys(SHOPS).find((key) => SHOPS[key].address.test(host)) || '';
    const chosen = SHOP_CHOICES.includes(saved.shop) ? saved.shop : '';
    /* '' means a shop with no colours of its own here, so the button wears ours. */
    const shop = chosen === 'other' ? '' : chosen || found;
    const known = SHOPS[shop] || SHOPS[found];
    return { url, label: String(saved.label || '').trim().slice(0, 30) || (known ? known.name : host), shop };
  }

  /* The saved links, keeping only real web addresses. Undefined when there are none. */
  function cleanSales(raw) {
    const kept = {};
    for (const group of ['print', 'ebook']) {
      const url = raw && raw[group] ? webAddress(raw[group].url) : '';
      if (!url) continue;
      kept[group] = { url, label: String(raw[group].label || '').trim().slice(0, 30), ...(SHOP_CHOICES.includes(raw[group].shop) ? { shop: raw[group].shop } : {}) };
    }
    return Object.keys(kept).length ? kept : undefined;
  }

  function reviewData(book) {
    /* Real readers have rated it, so there are no samples. */
    if (book.ratings) return ratingFrom(book.ratings);
    /* A book the publisher added has no readers yet. Books saved before the flag existed all have seed 0. */
    if (book.added || book.seed === 0) {
      return ratingFrom([0, 0, 0, 0, 0]);
    }
    const seed = Number.isInteger(book.seed) ? book.seed : [...book.id].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    const ratingCount = 18 + ((seed * 17) % 183);
    const fiveStarShare = 60 + (seed % 8);
    const distribution = [
      { rating: 5, share: fiveStarShare },
      { rating: 4, share: 21 - (seed % 8) },
      { rating: 3, share: 11 },
      { rating: 2, share: 5 },
      { rating: 1, share: 3 },
    ].map(({ rating, share }) => ({ rating, count: Math.floor(ratingCount * share / 100) }));
    distribution[0].count += ratingCount - distribution.reduce((sum, item) => sum + item.count, 0);
    const average = Number((distribution.reduce((sum, item) => sum + item.rating * item.count, 0) / ratingCount).toFixed(1));
    const reviews = [{
      rating: 5,
      title: 'A thoughtful read',
      text: `Sample review copy for ${book.title}. Replace with verified reader feedback before launch.`,
      reviewer: 'Demo reader',
      date: '2026-12-12',
      dateLabel: 'Dec 12, 2026',
      helpful: 8,
    }, {
      rating: 4,
      title: 'Worth returning to',
      text: `Demo-only placeholder review for ${book.title}.`,
      reviewer: 'Demo reader',
      date: '2026-12-05',
      dateLabel: 'Dec 5, 2026',
      helpful: 3,
    }];
    return {
      average,
      ratingCount,
      reviewCount: reviews.length,
      distribution,
      isDemo: true,
      reviews,
    };
  }

  /* Sample profiles, to be replaced with each author's own words and photograph. */
  const AUTHORS = [
    { id: 'syeda-farhana-razvi', name: 'Syeda Farhana Firdous Razvi', from: 'India', writes: 'Fiction',
      quote: 'Stop treating him.',
      bio: ['Syeda Farhana Firdous Razvi writes novels about illness, love and the choices people make under pressure.', 'Her books include That OPD Patient, The Last Breaths That We Shared and Please God, One Chance!', 'This profile is a placeholder, to be replaced with the author’s own words and photograph.'] },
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

  /* ---- search that forgives spelling ---- */
  const plain = (text) => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  /* Letters added, dropped, changed or swapped to turn one word into the other. */
  function slips(a, b) {
    const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
    for (let i = 1; i <= a.length; i += 1) {
      rows[i] = [i];
      for (let j = 1; j <= b.length; j += 1) {
        const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), swap ? rows[i - 2][j - 2] + 1 : Infinity);
      }
    }
    return rows[a.length][b.length];
  }
  /* Short words are not guessed at. The start of a longer word counts, because people search while typing. */
  const near = (typed, word) => {
    if (word.includes(typed)) return true;
    if (typed.length < 4) return false;
    const allowed = typed.length >= 8 ? 2 : 1;
    return [word, word.slice(0, typed.length), word.slice(0, typed.length + 1)].some((part) => slips(typed, part) <= allowed);
  };
  /* Exact matches when there are any; only otherwise the near ones. Every typed word must be found. */
  function search(list, query, textOf) {
    const q = plain(query);
    if (!q) return [...list];
    const exact = list.filter((item) => plain(textOf(item)).includes(q));
    if (exact.length) return exact;
    const words = q.split(' ');
    return list.filter((item) => { const text = plain(textOf(item)).split(' '); return words.every((typed) => text.some((word) => near(typed, word))); });
  }

  /* Two carts become one: every book from both, at the larger quantity. */
  function mergeCarts(here, saved) {
    const same = (a, b) => a.bookId === b.bookId && a.format === b.format;
    return [...here.map((l) => ({ ...l, qty: Math.max(l.qty, saved.find((s) => same(s, l))?.qty || 0) })), ...saved.filter((s) => !here.some((l) => same(s, l)))];
  }

  /* ---- what to show next ---- */
  const MOST_REMEMBERED = 10;
  const remember = (seen, id) => [id, ...seen.filter((other) => other !== id)].slice(0, MOST_REMEMBERED);
  /* Same writer first, then same subject, then subjects the reader has been looking at; newer books break ties. */
  function recommend(of, seen = [], count = 4) {
    const liked = new Set(seen.map((id) => bookById(id)?.genre));
    const score = (b) => (b.author === of.author ? 8 : 0) + (b.genre === of.genre ? 4 : 0) + (liked.has(b.genre) ? 2 : 0) - (seen.includes(b.id) ? 16 : 0);
    return BOOKS.filter((b) => b.id !== of.id && b.status !== 'draft').sort((a, b) => score(b) - score(a) || b.year - a.year).slice(0, count);
  }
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
  function shippingFor(lines, code = '') {
    const physical = lines.some((l) => l.format !== 'ebook');
    const free = Boolean(code) && !offerProblem(lines, code) && (offerFor(code) || {}).kind === 'delivery';
    return physical && !free && subtotal(lines) < api.FREE_SHIPPING_FROM ? api.SHIPPING_FEE : 0;
  }

  /* Codes customers can use. The admin adds to this list, so it is a list and not a single code. */
  const OFFERS = [{ code: OFFER.code, kind: 'percent', rate: OFFER.rate, active: true }];
  const offerFor = (code) => OFFERS.find((o) => o.active && o.code === String(code || '').trim().toUpperCase());
  const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
  /* The part of the basket a code applies to: all of it, or one subject. */
  const eligibleValue = (lines, offer) => lines
    .filter((l) => !offer.subject || (bookById(l.bookId) || {}).genre === offer.subject)
    .reduce((sum, l) => sum + bookById(l.bookId).prices[l.format] * l.qty, 0);

  /* Why a code does not apply to this basket, in words a customer can act on. Empty when it does. */
  function offerProblem(lines, code) {
    const offer = offerFor(code);
    if (!offer) return 'That discount code is not valid.';
    if (offer.minOrder && subtotal(lines) < offer.minOrder) return `Add ${rupees(offer.minOrder - subtotal(lines))} more to use ${offer.code}.`;
    if (offer.subject && !eligibleValue(lines, offer)) return `${offer.code} is for ${offer.subject} books only.`;
    if (offer.kind === 'delivery' && !lines.some((l) => l.format !== 'ebook')) return `${offer.code} is for delivery, and this order has nothing to deliver.`;
    return '';
  }

  function discountFor(lines, code) {
    const offer = offerFor(code);
    if (!offer || offerProblem(lines, code)) return 0;
    const base = eligibleValue(lines, offer);
    if (offer.kind === 'amount') return Math.min(offer.amount, base);
    if (offer.kind === 'delivery') return 0;
    return Math.round(base * offer.rate);
  }

  /* What the website says about the offer it is advertising. */
  /* A first-order offer is spent once the customer has any order that was not cancelled, which is the server's rule too. */
  const offerUsedUp = (offer, orders) => Boolean(offer && offer.firstOrder) && (orders || []).some((o) => o.status !== 'cancelled');
  const offerHeadline = () => OFFER.headline || `${Math.round(OFFER.rate * 100)}% off`;
  const offerLine = () => `${offerHeadline()} ${OFFER.scope}`;

  const api = {
    AUTHORS, authorByName, authorById, booksBy, OFFER, DEFAULT_OFFER, offerHeadline, offerLine, offerUsedUp, OFFERS, offerFor, offerProblem, discountFor, TODAY, FREE_SHIPPING_FROM, SHIPPING_FEE, COD_LIMIT, FORMATS, WAREHOUSES, BOOKS,
    newestFirst, isAdded, webAddress, outsideSale, cleanSales, bookById, search, remember, recommend, mergeCarts, warehouseById, isPincode, homeWarehouse, totalStock, route, subtotal, shippingFor, reviewData,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFData = api;
})(typeof window !== 'undefined' ? window : globalThis);
