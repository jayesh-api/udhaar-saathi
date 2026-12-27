const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('./logic.js');
const { createLedger, createReminders } = require('./ledger.js');
const { createServer } = require('./server.js');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'udhaar-')), 'ledger.json');
const state = (customers, shop = {}) => L.sanitize({ shop, customers });
const person = (id, extra = {}) => ({ id, name: id, phone: '919876543210', tx: [], msgs: [], ...extra });
const entry = (id, rupees, daysAgo = 0) => ({ id, type: 'credit', amount: rupees * 100, date: new Date(Date.now() - daysAgo * 86400000).toISOString() });

test('edits from two devices are both kept, deletions stay deleted', () => {
  const base = state([person('a', { tx: [entry('t1', 10)] }), person('gone')]);
  const phone = state([person('a', { tx: [entry('t1', 10), entry('t2', 20)] })], { name: 'Phone Shop' });
  const computer = state([person('a', { address: 'MG Road', tx: [entry('t1', 10), entry('t3', 30)] }), person('gone'), person('new')]);
  const merged = L.merge(base, phone, computer);
  assert.deepStrictEqual(merged.customers.map((c) => c.id), ['a', 'new']);
  assert.deepStrictEqual(merged.customers[0].tx.map((t) => t.id).sort(), ['t1', 't2', 't3']);
  assert.strictEqual(merged.customers[0].address, 'MG Road');
  assert.strictEqual(merged.shop.name, 'Phone Shop');
});

test('the ledger survives a restart and a damaged file is not overwritten', () => {
  const file = tmp();
  const first = createLedger(file);
  const synced = first.sync(state([]), state([person('a')]));
  assert.strictEqual(createLedger(file).data().customers.length, 1);
  assert.strictEqual(first.read(synced.version).data, undefined);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => createLedger(file));
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{broken');
});

test('the computer sends due reminders once and records them', async () => {
  const ledger = createLedger(tmp());
  ledger.sync(state([]), state([person('a', { tx: [entry('t', 100, 20)] })], { autoRemind: true, remindAt: '00:00' }));
  const sent = [];
  const wa = { status: () => ({ state: 'ready' }), send: async (...args) => sent.push(args) };
  const noon = () => new Date(new Date().setHours(12, 0, 0, 0));
  const run = createReminders(ledger, wa, noon);
  assert.strictEqual(await run(), 1);
  assert.strictEqual(await run(), 0);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(ledger.data().customers[0].msgs[0].sent, true);
  assert.strictEqual(await createReminders(ledger, wa, () => new Date(new Date().setHours(22)))(), 0);
});

test('a phone needs the pairing code and cannot link or unlink WhatsApp', async (t) => {
  let linked = 0;
  const wa = { status: () => ({ state: 'ready', qr: 'secret-qr', me: '91' }), send: async () => {}, connect: () => linked++, logout: async () => linked++ };
  const server = createServer(wa, { ledger: createLedger(tmp()), getToken: () => 'right-code' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = (p, init = {}, code = 'right-code') => fetch(`http://127.0.0.1:${server.address().port}${p}`, {
    ...init, headers: { 'content-type': 'application/json', ...(code && { authorization: `Bearer ${code}` }) },
  });
  const post = (p, body = {}, code) => call(p, { method: 'POST', body: JSON.stringify(body) }, code);

  assert.strictEqual((await call('/api/ledger', {}, '')).status, 401);
  assert.strictEqual((await call('/api/ledger', {}, 'wrong-code')).status, 401);
  assert.strictEqual((await post('/api/wa/send', { phone: '919876543210', text: 'x' }, '')).status, 401);
  assert.strictEqual((await call('/api/ledger')).status, 200);
  assert.strictEqual((await post('/api/wa/send', { phone: '919876543210', text: 'x' })).status, 200);
  assert.strictEqual((await (await call('/api/wa/status')).json()).qr, undefined);
  for (const p of ['/api/wa/connect', '/api/wa/logout', '/api/phone/start']) assert.strictEqual((await post(p)).status, 404);
  assert.strictEqual((await call('/api/phone')).status, 404);
  assert.strictEqual(linked, 0);
});
