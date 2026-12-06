#!/usr/bin/env bash
set -euo pipefail
repo=/opt/grade5-release
test "$(id -u)" = 0
systemctl cat grade5-study.service >/dev/null
if [ ! -d "$repo/.git" ]; then
  git clone https://github.com/ikgw/grade5-study.git "$repo"
fi
install -m 0755 /dev/stdin /usr/local/sbin/grade5-sync <<'SYNC'
#!/usr/bin/env bash
set -euo pipefail
repo=/opt/grade5-release
live=/opt/grade5-vps
git -C "$repo" pull --ff-only origin main
revision=$(git -C "$repo" rev-parse HEAD)
marker="$live/.release"
if [ -f "$marker" ] && [ "$(cat "$marker")" = "$revision" ]; then exit 0; fi
python3 -m py_compile "$repo/server.py"
for file in server.py web/index.html web/app.js web/bank.js; do
  install -m 0644 "$repo/$file" "$live/$file.new"
done
for file in server.py web/index.html web/app.js web/bank.js; do
  mv -f "$live/$file.new" "$live/$file"
done
systemctl restart grade5-study.service
curl -fsS --retry 4 --retry-connrefused --max-time 5 http://127.0.0.1:8765/api/attempts >/dev/null
printf '%s\n' "$revision" > "$marker"
SYNC
cat > /etc/systemd/system/grade5-sync.service <<'EOF'
[Unit]
Description=Update Grade 5 Study from GitHub
After=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/grade5-sync
EOF
cat > /etc/systemd/system/grade5-sync.timer <<'EOF'
[Unit]
Description=Check for Grade 5 Study updates
[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl start grade5-sync.service
systemctl enable --now grade5-sync.timer
systemctl is-active grade5-sync.timer
