#!/bin/bash
# Trabajador de Central en un servidor Linux con systemd (p. ej. el VPS de desarrollo): escanea las carpetas de proyectos
# y revisa sus dependencias. Solo salen conexiones de este equipo hacia Central.
#
#   sudo scripts/trabajador-linux.sh instalar     la primera vez pregunta la dirección de Central, el token y las carpetas;
#                                                 repetirlo actualiza el programa y conserva la configuración
#   sudo scripts/trabajador-linux.sh configurar   vuelve a preguntar
#   sudo scripts/trabajador-linux.sh quitar | estado
#
# El servicio corre con un usuario sin privilegios creado por systemd. De /home solo ve las carpetas elegidas, y en modo
# lectura: no puede cambiarlas, ni usar sudo o docker, ni leer lo que su dueño tenga cerrado a otros usuarios (chmod 600).
set -euo pipefail
NOMBRE=central-trabajador
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONF=/etc/central/trabajador.env
LIB=/usr/local/lib/central
UNIDAD="/etc/systemd/system/$NOMBRE.service"
# versión fijada y comprobada con su huella: no se instala otra cosa aunque cambie la publicación
OSV=2.7.1
OSV_SHA_amd64=fb7dab19a8bd9bbe5c3189f09d4b7ee1820c9553a23bac202648a56efd2f6ee8
OSV_SHA_arm64=983d22fbad9724514e3fcc6acc83b5fa64c5ffa6b0d9f510028f22c1b223ff81

falla() { echo "$*" >&2; exit 1; }
valor() { [ ! -f "$CONF" ] || sed -n "s/^$1=//p" "$CONF" | head -n 1; }

carpetas_validas() {
  local r lista; IFS=';' read -r -a lista <<<"$1"
  [ "${#lista[@]}" -gt 0 ] || { echo "No hay carpetas"; return 1; }
  for r in "${lista[@]}"; do
    # van tal cual a la unidad de systemd: solo caracteres que no significan nada allí
    [[ "$r" =~ ^/[A-Za-z0-9._/-]+$ && "$r" != *..* ]] || { echo "Ruta no válida: «$r» (absoluta, sin espacios ni «..»)"; return 1; }
    [ -d "$r" ] || { echo "No existe la carpeta $r"; return 1; }
  done
}

configurar() {
  [ -t 0 ] || falla "Falta $CONF: lánzalo en una terminal para responder a las preguntas"
  local url token carpetas casa r
  casa="$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)"
  url="$(valor CENTRAL_URL)"; carpetas="$(valor CENTRAL_WORKER_ROOTS)"
  read -r -p "Dirección de Central (p. ej. http://192.168.1.50:3099)${url:+ [$url]}: " r; url="${r:-$url}"; url="${url%/}"
  [[ "$url" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || falla "Dirección no válida"
  read -r -s -p "Valor de CENTRAL_WORKER_TOKEN en Central (no se ve al escribirlo; vacío = el ya guardado): " token; echo
  token="${token:-$(valor CENTRAL_WORKER_TOKEN)}"
  [[ "$token" =~ ^[A-Za-z0-9_-]{32,}$ ]] || falla "El token no es válido: cópialo entero, sin el nombre de la variable"
  carpetas="${carpetas:-$casa/proyectos}"
  read -r -p "Carpetas de proyectos, separadas por «;» [$carpetas]: " r; carpetas="${r:-$carpetas}"
  carpetas_validas "$carpetas" || exit 1
  install -d -m 0755 /etc/central
  ( umask 077; printf 'CENTRAL_URL=%s\nCENTRAL_WORKER_TOKEN=%s\nCENTRAL_WORKER_ROOTS=%s\n' "$url" "$token" "$carpetas" >"$CONF" )
  chmod 600 "$CONF"
}

instalar_osv() {
  local arq huella tmp
  case "$(uname -m)" in x86_64) arq=amd64 ;; aarch64) arq=arm64 ;; *) falla "Arquitectura sin osv-scanner: $(uname -m)" ;; esac
  huella="OSV_SHA_$arq"
  if [ -f "$LIB/osv-scanner" ] && echo "${!huella}  $LIB/osv-scanner" | sha256sum -c --status; then return; fi
  echo "-> osv-scanner $OSV"
  tmp="$(mktemp)"
  curl -fsSL -o "$tmp" "https://github.com/google/osv-scanner/releases/download/v$OSV/osv-scanner_linux_$arq" || { rm -f "$tmp"; falla "No se pudo descargar osv-scanner"; }
  echo "${!huella}  $tmp" | sha256sum -c --status || { rm -f "$tmp"; falla "La descarga de osv-scanner no coincide con su huella: no se instala"; }
  install -m 0755 "$tmp" "$LIB/osv-scanner"; rm -f "$tmp"
}

