#!/usr/bin/env bash
# Runs inside the container: install the extension, start a session, run tests.
set -euo pipefail
export XDG_RUNTIME_DIR=/tmp/run XDG_CURRENT_DESKTOP=GNOME
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
mkdir -p ~/output ~/Downloads ~/.config
echo 'XDG_DOWNLOAD_DIR="$HOME/Downloads"' > ~/.config/user-dirs.dirs

# An app whose launcher has another name than its window
mkdir -p ~/.local/share/applications
cat > ~/.local/share/applications/my-password-safe.desktop <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Password Safe
Exec=true
StartupWMClass=test.TypingWindow
DESKTOP

cp -r /src ~/build
make -C ~/build install > ~/output/install.log 2>&1 \
    || { cat ~/output/install.log; echo 'make install failed'; exit 1; }

# GNOME Shell will not start without a system bus; an empty private one will do.
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/system_bus
dbus-daemon --session --address="$DBUS_SYSTEM_BUS_ADDRESS" --fork --nopidfile

# Test results go to stdout; noise from the desktop services goes to a log.
exec dbus-run-session -- python3 -B /src/tests/test_extension.py "$@" 2> ~/output/session.log
