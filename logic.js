// Pure ledger logic. No DOM access, so it runs in the browser and in `node --test`.
// Money is stored as integer paise to avoid floating point drift.
const L = (() => {
  const DAY = 86400000;
  const LANGS = ['en', 'hi', 'mr'];
  const TONES = ['gentle', 'friendly', 'firm'];

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const dayKey = (d = new Date()) => {
    const x = new Date(d);
    const p = (n) => String(n).padStart(2, '0');
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  };

  const daysBetween = (from, to) =>
    Math.max(0, Math.round((Date.parse(dayKey(to)) - Date.parse(dayKey(from))) / DAY));

  const money = (paise) =>
    '₹' + (Math.abs(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

  function parseAmount(value) {
    const n = Number(String(value).replace(/,/g, '').trim());
    if (!Number.isFinite(n) || n <= 0 || n > 10000000) return null;
    return Math.round(n * 100) || null;
  }

  // Returns digits with country code (India by default), or null.
  function normalizePhone(value) {
    const raw = String(value || '').trim();
    const d = raw.replace(/\D/g, '');
    if (raw.startsWith('+')) return d.length >= 8 && d.length <= 15 ? d : null;
    if (d.length === 10) return '91' + d;
    if (d.length === 11 && d[0] === '0') return '91' + d.slice(1);
    if (d.length === 12 && d.startsWith('91')) return d;
    return null;
  }

  const validUpi = (id) => /^[\w.-]{2,}@[a-zA-Z][\w.-]+$/.test(id || '');

  const balance = (c) =>
    c.tx.reduce((sum, t) => sum + (t.type === 'credit' ? t.amount : -t.amount), 0);

  // Payments settle the oldest credit first (FIFO).
  function settle(c, now = new Date()) {
    const sorted = [...c.tx].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const open = [];
    const repayDays = [];
    let advance = 0;
    for (const t of sorted) {
      if (t.type === 'credit') {
        const used = Math.min(advance, t.amount);
        advance -= used;
        if (t.amount > used) open.push({ date: t.date, left: t.amount - used });
        else repayDays.push(0);
      } else {
        let cash = t.amount;
        while (cash > 0 && open.length) {
          const used = Math.min(cash, open[0].left);
          open[0].left -= used;
          cash -= used;
          if (!open[0].left) repayDays.push(daysBetween(open.shift().date, t.date));
        }
        advance += cash;
      }
    }
    return { age: open.length ? daysBetween(open[0].date, now) : 0, repayDays };
  }

  // 0-100 from repayment speed and the age of the oldest unpaid amount. null = not enough history.
  function trust(c, now = new Date()) {
    const { age, repayDays } = settle(c, now);
    if (!repayDays.length && age <= 30) return { score: null, label: 'New' };
    const avg = repayDays.length ? repayDays.reduce((a, b) => a + b, 0) / repayDays.length : 0;
    const score = Math.round(
      Math.min(100, Math.max(0, 100 - Math.max(0, avg - 15) * 1.5 - Math.max(0, age - 30)))
    );
    return { score, label: score >= 75 ? 'Good' : score >= 45 ? 'Okay' : 'Risky' };
  }

  const brokenPromise = (c, now = new Date()) =>
    Boolean(c.promise) && c.promise < dayKey(now) && balance(c) > 0;

  function suggestTone(c, now = new Date()) {
    const { age } = settle(c, now);
    if (brokenPromise(c, now) || age >= 45) return 'firm';
    return age >= 15 ? 'friendly' : 'gentle';
  }

  // Who to remind today, most urgent first.
  function collectList(customers, now = new Date()) {
    const today = dayKey(now);
    return customers
      .filter((c) => balance(c) > 0)
      .filter((c) => !(c.promise && c.promise > today))
      .filter((c) => c.remindedOn !== today)
      .map((c) => {
        const { age } = settle(c, now);
        const broken = brokenPromise(c, now);
        const priority = balance(c) * (1 + age / 30) * (broken ? 2 : 1);
        return { customer: c, age, broken, due: c.promise === today, priority };
      })
      .sort((a, b) => b.priority - a.priority);
  }

  // Entries oldest first, each with the balance after it.
  function ledger(c) {
    let running = 0;
    return [...c.tx]
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
      .map((t) => {
        running += t.type === 'credit' ? t.amount : -t.amount;
        return { ...t, balance: running };
      });
  }

  // Customers who should get an automatic reminder now.
  function autoDue(customers, shop, now = new Date()) {
    return collectList(customers, now)
      .filter(({ customer: c, age, broken, due }) =>
        c.phone && c.auto !== false &&
        (broken || due || age >= shop.remindAfter) &&
        (!c.remindedOn || daysBetween(c.remindedOn, now) >= shop.remindEvery))
      .map((x) => x.customer);
  }

  function summary(customers, now = new Date()) {
    const month = dayKey(now).slice(0, 7);
    const out = { outstanding: 0, collected: 0, overdue: 0, advance: 0 };
    for (const c of customers) {
      const bal = balance(c);
      if (bal < 0) out.advance -= bal;
      if (bal > 0) {
        out.outstanding += bal;
        if (settle(c, now).age > 30) out.overdue += bal;
      }
      for (const t of c.tx) {
        if (t.type === 'payment' && dayKey(t.date).startsWith(month)) out.collected += t.amount;
      }
    }
    return out;
  }

  const TEXT = {
    en: {
      gentle: (n, a) => `Hello ${n} 🙏 Just a small note: ${a} is pending in your account. Pay whenever convenient.`,
      friendly: (n, a) => `Hi ${n}, hope you are well! Your balance of ${a} has been pending for a while. Could you clear it this week?`,
      firm: (n, a) => `${n}, your balance of ${a} is overdue. Please pay within 3 days so we can continue your credit.`,
      credit: (n, a) => `${n}, ${a} added to your udhaar.`,
      payment: (n, a) => `Thank you ${n}! We received ${a}.`,
      balance: 'Total balance', advance: 'Advance with us', settled: 'Account fully settled ✅',
      upi: 'Pay by UPI', statement: 'Account statement', took: 'Udhaar', paid: 'Paid', last: 'Last 10 entries',
    },
    hi: {
      gentle: (n, a) => `नमस्ते ${n} जी 🙏 बस याद दिला रहे हैं, आपके खाते में ${a} बाकी है। सुविधा हो तब दे दीजिए।`,
      friendly: (n, a) => `नमस्ते ${n} जी, आशा है आप ठीक हैं! ${a} कुछ दिनों से बाकी है। क्या इस हफ्ते जमा कर पाएँगे?`,
      firm: (n, a) => `${n} जी, आपका ${a} काफी समय से बाकी है। उधार जारी रखने के लिए कृपया 3 दिन में जमा करें।`,
      credit: (n, a) => `${n} जी, आपके खाते में ${a} उधार लिखा गया।`,
      payment: (n, a) => `धन्यवाद ${n} जी! ${a} जमा हो गए।`,
      balance: 'कुल बाकी', advance: 'आपका एडवांस', settled: 'हिसाब पूरा हो गया ✅',
      upi: 'UPI से भुगतान', statement: 'खाते का हिसाब', took: 'उधार', paid: 'जमा', last: 'पिछली 10 एंट्री',
    },
    mr: {
      gentle: (n, a) => `नमस्कार ${n} 🙏 फक्त आठवण, तुमच्या खात्यावर ${a} बाकी आहेत. सोयीनुसार द्या.`,
      friendly: (n, a) => `नमस्कार ${n}, कसे आहात? ${a} काही दिवसांपासून बाकी आहेत. या आठवड्यात जमा करू शकाल का?`,
      firm: (n, a) => `${n}, तुमचे ${a} बरेच दिवस थकले आहेत. उधारी सुरू ठेवण्यासाठी कृपया 3 दिवसांत जमा करा.`,
      credit: (n, a) => `${n}, तुमच्या खात्यावर ${a} उधारी लिहिली.`,
      payment: (n, a) => `धन्यवाद ${n}! ${a} जमा झाले.`,
      balance: 'एकूण बाकी', advance: 'तुमचे आगाऊ', settled: 'हिशोब पूर्ण झाला ✅',
      upi: 'UPI ने पैसे द्या', statement: 'खात्याचा हिशोब', took: 'उधारी', paid: 'जमा', last: 'शेवटच्या 10 नोंदी',
    },
  };

  const textFor = (shop) => TEXT[shop.lang] || TEXT.en;

  function footer(shop, c) {
    const t = textFor(shop);
    const bal = balance(c);
    const lines = [
      bal > 0 ? `${t.balance}: ${money(bal)}` : bal < 0 ? `${t.advance}: ${money(bal)}` : t.settled,
    ];
    if (bal > 0 && shop.upi) lines.push(`${t.upi}: ${shop.upi}`);
    if (shop.name) lines.push(`- ${shop.name}`);
    return lines.join('\n');
  }

  const reminder = (shop, c, tone) =>
    `${textFor(shop)[tone](c.name, money(balance(c)))}\n\n${footer(shop, c)}`;

  const receipt = (shop, c, tx) =>
    `${textFor(shop)[tx.type](c.name, money(tx.amount))}${tx.note ? ` (${tx.note})` : ''}\n\n${footer(shop, c)}`;

  function statement(shop, c) {
    const t = textFor(shop);
    const sorted = [...c.tx].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const rows = sorted.slice(-10).map((x) =>
      `${dayKey(x.date)}  ${x.type === 'credit' ? t.took : t.paid}  ${money(x.amount)}${x.note ? `  ${x.note}` : ''}`);
    const head = `${t.statement}: ${c.name}${sorted.length > 10 ? `\n${t.last}` : ''}`;
    return `${head}\n\n${rows.join('\n')}\n\n${footer(shop, c)}`;
  }

  const waLink = (phone, text) =>
    `https://wa.me/${normalizePhone('+' + phone) || ''}?text=${encodeURIComponent(text)}`;

  const upiLink = (shop, paise, note = 'Udhaar') =>
    'upi://pay?' +
    [['pa', shop.upi], ['pn', shop.name || 'Shop'], ['am', (paise / 100).toFixed(2)], ['cu', 'INR'], ['tn', note]]
      .map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`)
      .join('&');

  // Understands lines such as "Ramesh 200 udhaar", "Sunita ne 500 diye", "रमेश २०० उधार".
  function parseEntry(input, customers) {
    const text = String(input)
      .replace(/[०-९]/g, (d) => '०१२३४५६७८९'.indexOf(d))
      .replace(/(\d),(?=\d)/g, '$1')
      .replace(/₹|\brs\.?(?=\s|\d|$)/gi, ' ');
    const match = text.match(/\d+(\.\d+)?/);
    const amount = match ? parseAmount(match[0]) : null;
    const tokens = text.replace(match ? match[0] : '', ' ').split(/[\s,.!?।]+/).filter(Boolean);
    const lower = tokens.map((w) => w.toLowerCase());

    const creditWords = ['udhaar', 'udhar', 'udhari', 'credit', 'baki', 'baaki', 'उधार', 'उधारी', 'बाकी'];
    const paymentWords = ['paid', 'pay', 'jama', 'diye', 'diya', 'dile', 'dila', 'wapas', 'received', 'जमा', 'दिए', 'दिये', 'दिया', 'दिले', 'दिला', 'परत', 'वापस'];
    const type = lower.some((w) => creditWords.includes(w)) ? 'credit'
      : lower.some((w) => paymentWords.includes(w)) ? 'payment' : 'credit';

    const suffix = /^(ने|ला|को|कडून|चे|च्या)?$/;
    const hasWord = (word) => lower.some((w) =>
      w === word || (/[\u0900-\u097f]/.test(word) && w.startsWith(word) && suffix.test(w.slice(word.length))));
    const full = customers
      .filter((c) => c.name.toLowerCase().split(/\s+/).every(hasWord))
      .sort((a, b) => b.name.length - a.name.length);
    const first = customers.filter((c) => hasWord(c.name.toLowerCase().split(/\s+/)[0]));
    const customer = full[0] || (first.length === 1 ? first[0] : null);

    const filler = [...creditWords, ...paymentWords, 'ne', 'ko', 'ka', 'ke', 'ki', 'rupees', 'rupaye', 'rupay', 'took', 'gave', 'given', 'for', 'liya', 'ghetle', 'ने', 'को', 'का', 'रुपये', 'रुपए', 'रु', 'लिया', 'घेतले'];
    const name = customer ? customer.name : tokens.filter((w) => !filler.includes(w.toLowerCase())).join(' ');
    return { amount, type, customer, name };
  }

  // Validates anything read from storage or an imported backup file.
  function sanitize(data) {
    if (!data || !Array.isArray(data.customers)) throw new Error('Not an Udhaar Ledger backup');
    const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const id = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : newId());
    const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
    const shop = data.shop || {};
    const int = (v, min, max, fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);
    return {
      shop: {
        name: str(shop.name, 60),
        upi: validUpi(shop.upi) ? shop.upi : '',
        lang: LANGS.includes(shop.lang) ? shop.lang : 'en',
        autoReceipt: shop.autoReceipt === true,
        autoRemind: shop.autoRemind === true,
        remindAt: /^([01]\d|2[0-3]):[0-5]\d$/.test(shop.remindAt) ? shop.remindAt : '10:00',
        remindAfter: int(shop.remindAfter, 0, 365, 7),
        remindEvery: int(shop.remindEvery, 1, 90, 3),
      },
      customers: data.customers.filter((c) => c && str(c.name, 60)).map((c) => ({
        id: id(c.id),
        name: str(c.name, 60),
        phone: normalizePhone('+' + str(c.phone, 20).replace(/\D/g, '')) || '',
        limit: Number.isSafeInteger(c.limit) && c.limit > 0 ? c.limit : 0,
        promise: date(c.promise),
        remindedOn: date(c.remindedOn),
        address: str(c.address, 120),
        auto: c.auto !== false,
        msgs: (Array.isArray(c.msgs) ? c.msgs : [])
          .filter((m) => m && str(m.text, 4000) && !Number.isNaN(Date.parse(m.date)))
          .slice(-100)
          .map((m) => ({ id: id(m.id), text: str(m.text, 4000), date: m.date, sent: m.sent === true })),
        tx: (Array.isArray(c.tx) ? c.tx : [])
          .filter((t) => t && (t.type === 'credit' || t.type === 'payment') &&
            Number.isSafeInteger(t.amount) && t.amount > 0 && !Number.isNaN(Date.parse(t.date)))
          .map((t) => ({ id: id(t.id), type: t.type, amount: t.amount, note: str(t.note, 80), date: t.date })),
      })),
    };
  }

  // ---- Sync between computer and phone ----

  // A field I changed since the last sync wins; otherwise the other side's value is kept.
  function mergeFields(base, mine, theirs) {
    const out = { ...theirs };
    for (const [k, v] of Object.entries(mine)) {
      if (!Array.isArray(v) && v !== base?.[k]) out[k] = v;
    }
    return out;
  }

  function mergeList(base = [], mine = [], theirs = [], mergeItem = mergeFields) {
    const byId = (list) => new Map(list.map((x) => [x.id, x]));
    const b = byId(base);
    const m = byId(mine);
    const t = byId(theirs);
    const out = [];
    for (const item of theirs) {
      if (m.has(item.id)) out.push(mergeItem(b.get(item.id), m.get(item.id), item));
      else if (!b.has(item.id)) out.push(item); // added elsewhere; if it was in base, I deleted it
    }
    for (const item of mine) if (!t.has(item.id) && !b.has(item.id)) out.push(item);
    return out;
  }

  // Three-way merge: base is what both sides last agreed on.
  function merge(base, mine, theirs) {
    return {
      shop: mergeFields(base.shop, mine.shop, theirs.shop),
      customers: mergeList(base.customers, mine.customers, theirs.customers, (b, m, t) => ({
        ...mergeFields(b, m, t),
        tx: mergeList(b?.tx, m.tx, t.tx),
        msgs: mergeList(b?.msgs, m.msgs, t.msgs).sort((x, y) => Date.parse(x.date) - Date.parse(y.date)).slice(-100),
      })),
    };
  }

  return {
    merge, LANGS, TONES, newId, dayKey, money, parseAmount, normalizePhone, validUpi, balance, settle, trust,
    daysBetween, brokenPromise, suggestTone, collectList, ledger, autoDue, summary, reminder, receipt, statement, waLink, upiLink,
    parseEntry, sanitize,
  };
})();

if (typeof module !== 'undefined') module.exports = L;
