#!/bin/sh
set -eu

ACTION="${1:-}"
case "$ACTION" in
  remove|purge)
    for LIB_DIR in /usr/lib/ghostmetal-desktop /usr/lib/GhostMetal /usr/lib/ghost-metal; do
      if [ -d "$LIB_DIR/resources" ]; then
        rm -rf "$LIB_DIR/resources"
      fi
      rm -f "$LIB_DIR/resources.tar.xz" "$LIB_DIR/resources.tar.gz"
    done
    if [ -L /usr/bin/ghostmetal ]; then
      TARGET="$(readlink /usr/bin/ghostmetal || true)"
      if [ "$TARGET" = "/usr/bin/ghostmetal-desktop" ] || [ "$TARGET" = "ghostmetal-desktop" ]; then
        rm -f /usr/bin/ghostmetal
      fi
    fi
    ;;
esac

exit 0
