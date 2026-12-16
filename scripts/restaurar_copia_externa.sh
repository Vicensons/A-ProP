#!/usr/bin/env bash
# restaurar_copia_externa.sh — Prueba de restauración desde la copia externa (3-2-1).
#
# Se ejecuta en el PC Ubuntu (sin sudo). Comprueba el sha256 del volcado,
# lo envía por SSH a Proxmox y lo restaura con un ID nuevo SIN red
# (link_down=1, no choca con el original). Arranca el CT, enseña su hostname
# y, salvo -m, lo destruye al terminar. En Proxmox solo se usa /var/tmp.
#
# Uso:
#   scripts/restaurar_copia_externa.sh ~/aprop-copia-externa/vzdump-lxc-101-<FECHA>.tar.zst
#   scripts/restaurar_copia_externa.sh -i 198 -m <fichero>   # otro ID y mantenerlo
#
# Variables: PVE_HOST (root@192.168.56.10), STORAGE (local-lvm)
set -euo pipefail
# SSH reenvía LANG/LC_* del PC (p. ej. ca_ES.UTF-8, que no existe en Proxmox y llena
# la salida de avisos de perl). C.UTF-8 existe en Ubuntu y en Debian.
unset LANGUAGE; export LANG=C.UTF-8 LC_ALL=C.UTF-8

PVE_HOST="${PVE_HOST:-root@192.168.56.10}"
STORAGE="${STORAGE:-local-lvm}"
NUEVO_ID=199
MANTENER=0

while getopts "i:mh" opt; do
  case "$opt" in
    i) NUEVO_ID="$OPTARG" ;;
    m) MANTENER=1 ;;
    *) sed -n '2,14p' "$0"; exit 0 ;;
  esac
done
shift $((OPTIND - 1))
FICH="${1:?Indica el fichero .tar.zst o .vma.zst de la copia externa}"
[[ -f "$FICH" ]] || { echo "No existe $FICH" >&2; exit 1; }

CTL="$(mktemp -u /tmp/aprop-ssh-XXXXXX)"
SSH=(ssh -o ControlMaster=auto -o ControlPath="$CTL" -o ControlPersist=60)
"${SSH[@]}" -fN "$PVE_HOST"
REMOTO="/var/tmp/$(basename "$FICH")"
trap '"${SSH[@]}" "$PVE_HOST" "rm -f $REMOTO" 2>/dev/null; "${SSH[@]}" -O exit "$PVE_HOST" 2>/dev/null || true' EXIT

echo "== 1/4 Integridad (sha256)"
if [[ -f "$FICH.sha256" ]]; then (cd "$(dirname "$FICH")" && sha256sum -c "$(basename "$FICH").sha256"); else echo "sin .sha256, se omite"; fi

if "${SSH[@]}" "$PVE_HOST" "pct status $NUEVO_ID || qm status $NUEVO_ID" >/dev/null 2>&1; then
  echo "El ID $NUEVO_ID ya existe en Proxmox; usa -i <ID libre>" >&2; exit 1
fi

echo "== 2/4 Envío a $PVE_HOST:$REMOTO"
inicio=$SECONDS
scp -o ControlPath="$CTL" "$FICH" "$PVE_HOST:$REMOTO"

echo "== 3/4 Restauración en ID $NUEVO_ID ($STORAGE)"
case "$FICH" in
  *vzdump-lxc-*)
    "${SSH[@]}" "$PVE_HOST" "set -e
      pct restore $NUEVO_ID $REMOTO --storage $STORAGE --unique 1
      pct set $NUEVO_ID --onboot 0
      for n in \$(pct config $NUEVO_ID | awk -F: '/^net[0-9]+:/{print \$1}'); do
        pct set $NUEVO_ID --\$n \"\$(pct config $NUEVO_ID | sed -n \"s/^\$n: //p\"),link_down=1\"
      done
      pct start $NUEVO_ID && sleep 3
      echo \"status: \$(pct status $NUEVO_ID)\"
      echo \"hostname: \$(pct exec $NUEVO_ID -- hostname)\"
      pct exec $NUEVO_ID -- df -h / | tail -1"
    BORRAR="pct stop $NUEVO_ID; pct destroy $NUEVO_ID --purge" ;;
  *vzdump-qemu-*)
    "${SSH[@]}" "$PVE_HOST" "set -e
      qmrestore $REMOTO $NUEVO_ID --storage $STORAGE --unique 1
      qm set $NUEVO_ID --onboot 0
      for n in \$(qm config $NUEVO_ID | awk -F: '/^net[0-9]+:/{print \$1}'); do
        qm set $NUEVO_ID --\$n \"\$(qm config $NUEVO_ID | sed -n \"s/^\$n: //p\"),link_down=1\"
      done
      qm config $NUEVO_ID | grep -E '^(name|scsi|virtio|sata|ide)[0-9]*:'
      qm start $NUEVO_ID && sleep 5 && qm status $NUEVO_ID"
    BORRAR="qm stop $NUEVO_ID; qm destroy $NUEVO_ID --purge" ;;
  *) echo "Nombre no reconocido (vzdump-lxc-* o vzdump-qemu-*)" >&2; exit 1 ;;
esac
echo "Restaurado y arrancado en $((SECONDS - inicio)) s (envío incluido)"

echo "== 4/4 Limpieza"
if [[ $MANTENER -eq 1 ]]; then
  echo "Se mantiene el ID $NUEVO_ID (sin red). Para borrarlo en Proxmox: $BORRAR"
else
  "${SSH[@]}" "$PVE_HOST" "$BORRAR" && echo "ID $NUEVO_ID destruido"
fi
