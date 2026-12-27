// WhatsApp connection through whatsapp-web.js (unofficial, linked like WhatsApp Web).
const fs = require('node:fs');
const path = require('node:path');

const DAILY_LIMIT = 100;
const GAP_MS = 6000;

function findBrowser() {
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const apps = [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe']];
  return apps.flatMap((a) => roots.map((r) => path.join(r, ...a))).find((p) => fs.existsSync(p));
}

function createWhatsApp(sessionDir) {
  let client = null;
  let state = 'off';
  let qr = '';
  let error = '';
  let me = '';
  let queue = Promise.resolve();
  let lastSent = 0;
  let day = '';
  let sentToday = 0;

  async function reset(message = '') {
    const old = client;
    client = null;
    state = 'off';
    qr = me = '';
    error = message;
    await old?.destroy().catch(() => {});
  }

  async function connect() {
    if (client) return;
    state = 'starting';
    error = '';
    try {
      const { Client, LocalAuth } = require('whatsapp-web.js');
      const executablePath = findBrowser();
      if (!executablePath) throw new Error('Install Google Chrome or Microsoft Edge first.');
      const current = new Client({
        authStrategy: new LocalAuth({ dataPath: sessionDir }),
        puppeteer: { headless: true, executablePath },
      });
      client = current;
      current.on('qr', (code) => { state = 'qr'; qr = code; });
      current.on('authenticated', () => { state = 'starting'; qr = ''; });
      current.on('ready', () => { state = 'ready'; qr = ''; me = current.info?.wid?.user || ''; });
      current.on('auth_failure', () => reset('WhatsApp sign-in failed. Connect again.'));
      current.on('disconnected', () => reset('WhatsApp disconnected. Connect again.'));
      await current.initialize();
    } catch (e) {
      console.error(e);
      await reset(`Could not start WhatsApp: ${e.message.split('\n')[0]}`);
    }
  }

  async function deliver(phone, text) {
    if (state !== 'ready') throw new Error('WhatsApp is not connected.');
    const today = new Date().toDateString();
    if (today !== day) { day = today; sentToday = 0; }
    if (sentToday >= DAILY_LIMIT) throw new Error(`Daily limit of ${DAILY_LIMIT} messages reached.`);
    // Spacing messages out lowers the chance of WhatsApp flagging the number.
    const wait = lastSent + GAP_MS + Math.random() * 3000 - Date.now();
    if (lastSent && wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (state !== 'ready') throw new Error('WhatsApp is not connected.');
    const chat = await client.getNumberId(phone);
    if (!chat) throw new Error('This number is not on WhatsApp.');
    lastSent = Date.now();
    await client.sendMessage(chat._serialized, text, { sendSeen: false });
    sentToday++;
  }

  return {
    status: () => ({ state, qr, error, me }),
    connect,
    // One message at a time.
    send(phone, text) {
      const run = queue.then(() => deliver(phone, text));
      queue = run.catch(() => {});
      return run;
    },
    async logout() {
      await client?.logout().catch((e) => console.error(e));
      await reset();
    },
    close: () => reset(),
    hasSession: () => fs.existsSync(path.join(sessionDir, 'session')),
  };
}

module.exports = { createWhatsApp };
