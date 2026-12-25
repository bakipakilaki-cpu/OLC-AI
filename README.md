# OLC Desktop & OLC AI (`olcai.web.app`)

Screen-seeing AI assistant with global shortcut mini-overlay, OS mouse/command automation, coding studio, and chat — built for **Web, macOS, Windows, Linux, and Android**.

## Models
Every OLC tier tries its own provider first and then falls back to the others, so one provider being down does not stop the app. The current list and status of each provider is in `CLAUDE.md`. Keys go in `.env` (see `.env.example`).

## Global Shortcuts
- **macOS**: `Cmd + Shift + S`
- **Windows / Linux**: `Win + Shift + S` (falls back to `Alt + Shift + S` if Windows reserves `Win + Shift + S`)

## Quick Start
1. Start the local Web App & Desktop Bridge server:
   ```bash
   npm run start:server
   ```
   Open `http://127.0.0.1:47820`.
2. Install & launch **OLC Desktop** (Electron app):
   ```bash
   cd desktop && npm install && npm start
   ```
3. Build native installers:
   - macOS: `cd desktop && npm run build:mac`
   - Windows: `cd desktop && npm run build:win`
   - Linux: `cd desktop && npm run build:linux`
   - Android: `android/capacitor.config.json` + installable PWA (`web/manifest.webmanifest`)

## Server on the laptop
```bash
bash server/setup-laptop.sh
```
It checks `.env`, runs the server as a user service on port 47820 and opens it through Tailscale Funnel.

## Subscriptions & Admin (`bytestore.web.app`)
- Paid plans are activated using **11-character alphanumeric codes** purchased on `https://bytestore.web.app`.
- Sign in to the **Admin Console** with `bakipakilaki@gmail.com` to generate multi-line batches of 11-character codes (one per line) and manage user subscriptions.

## Firebase Hosting (`olcai.web.app`)
```bash
firebase hosting:sites:create olcai --project bp-technology
firebase deploy --only hosting:olcai
```
