/* Reports, GST, royalties, print runs, trade orders and manuscripts on the real server. Every figure here is worked out and
   checked by the server. Without a server the sample screens in screens.js are used. */
(function (root) {
  'use strict';

  root.IFLiveBusiness = function install(app) {
    const { A, D, P, me, store, ui, esc, money, day, icon, head, tabs, select, thumb, textField, showDrawer, showDoc, allowed, toast, render } = app;
    /* The search box and the list of tasks read these from the business record. */
    ['printRuns', 'trade', 'submissions'].forEach((key) => Object.defineProperty(store.business, key, { get: () => store[key], configurable: true }));
    Object.assign(ui, { reports: { tab: 'book', range: '30' }, gst: { month: '' }, printruns: { tab: 'ordered' }, trade: { tab: 'open' }, submissions: { tab: 'new' } });

    const table = (headings, rows, empty) => `<div class="table-wrap">${rows.length
      ? `<table><thead><tr>${headings.map(([text, cls = '']) => `<th class="${cls}">${text}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
      : `<p class="empty">${empty}</p>`}</div>`;
    const tag = (tone, text) => `<span class="status"><span class="dot ${tone}"></span>${text}</span>`;
    const opener = (target, text, sub = '') => `<button type="button" class="row-btn" data-action="open" data-target="${esc(target)}">${text}</button>${sub ? `<span class="cell-sub">${sub}</span>` : ''}`;
    const add = (kind, label) => `<button type="button" class="btn btn-primary" data-action="open" data-target="${kind}:">${icon('plus')}${label}</button>`;
    const formEnd = (label) => `<p class="error" role="alert"></p><div><button type="submit" class="btn btn-primary">${label}</button></div>`;
    const cells = (list) => `<dl class="strip">${list.map(([name, figure, note]) => `<div class="strip-cell"><dt>${name}</dt><dd class="num">${figure}</dd><small>${note}</small></div>`).join('')}</dl>`;
    const value = (form, name) => form.elements[name].value.trim();
    const number = (form, name) => Number(value(form, name).replace(/[,₹%\s]/g, '') || 0);
    const label = (format) => D.FORMATS[format].label;
    const plural = (n, word, many = `${word}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? word : many}`;
    const rs = (n) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const longDay = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const dateOf = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const bookCell = (id, title, sub) => `<span class="thumb-cell">${thumb(id)}<span><span class="cell-main">${esc(title)}</span><span class="cell-sub">${sub}</span></span></span>`;
    const printed = () => D.BOOKS.filter((b) => b.prices && (b.prices.paperback || b.prices.hardcover));
    const bookChoice = (name, text) => `<label>${text}<select class="select" name="${name}"><option value="">Choose a book</option>${printed().map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join('')}</select></label>`;
    const formatChoice = (name) => `<label>Edition<select class="select" name="${name}">${['paperback', 'hardcover'].map((f) => `<option value="${f}">${label(f)}</option>`).join('')}</select></label>`;

    /* Whatever the server answers, the screen then shows what is saved. */
    async function change(path, body, message, after = () => {}) {
      try { await P.send('POST', path, { body }); } finally {
        render();
        after();
      }
      toast(message);
    }
    function saveCsv(name, rows) {
      /* Words that start with =, +, - or @ would run as a formula in a spreadsheet. Numbers below zero are left as numbers. */
      const cell = (v) => (typeof v === 'number' ? String(v) : `"${(/^[=+\-@\t\r]/.test(String(v)) ? `'${v}` : String(v)).replace(/"/g, '""')}"`);
      const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
      Object.assign(root.document.createElement('a'), { href: url, download: name }).click();
      URL.revokeObjectURL(url);
    }

    /* ---- figures fetched when a report is opened ---- */
    const FRESH = 30000;
    function fetched({ path, body, id }) {
      let have = null;
      let asking = '';
      let problem = '';
      const paint = () => { const box = root.document.getElementById(id); if (box) box.innerHTML = html(); };
      const current = () => (have && have.path === path() ? have.report : null);
      const html = () => {
        const report = current();
        if (report) return body(report);
        return problem ? `<div class="table-wrap"><p class="empty">${esc(problem)}</p></div>` : '<p class="empty">Adding up the figures…</p>';
      };
      async function load() {
        const wanted = path();
        if (asking === wanted || (current() && Date.now() - have.at < FRESH)) return;
        asking = wanted;
        let answer = null;
        let failed = '';
        try { answer = await P.send('GET', wanted); } catch (error) { failed = `${error.message}.`.replace(/\.\.$/, '.'); }
        if (asking === wanted) asking = '';
        /* A slower answer for something no longer on screen changes nothing. */
        if (wanted !== path()) return;
        problem = failed;
        if (answer) have = { path: wanted, report: answer, at: Date.now() };
        paint();
      }
      return { current, draw: () => { load(); return `<div id="${id}">${html()}</div>`; } };
    }

    /* ---- sales ---- */
    const GROUPS = [['book', 'By book', 'Book'], ['author', 'By author', 'Author'], ['warehouse', 'By warehouse', 'Sent from'], ['format', 'By format', 'Format']];
    const RANGES = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['last-month', 'Last month'], ['year', 'This financial year'], ['last-year', 'Last financial year']];
    function dates(range) {
      const now = new Date();
      const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
      /* The financial year runs from April to March. */
      const fy = m < 3 ? y - 1 : y;
      const pick = {
        month: [new Date(y, m, 1), now], 'last-month': [new Date(y, m - 1, 1), new Date(y, m, 0)],
        year: [new Date(fy, 3, 1), now], 'last-year': [new Date(fy - 1, 3, 1), new Date(fy, 2, 31)],
      }[range] || [new Date(y, m, d - (Number(range) - 1)), now];
      return { from: dateOf(pick[0]), to: dateOf(pick[1]) };
    }
    const sales = fetched({
      id: 'report-body', path: () => `sales?${new URLSearchParams({ ...dates(ui.reports.range), by: ui.reports.tab })}`,
      body: ({ from, to, rows }) => {
        const top = Math.max(...rows.map((r) => r.revenue), 1);
        const copies = rows.reduce((n, r) => n + r.copies, 0);
        return `<p class="hint report-sum"><strong class="num">${rs(rows.reduce((n, r) => n + Math.round(r.revenue * 100), 0) / 100)}</strong> from ${plural(copies, 'copy', 'copies')}, ${longDay(from)} to ${longDay(to)}</p>
          ${table([[GROUPS.find(([k]) => k === ui.reports.tab)[2]], ['Share', 'hide-sm'], ['Copies', 'r'], ['Sales', 'r']],
          rows.map((r) => `<tr><td class="cell-main">${esc(r.name)}</td><td class="hide-sm"><span class="meter"><span style="width:${Math.max(2, Math.round((r.revenue / top) * 100))}%"></span></span></td><td class="r num">${r.copies}</td><td class="r num">${rs(r.revenue)}</td></tr>`), 'No sales in these dates.')}`;
      },
    });
    const reports = () => `${head('Sales reports', 'What readers and bookshops paid, before delivery fees. Books sent back are left out.', '<button type="button" class="btn" data-action="export-report">Export CSV</button>')}
      ${tabs('reports', ui.reports.tab, GROUPS.map(([key, text]) => [key, text]))}
      <div class="tools">${select('reports.range', ui.reports.range, 'Dates', RANGES)}</div>${sales.draw()}`;
    app.actions['export-report'] = () => {
      const report = sales.current();
      if (!report) { toast('The figures are still loading'); return; }
      saveCsv(`inked-feather-sales-${ui.reports.tab}-${report.from}-to-${report.to}.csv`, [['Name', 'Copies', 'Sales'], ...report.rows.map((r) => [r.name, r.copies, r.revenue])]);
    };

    /* ---- GST ---- */
    const monthName = (month) => new Date(`${month}-01T00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    const thisMonth = () => dateOf(new Date()).slice(0, 7);
    let months = [thisMonth()];
    const tax = fetched({
      id: 'gst-body', path: () => `gst?${new URLSearchParams({ month: ui.gst.month || thisMonth() })}`,
      body: (r) => {
        /* The list of months is known only once the server has answered. */
        if (r.months.join() !== months.join()) { months = r.months; root.setTimeout(render, 0); }
        return `${cells([['Invoices', r.invoices, r.credits ? `and ${plural(r.credits, 'credit note')}` : 'No credit notes'], ['Taxable value', rs(r.taxable), 'Before GST'], ['GST', rs(r.tax), 'Inside the prices paid'], ['Total', rs(r.total), 'With delivery']])}
          <div class="after-strip">${table([['HSN'], ['Rate', 'r'], ['Taxable', 'r'], ['CGST', 'r hide-sm'], ['SGST', 'r hide-sm'], ['IGST', 'r hide-sm'], ['Total', 'r']],
          r.rows.map((l) => `<tr><td class="cell-main num">${esc(l.hsn)}<span class="cell-sub">${esc((A.TAX[l.hsn] || { label: 'Delivery' }).label)}</span></td><td class="r num">${l.rate}%</td><td class="r num">${rs(l.taxable)}</td><td class="r num hide-sm">${rs(l.cgst)}</td><td class="r num hide-sm">${rs(l.sgst)}</td><td class="r num hide-sm">${rs(l.igst)}</td><td class="r num">${rs(l.total)}</td></tr>`), 'No invoices in this month.')}</div>`;
      },
    });
    const gst = () => `${head('GST report', 'Added up from the invoices and credit notes made in the month', '<button type="button" class="btn" data-action="export-gst">Export register</button>')}
      <div class="tools">${select('gst.month', ui.gst.month || thisMonth(), 'Month', months.map((m) => [m, monthName(m)]))}</div>${tax.draw()}
      <p class="hint">Credit notes are taken off in the month they are made. Your accountant should confirm the HSN codes and rates before the shop opens.</p>`;
    app.actions['export-gst'] = () => {
      const r = tax.current();
      if (!r) { toast('The figures are still loading'); return; }
      saveCsv(`inked-feather-gst-${r.month}.csv`, [['Number', 'Date', 'Order', 'Customer', 'GSTIN', 'Place of supply', 'HSN', 'Rate %', 'Taxable', 'CGST', 'SGST', 'IGST'],
        ...r.register.map((l) => [l.number, l.date, l.saleId, l.buyer, l.gstin, l.placeOfSupply, l.hsn, l.rate, l.taxable, l.cgst, l.sgst, l.igst])]);
    };

    /* ---- invoices and credit notes, as the server kept them ---- */
    async function papers(id, kind) {
      const { sheets } = await P.send('GET', `papers/${encodeURIComponent(id)}?${new URLSearchParams({ kind })}`);
      showDoc(kind === 'credit' ? 'Credit note' : 'Invoice', sheets);
    }
    app.actions['doc-invoice'] = (el) => papers(el.dataset.id, 'invoice');
    app.actions['doc-credit'] = (el) => papers(el.dataset.id, 'credit');

    /* ---- royalties ---- */
    const accountOf = (authorId) => store.royalties.find((r) => r.authorId === authorId);
    const copiesOf = (s) => s.rows.reduce((n, r) => n + r.copies, 0);
    const royalties = () => {
      const rows = D.AUTHORS.map((a) => ({ a, account: accountOf(a.id) })).filter((r) => r.account);
      const sum = (key) => money(rows.reduce((n, { account }) => n + account.statement[key], 0));
      return `${head('Royalties', 'Earned on copies delivered to readers, downloaded, or paid for by bookshops')}
        ${cells([['Earned', sum('earned'), 'All authors, all time'], ['Set against advances', sum('recouped'), 'Not paid out'], ['To pay', sum('payable'), 'After tax deducted'], ['Advances still unearned', sum('unearned'), 'Against future sales']])}
        <div class="after-strip">${table([['Author'], ['Earned', 'r'], ['Advance', 'r hide-md'], ['Paid', 'r hide-sm'], ['To pay', 'r']],
        rows.map(({ a, account: { statement: s, rates, advance } }) => {
          const note = rates ? plural(copiesOf(s), 'copy', 'copies') : `No contract yet${s.waiting ? `, ${plural(s.waiting.copies, 'copy', 'copies')} sold` : ''}`;
          return `<tr data-open="royalty:${esc(a.id)}"><td>${opener(`royalty:${a.id}`, esc(a.name), note)}</td><td class="r num">${money(s.earned)}</td><td class="r num hide-md">${advance ? money(advance) : '–'}</td><td class="r num hide-sm">${s.paid ? money(s.paid) : '–'}</td><td class="r num">${s.payable ? money(s.payable) : '–'}</td></tr>`;
        }), 'No authors yet.')}</div>`;
    };
    const statementTable = (s, cls = '') => `<table class="${cls}"><thead><tr><th>Book</th><th class="r">Copies</th><th class="r">Rate</th><th class="r">Royalty</th></tr></thead><tbody>${
      s.rows.map((r) => `<tr><td>${esc(r.title)}<span class="cell-sub">${label(r.format)}, ${rs(r.value)} paid</span></td><td class="r num">${r.copies}</td><td class="r num">${r.rate}%</td><td class="r num">${money(r.royalty)}</td></tr>`).join('') || '<tr><td colspan="4">Nothing earned yet.</td></tr>'}</tbody></table>`;
    const statementTotals = (s) => `<div class="totals num"><span>Royalty earned</span><span>${money(s.earned)}</span>${s.recouped ? `<span>Set against advance</span><span>−${money(s.recouped)}</span>` : ''}${s.paid ? `<span>Already paid</span><span>−${money(s.paid)}</span>` : ''}<span>Tax deducted (${s.tdsRate}%)</span><span>−${money(s.tds)}</span><span class="grand">To pay</span><span class="grand">${money(s.payable)}</span></div>`;
    const payoutList = (list) => list.map((p) => `<div class="line-item"><span><span class="cell-main num">${esc(p.reference)}</span><span class="cell-sub">${longDay(p.date)}, after ${money(p.tds)} tax</span></span><span class="num">${money(p.net)}</span></div>`).join('');
    app.drawers.royalty = (id) => {
      const a = D.authorById(id);
      const account = accountOf(id);
      if (!a || !account) return;
      const { statement: s, rates, payouts, advance } = account;
      const starts = rates ? rates.startsOn : s.waiting ? s.waiting.since : dateOf(new Date());
      const waiting = s.waiting ? `<p class="hint">${plural(s.waiting.copies, 'copy was', 'copies were')} sold from ${longDay(s.waiting.since)}, before ${rates ? 'these rates start' : 'a contract was entered'}. Nothing is counted for them yet.</p>` : '';
      showDrawer(esc(a.name), `<div class="section">${statementTable(s, 'flat')}${statementTotals(s)}${waiting}</div>
        ${s.payable ? `<form class="section form" data-form="payout" data-id="${esc(id)}" novalidate><h3>Record a payment</h3><p class="hint">Send ${money(s.payable)} from your bank first, then write it down here.</p>
          <div class="form-row">${textField('Amount paid, ₹', 'amount', s.payable, 'inputmode="numeric"')}${textField('Bank reference (UTR)', 'reference', '', 'maxlength="30"')}</div>${formEnd('Record payment')}</form>` : ''}
        ${payouts.length ? `<div class="section"><h3>Paid</h3>${payoutList(payouts)}</div>` : ''}
        <form class="section form" data-form="contract" data-id="${esc(id)}" novalidate><h3>Contract</h3>
          <div class="form-row three">${['hardcover', 'paperback', 'ebook'].map((f) => textField(`${label(f)}, %`, f, rates ? rates[f] : '', 'inputmode="decimal"')).join('')}</div>
          <div class="form-row">${textField('Rates apply from', 'startsOn', starts, 'type="date"')}${textField('Advance paid, ₹', 'advance', advance || '', 'inputmode="numeric"')}</div>
          <p class="hint">When rates change, give the day the new ones start. Copies sold before it keep the old rates.</p>${formEnd('Save contract')}</form>`,
      `<button type="button" class="btn" data-action="doc-statement" data-id="${esc(id)}">Statement</button>`, true);
    };
    app.forms.contract = async (form) => {
      const rate = (name) => { const text = value(form, name); if (!text) throw new RangeError('Enter a royalty rate for each edition. Use 0 where nothing is paid'); return Number(text.replace('%', '')); };
      await P.send('PUT', `royalty-contracts/${form.dataset.id}`, { body: { hardcover: rate('hardcover'), paperback: rate('paperback'), ebook: rate('ebook'), advance: number(form, 'advance'), startsOn: value(form, 'startsOn') } });
      return 'Contract saved';
    };
    app.forms.payout = async (form) => {
      await P.send('POST', `royalty-payouts/${form.dataset.id}`, { body: { amount: number(form, 'amount'), reference: value(form, 'reference') } });
      return 'Payment recorded';
    };
    const statementDoc = (authorId) => {
      const a = D.authorById(authorId);
      const account = accountOf(authorId);
      if (!a || !account) return;
      const { address } = store.business.settings || {};
      showDoc('Royalty statement', `<article class="sheet"><header class="sheet-top"><div><h2>Royalty statement</h2><p>Up to ${longDay(new Date())}</p></div><div class="sheet-seller"><strong>Inked Feather Publication</strong>${address ? `<br>${esc(address)}` : ''}</div></header>
        <div class="sheet-parties"><div><h3>Author</h3><p class="sheet-big">${esc(a.name)}<br>${esc(a.from)}</p></div></div>
        ${statementTable(account.statement)}${statementTotals(account.statement)}
        <p class="sheet-note">Worked out on the price paid for each copy. Books sent back and cancelled orders are not counted.</p></article>`);
    };
    app.actions['doc-statement'] = (el) => statementDoc(el.dataset.id);
    /* An author was only ever given their own account, whatever a page asks for. */
    app.actions['doc-mystatement'] = () => statementDoc(me().authorId);

    const mine = () => {
      const a = D.authorById(me().authorId);
      const account = accountOf(me().authorId);
      if (!a || !account) return head('Your books', 'No author is linked to this sign-in yet');
      const { statement: s, payouts, rates } = account;
      const of = (id, key) => s.rows.filter((r) => r.bookId === id).reduce((n, r) => n + r[key], 0);
      return `${head('Your books and royalties', `${esc(a.name)}. Counted on copies delivered, downloaded, or paid for by bookshops.`, '<button type="button" class="btn" data-action="doc-mystatement">Print statement</button>')}
        ${cells([['Earned', money(s.earned), 'All time'], ['Set against advance', money(s.recouped), `${money(s.unearned)} still to earn back`], ['Paid so far', money(s.paid), 'Before tax deducted'], ['To be paid', money(s.payable), `After ${s.tdsRate}% tax deducted`]])}
        <div class="after-strip">${table([['Book'], ['In the store', 'hide-sm'], ['Copies sold', 'r'], ['Royalty', 'r']],
        D.booksBy(a).map((b) => `<tr><td>${bookCell(b.id, b.title, '')}</td><td class="hide-sm">${b.status === 'draft' ? 'Not yet' : 'Live'}</td><td class="r num">${of(b.id, 'copies')}</td><td class="r num">${money(of(b.id, 'royalty'))}</td></tr>`), 'No books yet.')}</div>
        ${payouts.length ? `<section class="panel after-strip"><div class="panel-head"><h2>Payments to you</h2></div>${payoutList(payouts)}</section>` : ''}
        ${rates ? '' : '<p class="hint">Your contract has not been entered yet, so no royalty is shown.</p>'}`;
    };

    /* ---- print runs ---- */
    const RUNS = [['ordered', 'On order', 'Nothing is on order.'], ['received', 'Received', 'No print run has arrived yet.'], ['cancelled', 'Cancelled', 'No print run was cancelled.']];
    const printruns = () => {
      const tab = ui.printruns.tab;
      return `${head('Print runs', 'Copies on order from printers. They go on sale when you receive them.', add('new-run', 'New print run'))}
        ${tabs('printruns', tab, RUNS.map(([key, text]) => [key, text, store.printRuns.filter((r) => r.status === key).length]))}
        ${table([['Book'], ['Printer', 'hide-md'], ['Due', 'hide-sm'], ['Copies', 'r'], ['Cost', 'r hide-sm'], ['<span class="sr-only">Actions</span>', 'r']],
        store.printRuns.filter((r) => r.status === tab).map((r) => `<tr><td>${bookCell(r.bookId, r.title, `${esc(r.id)} · ${label(r.format)}`)}</td><td class="hide-md">${esc(r.printer)}</td><td class="hide-sm num">${day(r.due)}</td><td class="r num">${(r.received || r.qty).toLocaleString('en-IN')}${r.received && r.received !== r.qty ? `<span class="cell-sub">of ${r.qty.toLocaleString('en-IN')}</span>` : ''}</td><td class="r num hide-sm">${money(Math.round(r.qty * r.unitCost))}</td>
          <td class="r">${r.status === 'ordered' ? `<button type="button" class="link" data-action="open" data-target="receive:${esc(r.id)}">Receive</button>` : ''}</td></tr>`), RUNS.find(([key]) => key === tab)[2])}`;
    };
    app.drawers['new-run'] = () => showDrawer('New print run', `<form class="section form" data-form="run" novalidate>${bookChoice('book', 'Book')}
      <div class="form-row">${formatChoice('format')}${textField('Copies', 'qty', '', 'inputmode="numeric"')}</div>
      ${textField('Printer', 'printer', '', 'maxlength="80"')}<div class="form-row">${textField('Cost per copy, ₹', 'cost', '', 'inputmode="decimal"')}${textField('Due on', 'due', '', 'type="date"')}</div>${formEnd('Save print run')}
      <p class="hint">This keeps a record. It does not contact the printer.</p></form>`);
    app.forms.run = async (form) => {
      if (!value(form, 'book')) throw new RangeError('Choose the book');
      await P.send('POST', 'print-runs', { body: { bookId: value(form, 'book'), format: value(form, 'format'), qty: number(form, 'qty'), printer: value(form, 'printer'), unitCost: number(form, 'cost'), due: value(form, 'due') } });
      ui.printruns.tab = 'ordered';
      return 'Print run saved';
    };
    app.drawers.receive = (id) => {
      const r = store.printRuns.find((x) => x.id === id);
      if (!r || r.status !== 'ordered') return;
      showDrawer(`Receive ${esc(r.id)}`, `<form class="section form" data-form="receive" data-id="${esc(r.id)}" novalidate><p class="cell-main">${esc(r.title)}, ${label(r.format)}. ${plural(r.qty, 'copy', 'copies')} ordered.</p>
        <p class="hint">Count the copies and say how many went to each warehouse.</p>
        <div class="form-row">${D.WAREHOUSES.map((w) => textField(esc(w.city), `at-${esc(w.id)}`, '', 'inputmode="numeric" placeholder="0"')).join('')}</div>${formEnd('Add to stock')}</form>`,
      `<button type="button" class="btn btn-danger" data-action="run-cancel" data-id="${esc(r.id)}">Cancel print run</button>`);
    };
    app.forms.receive = async (form) => {
      await P.send('POST', `print-receipts/${form.dataset.id}`, { body: { split: Object.fromEntries(D.WAREHOUSES.map((w) => [w.id, number(form, `at-${w.id}`)])) } });
      return 'Copies added to stock';
    };
    app.actions['run-cancel'] = async (el) => {
      const { id } = el.dataset;
      await change(`print-cancel/${id}`, {}, 'Print run cancelled');
      app.closeDrawer();
    };

    /* ---- trade orders ---- */
    const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
    const TRADE = { enquiry: ['is-amber', 'Enquiry'], quoted: ['is-blue', 'Quoted'], confirmed: ['is-blue', 'Confirmed'], dispatched: ['is-blue', 'Dispatched'], paid: ['is-green', 'Paid'], cancelled: ['', 'Cancelled'] };
    const NEXT = { enquiry: ['quoted', 'Mark quote sent'], quoted: ['confirmed', 'Mark confirmed'], confirmed: ['dispatched', 'Mark dispatched'] };
    const closed = (t) => ['paid', 'cancelled'].includes(t.status);
    const trade = () => {
      const tab = ui.trade.tab;
      const list = store.trade.filter((t) => closed(t) === (tab === 'done'));
      return `${head('Trade orders', 'Bookshops, libraries and bulk buyers', add('new-trade', 'New trade order'))}
        ${tabs('trade', tab, [['open', 'Open', store.trade.filter((t) => !closed(t)).length], ['done', 'Closed', store.trade.filter(closed).length]])}
        ${table([['Buyer'], ['City', 'hide-md'], ['Copies', 'r hide-sm'], ['Discount', 'r hide-md'], ['Value', 'r'], ['State', '']],
        list.map((t) => `<tr data-open="trade:${esc(t.id)}"><td>${opener(`trade:${t.id}`, esc(t.shop), esc(t.id))}</td><td class="hide-md">${esc(t.city)}</td><td class="r num hide-sm">${t.lines.reduce((n, l) => n + l.qty, 0)}</td><td class="r num hide-md">${t.discount}%</td><td class="r num">${rs(t.total)}</td><td>${tag(...TRADE[t.status])}</td></tr>`), tab === 'open' ? 'No trade order is open.' : 'No trade order is closed yet.')}`;
    };
    app.drawers.trade = (id) => {
      const t = store.trade.find((x) => x.id === id);
      if (!t) return;
      const [next, text] = NEXT[t.status] || [];
      const pay = t.status !== 'dispatched' ? '' : allowed('payments.record')
        ? `<form class="section form" data-form="trade-paid" data-id="${esc(t.id)}" novalidate><h3>Payment</h3>${textField('Bank reference (UTR)', 'reference', '', 'maxlength="30"')}${formEnd(`Record ${rs(t.total)} received`)}</form>`
        : '<div class="section"><p class="hint">Accounts will record the payment when it arrives.</p></div>';
      showDrawer(esc(t.shop), `<div class="section">${tag(...TRADE[t.status])}</div>${pay}
        <div class="section"><h3>Books</h3>${t.lines.map((l) => `<div class="line-item">${thumb(l.bookId)}<span><span class="cell-main">${esc(l.title)}</span><span class="cell-sub">${label(l.format)} · ${l.qty} × ${money(l.unit)}</span></span><span class="num">${money(l.qty * l.unit)}</span></div>`).join('')}
          <div class="totals num"><span>Trade discount</span><span>${t.discount}%</span><span class="grand">Value</span><span class="grand">${rs(t.total)}</span></div></div>
        <div class="section"><h3>Buyer</h3><dl class="kv"><dt>Order</dt><dd>${esc(t.id)}, ${longDay(t.placed)}</dd><dt>Email</dt><dd class="wrap"><a class="link" href="mailto:${esc(t.email)}">${esc(t.email)}</a></dd><dt>Address</dt><dd>${esc(t.address)}, ${esc(t.city)}, ${esc(t.state)} ${esc(t.pincode)}</dd><dt>GSTIN</dt><dd>${esc(t.gstin || '–')}</dd>${t.reference ? `<dt>Paid</dt><dd class="num">${esc(t.reference)}</dd>` : ''}</dl></div>`,
      `<span class="foot-start">${t.invoice ? `<button type="button" class="btn" data-action="doc-invoice" data-id="${esc(t.id)}">Invoice</button>` : ''}${NEXT[t.status] ? `<button type="button" class="btn btn-danger" data-action="trade-cancel" data-id="${esc(t.id)}">Cancel order</button>` : ''}</span>
      ${next ? `<button type="button" class="btn btn-primary" data-action="trade-next" data-id="${esc(t.id)}" data-to="${next}">${text}</button>` : ''}`);
    };
    app.actions['trade-next'] = (el) => { const { id, to } = el.dataset; return change(`trade-steps/${id}`, { to }, to === 'dispatched' ? 'Dispatched. The copies are off the shelves' : 'Trade order updated', () => app.drawers.trade(id)); };
    app.actions['trade-cancel'] = (el) => { const { id } = el.dataset; return change(`trade-cancel/${id}`, {}, 'Trade order cancelled', () => app.drawers.trade(id)); };
    app.forms['trade-paid'] = async (form) => {
      await P.send('POST', `trade-steps/${form.dataset.id}`, { body: { to: 'paid', reference: value(form, 'reference') } });
      return 'Payment recorded';
    };
    const ROWS = [0, 1, 2];
    app.drawers['new-trade'] = () => showDrawer('New trade order', `<form class="section form" data-form="trade" novalidate><h3>Buyer</h3>
      <div class="form-row">${textField('Shop or library', 'shop', '', 'maxlength="80"')}${textField('Email', 'email', '', 'type="email" maxlength="120"')}</div>
      ${textField('Address', 'address', '', 'maxlength="200"')}
      <div class="form-row three">${textField('City', 'city', '', 'maxlength="60"')}<label>State<select class="select" name="state"><option value="">Choose</option>${STATES.map((s) => `<option>${s}</option>`).join('')}</select></label>${textField('Pincode', 'pincode', '', 'inputmode="numeric" maxlength="6"')}</div>
      ${textField('GSTIN, if they have one', 'gstin', '', 'maxlength="15"')}
      <h3>Books</h3>${ROWS.map((i) => `<div class="form-row three trade-line">${bookChoice(`book${i}`, `Book ${i + 1}`)}${formatChoice(`format${i}`)}${textField('Copies', `qty${i}`, '', 'inputmode="numeric"')}</div>`).join('')}
      ${textField('Trade discount, %', 'discount', '35', 'inputmode="numeric"')}${formEnd('Save order')}</form>`, '', true);
    app.forms.trade = async (form) => {
      const lines = ROWS.map((i) => ({ bookId: value(form, `book${i}`), format: value(form, `format${i}`), qty: number(form, `qty${i}`) })).filter((l) => l.bookId || l.qty);
      if (lines.some((l) => !l.bookId || !l.qty)) throw new RangeError('Each book needs a number of copies');
      const buyer = Object.fromEntries(['shop', 'email', 'address', 'city', 'state', 'pincode', 'gstin'].map((name) => [name, value(form, name)]));
      await P.send('POST', 'trade-orders', { body: { ...buyer, discount: number(form, 'discount'), lines } });
      ui.trade.tab = 'open';
      return 'Trade order saved';
    };

    /* ---- manuscripts ---- */
    const SCRIPT = { new: ['is-amber', 'New', 'No new manuscripts.'], reading: ['is-blue', 'Reading', 'No one is reading a manuscript.'], offer: ['is-green', 'Offer made', 'No offers yet.'], declined: ['', 'Declined', 'None declined.'] };
    const stateOf = (s) => tag(...SCRIPT[s.status].slice(0, 2));
    const scripts = () => {
      const tab = ui.submissions.tab;
      return `${head('Submissions', 'Manuscripts sent in from the store’s “Getting published” page')}
        ${tabs('submissions', tab, Object.entries(SCRIPT).map(([key, [, text]]) => [key, text, store.submissions.filter((s) => s.status === key).length]))}
        ${table([['Manuscript'], ['Writer', 'hide-sm'], ['Kind', 'hide-md'], ['Words', 'r hide-sm'], ['Received', 'r']],
        store.submissions.filter((s) => s.status === tab).map((s) => `<tr data-open="script:${esc(s.id)}"><td class="wrap">${opener(`script:${s.id}`, esc(s.title), esc(s.id))}</td><td class="hide-sm">${esc(s.name)}</td><td class="hide-md">${esc(s.genre)}</td><td class="r num hide-sm">${s.words.toLocaleString('en-IN')}</td><td class="r num">${day(s.at)}</td></tr>`), SCRIPT[tab][2])}`;
    };
    const sizeOf = (bytes) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
    app.drawers.script = (id) => {
      const s = store.submissions.find((x) => x.id === id);
      if (!s) return;
      const open = ['new', 'reading'].includes(s.status);
      showDrawer(esc(s.title), `<div class="section">${stateOf(s)}</div><div class="section"><dl class="kv"><dt>Writer</dt><dd>${esc(s.name)}</dd><dt>Email</dt><dd class="wrap"><a class="link" href="mailto:${esc(s.email)}">${esc(s.email)}</a></dd><dt>Kind</dt><dd>${esc(s.genre)}, ${s.words.toLocaleString('en-IN')} words</dd><dt>Received</dt><dd>${longDay(s.at)}</dd></dl>
          <div class="after-strip"><a class="btn" href="/api/admin/manuscripts/${encodeURIComponent(s.id)}" download>${icon('download')}Download ${esc(s.kind)}, ${sizeOf(s.size)}</a></div></div>
        <div class="section"><h3>Synopsis</h3><p class="prose">${esc(s.synopsis)}</p></div>
        ${open ? `<form class="section form" data-form="script" data-id="${esc(s.id)}" novalidate><h3>Decision</h3><label>What happens next<select class="select" name="status">${s.status === 'new' ? '<option value="reading">Start reading</option>' : ''}<option value="offer">Make an offer</option><option value="declined">Decline</option></select></label>
          <label>Note to the writer<textarea name="note" rows="5" maxlength="1000"></textarea></label><p class="hint">An offer or a refusal emails this note to ${esc(s.email)}. It can be sent once. Starting to read sends nothing.</p>${formEnd('Save decision')}</form>` : s.note ? `<div class="section"><h3>Note sent</h3><p class="prose">${esc(s.note)}</p></div>` : ''}`);
    };
    app.forms.script = async (form) => {
      const status = value(form, 'status');
      await P.send('POST', `submissions/${form.dataset.id}`, { body: { status, note: value(form, 'note') } });
      ui.submissions.tab = status;
      return status === 'reading' ? 'Marked as being read' : 'Saved. The writer has been emailed';
    };

    Object.assign(app.PAGE_VIEWS, { reports, gst, royalties, mine, printruns, trade, submissions: scripts });
    delete app.LISTS.reports;
    Object.assign(app.FORM_PERMS, { 'trade-paid': 'payments.record' });
    Object.assign(app.ACTION_PERMS, { 'run-cancel': 'print', 'doc-invoice': '' });
  };
})(window);
