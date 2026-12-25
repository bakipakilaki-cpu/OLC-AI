#!/usr/bin/env bash
# Runs the OLC server on the Linux laptop as a user service and opens it through Tailscale Funnel.
# Usage, from the project folder:  bash server/setup-laptop.sh
# Safe to run again after every update.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"

command -v node >/dev/null || { echo "Node.js is not installed. Install version 20 or newer."; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || { echo "Node.js $(node -v) is too old. Install version 20 or newer."; exit 1; }
[ -f .env ] || { cp .env.example .env; chmod 600 .env; echo "Created .env. Put your keys in it (nano .env), then run this again."; exit 1; }
chmod 600 .env

has() { grep -Eq "^$1=.{15,}" .env && ! grep -Eqi "^$1=.*(your|xxx)" .env; }
for k in GROQ_API_KEY GEMINI_API_KEY; do has "$k" || { echo "$k is missing in .env. Add it, then run this again."; exit 1; }; done
for k in OPENROUTER_API_KEY NVIDIA_API_KEY CLOUDFLARE_API_TOKEN; do has "$k" || echo "Note: $k is not set. OLC works without it, with fewer backups."; done

mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/olc-ai.service <<UNIT
[Unit]
Description=OLC AI server
After=network-online.target

[Service]
WorkingDirectory=$ROOT
Environment=PORT=47820
Environment=HOST=127.0.0.1
ExecStart=$(command -v node) server/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable olc-ai
systemctl --user restart olc-ai
loginctl enable-linger "$USER" || echo "Note: run 'sudo loginctl enable-linger $USER' so OLC starts without logging in."

for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -fs http://127.0.0.1:47820/api/health >/dev/null && ok=1 && break
  sleep 1
done
if [ -z "${ok:-}" ]; then
  echo "The server did not start. If port 47820 is in use, stop the old OLC server first. Last lines:"
  journalctl --user -u olc-ai -n 15 --no-pager
  exit 1
fi

tailscale funnel --bg 47820 || { echo "Server is running, but Tailscale refused. Run: sudo tailscale funnel --bg 47820"; exit 1; }
echo "Done. OLC is running and starts by itself after a restart."
