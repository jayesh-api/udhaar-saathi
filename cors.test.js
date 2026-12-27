const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('./server.js');

test('only the hosted app may call the phone server from another origin', async (t) => {
  const app = 'https://my-app.example';
  const server = createServer({ status: () => ({ state: 'ready' }) }, { getToken: () => 'right-code', appOrigin: app });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = (method, origin, code) => fetch(`http://127.0.0.1:${server.address().port}/api/wa/status`, {
    method, headers: { origin, ...(code && { authorization: `Bearer ${code}` }) },
  });

  const preflight = await call('OPTIONS', app);
  assert.strictEqual(preflight.status, 204);
  assert.strictEqual(preflight.headers.get('access-control-allow-origin'), app);
  assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/);
  assert.strictEqual((await call('GET', app, 'right-code')).headers.get('access-control-allow-origin'), app);
  assert.strictEqual((await call('GET', app)).status, 401);
  const stranger = await call('OPTIONS', 'https://evil.example');
  assert.strictEqual(stranger.headers.get('access-control-allow-origin'), null);
});
