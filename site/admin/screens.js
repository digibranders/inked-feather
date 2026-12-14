/* The publishing screens: customers, reports, royalties, print runs, trade, submissions, store pages and settings.
   admin.js calls this once, handing over its helpers and the tables it routes with. */
(function (root) {
  'use strict';

  const INFO_PAGES = [
    ['about', 'About us'], ['publishing', 'Getting published'], ['faqs', 'Questions and answers'], ['contact', 'Contact us'],
    ['shipping', 'Shipping and delivery'], ['returns', 'Returns and cancellations'], ['trade', 'Sales and distribution'],
    ['how-to-order', 'How to order'], ['catalogue', 'Trade catalogue'], ['terms', 'Terms of service'], ['privacy', 'Privacy policy'], ['cookies', 'Cookie policy'],
  ];

  root.IFScreens = function install(app) {
    const { D, B, P, store, ui, esc, money, day, icon, head, tabs, select, searchField, thumb, textField, showDrawer, showDoc, allowed, toast, render } = app;
    const biz = B.createBusiness(D, store.orders);
    store.business = biz;
    Object.assign(ui, {
      customers: { q: '' }, reports: { tab: 'book', range: '30' }, printruns: { tab: 'ordered' },
      trade: { tab: 'open' }, submissions: { tab: 'new' },
    });

    const table = (headings, rows, empty = 'Nothing here yet.') => `<div class="table-wrap">${rows.length
      ? `<table><thead><tr>${headings.map(([text, cls = '']) => `<th class="${cls}">${text}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
      : `<p class="empty">${empty}</p>`}</div>`;
    const tag = (tone, text) => `<span class="status"><span class="dot ${tone}"></span>${text}</span>`;
    const opener = (target, text, sub = '') => `<button type="button" class="row-btn" data-action="open" data-target="${target}">${text}</button>${sub ? `<span class="cell-sub">${sub}</span>` : ''}`;
    const add = (kind, label) => `<button type="button" class="btn btn-primary" data-action="open" data-target="${kind}:">${icon('plus')}${label}</button>`;
    const book = (id) => D.bookById(id);
    const bookCell = (id, sub = '') => `<span class="thumb-cell">${thumb(id)}<span><span class="cell-main">${esc(book(id).title)}</span><span class="cell-sub">${sub}</span></span></span>`;
    const formEnd = (label) => `<p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">${label}</button></div>`;
    const bookChoice = (name, label) => `<label>${label}<select class="select" name="${name}">${D.BOOKS.map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join('')}</select></label>`;
    const formatChoice = (name, formats) => `<label>Edition<select class="select" name="${name}">${formats.map((f) => `<option value="${f}">${D.FORMATS[f].label}</option>`).join('')}</select></label>`;
    const value = (form, name) => form.elements[name].value.trim();
    const count = (form, name) => Number(value(form, name).replace(/[,₹\s]/g, '') || 0);

    /* ---- customers ---- */
    const people = () => B.customers(store.orders);
    function customerList() {
      const q = ui.customers.q.trim().toLowerCase();
      const list = people().filter((c) => !q || `${c.name} ${c.city} ${c.pincode}`.toLowerCase().includes(q));
      return table([['Customer'], ['City', 'hide-sm'], ['Orders', 'r'], ['Spent', 'r'], ['Returns', 'r hide-sm'], ['Last order', 'r hide-md']],
        list.map((c) => `<tr data-open="customer:${esc(c.key)}"><td>${opener(`customer:${esc(c.key)}`, esc(c.name))}</td><td class="hide-sm">${esc(c.city)}</td><td class="r num">${c.orders}</td><td class="r num">${money(c.spent)}</td><td class="r num hide-sm">${c.returns || '–'}</td><td class="r num hide-md">${day(c.last)}</td></tr>`), 'No customer matches that.');
    }
    const customers = () => `${head('Customers', `${people().length} people have ordered in the last 30 days`)}
      <div class="tools">${searchField('customers', ui.customers.q, 'Search name, city or pincode')}</div><div id="list">${customerList()}</div>`;
    app.drawers.customer = (key) => {
      const c = people().find((x) => x.key === key);
      if (!c) return;
      const own = store.orders.filter((o) => `${o.customer}|${o.pincode}` === key);
      showDrawer(esc(c.name), `<div class="section"><dl class="kv"><dt>Address</dt><dd>${esc(own[0].street)}, ${esc(c.city)} ${c.pincode}</dd><dt>Spent</dt><dd class="num">${money(c.spent)} over ${c.orders} orders</dd></dl></div>
        <form class="section form" data-form="note" data-key="${esc(key)}" novalidate><label>Note for staff<textarea name="note" rows="3" maxlength="500">${esc(biz.notes[key] || '')}</textarea></label>${formEnd('Save note')}</form>
        <div class="section"><h3>Orders</h3>${own.slice(0, 12).map((o) => `<div class="line-item"><span><span class="cell-main num">${o.id}</span><span class="cell-sub">${day(o.placed)} · ${o.status.replace(/_/g, ' ')}</span></span><span class="num">${money(o.total)}</span></div>`).join('')}</div>`);
    };
    app.forms.note = (form) => { biz.notes[form.dataset.key] = value(form, 'note'); return 'Note saved'; };

    /* ---- reports ---- */
    const GROUPS = [['book', 'By book'], ['author', 'By author'], ['warehouse', 'By warehouse'], ['format', 'By format']];
    const reportRows = () => {
      const days = Number(ui.reports.range);
      const since = new Date(D.TODAY.getFullYear(), D.TODAY.getMonth(), D.TODAY.getDate() - (days - 1));
      return B.salesReport(D.BOOKS, store.orders, { since, by: ui.reports.tab }).map((r) => {
        if (ui.reports.tab === 'warehouse') return { ...r, name: r.name === 'download' ? 'E-book downloads' : D.warehouseById(r.name).city };
        return ui.reports.tab === 'format' ? { ...r, name: D.FORMATS[r.name].label } : r;
      });
    };
    function reportList() {
      const rows = reportRows();
      const top = Math.max(...rows.map((r) => r.revenue), 1);
      return table([[GROUPS.find(([k]) => k === ui.reports.tab)[1].slice(3).replace(/^./, (c) => c.toUpperCase())], ['Share', 'hide-sm'], ['Copies', 'r'], ['Sales', 'r']],
        rows.map((r) => `<tr><td class="cell-main">${esc(r.name)}</td><td class="hide-sm"><span class="meter"><span style="width:${Math.max(2, Math.round((r.revenue / top) * 100))}%"></span></span></td><td class="r num">${r.copies}</td><td class="r num">${money(r.revenue)}</td></tr>`), 'No sales in these dates.');
    }
    const reports = () => {
      const rows = reportRows();
      return `${head('Sales reports', `${money(rows.reduce((n, r) => n + r.revenue, 0))} from ${rows.reduce((n, r) => n + r.copies, 0)} copies, before delivery fees`, '<button type="button" class="btn" data-action="export-report">Export CSV</button>')}
        ${tabs('reports', ui.reports.tab, GROUPS)}
        <div class="tools">${select('reports.range', ui.reports.range, 'Dates', [['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days']])}</div><div id="list">${reportList()}</div>`;
    };
    app.actions['export-report'] = () => {
      /* A leading =, +, - or @ would run as a formula in a spreadsheet. */
      const cell = (v) => `"${(/^[=+\-@]/.test(String(v)) ? `'${v}` : String(v)).replace(/"/g, '""')}"`;
      const rows = [['Name', 'Copies', 'Sales'], ...reportRows().map((r) => [r.name, r.copies, r.revenue])];
      const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
      Object.assign(document.createElement('a'), { href: url, download: `inked-feather-sales-${ui.reports.tab}.csv` }).click();
      URL.revokeObjectURL(url);
    };

    /* ---- royalties ---- */
    const contractFor = (name) => {
      let c = biz.contracts.find((x) => x.author === name);
      if (!c) { c = { author: name, rates: { hardcover: 10, paperback: 7.5, ebook: 25 }, advance: 0, payouts: [] }; biz.contracts.push(c); }
      return c;
    };
    const statementFor = (name) => B.statement(contractFor(name), D.BOOKS, store.orders, biz.settings.tds);
    const royalties = () => {
      const rows = D.AUTHORS.map((a) => ({ a, s: statementFor(a.name), c: contractFor(a.name) }));
      return `${head('Royalties', 'Earned on delivered copies in the last 30 days of sample orders. Rates and tax are assumed until the contracts are entered.')}
        <dl class="strip">
          <div class="strip-cell"><dt>Earned</dt><dd class="num">${money(rows.reduce((n, r) => n + r.s.earned, 0))}</dd><small>All authors</small></div>
          <div class="strip-cell"><dt>Set against advances</dt><dd class="num">${money(rows.reduce((n, r) => n + r.s.recouped, 0))}</dd><small>Not paid out</small></div>
          <div class="strip-cell"><dt>To pay</dt><dd class="num">${money(rows.reduce((n, r) => n + r.s.payable, 0))}</dd><small>After tax deducted</small></div>
          <div class="strip-cell"><dt>Advances still unearned</dt><dd class="num">${money(rows.reduce((n, r) => n + r.s.unearned, 0))}</dd><small>Against future sales</small></div>
        </dl>
        <div style="margin-top:16px">${table([['Author'], ['Earned', 'r'], ['Advance', 'r hide-md'], ['Paid', 'r hide-sm'], ['To pay', 'r']],
          rows.map(({ a, s, c }) => `<tr data-open="royalty:${a.id}"><td>${opener(`royalty:${a.id}`, esc(a.name), `${s.rows.reduce((n, r) => n + r.copies, 0)} copies`)}</td><td class="r num">${money(s.earned)}</td><td class="r num hide-md">${c.advance ? money(c.advance) : '–'}</td><td class="r num hide-sm">${s.paid ? money(s.paid) : '–'}</td><td class="r num">${s.payable ? money(s.payable) : '–'}</td></tr>`))}</div>`;
    };
    const statementRows = (s) => s.rows.map((r) => `<tr><td>${esc(r.title)}<span class="cell-sub">${D.FORMATS[r.format].label}</span></td><td class="r num">${r.copies}</td><td class="r num">${r.rate}%</td><td class="r num">${money(r.royalty)}</td></tr>`).join('') || '<tr><td colspan="4">No delivered copies in this period.</td></tr>';
    const statementTotals = (s) => `<div class="totals num"><span>Royalty earned</span><span>${money(s.earned)}</span><span>Set against advance</span><span>−${money(s.recouped)}</span>${s.paid ? `<span>Already paid</span><span>−${money(s.paid)}</span>` : ''}<span>Tax deducted (${biz.settings.tds}%)</span><span>−${money(s.tds)}</span><span class="grand">To pay</span><span class="grand">${money(s.payable)}</span></div>`;
    app.drawers.royalty = (id) => {
      const a = D.authorById(id);
      if (!a) return;
      const s = statementFor(a.name);
      const c = contractFor(a.name);
      const pay = s.payable && allowed('royalties') ? `<form class="section form" data-form="payout" data-id="${a.id}" novalidate><h3>Record a payment</h3>
        <div class="form-row">${textField('Amount paid, ₹', 'amount', s.payable, 'inputmode="numeric"')}${textField('Bank reference (UTR)', 'reference', '', 'maxlength="30"')}</div>${formEnd('Record payment')}</form>` : '';
      showDrawer(esc(a.name), `<div class="section"><table class="flat"><thead><tr><th>Book</th><th class="r">Copies</th><th class="r">Rate</th><th class="r">Royalty</th></tr></thead><tbody>${statementRows(s)}</tbody></table>${statementTotals(s)}</div>${pay}
        ${c.payouts.length ? `<div class="section"><h3>Paid</h3>${c.payouts.map((p) => `<div class="line-item"><span><span class="cell-main num">${esc(p.reference)}</span><span class="cell-sub">${day(p.date)}</span></span><span class="num">${money(p.net)}</span></div>`).join('')}</div>` : ''}
        <form class="section form" data-form="contract" data-id="${a.id}" novalidate><h3>Contract</h3>
          <div class="form-row three">${B.FORMATS.map((f) => textField(`${D.FORMATS[f].label}, %`, f, c.rates[f], 'inputmode="decimal"')).join('')}</div>
          ${textField('Advance paid, ₹', 'advance', c.advance, 'inputmode="numeric"')}${formEnd('Save contract')}</form>`,
      `<button type="button" class="btn" data-action="doc-statement" data-id="${a.id}">Statement</button>`, true);
    };
    app.forms.payout = (form) => {
      const a = D.authorById(form.dataset.id);
      B.pay(contractFor(a.name), { amount: count(form, 'amount'), reference: value(form, 'reference'), date: D.TODAY.toISOString() }, statementFor(a.name));
      return `Payment to ${a.name} recorded`;
    };
    app.forms.contract = (form) => {
      const next = { rates: Object.fromEntries(B.FORMATS.map((f) => [f, Number(value(form, f) || NaN)])), advance: count(form, 'advance') };
      const errors = B.contractErrors(next);
      if (errors.length) throw new RangeError(errors.join('. '));
      Object.assign(contractFor(D.authorById(form.dataset.id).name), next);
      return 'Contract saved';
    };
    app.actions['doc-statement'] = (el) => {
      const a = D.authorById(el.dataset.id);
      const s = statementFor(a.name);
      showDoc('Royalty statement', `<article class="sheet"><header class="sheet-top"><div><h2>Royalty statement</h2><p>To ${day(D.TODAY.toISOString())} ${D.TODAY.getFullYear()}, last 30 days</p></div><div class="sheet-seller"><strong>Inked Feather Publication</strong><br>${esc(biz.settings.address || 'Registered office address to be added')}</div></header>
        <div class="sheet-parties"><div><h3>Author</h3><p class="sheet-big">${esc(a.name)}<br>${esc(a.from)}</p></div></div>
        <table><thead><tr><th>Book</th><th class="r">Copies</th><th class="r">Rate</th><th class="r">Royalty</th></tr></thead><tbody>${statementRows(s)}</tbody></table>${statementTotals(s)}
        <p class="sheet-note">Calculated on delivered copies at the price paid. Returned and cancelled copies are not counted. Rates and tax to be confirmed against the contract.</p></article>`);
    };

    /* ---- print runs ---- */
    const printruns = () => {
      const tab = ui.printruns.tab;
      const list = biz.printRuns.filter((r) => r.status === tab);
      const n = (status) => biz.printRuns.filter((r) => r.status === status).length;
      return `${head('Print runs', 'New stock on order from printers', add('new-run', 'New print run'))}
        ${tabs('printruns', tab, [['ordered', 'On order', n('ordered')], ['received', 'Received', n('received')]])}
        ${table([['Book'], ['Printer', 'hide-md'], ['Due', 'hide-sm'], ['Copies', 'r'], ['Cost', 'r hide-sm'], ['']],
          list.map((r) => `<tr><td>${bookCell(r.bookId, `${r.id} · ${D.FORMATS[r.format].label}`)}</td><td class="hide-md">${esc(r.printer)}</td><td class="hide-sm num">${day(r.due)}</td><td class="r num">${r.qty}</td><td class="r num hide-sm">${money(Math.round(r.qty * r.unitCost))}</td>
            <td class="r">${r.status === 'ordered' ? `<button type="button" class="link" data-action="open" data-target="receive:${r.id}">Receive</button>` : ''}</td></tr>`))}`;
    };
    app.drawers['new-run'] = () => showDrawer('New print run', `<form class="section form" data-form="run" novalidate>${bookChoice('book', 'Book')}
      <div class="form-row">${formatChoice('format', ['paperback', 'hardcover'])}${textField('Copies', 'qty', '500', 'inputmode="numeric"')}</div>
      ${textField('Printer', 'printer', 'Sagar Offset, Delhi')}<div class="form-row">${textField('Cost per copy, ₹', 'cost', '60', 'inputmode="decimal"')}${textField('Due on', 'due', '', 'type="date"')}</div>${formEnd('Place order')}</form>`);
    app.forms.run = (form) => {
      const run = B.newPrintRun({ bookId: value(form, 'book'), format: value(form, 'format'), qty: count(form, 'qty'), printer: value(form, 'printer'), unitCost: Number(value(form, 'cost')), due: value(form, 'due') });
      biz.printRuns.unshift({ id: `P-${100 + biz.printRuns.length}`, ...run });
      ui.printruns.tab = 'ordered';
      return 'Print run added';
    };
    app.drawers.receive = (id) => {
      const run = biz.printRuns.find((r) => r.id === id);
      if (!run || run.status !== 'ordered') return;
      const each = Math.floor(run.qty / D.WAREHOUSES.length);
      showDrawer(`Receive ${run.id}`, `<form class="section form" data-form="receive" data-id="${run.id}" novalidate><p class="cell-main">${esc(book(run.bookId).title)}, ${run.qty} copies</p>
        <div class="form-row">${D.WAREHOUSES.map((w, i) => textField(w.city, `w${i}`, i === 0 ? run.qty - each * (D.WAREHOUSES.length - 1) : each, 'inputmode="numeric"')).join('')}</div>${formEnd('Add to stock')}</form>`);
    };
    app.forms.receive = (form) => {
      B.receivePrintRun(D.BOOKS, biz.printRuns.find((r) => r.id === form.dataset.id), D.WAREHOUSES.map((_, i) => count(form, `w${i}`)));
      return 'Copies added to stock';
    };

    /* ---- trade and bulk orders ---- */
    const TRADE = { enquiry: ['is-amber', 'Enquiry'], quoted: ['is-blue', 'Quoted'], confirmed: ['is-blue', 'Confirmed'], dispatched: ['is-blue', 'Dispatched'], paid: ['is-green', 'Paid'] };
    const NEXT_LABEL = { quoted: 'Mark quote sent', confirmed: 'Mark confirmed', dispatched: 'Mark dispatched', paid: 'Mark paid' };
    const trade = () => {
      const tab = ui.trade.tab;
      const open = biz.trade.filter((t) => t.status !== 'paid');
      const list = tab === 'open' ? open : biz.trade.filter((t) => t.status === 'paid');
      return `${head('Trade orders', 'Bookshops, libraries and bulk buyers', add('new-trade', 'New trade order'))}
        ${tabs('trade', tab, [['open', 'Open', open.length], ['done', 'Paid', biz.trade.length - open.length]])}
        ${table([['Buyer'], ['City', 'hide-sm'], ['Copies', 'r'], ['Discount', 'r hide-md'], ['Value', 'r'], ['State', 'hide-sm']],
          list.map((t) => `<tr data-open="trade:${t.id}"><td>${opener(`trade:${t.id}`, esc(t.shop), t.id)}</td><td class="hide-sm">${esc(t.city)}</td><td class="r num">${t.lines.reduce((n, l) => n + l.qty, 0)}</td><td class="r num hide-md">${t.discount}%</td><td class="r num">${money(B.tradeTotal(t, D.BOOKS))}</td><td class="hide-sm">${tag(...TRADE[t.status])}</td></tr>`))}`;
    };
    app.drawers.trade = (id) => {
      const t = biz.trade.find((x) => x.id === id);
      if (!t) return;
      const next = B.nextTrade(t.status);
      showDrawer(esc(t.shop), `<div class="section">${tag(...TRADE[t.status])}</div><div class="section"><dl class="kv"><dt>Contact</dt><dd>${esc(t.email)}</dd><dt>City</dt><dd>${esc(t.city)}</dd></dl></div>
        <div class="section"><h3>Books</h3>${t.lines.map((l) => `<div class="line-item">${thumb(l.bookId)}<span><span class="cell-main">${esc(book(l.bookId).title)}</span><span class="cell-sub">${D.FORMATS[l.format].label} · ${l.qty} × ${money(book(l.bookId).prices[l.format])}</span></span></div>`).join('')}
          <div class="totals num"><span>Trade discount</span><span>${t.discount}%</span><span class="grand">Value</span><span class="grand">${money(B.tradeTotal(t, D.BOOKS))}</span></div></div>`,
      next ? `<button type="button" class="btn btn-primary" data-action="trade-next" data-id="${t.id}">${NEXT_LABEL[next]}</button>` : '');
    };
    app.actions['trade-next'] = (el) => {
      B.advanceTrade(biz.trade.find((t) => t.id === el.dataset.id));
      render();
      app.drawers.trade(el.dataset.id);
      toast('Trade order updated');
    };
    app.drawers['new-trade'] = () => showDrawer('New trade order', `<form class="section form" data-form="trade" novalidate>${textField('Shop or library', 'shop', '')}
      <div class="form-row">${textField('City', 'city', '')}${textField('Email', 'email', '', 'type="email"')}</div>
      ${[0, 1, 2].map((i) => `<div class="form-row three">${bookChoice(`book${i}`, `Book ${i + 1}`)}${formatChoice(`format${i}`, ['paperback', 'hardcover'])}${textField('Copies', `qty${i}`, '', 'inputmode="numeric"')}</div>`).join('')}
      ${textField('Trade discount, %', 'discount', '35', 'inputmode="numeric"')}${formEnd('Save order')}</form>`, '', true);
    app.forms.trade = (form) => {
      const lines = [0, 1, 2].map((i) => ({ bookId: value(form, `book${i}`), format: value(form, `format${i}`), qty: count(form, `qty${i}`) }));
      const order = B.newTrade({ shop: value(form, 'shop'), city: value(form, 'city'), email: value(form, 'email'), discount: Number(value(form, 'discount')), lines }, D.BOOKS);
      biz.trade.unshift({ id: `T-${199 + biz.trade.length}`, ...order });
      ui.trade.tab = 'open';
      return 'Trade order saved';
    };

    /* ---- manuscript submissions ---- */
    const SCRIPT = { new: ['is-amber', 'New'], reading: ['is-blue', 'Reading'], offer: ['is-green', 'Offer made'], declined: ['', 'Declined'] };
    const submissions = () => {
      const tab = ui.submissions.tab;
      const list = biz.submissions.filter((s) => s.status === tab);
      return `${head('Submissions', 'Manuscripts sent in by writers')}
        ${tabs('submissions', tab, Object.entries(SCRIPT).map(([k, [, label]]) => [k, label, biz.submissions.filter((s) => s.status === k).length]))}
        ${table([['Manuscript'], ['Writer', 'hide-sm'], ['Kind', 'hide-md'], ['Words', 'r hide-sm'], ['Received', 'r']],
          list.map((s) => `<tr data-open="script:${s.id}"><td>${opener(`script:${s.id}`, esc(s.title), s.id)}</td><td class="hide-sm">${esc(s.name)}</td><td class="hide-md">${s.genre}</td><td class="r num hide-sm">${s.words.toLocaleString('en-IN')}</td><td class="r num">${s.hoursAgo < 24 ? `${s.hoursAgo} h` : `${Math.round(s.hoursAgo / 24)} d`} ago</td></tr>`))}`;
    };
    app.drawers.script = (id) => {
      const s = biz.submissions.find((x) => x.id === id);
      if (!s) return;
      const open = !['offer', 'declined'].includes(s.status);
      showDrawer(esc(s.title), `<div class="section">${tag(...SCRIPT[s.status])}</div><div class="section"><dl class="kv"><dt>Writer</dt><dd>${esc(s.name)}</dd><dt>Email</dt><dd>${esc(s.email)}</dd><dt>Kind</dt><dd>${s.genre}, ${s.words.toLocaleString('en-IN')} words</dd></dl></div>
        <div class="section"><h3>Synopsis</h3><p>${esc(s.synopsis)}</p></div>
        ${open ? `<form class="section form" data-form="script" data-id="${s.id}" novalidate><label>What happens next<select class="select" name="status">${s.status === 'new' ? '<option value="reading">Start reading</option>' : ''}<option value="offer">Make an offer</option><option value="declined">Decline</option></select></label>
          <label>Note to the writer<textarea name="note" rows="3" maxlength="600">${esc(s.note || '')}</textarea></label>${formEnd('Save decision')}</form>` : s.note ? `<div class="section"><h3>Note sent</h3><p>${esc(s.note)}</p></div>` : ''}`);
    };
    app.forms.script = (form) => {
      const s = biz.submissions.find((x) => x.id === form.dataset.id);
      B.decide(s, value(form, 'status'), value(form, 'note'));
      ui.submissions.tab = s.status;
      return 'Saved. No email is sent in this preview';
    };

    /* ---- store pages ---- */
    const pages = () => {
      const saved = P.read().pages;
      return `${head('Store pages', 'The pages linked from the foot of the store')}
        ${table([['Page'], ['Address', 'hide-sm'], ['Text']], INFO_PAGES.map(([slug, title]) => `<tr data-open="page:${slug}"><td>${opener(`page:${slug}`, saved[slug] ? esc(saved[slug].title) : title)}</td><td class="hide-sm">/info/${slug}</td><td>${tag(saved[slug] ? 'is-green' : '', saved[slug] ? 'Yours' : 'Standard')}</td></tr>`))}`;
    };
    app.drawers.page = (slug) => {
      const found = INFO_PAGES.find(([id]) => id === slug);
      if (!found) return;
      const saved = P.read().pages[slug];
      showDrawer(found[1], `<form class="section form" data-form="page" data-id="${slug}" novalidate>${textField('Heading', 'title', saved ? saved.title : found[1], 'maxlength="80"')}
        <label>Text, one paragraph per line<textarea name="body" rows="12" maxlength="6000" placeholder="The store shows its standard text until you write here">${esc(saved ? saved.body : '')}</textarea></label>${formEnd('Publish page')}</form>`, '', true);
    };
    app.forms.page = (form) => {
      const title = value(form, 'title');
      const body = value(form, 'body');
      if (!title || !body) throw new RangeError('Give the page a heading and some text');
      P.save('pages', { id: form.dataset.id, title, body });
      return 'Published. Reload the store to see it';
    };

    /* ---- settings ---- */
    const settings = () => {
      const s = biz.settings;
      return `${head('Settings', 'Delivery, invoices and courier cut-off times')}
        <form class="panel form settings" data-form="settings" novalidate>
          <div class="section"><h3>Delivery</h3><div class="form-row">${textField('Delivery fee, ₹', 'shippingFee', s.shippingFee, 'inputmode="numeric"')}${textField('Free delivery from, ₹', 'freeFrom', s.freeFrom, 'inputmode="numeric"')}</div></div>
          <div class="section"><h3>Invoices and tax</h3><div class="form-row">${textField('GSTIN', 'gstin', s.gstin, 'maxlength="15"')}${textField('Tax deducted from royalties, %', 'tds', s.tds, 'inputmode="decimal"')}</div>${textField('Registered office address', 'address', s.address, 'maxlength="200"')}</div>
          <div class="section"><h3>Courier cut-off</h3><div class="form-row">${D.WAREHOUSES.map((w) => textField(w.city, `cut-${w.id}`, w.cutoff, 'maxlength="10"')).join('')}</div></div>
          <div class="section">${formEnd('Save settings')}<p class="hint">Delivery fee and cut-off times change the admin only. The store keeps its own values until the backend is connected.</p></div>
        </form>`;
    };
    app.forms.settings = (form) => {
      const next = { shippingFee: count(form, 'shippingFee'), freeFrom: count(form, 'freeFrom'), tds: Number(value(form, 'tds')), gstin: value(form, 'gstin').toUpperCase(), address: value(form, 'address') };
      const errors = B.settingsErrors(next);
      const cutoffs = D.WAREHOUSES.map((w) => [w, value(form, `cut-${w.id}`)]);
      if (cutoffs.some(([, t]) => !/^(12 noon|([1-9]|1[0-2]) (am|pm))$/.test(t))) errors.push('Write cut-off times like 2 pm or 12 noon');
      if (errors.length) throw new RangeError(errors.join('. '));
      Object.assign(biz.settings, next);
      cutoffs.forEach(([w, t]) => { w.cutoff = t; });
      return 'Settings saved';
    };

    /* ---- wiring ---- */
    Object.assign(app.PAGE_VIEWS, { customers, reports, royalties, printruns, trade, submissions, pages, settings });
    Object.assign(app.LISTS, { customers: customerList, reports: reportList });
    Object.assign(app.PAGE_PERMS, { customers: 'customers', reports: 'sales.view', royalties: 'royalties', printruns: 'print', trade: 'trade', submissions: 'submissions', pages: 'content', settings: 'settings' });
    Object.assign(app.DRAWER_PERMS, { customer: 'customers', royalty: 'royalties', 'new-run': 'print', receive: 'print', trade: 'trade', 'new-trade': 'trade', script: 'submissions', page: 'content' });
    Object.assign(app.FORM_PERMS, { note: 'customers', payout: 'royalties', contract: 'royalties', run: 'print', receive: 'print', trade: 'trade', script: 'submissions', page: 'content', settings: 'settings' });
    Object.assign(app.ACTION_PERMS, { 'export-report': 'sales.view', 'doc-statement': 'royalties', 'trade-next': 'trade' });
    const NAMES = { customers: 'Customers', reports: 'Sales reports', royalties: 'Royalties', printruns: 'Print runs', trade: 'Trade orders', submissions: 'Submissions', pages: 'Store pages', settings: 'Settings' };
    app.PAGES.push(...Object.entries(NAMES));
    const link = (id, glyph) => [id, NAMES[id], glyph];
    const group = (name) => app.NAV.find(([n]) => n === name)[1];
    group('Sell').splice(2, 0, link('trade', 'trade'));
    group('Sell').push(link('customers', 'customers'));
    group('Catalogue').splice(2, 0, link('printruns', 'print'));
    group('Catalogue').push(link('submissions', 'submissions'));
    app.NAV.splice(app.NAV.length - 1, 0, ['Money', [link('reports', 'reports'), link('royalties', 'royalties')]]);
    group('Team').push(link('pages', 'pages'), link('settings', 'settings'));

    app.EXTRA_TASKS.push(
      () => ({ need: 'trade', tone: 'is-amber', title: 'Trade enquiries to quote', note: 'Bookshops waiting for a price', count: biz.trade.filter((t) => t.status === 'enquiry').length, href: '#/trade' }),
      () => ({ need: 'print', tone: 'is-blue', title: 'Print runs on the way', note: 'Receive them into stock when they arrive', count: biz.printRuns.filter((r) => r.status === 'ordered').length, href: '#/printruns' }),
      () => ({ need: 'submissions', tone: 'is-blue', title: 'New manuscripts', note: 'Not yet opened', count: biz.submissions.filter((s) => s.status === 'new').length, href: '#/submissions' }),
    );
  };
})(window);
