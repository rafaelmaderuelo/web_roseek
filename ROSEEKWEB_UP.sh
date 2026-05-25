#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Pre-flight: verify image architecture matches this host
HOST_ARCH=$(uname -m)
case "$HOST_ARCH" in
    aarch64) NORMALIZED="arm64" ;;
    x86_64)  NORMALIZED="amd64" ;;
    *)       NORMALIZED="$HOST_ARCH" ;;
esac

IMG_ARCH=$(docker image inspect roseek-web:latest --format '{{.Architecture}}' 2>/dev/null || true)

if [ -z "$IMG_ARCH" ]; then
    echo "[ERROR] Imagen roseek-web:latest no encontrada en este host."
    echo "  Carga el tarball correcto y vuelve a ejecutar:"
    echo "    gunzip -c roseek-web-arm64.tar.gz | docker load   # SEAGULL / WOLF (aarch64)"
    echo "    gunzip -c roseek-web-amd64.tar.gz | docker load   # FOX (x86_64)"
    exit 1
fi

if [ "$IMG_ARCH" != "$NORMALIZED" ]; then
    echo "[ERROR] Arquitectura incorrecta: imagen='${IMG_ARCH}' pero este host es '${NORMALIZED}' (${HOST_ARCH})."
    echo "  Carga el tarball correcto:"
    echo "    gunzip -c roseek-web-${NORMALIZED}.tar.gz | docker load"
    echo "  Luego vuelve a ejecutar ./ROSEEKWEB_UP.sh"
    exit 1
fi

docker compose -f "$SCRIPT_DIR/roseek_web.yml" up -d
