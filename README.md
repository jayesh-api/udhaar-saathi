# Udhaar Saathi

Dev Café Buildathon, PS 1 (Business): Udhaar Ledger Chaos.

A khata book with a profile for every customer, which sends the WhatsApp messages itself.

## Run

Double-click `start.cmd` and keep its window open. It installs once, starts the app and opens http://127.0.0.1:8000.
Needs Node.js, and Google Chrome or Microsoft Edge.

## Link WhatsApp

1. Open Settings (⚙️) and tap **Connect WhatsApp and automate**.
2. On the phone: WhatsApp → Linked devices → Link a device, then scan the QR.
3. Receipts and reminders are now on. Change or switch them off under **Automatic messages**.

The link uses [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js), which is unofficial. WhatsApp can ban numbers that use it, so prefer a spare number. A real business should move to the official WhatsApp Business Cloud API.

The app spaces messages a few seconds apart and stops at 100 a day. The login is saved in `%USERPROFILE%\.udhaar-saathi`; delete that folder or tap Disconnect to remove it.

## Use it from your phone, with automatic sending

1. Install Cloudflare's tunnel program once: `winget install --id Cloudflare.cloudflared`
2. Start the app with `start.cmd` and link WhatsApp.
3. In Settings, tap **Turn on phone access** and scan the code with your phone.

The code opens the hosted app named by `homepage` in `package.json`, which then talks to your computer. Change it to your own deployment, or remove it to serve the app through the tunnel itself.

The computer holds the ledger (`%USERPROFILE%\.udhaar-saathi\ledger.json`) and sends the messages, so phone and computer show the same data and reminders go out even when the phone is closed. The computer must stay on and online.

Phone access uses a [Cloudflare quick tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), meant for testing and demos. It is off until you turn it on. The pairing code changes every time, and so does the link, so scan again after turning it on. Anyone who has the code can read the ledger and send messages from your number.

## Deploy to Vercel (phone app)

From this folder:

    npx vercel --prod

Or push the folder to GitHub and import it at vercel.com with framework "Other" and no build command.

On the phone, open the site, then Android: Chrome menu → Install app. iPhone: Safari → Share → Add to Home Screen.

- Vercel hosts the static app only. On its own, messages open in WhatsApp ready to send; for automatic sending, pair it with your computer (above).
- Unpaired, the hosted app keeps its own data. Paired, it shows the computer's ledger.
- It works offline after the first visit.

## Features

| Problem | Feature |
|---|---|
| Notebooks | A profile per customer with "You gave" / "You got" entries and running balance |
| Slow typing | Speak or type "Ramesh 200 udhaar" (English, Hinglish, Hindi, Marathi) |
| Forgotten payments | Automatic reminders, plus a "Collect today" list |
| Awkward reminders | Gentle, friendly or firm message, picked automatically, in 3 languages |
| Disputes | Automatic receipt, statement, and a message history in each profile |
| Slow payment | UPI QR with the exact amount |
| Bad debt | Trust score, credit limit warning, promise-to-pay dates |

## Demo script (2 minutes)

1. Load sample data. Open Sunita and add your own number to her profile.
2. In Settings, connect WhatsApp and turn on receipts.
3. On her profile tap **You gave**, enter 150, and show the receipt arriving on your phone.
4. Show the Messages tab, then Remind and UPI QR.
5. Turn on automatic reminders.

## Limits

- Reminders go out only while `start.cmd` is running.
- The Vercel copy keeps its own data in the phone's browser. Use Settings → Download backup.
- "Sent" means WhatsApp accepted the message, not that it was read.
- Voice input needs internet; the browser's speech service processes the audio.
- Never point a tunnel or port forward at port 8000; it has no login. Phone access uses its own port, which requires the pairing code.

## Test

    npm test

The look is described in [DESIGN.md](DESIGN.md).

`qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT). The Kalam font in `fonts/` is under the SIL Open Font License (`fonts/LICENSE`).
