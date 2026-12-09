#!/bin/sh
# Installs Windowful tabs' update helper for this folder (macOS, Linux: Chrome, Chromium, Edge, Brave, Firefox), for
# the current user only.
#   sh native-host/install.sh <id>
# The id is the one Settings -> Version shows (chrome://extensions lists it too); without it only Firefox is set up.
# Run it again with another id to allow that one as well. native-host/uninstall.sh takes it all away.
# The helper is a Python 3 script (macOS: the Xcode command line tools have it; Linux: the python3 package).
set -eu

NAME=com.maxiikk.windowful_tabs
GECKO_ID=tabazing@maxiikk.github.io
HERE=$(cd "$(dirname "$0")" && pwd)
REPOSITORY=$(cd "$HERE/.." && pwd)
EXTENSION_ID=${1:-}

PYTHON=$(command -v python3 || true)
if [ -z "$PYTHON" ]; then
  echo "python3 was not found. The helper is a Python 3 script: install Python 3 (macOS: xcode-select --install;" >&2
  echo "Debian/Ubuntu: sudo apt install python3; Fedora: sudo dnf install python3), then run this again." >&2
  exit 1
fi
[ -f "$REPOSITORY/manifest.json" ] || { echo "No manifest.json in $REPOSITORY: run this from the extension's folder." >&2; exit 1; }
[ "$EXTENSION_ID" = "$GECKO_ID" ] && EXTENSION_ID=''
if [ -n "$EXTENSION_ID" ] && ! printf '%s' "$EXTENSION_ID" | grep -Eq '^[a-p]{32}$'; then
  echo "Not an extension id: $EXTENSION_ID (32 letters a to p, as Settings -> Version shows it)." >&2
  exit 1
fi
command -v git >/dev/null 2>&1 || echo "Warning: git was not found: the helper needs it to update." >&2
[ -e "$REPOSITORY/.git" ] || echo "Warning: $REPOSITORY is not a git checkout: the helper updates only a folder cloned with git." >&2

if [ "$(uname -s)" = Darwin ]; then
  TARGET="$HOME/Library/Application Support/WindowfulTabs"
  SUPPORT="$HOME/Library/Application Support"
  chromium_folders() { printf '%s\n' "$SUPPORT/Google/Chrome" "$SUPPORT/Chromium" "$SUPPORT/Microsoft Edge" "$SUPPORT/BraveSoftware/Brave-Browser"; }
  FIREFOX_FOLDER="$SUPPORT/Mozilla/NativeMessagingHosts"
else
  TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/windowful-tabs"
  CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"
  chromium_folders() { printf '%s\n' "$CONFIG/google-chrome" "$CONFIG/chromium" "$CONFIG/microsoft-edge" "$CONFIG/BraveSoftware/Brave-Browser"; }
  FIREFOX_FOLDER="$HOME/.mozilla/native-messaging-hosts"
fi
mkdir -p "$TARGET"
cp "$HERE/host.py" "$TARGET/host.py"
chmod 755 "$TARGET/host.py"

# config.json (the folder; who may ask, with the ones allowed before for the same folder) and the browsers' manifests,
# written by Python for JSON as it should be.
"$PYTHON" - "$TARGET" "$REPOSITORY" "$GECKO_ID" "$EXTENSION_ID" "$NAME" <<'PYTHON'
import json, os, sys
target, repository, gecko, extension, name = sys.argv[1:6]
config_path = os.path.join(target, 'config.json')
allowed = [gecko]
try:
    with open(config_path, encoding='utf-8') as file:
        previous = json.load(file)
    if previous.get('repository') == repository:
        allowed += [entry for entry in previous.get('allowed', []) if isinstance(entry, str)]
except (OSError, ValueError):
    pass
if extension:
    allowed.append('chrome-extension://%s/' % extension)
allowed = list(dict.fromkeys(allowed))
with open(config_path, 'w', encoding='utf-8') as file:
    json.dump({'repository': repository, 'allowed': allowed}, file, indent=2)
common = {'name': name, 'description': 'Updates Windowful tabs from its git checkout', 'path': os.path.join(target, 'host.py'), 'type': 'stdio'}
with open(os.path.join(target, name + '.firefox.json'), 'w', encoding='utf-8') as file:
    json.dump(dict(common, allowed_extensions=[gecko]), file, indent=2)
origins = [entry for entry in allowed if entry.startswith('chrome-extension://')]
if origins:
    with open(os.path.join(target, name + '.json'), 'w', encoding='utf-8') as file:
        json.dump(dict(common, allowed_origins=origins), file, indent=2)
PYTHON

mkdir -p "$FIREFOX_FOLDER"
cp "$TARGET/$NAME.firefox.json" "$FIREFOX_FOLDER/$NAME.json"
echo "Firefox: set up ($FIREFOX_FOLDER/$NAME.json)"
if [ -f "$TARGET/$NAME.json" ]; then
  chromium_folders | while IFS= read -r browser; do
    [ -d "$browser" ] || continue # (a browser not installed: run this again after installing it)
    mkdir -p "$browser/NativeMessagingHosts"
    cp "$TARGET/$NAME.json" "$browser/NativeMessagingHosts/$NAME.json"
    echo "Set up for $browser"
  done
else
  echo "Chrome, Edge: not set up (no id given)."
fi
echo "The helper updates $REPOSITORY. In the extension: Settings -> Version -> Test the helper."
