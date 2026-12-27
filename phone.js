// Phone access: a Cloudflare quick tunnel to a separate port where every API call needs the pairing code.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

function findCloudflared() {
  // The usual install folders are checked too, because PATH is stale until a new window is opened.
  const { LOCALAPPDATA, ProgramFiles } = process.env;
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter),
    LOCALAPPDATA && path.join(LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'),
    ProgramFiles && path.join(ProgramFiles, 'cloudflared'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'cloudflared'),
  ].filter(Boolean);
  return dirs.map((d) => path.join(d, 'cloudflared.exe')).find((p) => fs.existsSync(p));
}

// makeServer(getToken) returns the HTTP server that the tunnel points at.
// With appUrl, the phone opens that hosted app and it talks to this computer through the tunnel.
function createPhoneAccess(makeServer, port, appUrl = '') {
  const pairLink = (tunnelUrl, code) => (appUrl
    ? `${appUrl}/#pair=${code}&pc=${new URL(tunnelUrl).host}`
    : `${tunnelUrl}/#pair=${code}`);
  let state = 'off';
  let url = '';
  let error = '';
  let token = '';
  let tunnel = null;
  let server = null;

  function stop(message = '') {
    tunnel?.kill();
    server?.closeAllConnections();
    server?.close();
    tunnel = server = null;
    state = 'off';
    url = token = '';
    error = message;
  }

  function start() {
    if (state !== 'off') return;
    const exe = findCloudflared();
    if (!exe) return stop('cloudflared is not installed. In PowerShell run: winget install --id Cloudflare.cloudflared');
    state = 'starting';
    error = '';
    token = randomBytes(32).toString('base64url'); // new code every time it is turned on
    server = makeServer(() => token);
    server.on('error', (e) => stop(`Could not start phone access: ${e.message}`));
    server.listen(port, '127.0.0.1', () => {
      const child = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true });
      tunnel = child;
      const timer = setTimeout(() => state === 'starting' && stop('The tunnel did not start. Check the internet connection.'), 45000);
      let log = '';
      child.stderr.on('data', (chunk) => {
        if (state !== 'starting') return;
        log = (log + chunk).slice(-4000);
        const found = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
        if (found && /Registered tunnel connection/.test(log)) {
          url = found[0];
          state = 'ready';
          clearTimeout(timer);
        }
      });
      child.on('error', (e) => tunnel === child && stop(`Could not run cloudflared: ${e.message}`));
      child.on('exit', () => {
        clearTimeout(timer);
        if (tunnel === child) stop('The tunnel closed. Turn phone access on again.');
      });
    });
  }

  process.on('exit', () => tunnel?.kill());

  return {
    // The code sits after "#", so it is never sent to Cloudflare or written to server logs.
    status: () => ({ state, error, link: state === 'ready' ? pairLink(url, token) : '' }),
    start,
    stop: () => stop(),
  };
}

module.exports = { createPhoneAccess };
