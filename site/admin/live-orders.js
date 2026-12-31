/* Orders, returns, refunds and courier cash on the real server. Each button asks the server, which checks the role, keeps the
   rules, tells the customer and answers with what is really saved. Without a server the sample screens in admin.js are used. */
(function (root) {
  'use strict';

  root.IFLiveOrders = function install(app) {
    const { A, D, P, store, esc, courierName, courierOptions, payName, money, day, time, thumb, textField, showDrawer, allowed, toast, render, statusTag, warehouse, billable, packable } = app;
    const orderOf = (id) => store.orders.find((o) => o.id === id);
    const cityOf = (id) => (warehouse(id) || { city: id }).city;
    const formatOf = (line) => `${D.FORMATS[line.format].label}${line.qty > 1 ? ` × ${line.qty}` : ''}`;
    const button = (action, label, o, { tone = '', key = '', need = '' } = {}) => (allowed(need) ? `<button type="button" class="btn ${tone}" data-action="${action}" data-id="${o.id}" data-key="${key}">${label}</button>` : '');
    const opens = (target, label, tone = '') => `<button type="button" class="btn ${tone}" data-action="open" data-target="${target}">${label}</button>`;
    const error = '<p class="error" role="alert"></p>';

    /* Whatever the server answers, the screen then shows what is saved, so a refused change never looks done. */
    async function change(o, path, body, message) {
      try { await P.send('POST', path, { body }); } finally {
        render();
        /* Answered from the overview, there is no panel to redraw. */
        if (document.getElementById('drawer').open) app.drawers.order(o.id);
      }
      toast(message);
    }

    /* ---- the parts of an order's panel ---- */
    const shipForm = (o) => `<form class="section form" data-form="ship" data-id="${o.id}" novalidate><h3>Hand over to courier</h3>
      ${o.warehouses.map((id) => `<div class="parcel" role="group" aria-label="Parcel from ${esc(cityOf(id))}">${o.warehouses.length > 1 ? `<p class="cell-main">Parcel from ${esc(cityOf(id))}</p>` : ''}
        <div class="form-row"><label>Courier<select class="select" name="courier-${id}">${courierOptions()}</select></label>
          ${textField('Tracking number', `tracking-${id}`, '', 'maxlength="30"')}</div>
        ${textField('Tracking link, if the courier gives one', `link-${id}`, '', 'type="url" inputmode="url" placeholder="https://"')}</div>`).join('')}
      ${error}<div><button type="submit" class="btn btn-primary">Mark shipped</button></div></form>`;

    /* Booking spends money from the Shiprocket wallet, so it is a button staff press, never done on its own. */
    const booking = (o) => {
      const done = (o.bookings || []).filter((b) => b.tracking);
      if (!o.canBook && !done.length) return '';
      const rows = done.map((b) => `<div class="line-item"><span class="lead"><span class="cell-main">${esc(b.courier)}</span><span class="cell-sub num">${esc(b.tracking)}</span></span>${/^https:/.test(b.labelUrl) ? `<a class="btn" href="${esc(b.labelUrl)}" target="_blank" rel="noopener">Label</a>` : ''}</div>`).join('');
      return `<div class="section"><h3>Shiprocket</h3>${rows}${o.canBook && allowed('orders.fulfil') ? `<div>${button('book-courier', done.length ? 'Check the booking' : 'Book courier', o, { tone: 'btn-primary', need: 'orders.fulfil' })}</div><p class="hint">This charges your Shiprocket wallet and asks the courier to collect. The order is marked shipped once they have it.</p>` : ''}</div>`;
    };
    const parcels = (o) => `<div class="section"><h3>${o.shipments.length > 1 ? 'Parcels' : 'Parcel'}</h3>${o.shipments.map((p) => `<div class="line-item"><span class="lead"><span class="cell-main">${courierName(p.courier)}</span><span class="cell-sub num">${esc(p.tracking)}${o.shipments.length > 1 ? ` · from ${esc(cityOf(p.warehouseId))}` : ''}</span></span>
      ${p.url ? `<a class="link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Track</a>` : ''}</div>`).join('')}</div>`;

    function returnCard(o, r) {
      const about = `<div class="line-item">${thumb(r.bookId)}<span class="lead"><span class="cell-main">${esc(r.title)}</span><span class="cell-sub">${formatOf(r)} · ${esc(r.reason)}</span></span></div>${r.note ? `<p class="said">“${esc(r.note)}”</p>` : ''}`;
      if (r.status === 'requested') {
        if (!allowed('orders.manage')) return `<div class="section"><h3>Return request</h3>${about}</div>`;
        return `<form class="section form" data-form="reject" data-id="${o.id}" data-key="${r.key}" novalidate><h3>Return request</h3>${about}
          ${textField('Reply to the customer, if you are rejecting it', 'reason', '', 'maxlength="300"')}${error}
          <div class="actions"><button type="submit" class="btn btn-danger">Reject return</button>${button('return-approve', 'Approve return', o, { tone: 'btn-primary', key: r.key })}</div></form>`;
      }
      if (r.status === 'approved') {
        const line = o.lines.find((l) => l.bookId === r.bookId && l.format === r.format) || {};
        return `<div class="section form"><h3>Return approved, waiting for the parcel</h3>${about}
          ${allowed('orders.fulfil') ? `<label class="check-line"><input type="checkbox" data-restock="${r.key}" ${/damaged/i.test(r.reason) ? '' : 'checked'}> Put ${r.qty > 1 ? 'the copies' : 'the copy'} back into ${esc(cityOf(line.warehouseId))} stock</label>` : '<p>The warehouse marks it received.</p>'}
          <div class="actions">${button('return-receive', 'Parcel received', o, { tone: 'btn-primary', key: r.key, need: 'orders.fulfil' })}${button('return-close', 'It never came', o, { key: r.key, need: 'orders.manage' })}</div></div>`;
      }
      if (r.status === 'received' && r.resolution === 'replacement') {
        return `<form class="section form" data-form="replacement" data-id="${o.id}" data-key="${r.key}" novalidate><h3>Returned, replacement to send</h3>${about}
          ${allowed('orders.fulfil') ? `<div class="form-row">${textField('Courier', 'courier', '', 'maxlength="60" placeholder="Delhivery"')}${textField('Tracking number', 'tracking', '', 'maxlength="40"')}</div>${error}
          <div class="actions">${button('return-refund', 'Refund instead', o, { key: r.key, need: 'orders.manage' })}<button type="submit" class="btn btn-primary">Send replacement</button></div>` : '<p>The warehouse sends it.</p>'}</form>`;
      }
      const ended = { replaced: 'Returned and replaced', received: 'Returned, refund due', refunded: 'Returned and refunded', rejected: 'Return rejected', closed: 'Return closed, no parcel came' }[r.status];
      return `<div class="section"><h3>${ended}</h3>${about}${r.rejected ? `<p class="said">You replied: ${esc(r.rejected)}</p>` : ''}</div>`;
    }

    /* Where the customer asked for the money, ready to copy into a bank app. */
    function payTo(o, r) {
      if (!r.payTo) return `<p>We have no UPI ID or bank account for this refund. Ask the customer${o.phone ? ` on ${esc(o.phone)}` : ''}.</p>`;
      const rows = r.payTo.kind === 'bank' ? [['Name', r.payTo.name], ['Account number', r.payTo.account], ['IFSC code', r.payTo.ifsc]] : [['UPI ID', r.payTo.upi]];
      return `<dl class="kv">${rows.map(([label, value]) => `<dt>${label}</dt><dd class="num">${esc(value)}</dd>`).join('')}</dl>`;
    }

    function refundCard(o, r) {
      if (r.status === 'done') return `<div class="section"><h3>Refund sent</h3><p class="num">${money(r.amount)}${r.reference ? ` · ${esc(r.reference)}` : ` to the original ${esc(o.payment)} payment`}</p></div>`;
      if (!allowed('orders.refund')) return `<div class="section"><h3>Refund due</h3><p class="num">${money(r.amount)}. Accounts will send it.</p></div>`;
      const failed = r.status === 'failed' ? '<p>The last try did not go through.</p>' : '';
      if (!r.byHand) return `<div class="section form"><h3>Refund due</h3>${failed}<p class="num">${money(r.amount)} to the original ${esc(o.payment)} payment.</p><div>${button('order-refund', `Refund ${money(r.amount)}`, o, { tone: 'btn-primary', key: r.id })}</div></div>`;
      return `<form class="section form" data-form="refund" data-id="${o.id}" data-key="${r.id}" novalidate><h3>Refund due</h3>
        <p class="num">This order was paid in cash. Send ${money(r.amount)} to the customer by UPI or bank transfer, then record it here.</p>${payTo(o, r)}
        ${textField('Bank reference (UTR)', 'reference', '', 'maxlength="30"')}${error}<div><button type="submit" class="btn btn-primary">Record ${money(r.amount)} refund</button></div></form>`;
    }

    const history = (o) => `<div class="section"><h3>History</h3><ol class="order-log">${[...o.events].reverse().map((e) => `<li><span>${esc(e.what)}${e.who ? `<small>${esc(e.who)}</small>` : ''}</span><time class="num" datetime="${e.at}">${day(e.at)}, ${time(e.at)}</time></li>`).join('')}</ol></div>`;

    app.drawers.order = (id) => {
      const o = orderOf(id);
      if (!o) { toast('That order is not in this list'); return; }
      const reached = A.FLOW.indexOf(['return_requested', 'return_approved', 'return_received', 'refunded'].includes(o.status) && !o.voided && !o.undelivered && !o.cancelled ? 'delivered' : o.status);
      const mayPack = o.status === 'paid' && o.warehouse;
      const foot = [
        `<span class="foot-start">${o.invoice ? button('doc-invoice', 'Invoice', o, { need: 'orders.view' }) : ''}${o.creditNotes.length ? button('doc-credit', o.creditNotes.length > 1 ? 'Credit notes' : 'Credit note', o, { need: 'orders.refund' }) : ''}${packable(o) ? button('doc-slip', 'Packing slip', o, { need: 'orders.fulfil' }) : ''}</span>`,
        A.CANCELLABLE.includes(o.status) && allowed('orders.manage') ? opens(`cancel-order:${o.id}`, 'Cancel order', 'btn-danger') : '',
        o.status === 'shipped' && allowed('orders.fulfil') ? opens(`came-back:${o.id}`, 'Came back') : '',
        mayPack ? button('order-next', 'Mark packed', o, { tone: 'btn-primary', need: 'orders.fulfil' }) : '',
        o.status === 'shipped' ? button('order-next', 'Mark delivered', o, { tone: 'btn-primary', need: 'orders.fulfil' }) : '',
      ].join('');
      const place = o.pincode ? `${esc(o.street)}, ${esc(o.city)}, ${esc(o.state)} ${esc(o.pincode)}` : 'E-book download, nothing to send';
      showDrawer(o.id, `<div class="section">${statusTag(o.status)}</div>
        ${reached >= 0 && o.warehouse ? `<div class="section"><div class="steps">${A.FLOW.map((step, i) => `<span class="step ${i <= reached ? 'done' : ''}">${i || o.payment !== 'Cash on delivery' ? step : 'confirmed'}</span>`).join('')}</div></div>` : ''}
        ${o.cancelled ? `<div class="section"><h3>Why it was cancelled</h3><p>${esc(o.cancelled.reason)}${o.cancelled.note ? `: ${esc(o.cancelled.note)}` : ''}</p></div>` : ''}
        ${o.returns.map((r) => returnCard(o, r)).join('')}${o.refunds.map((r) => refundCard(o, r)).join('')}
        ${booking(o)}${o.status === 'packed' && allowed('orders.fulfil') && !(o.bookings || []).length ? shipForm(o) : ''}${o.shipments.length ? parcels(o) : ''}
        <div class="section"><h3>Items</h3>${o.lines.map((l) => `<div class="line-item">${thumb(l.bookId)}<span><span class="cell-main">${esc(l.title)}</span><span class="cell-sub">${D.FORMATS[l.format].label} · Qty ${l.qty}${o.warehouses.length > 1 && l.warehouseId ? ` · ${esc(cityOf(l.warehouseId))}` : ''}</span></span><span class="num">${money(l.unit * l.qty)}</span></div>`).join('')}
          <div class="totals num"><span>Subtotal</span><span>${money(o.subtotal)}</span>${o.discount ? `<span>Discount${o.coupon ? ` (${esc(o.coupon)})` : ''}</span><span>−${money(o.discount)}</span>` : ''}${o.warehouse ? `<span>Shipping</span><span>${o.shipping ? money(o.shipping) : 'Free'}</span>` : ''}<span class="grand">Total</span><span class="grand">${money(o.total)}</span></div></div>
        <div class="section"><h3>Customer</h3><dl class="kv"><dt>Name</dt><dd>${esc(o.customer)}</dd><dt>Phone</dt><dd class="num"><a class="link" href="tel:+91${esc(o.phone)}">${esc(o.phone)}</a></dd><dt>Email</dt><dd class="wrap"><a class="link" href="mailto:${esc(o.email)}">${esc(o.email)}</a></dd>
          <dt>Address</dt><dd class="num">${place}</dd>${o.warehouse ? `<dt>Ships from</dt><dd>${o.warehouses.map((w) => esc(cityOf(w))).join(' and ')}</dd>` : ''}${o.promisedBy && ['pending_payment', 'paid', 'packed', 'shipped'].includes(o.status) ? `<dt>Promised by</dt><dd class="num">${day(o.promisedBy)}</dd>` : ''}</dl></div>
        <div class="section"><h3>Payment</h3><dl class="kv"><dt>Method</dt><dd>${payName(o.payment)}</dd><dt>Placed</dt><dd class="num">${day(o.placed)}, ${time(o.placed)}</dd>${o.remittance ? `<dt>Courier paid</dt><dd class="num">${esc(o.remittance.reference)}</dd>` : ''}</dl></div>
        ${history(o)}`, foot);
    };

    /* ---- steps that cannot be undone are explained first ---- */
    app.drawers['cancel-order'] = (id) => {
      const o = orderOf(id);
      if (!o) return;
      const paidBack = o.status !== 'pending_payment' && o.payment !== 'Cash on delivery';
      showDrawer(`Cancel ${o.id}`, `<form class="section form" data-form="cancel-order" data-id="${o.id}" novalidate><p class="num">The copies go back on sale${paidBack ? ` and ${money(o.total)} becomes due to the customer` : ''}. This cannot be undone.</p>
        <label>Reason. The customer is told this<textarea name="reason" rows="3" maxlength="300"></textarea></label>${error}
        <div class="actions"><button type="submit" class="btn btn-danger">Cancel order</button>${opens(`order:${o.id}`, 'Go back')}</div></form>`);
    };
    app.drawers['came-back'] = (id) => {
      const o = orderOf(id);
      if (!o) return;
      const paidBack = o.payment !== 'Cash on delivery';
      showDrawer(`${o.id} came back`, `<form class="section form" data-form="came-back" data-id="${o.id}" novalidate><p class="num">Use this once the undelivered parcel is back in the warehouse. The copies go back on sale${paidBack ? `, ${money(o.total)} becomes due to the customer` : ''} and the customer is emailed. This cannot be undone.</p>
        ${error}<div class="actions"><button type="submit" class="btn btn-primary">The parcel is back</button>${opens(`order:${o.id}`, 'Go back')}</div></form>`);
    };

    /* ---- forms ---- */
    const field = (form, name) => form.elements[name].value.trim();
    Object.assign(app.forms, {
      async ship(form) {
        const o = orderOf(form.dataset.id);
        const body = o.warehouses.map((id) => ({ warehouseId: id, courier: field(form, `courier-${id}`), tracking: field(form, `tracking-${id}`), ...(field(form, `link-${id}`) ? { trackingUrl: field(form, `link-${id}`) } : {}) }));
        await P.send('POST', `order-parcels/${o.id}`, { body: { parcels: body } });
        return `${o.id} is on its way`;
      },
      async replacement(form) {
        await P.send('POST', `return-replacements/${form.dataset.key}`, { body: { courier: field(form, 'courier'), tracking: field(form, 'tracking') } });
        return 'Replacement marked as sent';
      },
      async reject(form) {
        await P.send('POST', `return-decisions/${form.dataset.key}`, { body: { to: 'rejected', reason: field(form, 'reason') } });
        return 'Return rejected';
      },
      async refund(form) {
        await P.send('POST', `refunds/${form.dataset.key}`, { body: { reference: field(form, 'reference') } });
        return 'Refund recorded';
      },
      async 'cancel-order'(form) {
        await P.send('POST', `order-cancel/${form.dataset.id}`, { body: { reason: field(form, 'reason') } });
        return `${form.dataset.id} is cancelled`;
      },
      async 'came-back'(form) {
        await P.send('POST', `order-steps/${form.dataset.id}`, { body: { to: 'rto' } });
        return `${form.dataset.id} is back in stock`;
      },
      async remit(form) {
        const orderIds = [...form.querySelectorAll('input[name=order]:checked')].map((i) => i.value);
        const amount = Number(field(form, 'amount').replace(/[,₹\s]/g, ''));
        await P.send('POST', 'remittances', { body: { orderIds, amount, reference: field(form, 'reference') } });
        return `${money(amount)} recorded`;
      },
    });

    /* ---- buttons ---- */
    const of = (el) => orderOf(el.dataset.id);
    Object.assign(app.actions, {
      'book-courier': (el) => {
        el.disabled = true;
        /* A refusal is shown in Shiprocket's words, and the panel still shows what was saved. */
        return change(of(el), `order-courier/${el.dataset.id}`, {}, 'Courier booked').catch((error) => toast(error.message));
      },
      'order-next': (el) => {
        const to = of(el).status === 'shipped' ? 'delivered' : 'packed';
        return change(of(el), `order-steps/${el.dataset.id}`, { to }, `${el.dataset.id} marked ${to}`);
      },
      'order-refund': (el) => change(of(el), `refunds/${el.dataset.key}`, {}, 'Refund sent'),
      'return-approve': (el) => change(of(el), `return-decisions/${el.dataset.key}`, { to: 'approved' }, 'Return approved'),
      'return-refund': (el) => change(of(el), `return-refunds/${el.dataset.key}`, {}, 'A refund is now due'),
      'return-close': (el) => change(of(el), `return-decisions/${el.dataset.key}`, { to: 'closed' }, 'Return closed'),
      'return-receive': (el) => {
        const restock = document.querySelector(`[data-restock="${el.dataset.key}"]`).checked;
        return change(of(el), `return-parcels/${el.dataset.key}`, { restock }, restock ? 'Received and back in stock' : 'Received');
      },
      'bulk-pack': async () => {
        const { picked } = app.ui.orders;
        const ids = store.orders.filter((o) => picked.has(o.id) && o.status === 'paid').map((o) => o.id);
        try { await P.send('POST', 'order-packing', { body: { ids } }); } finally { picked.clear(); render(); }
        toast(`${ids.length} ${ids.length === 1 ? 'order' : 'orders'} marked packed`);
      },
      'notices-again': async () => {
        try { await P.send('POST', 'notices', { body: {} }); } finally { render(); }
        toast('Sent again');
      },
    });
    Object.assign(app.DRAWER_PERMS, { 'cancel-order': 'orders.manage', 'came-back': 'orders.fulfil' });
    Object.assign(app.FORM_PERMS, { 'cancel-order': 'orders.manage', 'came-back': 'orders.fulfil', refund: 'orders.refund' });
    Object.assign(app.ACTION_PERMS, { 'notices-again': 'orders.manage' });

    /* ---- new orders while the page is open ---- */
    const EVERY = 60_000;
    const idle = () => !document.hidden && !document.querySelector('dialog[open]') && !document.activeElement.matches('input, select, textarea');
    let looking = false;
    async function look() {
      if (looking || !idle()) return;
      looking = true;
      const before = JSON.stringify(root.IFServer.orders);
      const known = new Set(store.orders.map((o) => o.id));
      try {
        await P.refresh();
        /* The person may have opened something while the answer was on its way. */
        if (before !== JSON.stringify(root.IFServer.orders) && idle()) {
          render();
          const fresh = store.orders.filter((o) => !known.has(o.id) && o.status === 'paid');
          if (fresh.length) toast(fresh.length === 1 ? `New order ${fresh[0].id}` : `${fresh.length} new orders`);
        }
      } catch (problem) {
        /* The next look tries again. A change made meanwhile shows its own message. */
        if (!(problem instanceof RangeError)) throw problem;
      } finally { looking = false; }
    }
    setInterval(look, EVERY);
    document.addEventListener('visibilitychange', look);
  };
})(window);
