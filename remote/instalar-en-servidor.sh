#!/bin/bash
# infobar: alta de este servidor. Se ejecuta COMO ROOT en el servidor (lo lanza alta-servidor.sh
# desde el Mac con sudo; puedes leerlo antes). Idempotente: repetirlo deja lo mismo.
#
# Crea el usuario de solo lectura "infobar" y le permite UNA cosa:
#   · su clave SSH solo puede ejecutar /usr/local/bin/infobar-recoger (restrict + command=: sin
#     shell, sin tuneles, sin reenvio de agente, sin terminal);
#   · sudo solo para /usr/local/lib/infobar/recoger-root, sin argumentos (docker y fail2ban).
# No toca la configuracion de sshd ni la de nadie mas.
#
# Si sshd no dejaria entrar a infobar, no instala nada y dice que cambiar (codigo 3): cada intento rechazado
# cuenta para fail2ban y acabaria bloqueando la IP de Central.
#
# Uso: instalar-en-servidor.sh "<clave publica ssh-ed25519 ...>" [IP de Central]   (desde la carpeta con los scripts)
set -euo pipefail
umask 022
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAVE="${1:-}"
ORIGEN="${2:-0.0.0.0}"              # para los bloques Match Address de sshd

[ "$(id -u)" = 0 ] || { echo "hay que ejecutarlo como root (sudo)"; exit 1; }
[[ "$CLAVE" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]{60,80}(\ [A-Za-z0-9@._-]{1,60})?$ ]] || {
  echo "clave publica no valida (se espera una ssh-ed25519)"; exit 1; }
for f in recoger.sh recoger-root.sh; do [ -f "$AQUI/$f" ] || { echo "falta $f junto a este script"; exit 1; }; done

# ¿Alguno de los valores ($1) vale para alguno de los patrones (resto)? Admite * y ?
# (sshd no interpreta aqui el «!»). Un patron usuario@origen cuenta como que vale: el origen no se comprueba aqui,
# se vera en la primera lectura.
coincide() {
  local valores="$1" p v; shift
  for p in "$@"; do
    for v in $valores; do
      # shellcheck disable=SC2053  # el patron va sin comillas a proposito
      [[ "$v" == ${p%%@*} ]] && return 0
    done
  done
  return 1
}

# Motivo por el que sshd rechazaria a infobar, con la configuracion que de verdad se le aplicaria. Vacio si puede entrar.
acceso_ssh() {
  local conf grupos clave dir quien valores p
  local -a patrones
  conf="$(PATH="$PATH:/usr/sbin:/sbin" sshd -T -C "user=infobar,host=$ORIGEN,addr=$ORIGEN" 2>/dev/null || true)"
  [ -n "$conf" ] || return 0
  # los que tendra: los que ya tenga, o los que le da este script
  grupos="$(id -Gn infobar 2>/dev/null || true) infobar systemd-journal adm"
  set -f                            # los patrones llevan *: que no se conviertan en ficheros
  for clave in DenyUsers AllowUsers DenyGroups AllowGroups; do
    dir="$(tr '[:upper:]' '[:lower:]' <<<"$clave")"
    read -r -a patrones <<<"$(awk -v d="$dir" 'tolower($1) == d { $1 = ""; printf "%s ", $0 }' <<<"$conf")"
    [ "${#patrones[@]}" -gt 0 ] || continue
    case "$clave" in *Users) valores=infobar; quien="los usuarios" ;; *) valores="$grupos"; quien="los grupos" ;; esac
    case "$clave" in
      Deny*) for p in "${patrones[@]}"; do
               # con origen no se sabe si le toca: no se bloquea por ello
               if [[ "$p" != *@* ]] && coincide "$valores" "$p"; then
                 echo "SSH no deja entrar a infobar: lo impide $clave ($p) en $(fichero_de "$clave"). Quita esa regla para infobar"; break
               fi
             done ;;
      Allow*) if ! coincide "$valores" "${patrones[@]}"; then
                echo "SSH solo deja entrar a $quien: ${patrones[*]}. Añade infobar a la línea $clave de $(fichero_de "$clave")"
              fi ;;
    esac
  done
  set +f
}

fichero_de() {
  local f
  set +f
  f="$(grep -liE "^[[:space:]]*$1[[:space:]=]" /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config 2>/dev/null | head -n 1 || true)"
  echo "${f:-/etc/ssh/sshd_config}"
}

MOTIVO="$(acceso_ssh)"
if [ -n "$MOTIVO" ]; then
  echo "NO INSTALADO: $(head -n 1 <<<"$MOTIVO"), ejecuta «sudo sshd -t && sudo systemctl reload ssh» y vuelve a instalar."
  exit 3
fi

echo "-> usuario infobar (sin contrasena)"
if ! id infobar >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /home/infobar --shell /bin/sh infobar
fi
usermod -p '*' infobar               # sin contrasena (no "bloqueado": con UsePAM no, eso impediria la clave)
# su hogar es de root: infobar no puede cambiar su .ssh ni su restriccion
chown root:root /home/infobar && chmod 0755 /home/infobar
# leer el journal de sshd (intentos de acceso) sin ser root
getent group systemd-journal >/dev/null && usermod -a -G systemd-journal infobar
getent group adm >/dev/null && usermod -a -G adm infobar

echo "-> scripts de lectura"
install -o root -g root -m 0755 "$AQUI/recoger.sh" /usr/local/bin/infobar-recoger
install -d -o root -g root -m 0755 /usr/local/lib/infobar
install -o root -g root -m 0755 "$AQUI/recoger-root.sh" /usr/local/lib/infobar/recoger-root

echo "-> sudo solo para recoger-root"
TMP_SUDO="$(mktemp)"
echo "infobar ALL=(root) NOPASSWD: /usr/local/lib/infobar/recoger-root \"\"" > "$TMP_SUDO"
visudo -cqf "$TMP_SUDO"
install -o root -g root -m 0440 "$TMP_SUDO" /etc/sudoers.d/infobar
rm -f "$TMP_SUDO"

echo "-> clave SSH limitada al script"
# .ssh y authorized_keys son de root: el usuario infobar no puede cambiar su propia restriccion
install -d -o root -g root -m 0755 /home/infobar/.ssh
# se ANADE la clave (otro Mac puede tener la suya); repetir con la misma no la duplica
LINEA="restrict,command=\"/usr/local/bin/infobar-recoger\" $CLAVE"
touch /home/infobar/.ssh/authorized_keys
grep -qxF "$LINEA" /home/infobar/.ssh/authorized_keys || echo "$LINEA" >> /home/infobar/.ssh/authorized_keys
chown root:root /home/infobar/.ssh/authorized_keys
chmod 0644 /home/infobar/.ssh/authorized_keys

echo ""
echo "Listo. Prueba desde el Mac: ssh -i ~/.ssh/infobar_ed25519 -o IdentitiesOnly=yes infobar@<este servidor>"
