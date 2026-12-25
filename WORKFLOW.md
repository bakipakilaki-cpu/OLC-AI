# OLC AI — Deployment & Update Workflow

1. **After every Web change (`web/`)**:
   - Run `npm run deploy:hosting` to deploy to `https://olcai.web.app`.
2. **After every Desktop/Server change (`desktop/` or `server/`)**:
   - Build macOS (`cd desktop && npm run build:mac`) and update `/Applications/OLC AI.app` on this device.
3. **After every change to `web/design.css`, `web/lens.svg` or `web/icon.svg`**:
   - Run `npm run sync:design` so the desktop app gets the same files.
4. **After every Server change (`server/`)**:
   - On the laptop: `git pull`, then `bash server/setup-laptop.sh`.
