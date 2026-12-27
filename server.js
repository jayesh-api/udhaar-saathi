// Local server: serves the app and exposes the WhatsApp connection to it. Listens on this computer only.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exec } = require('node:child_process');
const { createWhatsApp } = require('./wa.js');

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

function createServer(wa) {
  return http.createServer(async (req, res) => {
    const reply = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const { port } = req.socket.server.address();
      const host = req.headers.host;
      // Rejecting other host names blocks DNS rebinding from websites.
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return reply(403, { error: 'Forbidden' });
      const url = req.url.split('?')[0];

      if (req.method === 'GET' && Object.hasOwn(FILES, url)) {
        const [file, type] = FILES[url];
        const charset = /^(font|image)\//.test(type) ? '' : '; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type + charset, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
        return res.end(fs.readFileSync(path.join(__dirname, file)));
      }
      if (req.method === 'GET' && url === '/api/wa/status') return reply(200, wa.status());
      if (req.method !== 'POST' || !url.startsWith('/api/wa/')) return reply(404, { error: 'Not found' });

      // Other websites must not be able to send messages from this computer.
      if (req.headers.origin !== `http://${host}` || !req.headers['content-type']?.startsWith('application/json')) {
        return reply(403, { error: 'Forbidden' });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 20000) return reply(413, { error: 'Request too large' });
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reply(400, { error: 'Invalid request' });
      }

      if (url === '/api/wa/connect') {
        wa.connect();
        return reply(200, { ok: true });
      }
      if (url === '/api/wa/logout') {
        await wa.logout();
        return reply(200, { ok: true });
      }
      if (url === '/api/wa/send') {
        const { phone, text } = body || {};
        if (typeof phone !== 'string' || !/^\d{8,15}$/.test(phone) ||
          typeof text !== 'string' || !text.trim() || text.length > 4000) {
          return reply(400, { error: 'Invalid phone number or message' });
        }
        await wa.send(phone, text);
        return reply(200, { ok: true });
      }
      return reply(404, { error: 'Not found' });
    } catch (e) {
      console.error(e);
      return reply(502, { error: e.message.split('\n')[0] });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  const url = `http://127.0.0.1:${port}/`;
  const openBrowser = () => process.argv.includes('--open') && exec(`start "" "${url}"`);
  // The session grants access to the WhatsApp account, so it lives outside the app folder.
  const wa = createWhatsApp(path.join(os.homedir(), '.udhaar-saathi', 'wa-session'));
  const server = createServer(wa);
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log(`Port ${port} is busy. The app may already be running at ${url}`);
    openBrowser();
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Udhaar Saathi is running at ${url}\nKeep this window open.`);
    openBrowser();
    if (wa.hasSession()) wa.connect();
  });
  process.on('SIGINT', async () => {
    await wa.close();
    process.exit(0);
  });
}

module.exports = { createServer };
