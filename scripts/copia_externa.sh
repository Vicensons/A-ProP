#!/usr/bin/env bash
# copia_externa.sh — Tercera copia (regla 3-2-1) FUERA del laboratorio.
#
# Se ejecuta en el PC Ubuntu (usuario normal, SIN sudo). El PC "tira" de
# Proxmox por SSH: en pve-edge-01 se lanza vzdump --stdout, se comprime con
# zstd allí mismo y el flujo llega por la red host-only directo a un fichero
# del PC. En Proxmox no se escribe nada en disco.
#
# Copia 1: datos vivos (CT/VM en local-lvm)
# Copia 2: PBS (CT 140, datastore aprop) — mismo disco virtual que la copia 1
# Copia 3: este script — disco del PC (y opcionalmente un USB), fuera de la VM
#
# Los ficheros resultantes son volcados vzdump normales (.tar.zst / .vma.zst):
# se restauran en cualquier Proxmox con pct restore / qmrestore, sin PBS.
#
# Uso:
#   scripts/copia_externa.sh                         # 101 111 112 200 -> ~/aprop-copia-externa
#   scripts/copia_externa.sh -d /media/$USER/USB/aprop 101
#   scripts/copia_externa.sh -k 3                    # guarda las 3 últimas por guest
#
# Variables: PVE_HOST (root@192.168.56.10)
set -euo pipefail
# SSH reenvía LANG/LC_* del PC (p. ej. ca_ES.UTF-8, que no existe en Proxmox y llena
# la salida de avisos de perl). C.UTF-8 existe en Ubuntu y en Debian.
unset LANGUAGE; export LANG=C.UTF-8 LC_ALL=C.UTF-8

PVE_HOST="${PVE_HOST:-root@192.168.56.10}"
DESTINO="${HOME}/aprop-copia-externa"
CONSERVAR=2
# El CT 140 (PBS) no se incluye: su disco contiene la copia 2 completa.
GUESTS=(101 111 112 200)

while getopts "d:k:h" opt; do
  case "$opt" in
    d) DESTINO="$OPTARG" ;;
    k) CONSERVAR="$OPTARG" ;;
    *) sed -n '2,23p' "$0"; exit 0 ;;
  esac
done
shift $((OPTIND - 1))
[[ $# -gt 0 ]] && GUESTS=("$@")

mkdir -p "$DESTINO"
LOG="$DESTINO/copia_externa.log"
log() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }

# Una sola conexión SSH reutilizada: si no hay clave, pide la contraseña una vez.
CTL="$(mktemp -u /tmp/aprop-ssh-XXXXXX)"
SSH=(ssh -o ControlMaster=auto -o ControlPath="$CTL" -o ControlPersist=60 -o ServerAliveInterval=30)
"${SSH[@]}" -fN "$PVE_HOST"
trap '"${SSH[@]}" -O exit "$PVE_HOST" 2>/dev/null || true' EXIT

# Integridad del zstd recibido (si el PC no tiene zstd, se comprueba solo que no esté vacío)
comprobar() {
  if command -v zstd >/dev/null; then zstd -t -q "$1" 2>>"$LOG"; else [[ -s "$1" ]]; fi
}

FECHA="$(date +%Y_%m_%d-%H_%M_%S)"
FALLOS=0
log "=== Inicio copia externa -> $DESTINO (guests: ${GUESTS[*]})"

for id in "${GUESTS[@]}"; do
  if "${SSH[@]}" "$PVE_HOST" "pct status $id" >/dev/null 2>&1; then
    tipo=lxc; ext=tar.zst
  elif "${SSH[@]}" "$PVE_HOST" "qm status $id" >/dev/null 2>&1; then
    tipo=qemu; ext=vma.zst
  else
    log "ERROR $id: no existe en $PVE_HOST"; FALLOS=$((FALLOS + 1)); continue
  fi

  fich="$DESTINO/vzdump-$tipo-$id-$FECHA.$ext"
  inicio=$SECONDS
  log "$id ($tipo): volcando -> $(basename "$fich")"
  if "${SSH[@]}" "$PVE_HOST" \
       "set -o pipefail; vzdump $id --stdout --mode snapshot --quiet 1 | zstd -q -T0 -3" \
       > "$fich.parcial" 2>>"$LOG" \
     && comprobar "$fich.parcial"; then
    mv "$fich.parcial" "$fich"
    (cd "$DESTINO" && sha256sum "$(basename "$fich")" > "$(basename "$fich").sha256")
    log "$id: OK $(du -h "$fich" | cut -f1) en $((SECONDS - inicio)) s"
    # Rotación: conserva las N copias más recientes de este guest
    find "$DESTINO" -maxdepth 1 -name "vzdump-$tipo-$id-*.$ext" -printf '%T@ %p\n' |
      sort -rn | cut -d' ' -f2- | tail -n +$((CONSERVAR + 1)) |
      while read -r viejo; do rm -f "$viejo" "$viejo.sha256"; log "$id: borrada $(basename "$viejo")"; done
  else
    rm -f "$fich.parcial"
    log "ERROR $id: el volcado falló (ver $LOG)"; FALLOS=$((FALLOS + 1))
  fi
done

log "=== Fin: ${#GUESTS[@]} guests, $FALLOS fallos. Espacio libre: $(df -h "$DESTINO" | awk 'NR==2{print $4}')"
exit "$FALLOS"
