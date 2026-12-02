#!/bin/sh
# Runs Bridgarr as PUID:PGID (default 1000:1000) and makes sure it can write its config folder.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /config
  # Ignored on filesystems that don't support it (for example some Windows and NAS shares).
  chown -R "${PUID:-1000}:${PGID:-1000}" /config 2>/dev/null || true
  exec su-exec "${PUID:-1000}:${PGID:-1000}" "$@"
fi
exec "$@"
