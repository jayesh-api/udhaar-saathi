const test = require('node:test');
const assert = require('node:assert');
const L = require('./logic.js');

const NOW = new Date('2026-12-27T12:00:00');
const ago = (d) => new Date(NOW - d * 86400000).toISOString();
const cust = (name, tx, extra = {}) => ({
  id: name, name, phone: '919876543210', limit: 0, promise: '', remindedOn: '',
  tx: tx.map(([type, amount, days], i) => ({ id: `${name}${i}`, type, amount, note: '', date: ago(days) })),
  ...extra,
});

test('payments settle the oldest credit first', () => {
  const c = cust('A', [['credit', 10000, 60], ['credit', 5000, 10], ['payment', 10000, 5]]);
  assert.strictEqual(L.balance(c), 5000);
  assert.deepStrictEqual(L.settle(c, NOW), { age: 10, repayDays: [55] });
});

test('advance payment covers a later credit', () => {
  const c = cust('A', [['payment', 5000, 10], ['credit', 3000, 5]]);
  assert.strictEqual(L.balance(c), -2000);
  assert.strictEqual(L.settle(c, NOW).age, 0);
});

test('trust and tone follow repayment behaviour', () => {
  assert.strictEqual(L.trust(cust('A', [['credit', 100, 2]]), NOW).label, 'New');
  assert.strictEqual(L.trust(cust('B', [['credit', 100, 20], ['payment', 100, 15]]), NOW).label, 'Good');
  const late = cust('C', [['credit', 100, 100]]);
  assert.strictEqual(L.trust(late, NOW).label, 'Risky');
  assert.strictEqual(L.suggestTone(late, NOW), 'firm');
});

test('collect list skips promises and same-day reminders, boosts broken promises', () => {
  const list = L.collectList([
    cust('future', [['credit', 90000, 10]], { promise: '2026-12-30' }),
    cust('done', [['credit', 90000, 10]], { remindedOn: L.dayKey(NOW) }),
    cust('paid', [['credit', 100, 10], ['payment', 100, 1]]),
    cust('plain', [['credit', 1500, 10]]),
    cust('broken', [['credit', 1000, 10]], { promise: '2026-12-20' }),
  ], NOW);
  assert.deepStrictEqual(list.map((x) => x.customer.name), ['broken', 'plain']);
});

test('quick entry understands English, Hinglish and Devanagari', () => {
  const all = [cust('Ramesh Patil', []), cust('रमेश', []), cust('Raj', [])];
  const a = L.parseEntry('Ramesh 1,200 udhaar', all);
  assert.deepStrictEqual([a.customer.name, a.amount, a.type], ['Ramesh Patil', 120000, 'credit']);
  const b = L.parseEntry('Sunita ne 500 diye', all);
  assert.deepStrictEqual([b.customer, b.name, b.amount, b.type], [null, 'Sunita', 50000, 'payment']);
  const c = L.parseEntry('रमेशने २०० दिले', all);
  assert.deepStrictEqual([c.customer.name, c.amount, c.type], ['रमेश', 20000, 'payment']);
  assert.strictEqual(L.parseEntry('Rajesh 50', all).customer, null);
  assert.strictEqual(L.parseEntry('Raj ko 50 udhaar diya', all).type, 'credit');
  assert.strictEqual(L.parseEntry('Raj rs.50', all).amount, 5000);
});

test('phone, amount and UPI validation', () => {
  assert.strictEqual(L.normalizePhone('98765 43210'), '919876543210');
  assert.strictEqual(L.normalizePhone('+91 98765-43210'), '919876543210');
  assert.strictEqual(L.normalizePhone('12345'), null);
  assert.strictEqual(L.parseAmount('-5'), null);
  assert.strictEqual(L.parseAmount('0.001'), null);
  assert.strictEqual(L.parseAmount('10.5'), 1050);
  assert.ok(L.validUpi('shop.1@okaxis'));
  assert.ok(!L.validUpi('a@b&am=1'));
});

test('messages and links carry the balance in every language', () => {
  const c = cust('A&B', [['credit', 12300, 1]]);
  for (const lang of L.LANGS) {
    const shop = { name: 'My Shop', upi: 'shop@upi', lang };
    for (const tone of L.TONES) assert.match(L.reminder(shop, c, tone), /₹123/);
    assert.match(L.receipt(shop, c, c.tx[0]), /shop@upi/);
    assert.match(L.statement(shop, c), /₹123/);
  }
  const url = new URL(L.waLink(c.phone, 'x & y\n₹1'));
  assert.strictEqual(url.pathname, '/919876543210');
  assert.strictEqual(url.searchParams.get('text'), 'x & y\n₹1');
  assert.strictEqual(L.upiLink({ name: 'My Shop', upi: 'shop@upi' }, 12300),
    'upi://pay?pa=shop@upi&pn=My%20Shop&am=123.00&cu=INR&tn=Udhaar');
});

test('backup import drops invalid records', () => {
  assert.throws(() => L.sanitize({}));
  const s = L.sanitize({
    shop: { upi: 'bad', lang: 'xx' },
    customers: [null, { name: '' }, { name: 'Ok', id: '"><x', tx: [{ type: 'credit', amount: -1, date: ago(1) }, { type: 'gift', amount: 1, date: ago(1) }] }],
  });
  assert.deepStrictEqual([s.shop.name, s.shop.upi, s.shop.lang], ['', '', 'en']);
  assert.strictEqual(s.customers.length, 1);
  assert.strictEqual(s.customers[0].tx.length, 0);
  assert.match(s.customers[0].id, /^\w+$/);
});

test('automatic reminders respect phone, opt-out, age and repeat gap', () => {
  const shop = { remindAfter: 7, remindEvery: 3 };
  const due = L.autoDue([
    cust('ok', [['credit', 100, 10]]),
    cust('noPhone', [['credit', 100, 10]], { phone: '' }),
    cust('optedOut', [['credit', 100, 10]], { auto: false }),
    cust('tooNew', [['credit', 100, 2]]),
    cust('recent', [['credit', 100, 10]], { remindedOn: '2026-12-26' }),
    cust('again', [['credit', 100, 10]], { remindedOn: '2026-12-23' }),
    cust('promisedToday', [['credit', 100, 2]], { promise: '2026-12-27' }),
  ], shop, NOW);
  assert.deepStrictEqual(due.map((c) => c.name).sort(), ['again', 'ok', 'promisedToday']);
});

test('old backups load with automation off', () => {
  const s = L.sanitize({ shop: { name: 'S' }, customers: [{ name: 'Old', tx: [] }] });
  assert.strictEqual(s.shop.autoRemind, false);
  assert.strictEqual(s.shop.autoReceipt, false);
  assert.deepStrictEqual(s.customers[0].msgs, []);
});
