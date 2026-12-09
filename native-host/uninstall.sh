#!/bin/sh
# Takes Windowful tabs' update helper away again (what native-host/install.sh set up for the current user).
#   sh native-host/uninstall.sh
set -eu
NAME=com.maxiikk.windowful_tabs
if [ "$(uname -s)" = Darwin ]; then
  SUPPORT="$HOME/Library/Application Support"
  rm -f "$SUPPORT/Google/Chrome/NativeMessagingHosts/$NAME.json" "$SUPPORT/Chromium/NativeMessagingHosts/$NAME.json" \
    "$SUPPORT/Microsoft Edge/NativeMessagingHosts/$NAME.json" "$SUPPORT/BraveSoftware/Brave-Browser/NativeMessagingHosts/$NAME.json" \
    "$SUPPORT/Mozilla/NativeMessagingHosts/$NAME.json"
  rm -rf "$SUPPORT/WindowfulTabs"
else
  CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"
  rm -f "$CONFIG/google-chrome/NativeMessagingHosts/$NAME.json" "$CONFIG/chromium/NativeMessagingHosts/$NAME.json" \
    "$CONFIG/microsoft-edge/NativeMessagingHosts/$NAME.json" "$CONFIG/BraveSoftware/Brave-Browser/NativeMessagingHosts/$NAME.json" \
    "$HOME/.mozilla/native-messaging-hosts/$NAME.json"
  rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/windowful-tabs"
fi
echo "The update helper is uninstalled. The extension can still update from Settings -> Version by the other ways."
