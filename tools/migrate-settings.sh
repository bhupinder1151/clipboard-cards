#!/usr/bin/env bash
# Generated with AI for personal use.
# Copies the settings of Clipboard Indicator (Plus) to Clipboard Cards and turns Clipboard Cards on.
# The old settings are only read. The history itself is imported by Clipboard Cards when it starts.
set -euo pipefail

old_uuid=clipboard-indicator-plus
new_uuid=clipboard-cards@bhupinder1151.github.io
old_path=/org/gnome/shell/extensions/clipboard-indicator/
schema=org.gnome.shell.extensions.clipboard-cards
schemas=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$new_uuid/schemas

fail() { echo "$1" >&2; exit 1; }
command -v dconf >/dev/null || fail 'Please install dconf first (package dconf-cli).'
[ -f "$schemas/gschemas.compiled" ] || fail 'Please run "make install" first.'

enabled=$(gsettings get org.gnome.shell enabled-extensions)
# While either runs, it could change the settings or record without your excluded apps
for uuid in "$old_uuid" "$new_uuid"; do
    [[ $enabled != *"'$uuid'"* ]] || fail "Please turn it off first: gnome-extensions disable $uuid"
done

put() { gsettings --schemadir "$schemas" set "$schema" "$1" "$2"; }
at_most() { [ "$1" -gt "$2" ] && echo "$2" || echo "$1"; }

# These had shortcuts from the start, but in Clipboard Cards they are empty until someone sets them
declare -A shortcuts=(
    [private-mode-binding]="['<Control>F8']" [toggle-menu]="['<Control>F9']" [clear-history]="['<Control>F10']"
    [prev-entry]="['<Control>F11']" [next-entry]="['<Control>F12']")
for key in "${!shortcuts[@]}"; do
    value=$(dconf read "$old_path$key")
    new_key=clipboard-cards-${key/private-mode-binding/private-mode}
    put "$new_key" "${value:-${shortcuts[$key]}}"
done

known=$(gsettings --schemadir "$schemas" list-keys "$schema")
count=0
while IFS= read -r key; do
    grep -qx -- "$key" <<< "$known" || continue
    value=$(dconf read "$old_path$key")
    case $key in
        history-size) value=$(at_most "$value" 1000) ;;
        cache-size) value=$(at_most "$value" 100) ;;
    esac
    put "$key" "$value"
    count=$((count + 1))
done < <(dconf list "$old_path")

# Last, so that it never starts without the settings above.
# "gnome-extensions disable" adds it to a second list, which would keep it off.
disabled=$(gsettings get org.gnome.shell disabled-extensions)
if [[ $disabled == *"'$new_uuid'"* ]]; then
    disabled=$(sed "s/'$new_uuid', //; s/, '$new_uuid'//; s/'$new_uuid'//" <<< "$disabled")
    gsettings set org.gnome.shell disabled-extensions "$disabled"
fi
if [ "$enabled" = '@as []' ]; then enabled="['$new_uuid']"; else enabled="${enabled%]}, '$new_uuid']"; fi
gsettings set org.gnome.shell enabled-extensions "$enabled"
echo "Copied $count settings and the shortcuts. Log out and in again to start Clipboard Cards."
