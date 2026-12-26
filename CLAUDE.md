# OLC AI

AI assistant for web (`https://olcai.web.app`) and desktop (Electron: sees the screen, clicks, runs commands, codes in folders). Plain JavaScript, no framework and no build step. The owner writes Serbian: reply in Serbian. The app's own UI text is English.

## Where things are

| Path | What it is |
|---|---|
| `web/` | Web app on Firebase Hosting. `app.js` holds nearly all logic, `enhancements.js` small extras. |
| `desktop/` | Electron app. `main.js` (windows, shortcuts, IPC), `preload.js` (`window.olcDesktop`), `app.html` + `app.js` (main window), `mini-overlay.html` (shortcut window), `os-control.js` (mouse, files, shell, undo). |
| `server/index.js` | The API, with no npm dependencies. The same file runs inside the desktop app and on the laptop. |
| `server/setup-laptop.sh` | Installs the server on the Linux laptop (systemd user service + Tailscale Funnel). |
| `server/olc-ai-proxy.php`, `functions/index.js` | Optional backups for chat. Neither is deployed today. |
| `android/` | Capacitor wrapper with its own copy of `web/` and its own icons. |
| `design-slike/` | Approved mockups. The UI should look like these. |

Data lives in Firebase RTDB under `/olc_ai`. Local server data is in `~/.olc-desktop` (override with `OLC_DATA_DIR`).

## Commands

```bash
npm run start:server       # API + web on http://127.0.0.1:47820
npm run start:desktop      # Electron app
npm run sync:design        # copy design.css, lens.svg, icon.svg from web/ to desktop/
npm run deploy:hosting     # publishes the website: ask first
cd desktop && npm run build:mac
```

There are no automated tests. Before calling something done: `node --check` each changed file, open the page and look at the console, and call the changed endpoint. To test the server without touching real data, use `OLC_DATA_DIR=<temp> PORT=<free port> node server/index.js`.

## How a chat request travels

- **Web**: laptop server if `/api/health` answers, otherwise Firebase AI (Gemini) straight from the browser. So web chat works, with fewer models, while the laptop is off.
- **Desktop**: always its own embedded server. If that machine has no provider keys, the embedded server forwards the model call to the laptop (`/api/relay`).
- **`/v1/chat/completions`**: public API on the laptop, needs an `olc_live_…` key.

## Models (checked 26 December 2026)

`runModelWithFallback` in `server/index.js` tries the tier's provider, then Gemini, Groq, OpenRouter, SambaNova, Cloudflare.

| Provider | Status | Models in use |
|---|---|---|
| Groq | works, fastest | `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` |
| Gemini | works; `gemini-3.8-flash` is usually busy | `gemini-3.5-flash-lite`, `gemini-3.8-flash` |
| NVIDIA | works, 3 to 15 seconds | `qwen/qwen4-35b-a3b`, `nvidia/nemotron-3.5-super-vl-120b-a12b` |
| Cloudflare | works, 10,000 free Neurons a day | `@cf/openai/gpt-oss-20b`, `@cf/openai/gpt-oss-120b` |
| OpenRouter | works, slow queue | `openrouter/free` |
| Mistral | 402, needs a subscription | Codex High falls back to Groq |
| SambaNova | 402, needs a payment card | Fast uses Groq first |

Model names go stale. When a tier fails, call the provider directly before editing the lists.

## Security rules

- `/api/screen|fs|os|gmail|keys|chats|memory|usage` answer only with the `X-OLC-Local` token, which `desktop/main.js` creates on each launch. Never open one of them to the public server, and never run actions for a request without the token.
- The server listens on `127.0.0.1`. Only Tailscale Funnel exposes it.
- Never print, log or commit keys. `.env` is ignored by git; `.env.example` holds names only.
- Gmail credentials stay on the computer, never in RTDB.

This repository is public: never describe an open security problem in it. Open items are in the owner's private notes.

- Remote access stays off until the database is locked down with Firebase Auth and rules.
- The public server refuses the default admin password (`adminPassHash`).

## Design

- `web/design.css` is the design system. It loads last and overrides the older `styles.css`, `enhancements.css` and `app.css`. Edit it only in `web/`, then run `npm run sync:design`.
- Use its variables, never raw colours: `--accent` blue for actions, `--focus` coral only for the viewfinder corners and focus. Themes: dark, amoled, midnight, light.
- The signature is the viewfinder: four coral corners around the message box, repeated in the logo and the overlay.
- Labels are short, in sentence case, with no emoji. Icons are inline SVG, 2px stroke.
- After changing web files, raise the cache name in `web/sw.js`, otherwise people keep the old version.
- Check at 390 px and 1440 px, in dark and light.
