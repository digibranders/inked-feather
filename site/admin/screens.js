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
    const { A, D, B, Bridge, me, P, store, ui, esc, money, day, time, icon, head, tabs, select, searchField, thumb, textField, showDrawer, showDoc, allowed, toast, render } = app;
    const biz = B.createBusiness(D, store.orders);
    store.business = biz;
    Object.assign(ui, {
      gst: { month: '' }, searches: { tab: 'all' }, inbox: { tab: 'new' }, customers: { q: '' }, reports: { tab: 'book', range: '30' }, printruns: { tab: 'ordered' },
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
    const localDate = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

    /* ---- customers ---- */
    const people = () => B.customers(store.orders);
    const blockOf = (c) => (c.phone || c.email ? Bridge.load().blocked.find((b) => (b.phone && b.phone === c.phone) || (b.email && c.email && b.email === c.email.toLowerCase())) : null);

    function customerList() {
      const q = ui.customers.q.trim().toLowerCase();
      const list = people().filter((c) => !q || `${c.name} ${c.city} ${c.pincode}`.toLowerCase().includes(q));
      return table([['Customer'], ['City', 'hide-sm'], ['Orders', 'r'], ['Spent', 'r'], ['Returns', 'r hide-sm'], ['Last order', 'r hide-md']],
        list.map((c) => `<tr data-open="customer:${esc(c.key)}"><td>${opener(`customer:${esc(c.key)}`, esc(c.name), blockOf(c) ? 'Blocked from ordering' : '')}</td><td class="hide-sm">${esc(c.city)}</td><td class="r num">${c.orders}</td><td class="r num">${money(c.spent)}</td><td class="r num hide-sm">${c.returns || '–'}</td><td class="r num hide-md">${day(c.last)}</td></tr>`), 'No customer matches that.');
    }
    const customers = () => `${head('Customers', `${people().length} ${people().length === 1 ? 'person has' : 'people have'} ordered in the last 30 days`)}
      <div class="tools">${searchField('customers', ui.customers.q, 'Search name, city or pincode')}</div><div id="list">${customerList()}</div>`;
    app.drawers.customer = (key) => {
      const c = people().find((x) => x.key === key);
      if (!c) return;
      const own = store.orders.filter((o) => B.customerKey(o) === key);
      showDrawer(esc(c.name), `<div class="section"><dl class="kv"><dt>Address</dt><dd>${esc(own[0].street)}, ${esc(c.city)} ${c.pincode}</dd><dt>Spent</dt><dd class="num">${money(c.spent)} over ${c.orders} orders</dd></dl></div>
        ${c.phone || c.email ? blockSection(c) : ''}
        <form class="section form" data-form="note" data-key="${esc(key)}" novalidate><label>Note for staff<textarea name="note" rows="3" maxlength="500">${esc(biz.notes[key] || '')}</textarea></label>${formEnd('Save note')}</form>
        <div class="section"><h3>Orders</h3>${own.slice(0, 12).map((o) => `<div class="line-item"><span><span class="cell-main num">${o.id}</span><span class="cell-sub">${day(o.placed)} · ${o.status.replace(/_/g, ' ')}</span></span><span class="num">${money(o.total)}</span></div>`).join('')}</div>`);
    };
    const blockSection = (c) => {
      const held = blockOf(c);
      if (held) return `<div class="section"><h3>Blocked from ordering</h3><p class="prose">${esc(held.reason)}</p><div><button type="button" class="btn" data-action="customer-unblock" data-id="${esc(held.id)}" data-key="${esc(c.key)}">Allow orders again</button></div></div>`;
      return `<form class="section form" data-form="block" data-key="${esc(c.key)}" novalidate><h3>Block this customer</h3><label>Why<textarea name="reason" rows="2" maxlength="200" placeholder="For example: refused three parcels"></textarea></label>${formEnd('Block from ordering')}
        <p class="hint">They cannot place new orders with this phone number or email. Orders already placed carry on.</p></form>`;
    };
    app.forms.block = (form) => {
      const c = people().find((x) => x.key === form.dataset.key);
      const db = Bridge.load();
      Bridge.block(db, { phone: c.phone, email: c.email, reason: value(form, 'reason') });
      Bridge.save(db);
      return `${c.name} is blocked from ordering`;
    };
    app.actions['customer-unblock'] = (el) => {
      const db = Bridge.load();
      Bridge.unblock(db, el.dataset.id);
      Bridge.save(db);
      render();
      app.drawers.customer(el.dataset.key);
      toast('Orders are allowed again');
    };
    app.forms.note = (form) => { biz.notes[form.dataset.key] = value(form, 'note'); return 'Note saved'; };

    /* ---- what readers search for ---- */
    const searches = () => {
      const db = Bridge.load();
      const tab = ui.searches.tab;
      const list = Bridge.searchTerms(db, { empty: tab === 'none' });
      return `${head('Search terms', 'What readers type into the store’s search')}
        ${tabs('searches', tab, [['all', 'All searches', Bridge.searchTerms(db).length], ['none', 'Found nothing', Bridge.searchTerms(db, { empty: true }).length]])}
        ${table([['Search'], ['Times', 'r'], ['Books found', 'r hide-sm'], ['Last searched', 'r']],
          list.map((t) => `<tr><td class="cell-main">${esc(t.term)}</td><td class="r num">${t.count}</td><td class="r num hide-sm">${t.found}</td><td class="r num">${when(t.last)}</td></tr>`), tab === 'none' ? 'Every search so far has found something.' : 'No one has searched yet.')}
        ${tab === 'none' ? '<p class="hint">These are books or subjects readers looked for and could not find.</p>' : ''}`;
    };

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
    const contractFor = (id) => {
      let c = biz.contracts.find((x) => x.authorId === id);
      if (!c) { c = { authorId: id, rates: { hardcover: 10, paperback: 7.5, ebook: 25 }, advance: 0, payouts: [] }; biz.contracts.push(c); }
      /* A renamed author keeps the same contract and payments. */
      c.author = D.authorById(id).name;
      return c;
    };
    const statementFor = (id) => B.statement(contractFor(id), D.BOOKS, store.orders, biz.settings.tds);
    const royalties = () => {
      const rows = D.AUTHORS.map((a) => ({ a, s: statementFor(a.id), c: contractFor(a.id) }));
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
      const s = statementFor(a.id);
      const c = contractFor(a.id);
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
      B.pay(contractFor(a.id), { amount: count(form, 'amount'), reference: value(form, 'reference'), date: D.TODAY.toISOString() }, statementFor(a.id));
      return `Payment to ${a.name} recorded`;
    };
    app.forms.contract = (form) => {
      const next = { rates: Object.fromEntries(B.FORMATS.map((f) => [f, Number(value(form, f) || NaN)])), advance: count(form, 'advance') };
      const errors = B.contractErrors(next);
      if (errors.length) throw new RangeError(errors.join('. '));
      Object.assign(contractFor(form.dataset.id), next);
      return 'Contract saved';
    };
    const statementDoc = (authorId) => {
      const a = D.authorById(authorId);
      const s = statementFor(a.id);
      showDoc('Royalty statement', `<article class="sheet"><header class="sheet-top"><div><h2>Royalty statement</h2><p>To ${day(D.TODAY.toISOString())} ${D.TODAY.getFullYear()}, last 30 days</p></div><div class="sheet-seller"><strong>Inked Feather Publication</strong><br>${esc(biz.settings.address || 'Registered office address to be added')}</div></header>
        <div class="sheet-parties"><div><h3>Author</h3><p class="sheet-big">${esc(a.name)}<br>${esc(a.from)}</p></div></div>
        <table><thead><tr><th>Book</th><th class="r">Copies</th><th class="r">Rate</th><th class="r">Royalty</th></tr></thead><tbody>${statementRows(s)}</tbody></table>${statementTotals(s)}
        <p class="sheet-note">Calculated on delivered copies at the price paid. Returned and cancelled copies are not counted. Rates and tax to be confirmed against the contract.</p></article>`);
    };

    app.actions['doc-statement'] = (el) => statementDoc(el.dataset.id);
    /* An author can print only their own statement: the id comes from who is signed in, never from the page. */
    app.actions['doc-mystatement'] = () => statementDoc(me().authorId);

    /* ---- an author's own page ---- */
    const mine = () => {
      const a = D.authorById(me().authorId);
      if (!a) return `${head('Your books', 'No author is linked to this sign-in yet')}`;
      const s = statementFor(a.id);
      const c = contractFor(a.id);
      const since = new Date(D.TODAY.getFullYear(), D.TODAY.getMonth(), D.TODAY.getDate() - 29);
      const own = D.booksBy(a);
      const sold = new Map(B.salesReport(own, store.orders, { since, by: 'book' }).map((r) => [r.name, r.copies]));
      const earnedBy = (title) => s.rows.filter((r) => r.title === title).reduce((n, r) => n + r.royalty, 0);
      return `${head('Your books and royalties', `${esc(a.name)}. Figures cover delivered copies in the last 30 days.`, '<button type="button" class="btn" data-action="doc-mystatement">Print statement</button>')}
        <dl class="strip">
          <div class="strip-cell"><dt>Earned</dt><dd class="num">${money(s.earned)}</dd><small>Royalty on delivered copies</small></div>
          <div class="strip-cell"><dt>Set against advance</dt><dd class="num">${money(s.recouped)}</dd><small>${money(s.unearned)} still to earn back</small></div>
          <div class="strip-cell"><dt>Paid so far</dt><dd class="num">${money(s.paid)}</dd><small>Before tax deducted</small></div>
          <div class="strip-cell"><dt>To be paid</dt><dd class="num">${money(s.payable)}</dd><small>After ${biz.settings.tds}% tax deducted</small></div>
        </dl>
        <div style="margin-top:16px">${table([['Book'], ['On the store', 'hide-sm'], ['Copies sold', 'r'], ['Royalty', 'r']],
          own.map((b) => `<tr><td>${bookCell(b.id)}</td><td class="hide-sm">${b.status === 'draft' ? 'Not yet' : 'Live'}</td><td class="r num">${sold.get(b.title) || 0}</td><td class="r num">${money(earnedBy(b.title))}</td></tr>`))}</div>
        ${c.payouts.length ? `<section class="panel" style="margin-top:16px"><div class="panel-head"><h2>Payments to you</h2></div>${c.payouts.map((p) => `<div class="line-item"><span><span class="cell-main num">${esc(p.reference)}</span><span class="cell-sub">${day(p.date)}</span></span><span class="num">${money(p.net)}</span></div>`).join('')}</section>` : ''}
        <p class="hint">Royalty rates and tax are the publisher’s assumed terms until your contract is entered.</p>`;
    };

    /* ---- notices sent to customers ---- */
    const sentNotices = () => {
      const failed = store.notices.filter((n) => n.status === 'failed').length;
      const states = { sent: ['is-green', 'Sent'], waiting: ['is-amber', 'Waiting'], failed: ['is-red', 'Not sent'] };
      return `${head('Notifications', 'Emails sent to customers, and alerts sent to the shop. The last 200 are shown.', failed ? `<button type="button" class="btn btn-primary" data-action="notices-again">Send ${failed} again</button>` : '')}
        ${table([['To'], ['Email'], ['Order', 'hide-sm'], ['State', 'hide-sm'], ['When', 'r']],
          store.notices.map((n) => `<tr><td class="wrap"><span class="cell-main">${esc(n.to)}</span><span class="cell-sub status-sm num">${esc(n.orderId)}</span></td><td>${esc(n.what)}<span class="cell-sub status-sm">${tag(...states[n.status])}</span>${n.error ? `<span class="cell-sub">${esc(n.error)}</span>` : ''}</td><td class="hide-sm">${store.orders.some((o) => o.id === n.orderId) ? opener(`order:${n.orderId}`, n.orderId) : esc(n.orderId)}</td><td class="hide-sm">${tag(...states[n.status])}</td><td class="r num">${when(n.at)}</td></tr>`), 'Nothing has been sent yet.')}`;
    };
    const notices = () => {
      if (P.online) return sentNotices();
      const log = Bridge.load().outbox || [];
      return `${head('Notifications', 'What customers are told when their order moves on. This preview does not send anything: it only keeps this record.')}
        ${table([['To'], ['Message'], ['About', 'hide-sm'], ['When', 'r']],
          log.map((n) => `<tr><td class="cell-main">${esc(n.to)}<span class="cell-sub">${esc(n.channel)}</span></td><td>${esc(n.text)}</td><td class="hide-sm num" style="white-space:nowrap">${esc(n.orderId || 'Message reply')}</td><td class="r num">${when(n.at)}</td></tr>`), 'Nothing has been sent yet.')}`;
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
      const run = B.newPrintRun({ bookId: value(form, 'book'), format: value(form, 'format'), qty: count(form, 'qty'), printer: value(form, 'printer'), unitCost: Number(value(form, 'cost')), due: value(form, 'due') }, { books: D.BOOKS, today: localDate(D.TODAY) });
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
    const TRADE = { enquiry: ['is-amber', 'Enquiry'], quoted: ['is-blue', 'Quoted'], confirmed: ['is-blue', 'Confirmed'], dispatched: ['is-blue', 'Dispatched'], paid: ['is-green', 'Paid'], cancelled: ['', 'Cancelled'] };
    /* Only someone who records money may say an order has been paid. */
    const stepPermission = (next) => (next === 'paid' ? 'payments.record' : 'trade');
    const NEXT_LABEL = { quoted: 'Mark quote sent', confirmed: 'Mark confirmed', dispatched: 'Mark dispatched', paid: 'Mark paid' };
    const trade = () => {
      const tab = ui.trade.tab;
      const closed = (t) => ['paid', 'cancelled'].includes(t.status);
      const open = biz.trade.filter((t) => !closed(t));
      const list = tab === 'open' ? open : biz.trade.filter(closed);
      return `${head('Trade orders', 'Bookshops, libraries and bulk buyers', add('new-trade', 'New trade order'))}
        ${tabs('trade', tab, [['open', 'Open', open.length], ['done', 'Closed', biz.trade.length - open.length]])}
        ${table([['Buyer'], ['City', 'hide-sm'], ['Copies', 'r'], ['Discount', 'r hide-md'], ['Value', 'r'], ['State', 'hide-sm']],
          list.map((t) => `<tr data-open="trade:${t.id}"><td>${opener(`trade:${t.id}`, esc(t.shop), t.id)}</td><td class="hide-sm">${esc(t.city)}</td><td class="r num">${t.lines.reduce((n, l) => n + l.qty, 0)}</td><td class="r num hide-md">${t.discount}%</td><td class="r num">${money(B.tradeTotal(t))}</td><td class="hide-sm">${tag(...TRADE[t.status])}</td></tr>`))}`;
    };
    app.drawers.trade = (id) => {
      const t = biz.trade.find((x) => x.id === id);
      if (!t) return;
      const next = B.nextTrade(t.status);
      showDrawer(esc(t.shop), `<div class="section">${tag(...TRADE[t.status])}</div><div class="section"><dl class="kv"><dt>Contact</dt><dd>${esc(t.email)}</dd><dt>City</dt><dd>${esc(t.city)}</dd></dl></div>
        <div class="section"><h3>Books</h3>${t.lines.map((l) => `<div class="line-item">${thumb(l.bookId)}<span><span class="cell-main">${esc(book(l.bookId).title)}</span><span class="cell-sub">${D.FORMATS[l.format].label} · ${l.qty} × ${money(l.unit)}</span></span></div>`).join('')}
          <div class="totals num"><span>Trade discount</span><span>${t.discount}%</span><span class="grand">Value</span><span class="grand">${money(B.tradeTotal(t))}</span></div></div>`,
      `${['enquiry', 'quoted', 'confirmed'].includes(t.status) ? `<span class="foot-start"><button type="button" class="btn btn-danger" data-action="trade-cancel" data-id="${t.id}">Cancel order</button></span>` : ''}
      ${next && allowed(stepPermission(next)) ? `<button type="button" class="btn btn-primary" data-action="trade-next" data-id="${t.id}">${NEXT_LABEL[next]}</button>` : ''}`);
    };
    const tradeChange = (id, change, message) => {
      change(biz.trade.find((t) => t.id === id));
      render();
      app.drawers.trade(id);
      toast(message);
    };
    app.actions['trade-next'] = (el) => tradeChange(el.dataset.id, (t) => {
      if (!allowed(stepPermission(B.nextTrade(t.status)))) throw new RangeError('Your role cannot do that');
      B.advanceTrade(t, D.BOOKS);
    }, 'Trade order updated');
    app.actions['trade-cancel'] = (el) => tradeChange(el.dataset.id, B.cancelTrade, 'Trade order cancelled');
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
        <label>Text, one paragraph per line<textarea name="body" rows="12" maxlength="6000" placeholder="The store shows its standard text until you write here">${esc(saved ? saved.body : '')}</textarea></label>${formEnd('Publish page')}</form>`,
      saved ? `<button type="button" class="btn" data-action="page-reset" data-id="${slug}">Use the standard text</button>` : '', true);
    };
    app.actions['page-reset'] = async (el) => {
      await P.remove('pages', el.dataset.id);
      render();
      app.drawers.page(el.dataset.id);
      toast('The store is back to the standard text');
    };
    app.forms.page = async (form) => {
      const title = value(form, 'title');
      const body = value(form, 'body');
      if (!title || !body) throw new RangeError('Give the page a heading and some text');
      await P.save('pages', { id: form.dataset.id, title, body });
      return P.online ? 'Published. Customers can see it now' : 'Published. Reload the store to see it';
    };

    /* ---- settings ---- */
    /* Saved settings come back after a reload. Delivery, pincode areas and cut-offs also reach the store. */
    Object.assign(biz.settings, (({ tds, gstin, address, alerts }) => ({ ...(alerts !== undefined && { alerts }), ...(tds !== undefined && { tds }), ...(gstin !== undefined && { gstin }), ...(address !== undefined && { address }) }))(P.read().settings.main || {}));

    const settings = () => {
      const s = biz.settings;
      return `${head('Settings', 'Delivery, warehouses, invoices and royalties')}
        <form class="panel form settings" data-form="settings" novalidate>
          <div class="section"><h3>Delivery</h3><div class="form-row">${textField('Delivery fee, ₹', 'shippingFee', D.SHIPPING_FEE, 'inputmode="numeric"')}${textField('Free delivery from, ₹', 'freeFrom', D.FREE_SHIPPING_FROM, 'inputmode="numeric"')}${textField('Cash on delivery up to, ₹', 'codLimit', D.COD_LIMIT, 'inputmode="numeric"')}</div>
            <p class="hint">Delivery is charged on printed books only. For cash on delivery, 0 means no limit. The store uses these straight away.</p></div>
          <div class="section"><h3>Warehouses</h3>
            ${D.WAREHOUSES.map((w) => `<div class="form-row warehouse-row"><div class="warehouse-name"><strong>${esc(w.city)}</strong><span class="cell-sub">${esc(w.id.toUpperCase())}</span></div>
              ${textField('Serves pincodes starting with', `zones-${w.id}`, w.zones.join(', '), 'placeholder="1, 2, 3"')}${textField('Courier cut-off', `cut-${w.id}`, w.cutoff, 'maxlength="10"')}</div>`).join('')}
            <p class="hint">An order goes to the warehouse that serves its pincode, and to the next nearest if that one has run out.</p>
            <div><button type="button" class="btn" data-action="open" data-target="new-warehouse:">Add a warehouse</button></div></div>
          ${P.online ? `<div class="section"><h3>Alerts</h3>${textField('Email the shop at', 'alerts', (s.alerts || []).join(', '), 'maxlength="400" placeholder="orders@example.com" autocomplete="off"')}
            <p class="hint">New orders, cancellations, returns, messages and manuscripts are emailed here. Separate addresses with commas. If this is empty, they go to the owners.</p></div>` : ''}
          <div class="section"><h3>Invoices and tax</h3><div class="form-row">${textField('GSTIN', 'gstin', s.gstin, 'maxlength="15"')}${textField('Tax deducted from royalties, %', 'tds', s.tds, 'inputmode="decimal"')}</div>${textField('Registered office address', 'address', s.address, 'maxlength="200"')}</div>
          ${P.online ? '' : `<div class="section"><h3>Backup</h3><p class="hint">Save everything kept in this browser to a file, or restore from one.</p><button type="button" class="btn" data-action="open" data-target="backup:">Backup and restore</button></div>`}
          <div class="section">${formEnd('Save settings')}</div>
        </form>`;
    };
    app.drawers['new-warehouse'] = () => showDrawer('Add a warehouse', `<form class="section form" data-form="warehouse" novalidate>
      <div class="form-row">${textField('City', 'city', '', 'maxlength="40" placeholder="Pune"')}${textField('Short code', 'id', '', 'maxlength="4" placeholder="pnq"')}</div>
      ${textField('State, as written on tax invoices', 'state', '', 'maxlength="40" placeholder="Maharashtra"')}
      <div class="form-row">${textField('Serves pincodes starting with', 'zones', '', 'placeholder="7"')}${textField('Courier cut-off', 'cutoff', '2 pm', 'maxlength="10"')}</div>
      <p class="hint">A pincode’s first digit can belong to only one warehouse, so free the digit above first if another warehouse has it. Every book starts with no copies here: move stock in or receive a print run.</p>
      ${formEnd('Add warehouse')}</form>`);
    app.forms.warehouse = async (form) => {
      const added = { id: value(form, 'id').toLowerCase(), city: value(form, 'city'), state: value(form, 'state'), zones: B.parseZones(value(form, 'zones')), cutoff: value(form, 'cutoff') };
      const errors = B.warehouseErrors(added, D.WAREHOUSES);
      if (errors.length) throw new RangeError(errors.join('. '));
      if (P.online) { await P.send('POST', 'warehouses', { body: added }); return `${added.city} added. Every book has no copies there yet`; }
      const current = P.read().settings.main || { id: 'main' };
      P.save('settings', { ...current, id: 'main', extraWarehouses: [...(current.extraWarehouses || []), added] });
      P.applyAdmin(D);
      return `${added.city} added. Every book has no copies there yet`;
    };
    app.forms.settings = async (form) => {
      const zones = Object.fromEntries(D.WAREHOUSES.map((w) => [w.id, B.parseZones(value(form, `zones-${w.id}`))]));
      const next = { shippingFee: count(form, 'shippingFee'), freeFrom: count(form, 'freeFrom'), codLimit: count(form, 'codLimit'), tds: Number(value(form, 'tds') || NaN), gstin: value(form, 'gstin').toUpperCase(), address: value(form, 'address'), zones };
      if (P.online) next.alerts = value(form, 'alerts').split(/[\s,;]+/).filter(Boolean);
      const errors = B.settingsErrors(next);
      const cutoff = Object.fromEntries(D.WAREHOUSES.map((w) => [w.id, value(form, `cut-${w.id}`)]));
      if (Object.values(cutoff).some((t) => !/^(12 noon|([1-9]|1[0-2]) (am|pm))$/.test(t))) errors.push('Write cut-off times like 2 pm or 12 noon');
      if (errors.length) throw new RangeError(errors.join('. '));
      const current = P.read().settings.main || {};
      await P.save('settings', { ...current, id: 'main', ...next, cutoff });
      P.applyAdmin(D);
      Object.assign(biz.settings, { ...(next.alerts && { alerts: next.alerts }), tds: next.tds, gstin: next.gstin, address: next.address });
      return 'Settings saved. The store uses them now';
    };

    /* ---- messages from the store's contact form ---- */
    const ago = (iso) => {
      const hours = Math.max(0, Math.round((Date.now() - new Date(iso)) / 3600000));
      return hours < 1 ? 'Just now' : hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
    };
    const inbox = () => {
      const tab = ui.inbox.tab;
      const count = (status) => store.messages.filter((m) => m.status === status).length;
      const list = store.messages.filter((m) => m.status === tab);
      return `${head('Messages', 'Written to you through the store’s contact page')}
        ${tabs('inbox', tab, [['new', 'Waiting', count('new')], ['answered', 'Answered', count('answered')]])}
        ${table([['Who'], ['About', 'hide-sm'], ['Message', 'hide-md'], ['Received', 'r']],
          list.map((m) => `<tr data-open="message:${esc(m.id)}"><td>${opener(`message:${esc(m.id)}`, esc(m.name), esc(m.email))}</td><td class="hide-sm">${esc(m.topic)}</td><td class="hide-md cell-clip">${esc(m.text)}</td><td class="r num">${ago(m.createdAt)}</td></tr>`),
          tab === 'new' ? 'No one is waiting for a reply.' : 'Nothing answered yet.')}`;
    };
    app.drawers.message = (id) => {
      const m = store.messages.find((x) => x.id === id);
      if (!m) return;
      showDrawer(esc(m.name), `<div class="section"><dl class="kv"><dt>Email</dt><dd>${esc(m.email)}</dd><dt>About</dt><dd>${esc(m.topic)}</dd><dt>Received</dt><dd>${ago(m.createdAt)}</dd></dl></div>
        <div class="section"><h3>Message</h3><p class="prose">${esc(m.text)}</p></div>
        ${m.status === 'answered' ? `<div class="section"><h3>Your reply</h3><p class="prose">${esc(m.reply)}</p></div>`
    : `<form class="section form" data-form="reply" data-id="${esc(m.id)}" novalidate><label>Your reply<textarea name="reply" rows="5" maxlength="1000"></textarea></label>${formEnd('Save reply')}
          <p class="hint">This preview does not send email. The reply is kept here, marked answered.</p></form>`}`);
    };
    app.forms.reply = (form) => {
      const db = Bridge.load();
      Bridge.answer(db, form.dataset.id, value(form, 'reply'));
      Bridge.save(db);
      store.messages = Bridge.messagesFrom(db);
      return 'Reply saved';
    };

    /* ---- GST report ---- */
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const gstMonths = () => {
      const seen = new Map();
      store.orders.forEach((o) => { const d = new Date(o.placed); seen.set(`${d.getFullYear()}-${d.getMonth()}`, [d.getFullYear(), d.getMonth()]); });
      return [...seen.values()].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    };
    const gstChoice = () => {
      const all = gstMonths();
      if (!all.length) all.push([D.TODAY.getFullYear(), D.TODAY.getMonth()]);
      const picked = all.find(([y, m]) => `${y}-${m}` === ui.gst.month) || all[0];
      return { all, year: picked[0], month: picked[1] };
    };
    /* Books sent back in a part-return are taken off the invoice, as the credit note takes their tax back. */
    const gstBills = ({ year, month }) => B.monthlyInvoices(store.orders, year, month).map((o) => {
      const bill = A.invoice(D, o);
      if (o.status === 'refunded' && o.partialReturn) {
        const back = new Set(A.returnedLines(o).map((l) => `${l.bookId}|${l.format}`));
        bill.lines = bill.lines.filter((l) => !back.has(`${l.bookId}|${l.format}`));
      }
      return { o, bill };
    });
    const rs = (n) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const gst = () => {
      const choice = gstChoice();
      const bills = gstBills(choice);
      const sum = B.gstSummary(bills.map((x) => x.bill));
      return `${head('GST report', 'Sales and tax for your accountant. Prices include tax, so tax is worked out from the price paid.', '<button type="button" class="btn" data-action="export-gst">Export invoice register</button>')}
        <div class="tools">${select('gst.month', `${choice.year}-${choice.month}`, 'Month', choice.all.map(([y, m]) => [`${y}-${m}`, `${MONTHS[m]} ${y}`]))}</div>
        <dl class="strip">
          <div class="strip-cell"><dt>Invoices</dt><dd class="num">${sum.invoices}</dd><small>Orders billed</small></div>
          <div class="strip-cell"><dt>Taxable value</dt><dd class="num">${rs(sum.taxable)}</dd><small>Before GST</small></div>
          <div class="strip-cell"><dt>GST</dt><dd class="num">${rs(sum.tax)}</dd><small>Charged to customers</small></div>
          <div class="strip-cell"><dt>Total</dt><dd class="num">${rs(sum.taxable + sum.tax)}</dd><small>Excluding delivery</small></div>
        </dl>
        <div style="margin-top:16px">${table([['HSN'], ['Rate', 'r'], ['Taxable', 'r'], ['CGST', 'r hide-sm'], ['SGST', 'r hide-sm'], ['IGST', 'r hide-sm'], ['Total', 'r']],
          sum.rows.map((r) => `<tr><td class="cell-main num">${r.hsn}<span class="cell-sub">${(A.TAX[r.hsn] || { label: '' }).label}</span></td><td class="r num">${r.rate * 100}%</td><td class="r num">${rs(r.taxable)}</td><td class="r num hide-sm">${rs(r.cgst)}</td><td class="r num hide-sm">${rs(r.sgst)}</td><td class="r num hide-sm">${rs(r.igst)}</td><td class="r num">${rs(r.total)}</td></tr>`), 'No sales in this month.')}</div>
        <p class="hint">Cancelled, unpaid and fully refunded orders are left out. When only some books in an order were sent back, the rest still count and the returned ones are taken off. HSN codes and rates are assumptions an accountant should confirm.</p>`;
    };
    app.actions['export-gst'] = () => {
      const cell = (v) => `"${(/^[=+\-@]/.test(String(v)) ? `'${v}` : String(v)).replace(/"/g, '""')}"`;
      const choice = gstChoice();
      const rows = [['Invoice', 'Date', 'Order', 'Customer', 'Place of supply', 'HSN', 'Rate %', 'Taxable', 'CGST', 'SGST', 'IGST']];
      gstBills(choice).forEach(({ o, bill }) => bill.lines.forEach((l) => {
        const half = Math.round((l.tax / 2) * 100) / 100;
        rows.push([bill.number, o.placed.slice(0, 10), o.id, o.customer, bill.to, l.hsn, l.rate * 100, l.taxable, bill.intraState ? half : 0, bill.intraState ? Math.round((l.tax - half) * 100) / 100 : 0, bill.intraState ? 0 : l.tax]);
      }));
      const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
      Object.assign(document.createElement('a'), { href: url, download: `inked-feather-gst-${choice.year}-${String(choice.month + 1).padStart(2, '0')}.csv` }).click();
      URL.revokeObjectURL(url);
    };

    /* ---- home page ---- */
    const homeConfig = () => P.read().home.main || {};
    const lines = (ids) => (ids || []).map((id) => D.bookById(id)).filter(Boolean).map((b) => b.title).join('\n');
    const home = () => {
      const c = homeConfig();
      const live = D.BOOKS.filter((b) => b.status !== 'draft');
      const slots = [0, 1, 2].map((i) => (c.collections || [])[i] || { title: '', ids: [] });
      return `${head('Home page', 'Choose what the store’s front page shows', '<a class="btn" href="../index.html" target="_blank" rel="noopener">View the store</a>')}
        <form class="panel form settings" data-form="home" novalidate>
          <div class="section"><h3>Featured book</h3>
            <label>The book pulled forward on the shelf at the top<select class="select" name="featured"><option value="">Automatic</option>${live.map((b) => `<option value="${b.id}" ${b.id === c.featured ? 'selected' : ''}>${esc(b.title)}</option>`).join('')}</select></label></div>
          <div class="section"><h3>New this season</h3>
            <label>Book titles, one per line<textarea name="picks" rows="4" placeholder="Leave empty to show the newest books">${esc(lines(c.picks))}</textarea></label></div>
          <div class="section"><h3>Extra shelves</h3>
            ${slots.map((s, i) => `<div class="shelf-slot">${textField(`Shelf ${i + 1} name`, `title${i}`, s.title, 'maxlength="40" placeholder="Staff picks"')}
              <label>Book titles, one per line<textarea name="ids${i}" rows="3">${esc(lines(s.ids))}</textarea></label></div>`).join('')}
            <p class="hint">Titles must match live books. Up to 8 books on a shelf and 3 shelves. They appear under the banner on the home page.</p></div>
          <div class="section">${formEnd('Save home page')}</div>
        </form>`;
    };
    app.forms.home = async (form) => {
      const collect = (text) => {
        const found = B.matchTitles(text, D.BOOKS);
        if (found.unknown.length) throw new RangeError(`No live book is called: ${found.unknown.join(', ')}`);
        return found.ids;
      };
      const picks = collect(value(form, 'picks'));
      const collections = [0, 1, 2].map((i) => ({ title: value(form, `title${i}`), ids: collect(value(form, `ids${i}`)) })).filter((c) => c.title || c.ids.length);
      const next = { featured: value(form, 'featured'), picks, collections };
      const errors = B.homeErrors(next, D.BOOKS);
      if (errors.length) throw new RangeError(errors.join('. '));
      await P.save('home', { id: 'main', ...next });
      return 'Saved. The store shows it now';
    };

    /* ---- activity history ---- */
    const when = (iso) => `${day(iso)}, ${time(iso)}`;
    const activity = () => `${head('Activity', P.online ? 'Who changed what, newest first. The last 300 are shown.' : 'Who did what in this dashboard, newest first. The last 300 actions are kept in this browser.')}
      ${table([['Who'], ['What'], ['Where', 'hide-sm'], ['When', 'r']],
        store.activity.map((a) => `<tr><td class="cell-main">${esc(a.who)}</td><td>${esc(a.what)}</td><td class="hide-sm">${esc(a.where)}</td><td class="r num">${when(a.at)}</td></tr>`), 'Nothing has been done yet.')}`;

    root.IFTraffic(app);

    /* ---- wiring ---- */
    Object.assign(app.PAGE_VIEWS, { searches, mine, notices, home, activity, gst, inbox, customers, reports, royalties, printruns, trade, submissions, pages, settings });
    Object.assign(app.LISTS, { customers: customerList, reports: reportList });
    Object.assign(app.PAGE_PERMS, { searches: 'books.view', mine: 'own', notices: 'orders.manage', home: 'content', activity: 'settings', gst: 'sales.view', inbox: 'messages', customers: 'customers', reports: 'sales.view', royalties: 'royalties', printruns: 'print', trade: 'trade', submissions: 'submissions', pages: 'content', settings: 'settings' });
    Object.assign(app.DRAWER_PERMS, { 'new-warehouse': 'settings', message: 'messages', customer: 'customers', royalty: 'royalties', 'new-run': 'print', receive: 'print', trade: 'trade', 'new-trade': 'trade', script: 'submissions', page: 'content' });
    Object.assign(app.FORM_PERMS, { warehouse: 'settings', block: 'customers', home: 'content', reply: 'messages', note: 'customers', payout: 'royalties', contract: 'royalties', run: 'print', receive: 'print', trade: 'trade', script: 'submissions', page: 'content', settings: 'settings' });
    Object.assign(app.ACTION_PERMS, { 'export-report': 'sales.view', 'doc-statement': 'royalties', 'doc-mystatement': 'own', 'customer-unblock': 'customers', 'trade-next': 'trade', 'trade-cancel': 'trade', 'export-gst': 'sales.view', 'page-reset': 'content' });
    const NAMES = { analytics: 'Analytics', searches: 'Search terms', mine: 'Your books', notices: 'Notifications', home: 'Home page', activity: 'Activity', gst: 'GST report', inbox: 'Messages', customers: 'Customers', reports: 'Sales reports', royalties: 'Royalties', printruns: 'Print runs', trade: 'Trade orders', submissions: 'Submissions', pages: 'Store pages', settings: 'Settings' };
    app.PAGES.push(...Object.entries(NAMES));
    const link = (id, glyph) => [id, NAMES[id], glyph];
    const group = (name) => app.NAV.find(([n]) => n === name)[1];
    group('Sell').splice(2, 0, link('trade', 'trade'));
    group('Sell').push(link('customers', 'customers'), link('inbox', 'mail'), link('notices', 'bell'));
    group('').push(link('analytics', 'trend'), link('mine', 'library'));
    group('Catalogue').splice(2, 0, link('printruns', 'print'));
    group('Catalogue').push(link('submissions', 'submissions'), link('searches', 'search'));
    app.NAV.splice(app.NAV.length - 1, 0, ['Money', [link('reports', 'reports'), link('gst', 'receipt'), link('royalties', 'royalties')]]);
    group('Team').push(link('home', 'window'), link('pages', 'pages'), link('settings', 'settings'), link('activity', 'history'));

    const found = (q, allowedTo, title, items, text, result) => [title, q && allowed(allowedTo) ? items().filter((x) => text(x)).slice(0, 5).map(result) : []];
    app.EXTRA_SEARCH.push(
      (q, match) => found(q, 'customers', 'Customers', people, (c) => match(`${c.name} ${c.city}`), (c) => ({ go: `customer:${c.key}`, label: c.name, note: c.city })),
      (q, match) => found(q, 'trade', 'Trade orders', () => biz.trade, (t) => match(`${t.id} ${t.shop} ${t.city}`), (t) => ({ go: `trade:${t.id}`, label: t.shop, note: t.id })),
      (q, match) => found(q, 'submissions', 'Manuscripts', () => biz.submissions, (s) => match(`${s.id} ${s.title} ${s.name}`), (s) => ({ go: `script:${s.id}`, label: s.title, note: s.name })),
    );

    app.EXTRA_TASKS.push(
      () => ({ need: 'orders.manage', tone: 'is-red', title: 'Emails that were not sent', note: 'Send them again from Notifications', count: (store.notices || []).filter((n) => n.status === 'failed').length, href: '#/notices' }),
      () => ({ need: 'messages', tone: 'is-blue', title: 'Customer messages to answer', note: 'Sent from the store’s contact page', count: store.messages.filter((m) => m.status === 'new').length, href: '#/inbox' }),
      () => ({ need: 'trade', tone: 'is-amber', title: 'Trade enquiries to quote', note: 'Bookshops waiting for a price', count: biz.trade.filter((t) => t.status === 'enquiry').length, href: '#/trade' }),
      () => ({ need: 'print', tone: 'is-blue', quiet: true, title: 'Print runs on the way', note: 'Receive them into stock when they arrive', count: biz.printRuns.filter((r) => r.status === 'ordered').length, href: '#/printruns' }),
      () => ({ need: 'submissions', tone: 'is-blue', title: 'New manuscripts', note: 'Not yet opened', count: biz.submissions.filter((s) => s.status === 'new').length, href: '#/submissions' }),
    );
  };
})(window);
