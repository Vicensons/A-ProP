#!/usr/bin/env bash
# crear_lxc.sh — Crea los contenedores LXC Debian 12 de A ProP en Proxmox VE.
#
# Se ejecuta como root EN el nodo Proxmox (pve-edge-01). Es idempotente:
# si un CT ya existe, lo salta. Los datos salen de inventario/inventory.ini y
# documentacion/arquitectura.md (tabla de recursos).
#
# Uso:
#   ./crear_lxc.sh -k /root/id_ed25519.pub            # crea todos
#   ./crear_lxc.sh -k /root/id_ed25519.pub bastion-ansible prometheus-srv
#   ./crear_lxc.sh -n                                 # simulación: muestra los comandos
#   ./crear_lxc.sh -l                                 # lista la tabla de CTs
set -euo pipefail

# ---------------------------------------------------------------------------
# Tabla de contenedores: CTID hostname bridge IP/CIDR gateway cores RAM(MB) disco(GB)
# El CTID codifica la zona: 11x gestión, 2xx DMZ, 4xx datos.
# ---------------------------------------------------------------------------
CONTENEDORES=(
  "111 bastion-ansible vmbr1 192.168.56.11/24 192.168.56.10 1 1024 15"
  "112 prometheus-srv  vmbr1 192.168.56.12/24 192.168.56.10 1 2048 30"
  "210 nginx-proxy     vmbr3 192.168.20.10/24 192.168.20.1  1 1024 10"
  "211 grafana-app     vmbr3 192.168.20.11/24 192.168.20.1  1 2048 20"
  "410 timescale-db    vmbr4 192.168.40.10/24 192.168.40.1  4 8192 200"
  "420 broker-mqtt     vmbr4 192.168.40.20/24 192.168.40.1  2 2048 30"
)

ALMACEN_PLANTILLAS="${ALMACEN_PLANTILLAS:-local}"     # donde se guardan las plantillas
ALMACEN_DISCOS="${ALMACEN_DISCOS:-local-lvm}"         # donde van los rootfs
PLANTILLA_PATRON="debian-12-standard"
APT_MIRROR="${APT_MIRROR:-ftp.es.debian.org}"          # sustituye a deb.debian.org en los CT
CLAVE_SSH=""
SIMULAR=0

log()   { printf '\e[1;34m[*]\e[0m %s\n' "$*"; }
ok()    { printf '\e[1;32m[OK]\e[0m %s\n' "$*"; }
aviso() { printf '\e[1;33m[!]\e[0m %s\n' "$*" >&2; }
error() { printf '\e[1;31m[ERROR]\e[0m %s\n' "$*" >&2; exit 1; }

ejecutar() {
  if (( SIMULAR )); then
    printf '    %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

uso() {
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

listar() {
  printf '%-6s %-16s %-6s %-18s %-14s %5s %7s %6s\n' CTID HOSTNAME BRIDGE IP GATEWAY CORES RAM_MB DISCO
  for linea in "${CONTENEDORES[@]}"; do
    # shellcheck disable=SC2086
    printf '%-6s %-16s %-6s %-18s %-14s %5s %7s %6s\n' $linea
  done
}

# Descarga (si falta) la plantilla Debian 12 más reciente y devuelve su volid
obtener_plantilla() {
  local volid nombre
  volid=$(pveam list "$ALMACEN_PLANTILLAS" 2>/dev/null | awk -v p="$PLANTILLA_PATRON" '$1 ~ p {print $1}' | sort -V | tail -1)
  if [[ -n "$volid" ]]; then
    echo "$volid"; return
  fi
  log "Descargando la plantilla $PLANTILLA_PATRON en $ALMACEN_PLANTILLAS..." >&2
  pveam update >/dev/null
  nombre=$(pveam available --section system | awk -v p="$PLANTILLA_PATRON" '$2 ~ p {print $2}' | sort -V | tail -1)
  [[ -n "$nombre" ]] || error "No se encuentra $PLANTILLA_PATRON en pveam available"
  if (( SIMULAR )); then
    echo "$ALMACEN_PLANTILLAS:vztmpl/$nombre"; return
  fi
  pveam download "$ALMACEN_PLANTILLAS" "$nombre" >&2
  echo "$ALMACEN_PLANTILLAS:vztmpl/$nombre"
}

crear_ct() {
  local ctid=$1 nombre=$2 bridge=$3 ip=$4 gw=$5 cores=$6 ram=$7 disco=$8 plantilla=$9

  if pct status "$ctid" &>/dev/null; then
    ok "CT $ctid ($nombre) ya existe: se salta"
    return
  fi

  log "Creando CT $ctid ($nombre) en $bridge con IP $ip"
  ejecutar pct create "$ctid" "$plantilla" \
    --hostname "$nombre" \
    --unprivileged 1 \
    --features nesting=1 \
    --cores "$cores" \
    --memory "$ram" \
    --swap 512 \
    --rootfs "${ALMACEN_DISCOS}:${disco}" \
    --net0 "name=eth0,bridge=${bridge},ip=${ip},gw=${gw},firewall=1" \
    --ssh-public-keys "$CLAVE_SSH" \
    --timezone Europe/Madrid \
    --onboot 1 \
    --tags "aprop" \
    --start 1

  # Ansible necesita python3 en el destino
  if (( ! SIMULAR )); then
    sleep 5
    pct exec "$ctid" -- sh -c "sed -i -E 's#https?://deb\\.debian\\.org/#http://${APT_MIRROR}/#' /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true"
    if ! pct exec "$ctid" -- sh -c 'command -v python3 >/dev/null || (apt-get update -qq && apt-get install -y -qq python3)'; then
      aviso "CT $ctid: no se pudo instalar python3 (¿sin salida a Internet? DMZ y datos necesitan OPNsense)"
    fi
  fi
  ok "CT $ctid ($nombre) creado y arrancado"
}

main() {
  while getopts ":k:nlh" opt; do
    case $opt in
      k) CLAVE_SSH=$OPTARG ;;
      n) SIMULAR=1 ;;
      l) listar; exit 0 ;;
      h) uso 0 ;;
      *) uso 1 ;;
    esac
  done
  shift $((OPTIND - 1))

  command -v pct >/dev/null || error "pct no está disponible: ejecuta este script en el nodo Proxmox"
  [[ $EUID -eq 0 ]] || error "Ejecuta el script como root"
  if (( ! SIMULAR )); then
    [[ -n "$CLAVE_SSH" ]] || error "Indica la clave pública con -k (p. ej. -k /root/id_ed25519.pub)"
  fi
  if [[ -n "$CLAVE_SSH" ]]; then
    [[ -r "$CLAVE_SSH" ]] || error "No se puede leer la clave $CLAVE_SSH"
  else
    CLAVE_SSH=/root/.ssh/id_ed25519.pub
  fi

  local plantilla
  plantilla=$(obtener_plantilla)
  log "Plantilla: $plantilla"

  local linea campos encontrado
  for linea in "${CONTENEDORES[@]}"; do
    read -r -a campos <<<"$linea"
    if (( $# > 0 )); then
      encontrado=0
      for filtro in "$@"; do
        [[ "$filtro" == "${campos[0]}" || "$filtro" == "${campos[1]}" ]] && encontrado=1
      done
      (( encontrado )) || continue
    fi
    crear_ct "${campos[@]}" "$plantilla"
  done

  log "Estado final:"
  pct list | awk 'NR==1 || $1 ~ /^(111|112|210|211|410|420)$/'
}

main "$@"
