const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createServer } = require('./server.js');

function call(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('only this app can send messages, and private files are not served', async (t) => {
  const sent = [];
  const server = createServer({
    status: () => ({ state: 'ready' }),
    send: async (phone, text) => sent.push([phone, text]),
    connect() {},
    logout: async () => {},
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const { port } = server.address();
  const good = { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` };
  const send = (headers, body = { phone: '919876543210', text: 'hi' }) =>
    call(port, '/api/wa/send', { method: 'POST', headers, body: JSON.stringify(body) });

  assert.strictEqual(await send(good), 200);
  assert.strictEqual(await send({ ...good, origin: 'https://evil.example' }), 403);
  assert.strictEqual(await send({ 'content-type': 'application/json' }), 403);
  assert.strictEqual(await send({ ...good, 'content-type': 'text/plain' }), 403);
  assert.strictEqual(await send({ ...good, host: 'evil.example' }), 403);
  assert.strictEqual(await send(good, { phone: '12', text: 'hi' }), 400);
  assert.strictEqual(await send(good, { phone: '919876543210', text: ' ' }), 400);
  assert.deepStrictEqual(sent, [['919876543210', 'hi']]);

  assert.strictEqual(await call(port, '/app.js'), 200);
  assert.strictEqual(await call(port, '/fonts/kalam-devanagari-700-normal.woff2'), 200);
  for (const path of ['/server.js', '/package.json', '/../wa.js', '/node_modules/x']) {
    assert.strictEqual(await call(port, path), 404);
  }
});
