#!/bin/sh
set -eu

if [ -x /usr/bin/ghostmetal-desktop ]; then
  chmod 0755 /usr/bin/ghostmetal-desktop
  ln -sf /usr/bin/ghostmetal-desktop /usr/bin/ghostmetal
fi

if [ -f /usr/bin/gm ]; then
  chmod 0755 /usr/bin/gm
fi

for LIB_DIR in /usr/lib/ghostmetal-desktop /usr/lib/GhostMetal /usr/lib/ghost-metal; do
  if [ -d "$LIB_DIR" ]; then
    if [ -f "$LIB_DIR/resources.tar.xz" ]; then
      tar -xJf "$LIB_DIR/resources.tar.xz" -C "$LIB_DIR"
      rm -f "$LIB_DIR/resources.tar.xz"
    elif [ -f "$LIB_DIR/resources.tar.gz" ]; then
      tar -xzf "$LIB_DIR/resources.tar.gz" -C "$LIB_DIR"
      rm -f "$LIB_DIR/resources.tar.gz"
    fi
    chmod -R a+rX "$LIB_DIR"
    if [ -f "$LIB_DIR/resources/runtime/node/bin/node" ]; then
      chmod 0755 "$LIB_DIR/resources/runtime/node/bin/node"
    fi
  fi
done

for DESKTOP_FILE in /usr/share/applications/ghostmetal*.desktop /usr/share/applications/GhostMetal*.desktop /usr/share/applications/ghost-metal*.desktop; do
  if [ -f "$DESKTOP_FILE" ]; then
    chmod 0644 "$DESKTOP_FILE"
  fi
done

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications || true
fi

exit 0
