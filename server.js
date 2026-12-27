// Local server: serves the app, holds the shared ledger and exposes the WhatsApp connection.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exec } = require('node:child_process');
const { timingSafeEqual } = require('node:crypto');
const { createWhatsApp } = require('./wa.js');
const { createLedger, createReminders } = require('./ledger.js');
const { createPhoneAccess } = require('./phone.js');

// Only these files are ever served.
const FILES = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/logic.js': ['logic.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/qrcode.js': ['qrcode.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};
for (const name of ['icon-192', 'icon-512', 'apple-touch-icon']) {
  FILES[`/icons/${name}.png`] = [`icons/${name}.png`, 'image/png'];
}
for (const set of ['latin', 'latin-ext', 'devanagari']) {
  const font = `fonts/kalam-${set}-700-normal.woff2`;
  FILES[`/${font}`] = [font, 'font/woff2'];
}

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function readJson(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) || {};
  } catch {
    throw Object.assign(new Error('Invalid request'), { status: 400 });
  }
}

// Without getToken this is the computer's own server. With it, this is the server phones reach
// through the tunnel: every API call needs the pairing code, and WhatsApp cannot be linked or unlinked.
function createServer(wa, { ledger, phone, getToken, appOrigin } = {}) {
  const remote = Boolean(getToken);
  return http.createServer(async (req, res) => {
    const reply = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const host = req.headers.host;
      if (!remote) {
        const { port } = req.socket.server.address();
        // Rejecting other host names blocks DNS rebinding from websites.
        if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reply(403, { error: 'Forbidden' });
      }
      const [url, query] = req.url.split('?');
      const get = req.method === 'GET';

      if (get && Object.hasOwn(FILES, url)) {
        const [file, type] = FILES[url];
        const charset = /^(font|image)\//.test(type) ? '' : '; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type + charset, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
        return res.end(fs.readFileSync(path.join(__dirname, file)));
      }
      if (!url.startsWith('/api/')) return reply(404, { error: 'Not found' });

      // Only the hosted copy of this app may call the phone server from another origin.
      if (remote && appOrigin && req.headers.origin === appOrigin) {
        res.setHeader('Access-Control-Allow-Origin', appOrigin);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
          // Browsers ask first, without the pairing code.
          res.writeHead(204, {
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type',
            'Access-Control-Max-Age': '600',
          });
          return res.end();
        }
      }

      if (remote) {
        const token = getToken();
        if (!token || !same(String(req.headers.authorization || ''), `Bearer ${token}`)) {
          return reply(401, { error: 'Pair this phone again.' });
        }
      }

      if (get && url === '/api/wa/status') {
        const status = wa.status();
        return reply(200, remote ? { state: status.state, me: status.me } : status);
      }
      if (get && url === '/api/ledger' && ledger) {
        return reply(200, ledger.read(Number(new URLSearchParams(query).get('v'))));
      }
      if (get && url === '/api/phone' && phone && !remote) return reply(200, phone.status());
      if (req.method !== 'POST') return reply(404, { error: 'Not found' });

      // Other websites must not be able to act on this computer's behalf.
      if ((!remote && req.headers.origin !== `http://${host}`) || !req.headers['content-type']?.startsWith('application/json')) {
        return reply(403, { error: 'Forbidden' });
      }

      if (url === '/api/ledger/sync' && ledger) {
        const { base, next } = await readJson(req, 5e6);
        if (!Array.isArray(base?.customers) || !Array.isArray(next?.customers)) return reply(400, { error: 'Invalid ledger' });
        return reply(200, ledger.sync(base, next));
      }
      const body = await readJson(req, 20000);
      if (url === '/api/wa/send') {
        const { phone: to, text } = body;
        if (typeof to !== 'string' || !/^\d{8,15}$/.test(to) || typeof text !== 'string' || !text.trim() || text.length > 4000) {
          return reply(400, { error: 'Invalid phone number or message' });
        }
        await wa.send(to, text);
        return reply(200, { ok: true });
      }
      if (remote) return reply(404, { error: 'Not found' });

      if (url === '/api/wa/connect') wa.connect();
      else if (url === '/api/wa/logout') await wa.logout();
      else if (url === '/api/phone/start' && phone) phone.start();
      else if (url === '/api/phone/stop' && phone) phone.stop();
      else return reply(404, { error: 'Not found' });
      return reply(200, { ok: true });
    } catch (e) {
      if (!e.status) console.error(e);
      return reply(e.status || 502, { error: e.message.split('\n')[0] });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  const url = `http://127.0.0.1:${port}/`;
  const openBrowser = () => process.argv.includes('--open') && exec(`start "" "${url}"`);
  // The WhatsApp session and the ledger live outside the app folder, which may be shared or published.
  const home = path.join(os.homedir(), '.udhaar-saathi');
  const wa = createWhatsApp(path.join(home, 'wa-session'));
  const ledger = createLedger(path.join(home, 'ledger.json'));
  // "homepage" in package.json is the hosted app that phones open, e.g. on Vercel.
  const appUrl = (require('./package.json').homepage || '').replace(/\/+$/, '');
  const appOrigin = appUrl && new URL(appUrl).origin;
  const phone = createPhoneAccess((getToken) => createServer(wa, { ledger, getToken, appOrigin }), port + 1, appUrl);
  const remind = createReminders(ledger, wa);
  const server = createServer(wa, { ledger, phone });

  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log(`Port ${port} is busy. The app may already be running at ${url}`);
    openBrowser();
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Udhaar Saathi is running at ${url}\nKeep this window open.`);
    openBrowser();
    if (wa.hasSession()) wa.connect();
    setInterval(() => remind().catch((e) => console.error(e)), 30000);
  });
  process.on('SIGINT', async () => {
    phone.stop();
    await wa.close();
    process.exit(0);
  });
}

module.exports = { createServer };
