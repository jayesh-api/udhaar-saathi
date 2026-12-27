// UI layer. User text is only ever inserted as text nodes, never as HTML.
(() => {
  const KEY = 'udhaar.v1';
  const SYNC_KEY = 'udhaar.sync';
  const PAIR_KEY = 'udhaar.key';
  // LOCAL: opened on the computer. PAIRED: a phone that scanned the computer's code.
  // Neither: a hosted copy (e.g. Vercel), which has no server to sync or send with.
  const LOCAL = ['localhost', '127.0.0.1', ''].includes(location.hostname);
  // The code from the computer's QR. "pc" is the tunnel to it, used when this app is hosted elsewhere.
  const PC_KEY = 'udhaar.pc';
  const TUNNEL = /^[a-z0-9-]+\.trycloudflare\.com$/;
  const scanned = location.hash.match(/^#pair=([\w-]{20,})(?:&pc=([a-z0-9.-]+))?$/);
  if (scanned) {
    history.replaceState(null, '', location.pathname);
    const [, code, pc = ''] = scanned;
    const trusted = !pc || (TUNNEL.test(pc) && confirm(
      `Connect this app to your computer (${pc})?\n\nOnly continue if you just scanned the code on your own computer.`));
    if (!LOCAL && trusted) {
      const mine = localStorage.getItem(KEY);
      let count = 0;
      try {
        count = JSON.parse(mine).customers.length;
      } catch { /* nothing usable saved here */ }
      // First pairing only: after that, this phone already mirrors the computer.
      if (pc && count && !localStorage.getItem(SYNC_KEY) && !confirm(
        `Also add the ${count} customer(s) saved on this phone to the computer?\n\nCancel shows only the computer's ledger.`)) {
        localStorage.setItem(`${KEY}.before-pairing`, mine);
        localStorage.removeItem(KEY);
      }
      localStorage.setItem(PAIR_KEY, code);
      localStorage.setItem(PC_KEY, pc);
    }
  }
  const pairKey = LOCAL ? '' : localStorage.getItem(PAIR_KEY) || '';
  const savedPc = pairKey ? localStorage.getItem(PC_KEY) || '' : '';
  const pcHost = TUNNEL.test(savedPc) ? savedPc : '';
  const API = pcHost ? `https://${pcHost}/api/` : '/api/';
  const PAIRED = Boolean(pairKey);
  const SERVED = LOCAL || PAIRED;
  const $ = (s) => document.querySelector(s);
  const dlg = $('#dlg');

  let state = L.sanitize({ customers: [] });
  let storageBlocked = false;
  function load() {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved) state = L.sanitize(JSON.parse(saved));
    } catch (e) {
      // Never overwrite data that could not be read.
      storageBlocked = true;
      console.error(e);
    }
  }

  function store() {
    if (storageBlocked) return toast('Saved data could not be read, so changes are not being stored.');
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      toast('Could not save. Browser storage is full or blocked.');
    }
  }

  function save() {
    store();
    setTimeout(sync);
  }

  // ---- Shared ledger: the computer keeps the master copy ----

  async function api(path, body) {
    const headers = pairKey ? { Authorization: `Bearer ${pairKey}` } : {};
    const res = await fetch(API + path, body
      ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { headers });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return data;
  }

  let syncing = false;
  let version = 0;
  async function sync() {
    if (!SERVED || syncing || storageBlocked) return;
    syncing = true;
    try {
      let saved = {};
      try {
        saved = JSON.parse(localStorage.getItem(SYNC_KEY)) || {};
      } catch { /* a damaged marker only means a full re-sync */ }
      // base is what this device and the computer last agreed on.
      const base = L.sanitize(saved.base || { customers: [] });
      const sent = structuredClone(state);
      const changed = JSON.stringify(sent) !== JSON.stringify(base);
      const res = changed && saved.id
        ? await api('ledger/sync', { base, next: sent })
        : await api(`ledger?v=${version}`);
      if (res.id !== saved.id) {
        // A different ledger: forget the old base so nothing on this device looks deleted.
        localStorage.setItem(SYNC_KEY, JSON.stringify({ id: res.id }));
        version = 0;
        setTimeout(sync);
        return;
      }
      version = res.version;
      if (!res.data) return;
      const theirs = L.sanitize(res.data);
      // Keep anything edited here while the request was in flight.
      const merged = L.sanitize(L.merge(changed ? sent : base, state, theirs));
      localStorage.setItem(SYNC_KEY, JSON.stringify({ id: res.id, base: theirs }));
      if (JSON.stringify(merged) === JSON.stringify(state)) return;
      const shopChanged = JSON.stringify(merged.shop) !== JSON.stringify(state.shop);
      state = merged;
      store();
      if (shopChanged) fillSettings();
      render();
    } catch (e) {
      if (e.status !== 401) console.warn('Sync failed', e);
    } finally {
      syncing = false;
    }
  }

  function el(tag, attrs = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) node.setAttribute(k, v);
    }
    node.append(...kids.filter((k) => k !== null && k !== false && k !== undefined));
    return node;
  }
  const btn = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick }, label);

  // References one of the hand-drawn symbols in index.html.
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }
  const action = (name, label, onclick) => el('button', { type: 'button', class: 'alt', onclick }, icon(name), label);
  const empty = (text, ...extra) => el('div', { class: 'empty' }, icon('piggy'), el('p', {}, text), ...extra);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let doodleTimer;
  function celebrate(name) {
    if (calm.matches) return;
    const box = $('#doodle');
    box.className = name === 'plane' ? 'fly' : 'pop';
    // A new node restarts the animation.
    box.replaceChildren(icon(name));
    clearTimeout(doodleTimer);
    doodleTimer = setTimeout(() => box.replaceChildren(), 1200);
  }

  let enterTimer;
  function enter() {
    const pages = document.querySelectorAll('.page');
    pages.forEach((p) => p.classList.toggle('enter', !p.hidden));
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => pages.forEach((p) => p.classList.remove('enter')), 800);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), 3500);
  }

  function open(title, ...body) {
    dlg.replaceChildren(el('h2', {}, title), ...body.filter(Boolean), el('p', {}, btn('Close', () => dlg.close(), 'alt')));
    if (!dlg.open) dlg.showModal();
  }

  const find = (id) => state.customers.find((c) => c.id === id);
  const blank = (name, phone) => ({
    id: L.newId(), name, phone, address: '', limit: 0, promise: '', remindedOn: '', auto: true, msgs: [], tx: [],
  });

  // ---- Routing: every customer has their own page at #c/<id> ----

  let filter = 'all';
  let profileTab = 'entries';

  function render() {
    const match = location.hash.match(/^#c\/([\w-]+)$/);
    const customer = match && find(match[1]);
    const view = customer ? 'profile' : location.hash === '#settings' ? 'settings' : 'home';
    for (const id of ['home', 'profile', 'settings']) $(`#${id}`).hidden = id !== view;
    if (view === 'home') renderHome();
    if (view === 'profile') renderProfile(customer);
    // Redraw so the "due now" count is current, once the first status has arrived.
    if (view === 'settings' && waShown) {
      waShown = '';
      renderWhatsApp();
    }
  }

  window.addEventListener('hashchange', () => {
    // A new code scanned into an already open tab only changes the hash.
    if (location.hash.startsWith('#pair=')) return location.reload();
    if (dlg.open) dlg.close();
    profileTab = 'entries';
    render();
    enter();
    window.scrollTo(0, 0);
  });

  const goTo = (id) => {
    if (location.hash === `#c/${id}`) render();
    else location.hash = `#c/${id}`;
  };

  // ---- Home ----

  const ACCENTS = ['mint', 'peach', 'blue', 'pink'];
  function avatar(name) {
    const sum = [...name].reduce((n, ch) => n + ch.codePointAt(0), 0);
    return el('span', { class: 'avatar', style: `background:var(--${ACCENTS[sum % ACCENTS.length]})` }, [...name][0].toUpperCase());
  }

  function ago(date) {
    const d = L.daysBetween(date, new Date());
    return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  }

  const lastActivity = (c) => c.tx.reduce((max, t) => Math.max(max, Date.parse(t.date)), 0);

  function person(c, detail, action) {
    const bal = L.balance(c);
    return el('div', { class: 'person' },
      el('a', { href: `#c/${c.id}` },
        avatar(c.name),
        el('span', { class: 'info' }, el('b', {}, c.name), el('div', { class: 'muted' }, detail)),
        el('span', { class: 'right' },
          el('b', { class: bal > 0 ? 'owes' : 'clear' }, L.money(bal)),
          el('small', {}, bal > 0 ? "You'll get" : bal < 0 ? "You'll give" : 'Settled'))),
      action);
  }

  function renderHome() {
    const s = L.summary(state.customers);
    $('#shopName').textContent = state.shop.name || 'Udhaar Saathi';
    $('#sGive').textContent = L.money(s.advance);
    $('#sGet').textContent = L.money(s.outstanding);
    $('#sSub').textContent = `${L.money(s.overdue)} is 30+ days old · ${L.money(s.collected)} received this month`;

    const list = $('#list');
    if (!state.customers.length) {
      list.replaceChildren(empty('No customers yet. Add one, or try sample data.', btn('Load sample data', loadSample)));
      return;
    }
    const q = $('#search').value.trim().toLowerCase();
    const matches = (c) => c.name.toLowerCase().includes(q) || c.phone.includes(q);
    let rows;
    if (filter === 'collect') {
      rows = L.collectList(state.customers).filter((x) => matches(x.customer)).map((x) => person(x.customer,
        x.broken ? `⚠️ Missed promise of ${x.customer.promise}` : x.due ? '📅 Promised to pay today' : `Unpaid for ${x.age} days`,
        btn('Remind', () => showReminder(x.customer.id), 'wa')));
    } else {
      rows = state.customers.filter(matches)
        .sort((a, b) => lastActivity(b) - lastActivity(a))
        .map((c) => person(c, c.tx.length ? `Last entry ${ago(lastActivity(c))}` : 'No entries yet'));
    }
    list.replaceChildren(...(rows.length ? rows : [empty('Nothing to show.')]));
  }

  // ---- Customer profile ----

  function renderProfile(c) {
    const bal = L.balance(c);
    const t = L.trust(c);

    const promise = el('input', { type: 'date', min: L.dayKey(), value: c.promise });
    promise.addEventListener('change', () => {
      c.promise = promise.value;
      save();
      toast(c.promise ? `Reminders paused until ${c.promise}` : 'Promise cleared');
    });
    const auto = el('input', { type: 'checkbox' });
    auto.checked = c.auto;
    auto.addEventListener('change', () => {
      c.auto = auto.checked;
      save();
    });

    const tab = (key, label) => btn(label, () => {
      profileTab = key;
      render();
    }, profileTab === key ? 'on' : '');

    const entries = () => [
      el('div', { class: 'entry head' }, el('span', {}, 'Entries'), el('span', {}, 'You gave'), el('span', {}, 'You got'), el('span', {})),
      ...L.ledger(c).reverse().map((x) => el('div', { class: 'entry' },
        el('span', {},
          el('div', {}, new Date(x.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })),
          el('div', { class: 'muted' }, `Bal. ${x.balance < 0 ? '−' : ''}${L.money(x.balance)}`),
          x.note ? el('div', { class: 'muted' }, x.note) : null),
        el('span', { class: 'gave owes' }, x.type === 'credit' ? L.money(x.amount) : ''),
        el('span', { class: 'got clear' }, x.type === 'payment' ? L.money(x.amount) : ''),
        el('button', {
          type: 'button', 'aria-label': 'Delete entry',
          onclick: () => {
            if (!confirm(`Delete this ${L.money(x.amount)} entry?`)) return;
            c.tx = c.tx.filter((y) => y.id !== x.id);
            save();
            render();
          },
        }, icon('trash')))),
    ];

    const messages = () => [el('div', { class: 'chat' },
      ...(c.msgs.length
        ? c.msgs.map((m) => el('div', { class: 'bubble' }, m.text,
          el('small', {}, `${new Date(m.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · ${m.sent ? '✓ Sent' : 'Opened in WhatsApp'}`)))
        : [el('p', { class: 'muted' }, 'No messages yet.')]))];

    $('#profile').replaceChildren(
      el('header', { class: 'hero' }, el('div', { class: 'bar' },
        el('a', { class: 'iconbtn', href: '#', 'aria-label': 'Back' }, icon('back')),
        avatar(c.name),
        el('div', { class: 'title', onclick: () => showCustomerForm(c) },
          el('b', {}, c.name),
          el('span', {}, c.phone ? `+${c.phone}` : 'Tap to add WhatsApp number')),
        c.phone ? el('a', { class: 'iconbtn', href: `tel:+${c.phone}`, 'aria-label': 'Call' }, icon('phone')) : null,
        el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Edit profile', onclick: () => showCustomerForm(c) }, icon('edit')))),
      el('main', {},
        el('div', { class: 'box balance' },
          el('span', {}, bal > 0 ? 'You will get' : bal < 0 ? 'You will give' : 'Settled up',
            el('span', { class: `badge ${t.label}` }, t.score === null ? 'New' : `Trust ${t.score}/100`),
            c.limit ? el('span', { class: 'badge' }, `Limit ${L.money(c.limit)}`) : null),
          el('b', { class: bal > 0 ? 'owes' : 'clear' }, L.money(bal))),
        c.address ? el('p', { class: 'muted' }, icon('pin'), ` ${c.address}`) : null,
        el('div', { class: 'actions' },
          action('bell', 'Remind', () => (bal > 0 ? showReminder(c.id) : toast('Nothing is due.'))),
          c.phone
            ? el('a', { class: 'button alt', href: L.waLink(c.phone, ''), target: '_blank', rel: 'noopener' }, icon('chat'), 'Chat')
            : action('chat', 'Chat', () => showCustomerForm(c)),
          action('doc', 'Statement', () => showMessage(`Statement for ${c.name}`, c, L.statement(state.shop, c))),
          action('qr', 'UPI QR', () => (bal <= 0 ? toast('Nothing is due.') : state.shop.upi ? showQr(c.id) : toast('Add your UPI ID in Settings.')))),
        el('div', { class: 'box stack' },
          el('label', {}, 'Promised to pay on', promise),
          SERVED ? el('label', { class: 'check' }, auto, 'Automatic messages for this customer') : null),
        el('nav', { class: 'tabs' }, tab('entries', 'Entries'), tab('messages', `Messages (${c.msgs.length})`)),
        ...(profileTab === 'entries' ? entries() : messages())),
      el('div', { class: 'dock' },
        btn('YOU GAVE ₹', () => showEntry({ customer: c, type: 'credit' }), 'gave'),
        btn('YOU GOT ₹', () => showEntry({ customer: c, type: 'payment' }), 'got')));
  }

  // ---- WhatsApp ----

  let wa = { available: false, state: 'off' };
  let waShown = '';
  const ready = () => wa.available && wa.state === 'ready';

  async function pollWhatsApp() {
    try {
      wa = { available: true, ...(await api('wa/status')) };
    } catch (e) {
      wa = { available: false, state: 'off', expired: e.status === 401 };
    }
    renderWhatsApp();
  }

  // ---- Phone access (computer only) ----

  let phoneShown = '';
  async function pollPhone() {
    let phone;
    try {
      phone = await api('phone');
    } catch {
      return;
    }
    const snapshot = JSON.stringify(phone);
    if (snapshot === phoneShown) return;
    phoneShown = snapshot;

    const call = (what) => api(`phone/${what}`, {}).then(pollPhone).catch((e) => toast(e.message));
    const note = (text) => el('p', { class: 'muted' }, text);
    let body;
    if (phone.state === 'ready') {
      body = [drawQr(phone.link, 4),
        note('Scan with your phone camera. Anyone with this code can see the ledger and send messages, so do not share it.'),
        btn('Turn off phone access', () => call('stop'), 'danger')];
    } else if (phone.state === 'starting') {
      body = [note('Creating a secure link…')];
    } else {
      body = [
        phone.error ? el('p', { class: 'owes' }, phone.error) : null,
        note('Use this ledger from your phone. This puts the app on the internet, locked with a code, until you turn it off.'),
        btn('Turn on phone access', () => call('start')),
      ];
    }
    const box = $('#accessBox');
    box.replaceChildren(el('h3', {}, icon('phone'), ' Use on your phone'), ...body.filter(Boolean));
    box.hidden = false;
  }

  function renderWhatsApp() {
    const snapshot = JSON.stringify(wa);
    if (snapshot === waShown) return;
    waShown = snapshot;

    const chip = $('#waChip');
    chip.textContent = ready() ? 'WhatsApp connected ✓' : wa.state === 'qr' ? 'WhatsApp: scan QR' : 'WhatsApp off';
    chip.classList.toggle('ready', ready());

    // Linking is also the go-ahead for automatic messages; the text above the button says so.
    const connect = () => {
      Object.assign(state.shop, { autoReceipt: true, autoRemind: true });
      save();
      fillSettings();
      api('wa/connect', {}).then(pollWhatsApp).catch((e) => toast(e.message));
    };
    const note = (text) => el('p', { class: 'muted' }, text);
    let body;
    if (!SERVED) {
      chip.hidden = true;
      $('#autoForm').hidden = true;
      body = [note('Reminders and receipts open in WhatsApp already written. Just tap Send. For automatic sending, turn on phone access on your computer and scan its code.')];
    } else if (!wa.available) {
      body = [note(!PAIRED ? 'Automatic sending is not available. Close this page and start the app with start.cmd.'
        : wa.expired ? 'This code has expired. Scan the new code on your computer.'
          : 'Your computer cannot be reached. Check that it is on and phone access is turned on.')];
    } else if (wa.state === 'ready') {
      body = [el('p', {}, `✅ Connected${wa.me ? ` as +${wa.me}` : ''}`),
        PAIRED ? note('Your computer sends the messages.')
          : btn('Disconnect', () => confirm('Unlink WhatsApp from this app?') && api('wa/logout', {}).then(pollWhatsApp).catch((e) => toast(e.message)), 'danger')];
    } else if (PAIRED) {
      body = [note('WhatsApp is not linked. Link it in Settings on your computer.')];
    } else if (wa.state === 'qr') {
      body = [drawQr(wa.qr, 5), note('On your phone open WhatsApp → Linked devices → Link a device, then scan this code.')];
    } else if (wa.state === 'starting') {
      body = [note('Starting WhatsApp. This can take a minute…')];
    } else {
      body = [
        wa.error ? el('p', { class: 'owes' }, wa.error) : null,
        note('Link your WhatsApp once. This uses an unofficial connection, and WhatsApp can ban numbers that use it. Prefer a spare number.'),
        note(`After you scan, receipts and payment reminders are sent automatically, without asking. Customers due for a reminder now: ${L.autoDue(state.customers, state.shop).length}.`),
        btn('Connect WhatsApp and automate', connect, 'wa'),
      ];
    }
    if (pcHost && !wa.available) {
      body.push(btn('Forget this computer', () => {
        localStorage.removeItem(PAIR_KEY);
        localStorage.removeItem(PC_KEY);
        location.reload();
      }, 'alt'));
    }
    $('#waBox').replaceChildren(...body.filter(Boolean));
  }

  function logMessage(c, text, sent) {
    c.msgs.push({ id: L.newId(), text, date: new Date().toISOString(), sent });
    c.msgs = c.msgs.slice(-100);
    save();
  }

  // Sends through the linked WhatsApp. The customer is looked up again afterwards
  // because a sync may have replaced the data while we were waiting.
  async function sendNow(id, text, isReminder) {
    const c = find(id);
    await api('wa/send', { phone: c.phone, text });
    const fresh = find(id);
    if (!fresh) return;
    if (isReminder) fresh.remindedOn = L.dayKey();
    logMessage(fresh, text, true);
    render();
    celebrate('plane');
  }

  function sendButtons(c, textarea, isReminder) {
    const link = el('a', {
      class: `button ${ready() ? 'alt' : 'wa'}`, target: '_blank', rel: 'noopener', href: '#',
      onclick: (e) => {
        // Without a number, WhatsApp asks which contact to send to.
        e.currentTarget.href = L.waLink(c.phone, textarea.value);
        setTimeout(() => {
          const fresh = find(c.id);
          if (fresh) {
            if (isReminder) fresh.remindedOn = L.dayKey();
            logMessage(fresh, textarea.value, false);
          }
          dlg.close();
          render();
        });
      },
    }, 'Open in WhatsApp');
    const direct = ready() && c.phone && btn('Send now', async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      button.textContent = 'Sending…';
      try {
        await sendNow(c.id, textarea.value, isReminder);
        dlg.close();
        toast('Sent on WhatsApp ✓');
      } catch (err) {
        button.disabled = false;
        button.textContent = 'Send now';
        toast(err.message);
      }
    }, 'wa');
    return [direct, link];
  }

  const noPhone = (c) => (c.phone ? null : el('p', { class: 'muted' }, 'No phone number saved. WhatsApp will ask you to pick the contact.'));

  function showMessage(title, c, text) {
    const area = el('textarea', { 'aria-label': 'Message' });
    area.value = text;
    open(title, area, noPhone(c), el('div', { class: 'row' }, ...sendButtons(c, area, false).filter(Boolean)));
  }

  function showReminder(id, tone) {
    const c = find(id);
    const chosen = tone || L.suggestTone(c);
    const area = el('textarea', { 'aria-label': 'Message' });
    area.value = L.reminder(state.shop, c, chosen);
    open(`Remind ${c.name}`,
      el('div', { class: 'row' }, ...L.TONES.map((t) =>
        btn(t[0].toUpperCase() + t.slice(1), () => showReminder(id, t), t === chosen ? '' : 'alt'))),
      area, noPhone(c),
      el('div', { class: 'row' }, ...sendButtons(c, area, true).filter(Boolean)));
  }

  async function sendReceipt(c, tx) {
    const text = L.receipt(state.shop, c, tx);
    if (state.shop.autoReceipt && c.auto && c.phone && ready()) {
      toast('Saved. Sending receipt…');
      try {
        await sendNow(c.id, text, false);
        return toast('Receipt sent on WhatsApp ✓');
      } catch (e) {
        toast(`Receipt not sent: ${e.message}`);
      }
    }
    showMessage('Saved ✅ Send receipt?', find(c.id), text);
  }

  // ---- QR codes ----

  function drawQr(data, cell) {
    const qr = qrcode(0, 'M');
    qr.addData(data);
    qr.make();
    const n = qr.getModuleCount();
    const pad = 4 * cell;
    const size = n * cell + pad * 2;
    const canvas = el('canvas', { width: size, height: size, 'aria-label': 'QR code' });
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#000';
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (qr.isDark(r, col)) g.fillRect(pad + col * cell, pad + r * cell, cell, cell);
      }
    }
    return canvas;
  }

  function showQr(id) {
    const c = find(id);
    const bal = L.balance(c);
    const canvas = drawQr(L.upiLink(state.shop, bal), 6);
    const share = () => canvas.toBlob(async (blob) => {
      const file = new File([blob], 'upi-qr.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text: L.reminder(state.shop, c, L.suggestTone(c)) });
        } catch (e) {
          if (e.name !== 'AbortError') toast('Could not share the QR.');
        }
      } else {
        el('a', { href: URL.createObjectURL(blob), download: 'upi-qr.png' }).click();
        toast('QR downloaded. Attach it in WhatsApp.');
      }
    });
    open(`${c.name} pays ${L.money(bal)}`, canvas, btn('Share QR', share, 'wa'));
  }

  // ---- Forms ----

  function showCustomerForm(c) {
    const name = el('input', { required: '', maxlength: '60', value: c?.name ?? '' });
    const phone = el('input', { type: 'tel', placeholder: '10-digit mobile', value: c?.phone ? `+${c.phone}` : '' });
    const address = el('input', { maxlength: '120', placeholder: 'Optional', value: c?.address ?? '' });
    const limit = el('input', { inputmode: 'decimal', placeholder: 'Optional', value: c?.limit ? c.limit / 100 : '' });
    const form = el('form', { class: 'stack' },
      el('label', {}, 'Name', name),
      el('label', {}, 'WhatsApp number', phone),
      el('label', {}, 'Address', address),
      el('label', {}, 'Credit limit ₹', limit),
      el('button', {}, 'Save'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!name.value.trim()) return toast('Enter a name.');
      const num = phone.value.trim() ? L.normalizePhone(phone.value) : '';
      if (num === null) return toast('Enter a valid mobile number.');
      const max = limit.value.trim() ? L.parseAmount(limit.value) : 0;
      if (max === null) return toast('Enter a valid limit.');
      const target = (c && find(c.id)) || blank('', '');
      Object.assign(target, { name: name.value.trim(), phone: num, address: address.value.trim(), limit: max });
      if (!find(target.id)) state.customers.push(target);
      save();
      dlg.close();
      goTo(target.id);
    });
    open(c ? 'Edit profile' : 'New customer', form, c ? btn('Delete customer', () => {
      if (!confirm(`Delete ${c.name} and all their entries? This cannot be undone.`)) return;
      state.customers = state.customers.filter((x) => x.id !== c.id);
      save();
      dlg.close();
      location.hash = '';
    }, 'danger') : null);
  }

  function showEntry({ customer, name = '', type = 'credit', amount = null }) {
    const who = el('select', {},
      el('option', { value: '' }, '+ New customer'),
      ...state.customers.map((c) => el('option', { value: c.id }, c.name)));
    who.value = customer?.id ?? '';
    const newName = el('input', { maxlength: '60', value: customer ? '' : name });
    const newPhone = el('input', { type: 'tel', placeholder: '10-digit mobile (optional)' });
    const fresh = el('div', { class: 'stack' }, el('label', {}, 'Name', newName), el('label', {}, 'WhatsApp number', newPhone));
    fresh.hidden = Boolean(who.value);
    who.addEventListener('change', () => (fresh.hidden = Boolean(who.value)));
    const kind = el('select', {}, el('option', { value: 'credit' }, 'You gave (udhaar)'), el('option', { value: 'payment' }, 'You got (payment)'));
    kind.value = type;
    const amt = el('input', { inputmode: 'decimal', required: '', value: amount ? amount / 100 : '' });
    const note = el('input', { maxlength: '80', placeholder: 'e.g. rice, oil' });
    const date = el('input', { type: 'date', required: '', max: L.dayKey(), value: L.dayKey() });
    const form = el('form', { class: 'stack' },
      customer ? null : el('label', {}, 'Customer', who),
      customer ? null : fresh,
      customer ? null : el('label', {}, 'Type', kind),
      el('label', {}, 'Amount ₹', amt),
      el('label', {}, 'Note', note),
      el('label', {}, 'Date', date),
      el('button', {}, 'Save'));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const paise = L.parseAmount(amt.value);
      if (!paise) return toast('Enter a valid amount.');
      let c = find(customer ? customer.id : who.value);
      if (!c) {
        const n = newName.value.trim();
        if (!n) return toast('Enter a name.');
        const num = newPhone.value.trim() ? L.normalizePhone(newPhone.value) : '';
        if (num === null) return toast('Enter a valid mobile number.');
        c = blank(n, num);
      }
      if (kind.value === 'credit') {
        const after = L.balance(c) + paise;
        const over = c.limit && after > c.limit;
        const risky = L.trust(c).label === 'Risky';
        if ((over || risky) && !confirm(
          `${over ? `This takes ${c.name} to ${L.money(after)}, above the ${L.money(c.limit)} limit.` : `${c.name} usually pays late.`}\nGive udhaar anyway?`)) return;
      }
      const when = date.value === L.dayKey() ? new Date() : new Date(`${date.value}T12:00:00`);
      const tx = { id: L.newId(), type: kind.value, amount: paise, note: note.value.trim(), date: when.toISOString() };
      if (!find(c.id)) state.customers.push(c);
      c.tx.push(tx);
      if (tx.type === 'payment') c.promise = '';
      save();
      dlg.close();
      $('#quickText').value = '';
      goTo(c.id);
      celebrate(tx.type === 'payment' ? 'piggy' : 'coins');
      // Wait for the page change (it closes open dialogs) and let the doodle play before the receipt dialog.
      setTimeout(() => sendReceipt(c, tx), calm.matches ? 50 : 900);
    });
    open(customer ? `${type === 'credit' ? 'You gave' : 'You got'} · ${customer.name}` : 'New entry', form);
    if (customer) amt.focus();
  }

  // ---- Quick and voice entry ----

  $('#quick').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#quickText').value.trim();
    if (!text) return showEntry({});
    const parsed = L.parseEntry(text, state.customers);
    // Keep the full form so the parsed customer and type can be checked.
    showEntry({ name: parsed.name, type: parsed.type, amount: parsed.amount });
    if (parsed.customer) {
      const select = dlg.querySelector('select');
      select.value = parsed.customer.id;
      select.dispatchEvent(new Event('change'));
    }
  });

  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) $('#mic').hidden = true;
  else {
    let listening = false;
    $('#mic').addEventListener('click', () => {
      if (listening) return;
      const rec = new Speech();
      rec.lang = `${state.shop.lang}-IN`;
      rec.onresult = (e) => {
        $('#quickText').value = e.results[0][0].transcript;
        $('#quick').requestSubmit();
      };
      rec.onerror = (e) => toast(`Voice input failed (${e.error}). Type instead.`);
      rec.onend = () => {
        listening = false;
        $('#mic').classList.remove('live');
      };
      listening = true;
      $('#mic').classList.add('live');
      rec.start();
    });
  }

  // ---- Home controls and settings ----

  document.querySelectorAll('#home nav button').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    document.querySelectorAll('#home nav button').forEach((x) => x.classList.toggle('on', x === b));
    renderHome();
  }));
  $('#search').addEventListener('input', renderHome);
  $('#addCustomer').addEventListener('click', () => showCustomerForm());

  const shopForm = $('#shopForm');
  const autoForm = $('#autoForm');
  function fillSettings() {
    for (const k of ['name', 'upi', 'lang']) shopForm.elements[k].value = state.shop[k];
    for (const k of ['autoReceipt', 'autoRemind']) autoForm.elements[k].checked = state.shop[k];
    for (const k of ['remindAt', 'remindAfter', 'remindEvery']) autoForm.elements[k].value = state.shop[k];
  }

  shopForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const upi = shopForm.elements.upi.value.trim();
    if (upi && !L.validUpi(upi)) return toast('That UPI ID does not look right.');
    Object.assign(state.shop, { name: shopForm.elements.name.value.trim(), upi, lang: shopForm.elements.lang.value });
    save();
    toast('Saved');
  });

  autoForm.addEventListener('submit', (e) => e.preventDefault());
  autoForm.addEventListener('change', (e) => {
    if (!autoForm.checkValidity()) return autoForm.reportValidity();
    const f = autoForm.elements;
    const next = {
      ...state.shop,
      autoReceipt: f.autoReceipt.checked,
      autoRemind: f.autoRemind.checked,
      remindAt: f.remindAt.value,
      remindAfter: Number(f.remindAfter.value),
      remindEvery: Number(f.remindEvery.value),
    };
    if (e.target === f.autoRemind && f.autoRemind.checked) {
      const due = L.autoDue(state.customers, next).length;
      if (!confirm(`${due} customer(s) are due now. They will be messaged from your WhatsApp after ${next.remindAt}, without asking again. Turn on?`)) {
        f.autoRemind.checked = false;
        return;
      }
    }
    state.shop = next;
    save();
    toast('Saved');
  });

  $('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    el('a', { href: URL.createObjectURL(blob), download: `udhaar-backup-${L.dayKey()}.json` }).click();
  });

  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const next = L.sanitize(JSON.parse(await file.text()));
      if (!confirm(`Replace current data with ${next.customers.length} customers from this backup?`)) return;
      // A restored file must not start messaging people on its own.
      next.shop.autoRemind = next.shop.autoReceipt = false;
      state = next;
      storageBlocked = false;
      save();
      fillSettings();
      toast('Backup restored. Automatic messages are off.');
    } catch {
      toast('That file is not a valid backup.');
    }
  });

  function loadSample() {
    const before = (d) => new Date(Date.now() - d * 86400000).toISOString();
    const make = (name, limit, tx, promise = '') => ({
      ...blank(name, ''), limit, promise,
      tx: tx.map(([type, rupees, days, note]) => ({ id: L.newId(), type, amount: rupees * 100, note, date: before(days) })),
    });
    state.shop.name ||= 'Sharma Kirana';
    state.customers = [
      make('Ramesh Patil', 300000, [['credit', 1850, 62, 'Monthly ration'], ['credit', 420, 20, 'Oil']]),
      make('Sunita Deshmukh', 200000, [['credit', 900, 25, 'Rice'], ['payment', 900, 18, ''], ['credit', 640, 9, 'Snacks']]),
      make('Imran Shaikh', 0, [['credit', 1200, 40, 'Flour, sugar'], ['payment', 500, 22, '']], L.dayKey(before(3))),
    ];
    save();
    fillSettings();
    render();
  }

  // Keep tabs in step so one tab never overwrites another's entries.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    load();
    fillSettings();
    render();
  });

  // ---- Phone app ----

  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    $('#install').hidden = false;
  });
  $('#install').addEventListener('click', async () => {
    await installPrompt?.prompt();
    installPrompt = null;
    $('#install').hidden = true;
  });
  if (matchMedia('(display-mode: standalone)').matches) $('#phoneBox').hidden = true;
  navigator.serviceWorker?.register('sw.js').catch((e) => console.warn('Offline mode unavailable', e));
  // Ask the browser not to evict the ledger when storage runs low.
  navigator.storage?.persist?.().catch(() => {});

  load();
  fillSettings();
  render();
  enter();
  if (storageBlocked) toast('Saved data could not be read. Restore a backup in Settings.');
  if (SERVED) {
    // Install instructions are for the hosted app; a tunnel link changes too often to install.
    if (!pcHost) $('#phoneBox').hidden = true;
    pollWhatsApp();
    sync();
    setInterval(pollWhatsApp, 3000);
    setInterval(sync, 3000);
    if (LOCAL) {
      pollPhone();
      setInterval(pollPhone, 3000);
    }
  } else {
    renderWhatsApp();
  }
})();