# Un solo ejecutable con bun dentro: el servicio no depende de este repositorio ni del bun de nadie
compilar() {
  local dueno bun tmp
  dueno="$(stat -c %U "$DIR")"
  bun="$(runuser -u "$dueno" -- bash -lc 'command -v bun || ls ~/.bun/bin/bun' 2>/dev/null | tail -n 1 || true)"
  [ -n "$bun" ] || falla "No encuentro bun para el usuario $dueno"
  [ -d "$DIR/node_modules/zod" ] || falla "Faltan las dependencias: ejecuta «bun install» en $DIR"
  echo "-> programa"
  tmp="$(runuser -u "$dueno" -- mktemp -d)"
  ( cd "$DIR" && runuser -u "$dueno" -- "$bun" build --compile --outfile "$tmp/trabajador" scripts/trabajador.ts >/dev/null ) || { rm -rf "$tmp"; falla "No se pudo compilar el trabajador"; }
  install -m 0755 "$tmp/trabajador" "$LIB/trabajador"; rm -rf "$tmp"
}

unidad() {
  local r lista montajes=""
  carpetas_validas "$(valor CENTRAL_WORKER_ROOTS)" || falla "Corrige las carpetas con: sudo $0 configurar"
  IFS=';' read -r -a lista <<<"$(valor CENTRAL_WORKER_ROOTS)"
  for r in "${lista[@]}"; do montajes+="BindReadOnlyPaths=$r"$'\n'; done
  cat >"$UNIDAD" <<EOF
# La crea scripts/trabajador-linux.sh: los cambios hechos aquí se pierden al actualizar
[Unit]
Description=Trabajador de Central (escaneo y dependencias)
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=$LIB/trabajador
EnvironmentFile=$CONF
Environment=OSV_SCANNER_BIN=$LIB/osv-scanner HOME=/var/lib/$NOMBRE GIT_OPTIONAL_LOCKS=0
# los repositorios son de otro usuario: git solo los lee si se le dice
Environment=GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0=*
Restart=always
RestartSec=15
DynamicUser=yes
StateDirectory=$NOMBRE
WorkingDirectory=/var/lib/$NOMBRE
ProtectHome=tmpfs
${montajes}ProtectSystem=strict
PrivateDevices=yes
ProtectProc=invisible
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
LockPersonality=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
Nice=10
CPUWeight=20
MemoryMax=2G

[Install]
WantedBy=multi-user.target
EOF
}

[ "$(id -u)" = 0 ] || falla "Ejecútalo con sudo"
case "${1:-}" in
  instalar|configurar)
    if [ "$1" = configurar ] || [ ! -f "$CONF" ]; then configurar; fi
    install -d -m 0755 "$LIB"
    instalar_osv
    compilar
    unidad
    systemctl daemon-reload
    systemctl enable -q "$NOMBRE"
    systemctl restart "$NOMBRE"
    sleep 5
    echo "-> registro (completo con: journalctl -u $NOMBRE):"
    journalctl -u "$NOMBRE" --since "-6s" -o cat --no-pager | tail -n 5
    ;;
  quitar)
    systemctl disable -q --now "$NOMBRE" 2>/dev/null || true
    rm -rf "$UNIDAD" "$LIB" "$CONF" "/var/lib/private/$NOMBRE" "/var/lib/$NOMBRE"
    rmdir /etc/central 2>/dev/null || true
    systemctl daemon-reload
    echo "Trabajador quitado"
    ;;
  estado)
    if [ -f "$UNIDAD" ]; then echo "$(systemctl is-active "$NOMBRE" || true) · últimas líneas:"; journalctl -u "$NOMBRE" -o cat -n 8 --no-pager; else echo "Sin instalar"; fi
    ;;
  *) falla "Uso: sudo $0 instalar | configurar | quitar | estado" ;;
esac
