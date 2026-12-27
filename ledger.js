// The shared ledger on this computer, and the reminder schedule that runs against it.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const L = require('./logic.js');

const QUIET_FROM = '21:00';
const blank = () => L.sanitize({ customers: [] });

function createLedger(file) {
  let id = randomUUID();
  let data = blank();
  let version = Date.now();
  if (fs.existsSync(file)) {
    // A damaged file throws here, so it is never overwritten with an empty ledger.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    id = saved.id;
    data = L.sanitize(saved.data);
  }

  function commit(next) {
    if (JSON.stringify(next) === JSON.stringify(data)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write then rename, so a crash cannot leave half a file.
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ id, data: next }));
    fs.renameSync(`${file}.tmp`, file);
    data = next;
    version++;
  }

  return {
    data: () => data,
    // Sends the data only when the caller's copy is out of date.
    read: (since) => (since === version ? { id, version } : { id, version, data }),
    sync(base, next) {
      commit(L.sanitize(L.merge(L.sanitize(base), L.sanitize(next), data)));
      return { id, version, data };
    },
    update(change) {
      const next = structuredClone(data);
      change(next);
      commit(L.sanitize(next));
    },
  };
}

function createReminders(ledger, wa, clock = () => new Date()) {
  let running = false;
  const failed = new Set(); // "day:id", so a bad number is tried once a day

  const allowed = () => {
    const { shop } = ledger.data();
    const time = clock().toTimeString().slice(0, 5);
    return wa.status().state === 'ready' && shop.autoRemind && time >= shop.remindAt && time < QUIET_FROM;
  };
  const due = () => L.autoDue(ledger.data().customers, ledger.data().shop, clock());

  return async function run() {
    if (running || !allowed()) return 0;
    running = true;
    let sent = 0;
    try {
      for (const { id } of due()) {
        // Settings or balances may have changed while earlier messages were sending.
        if (!allowed()) break;
        const c = due().find((x) => x.id === id);
        const key = `${L.dayKey(clock())}:${id}`;
        if (!c || failed.has(key)) continue;
        const text = L.reminder(ledger.data().shop, c, L.suggestTone(c, clock()));
        try {
          await wa.send(c.phone, text);
        } catch (e) {
          failed.add(key);
          console.error(`Reminder to ${c.name} failed: ${e.message}`);
          continue;
        }
        ledger.update((d) => {
          const target = d.customers.find((x) => x.id === id);
          if (!target) return;
          target.remindedOn = L.dayKey(clock());
          target.msgs.push({ id: L.newId(), text, date: clock().toISOString(), sent: true });
          target.msgs = target.msgs.slice(-100);
        });
        sent++;
      }
    } finally {
      running = false;
    }
    return sent;
  };
}

module.exports = { createLedger, createReminders };
