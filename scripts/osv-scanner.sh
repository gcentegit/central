#!/bin/bash
# Instala osv-scanner en la carpeta indicada. Versión fijada y comprobada con su huella: no se instala otra cosa aunque
# cambie la publicación. Lo usan la imagen de Docker y trabajador-linux.sh.   Uso: osv-scanner.sh <carpeta>
set -euo pipefail
VERSION=2.7.1
DESTINO="${1:?Uso: $0 <carpeta>}/osv-scanner"
case "$(uname -m)" in
  x86_64) ARQ=amd64; HUELLA=fb7dab19a8bd9bbe5c3189f09d4b7ee1820c9553a23bac202648a56efd2f6ee8 ;;
  aarch64) ARQ=arm64; HUELLA=983d22fbad9724514e3fcc6acc83b5fa64c5ffa6b0d9f510028f22c1b223ff81 ;;
  *) echo "Arquitectura sin osv-scanner: $(uname -m)" >&2; exit 1 ;;
esac
if [ -f "$DESTINO" ] && echo "$HUELLA  $DESTINO" | sha256sum -c --status; then exit 0; fi
echo "-> osv-scanner $VERSION"
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
curl -fsSL -o "$TMP" "https://github.com/google/osv-scanner/releases/download/v$VERSION/osv-scanner_linux_$ARQ" || { echo "No se pudo descargar osv-scanner" >&2; exit 1; }
echo "$HUELLA  $TMP" | sha256sum -c --status || { echo "La descarga de osv-scanner no coincide con su huella: no se instala" >&2; exit 1; }
install -m 0755 "$TMP" "$DESTINO"
