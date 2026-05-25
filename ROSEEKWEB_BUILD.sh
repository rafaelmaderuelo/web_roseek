#!/bin/bash
# Build roseek-web image for one or both architectures.
# Usage:
#   ./ROSEEKWEB_BUILD.sh          → builds both arm64 and amd64
#   ./ROSEEKWEB_BUILD.sh arm64    → builds linux/arm64  (SEAGULL, WOLF)
#   ./ROSEEKWEB_BUILD.sh amd64    → builds linux/amd64  (FOX)
#
# Output: roseek-web-<arch>.tar.gz in this directory.
# On the target: gunzip -c roseek-web-arm64.tar.gz | docker load

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-both}"

build_arch() {
    local ARCH="$1"
    echo ">>> Building roseek-web for linux/${ARCH}..."

    cd "$SCRIPT_DIR"
    npm run build

    # Create/reuse a buildx builder capable of cross-compilation
    docker buildx create --name roseek-multi --use 2>/dev/null || docker buildx use roseek-multi

    # Build and load into local Docker daemon (--load = single-platform only)
    docker buildx build \
        --platform "linux/${ARCH}" \
        -t "roseek-web:latest" \
        -t "roseek-web:${ARCH}" \
        --load \
        "$SCRIPT_DIR"

    # Export tarball named by architecture
    local TARBALL="${SCRIPT_DIR}/roseek-web-${ARCH}.tar.gz"
    echo ">>> Saving to ${TARBALL}..."
    docker save "roseek-web:latest" "roseek-web:${ARCH}" | gzip > "$TARBALL"
    echo ">>> Done: ${TARBALL}"
}

case "$TARGET" in
    arm64) build_arch arm64 ;;
    amd64) build_arch amd64 ;;
    both)
        build_arch arm64
        build_arch amd64
        ;;
    *)
        echo "Usage: $0 [arm64|amd64|both]"
        exit 1
        ;;
esac

echo ""
echo "Tarballs generados:"
ls -lh "$SCRIPT_DIR"/roseek-web-*.tar.gz 2>/dev/null || true
echo ""
echo "Deploy targets:"
echo "  SEAGULL / WOLF (aarch64) → roseek-web-arm64.tar.gz"
echo "  FOX          (x86_64)   → roseek-web-amd64.tar.gz"
echo ""
echo "En el target:"
echo "  gunzip -c roseek-web-<arch>.tar.gz | docker load"
echo "  docker tag roseek-web:<arch> roseek-web:latest  # si no cargó el tag :latest"
echo "  ./ROSEEKWEB_UP.sh"
