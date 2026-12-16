#!/usr/bin/env bash
# crear_lxc.sh — Crea los contenedores LXC Debian (12 o 13) de A ProP en Proxmox VE.
#
# Se ejecuta como root EN el nodo Proxmox (pve-edge-01). Es idempotente:
# si un CT ya existe, lo salta. Los datos salen de inventario/inventory.ini y
# documentacion/arquitectura.md (tabla de recursos).
#
# Uso:
#   ./crear_lxc.sh -k /root/id_ed25519.pub            # crea todos
#   ./crear_lxc.sh -k /root/id_ed25519.pub docker-01 prometheus-srv pbs-01
#   ./crear_lxc.sh -n                                 # simulación: muestra los comandos
#   ./crear_lxc.sh -l                                 # lista la tabla de CTs
set -euo pipefail

# ---------------------------------------------------------------------------
# Tabla de contenedores:
#   CTID hostname bridge0 IP0/CIDR bridge1 IP1/CIDR gateway cores RAM(MB) disco(GB) debian features
# El CTID codifica la zona: 1xx gestión, 2xx DMZ, 4xx datos.
# Red de los CT de gestión: net0 (eth0) en vmbr1 sin gateway, solo para gestionar
# desde el PC y Ansible; net1 (eth1) en vmbr3 con la salida por OPNsense (192.168.30.1).
# bridge1/IP1 = "-": una sola interfaz (net0) y el gateway va en net0.
# Docker en LXC sin privilegios necesita keyctl=1 además de nesting=1.
# ---------------------------------------------------------------------------
CONTENEDORES=(
  "101 docker-01       vmbr1 192.168.56.30/24 vmbr3 192.168.30.30/24 192.168.30.1 2 2048 16  12 nesting=1,keyctl=1"
  "111 bastion-ansible vmbr1 192.168.56.11/24 vmbr3 192.168.30.11/24 192.168.30.1 1 1024 15  12 nesting=1"
  "112 prometheus-srv  vmbr1 192.168.56.12/24 vmbr3 192.168.30.12/24 192.168.30.1 1 2048 30  12 nesting=1"
  "140 pbs-01          vmbr1 192.168.56.40/24 vmbr3 192.168.30.40/24 192.168.30.1 2 2048 20  13 nesting=1"
  "210 nginx-proxy     vmbr3 192.168.20.10/24 -     -                192.168.20.1 1 1024 10  12 nesting=1"
  "211 grafana-app     vmbr3 192.168.20.11/24 -     -                192.168.20.1 1 2048 20  12 nesting=1"
  "410 timescale-db    vmbr4 192.168.40.10/24 -     -                192.168.40.1 4 8192 200 12 nesting=1"
  "420 broker-mqtt     vmbr4 192.168.40.20/24 -     -                192.168.40.1 2 2048 30  12 nesting=1"
)

ALMACEN_PLANTILLAS="${ALMACEN_PLANTILLAS:-local}"     # donde se guardan las plantillas
ALMACEN_DISCOS="${ALMACEN_DISCOS:-local-lvm}"         # donde van los rootfs
ARQUITECTURA="amd64"                                  # pveam también lista arm64: se filtra
DNS="${DNS:-10.239.3.7 1.1.1.1}"                       # nameserver de los CT
DOMINIO="${DOMINIO:-aprop.local}"                      # searchdomain de los CT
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
  local formato='%-5s %-16s %-6s %-18s %-6s %-18s %-14s %5s %7s %6s %7s %s\n'
  # shellcheck disable=SC2059
  printf "$formato" CTID HOSTNAME NET0 IP0 NET1 IP1 GATEWAY CORES RAM_MB DISCO DEBIAN FEATURES
  for linea in "${CONTENEDORES[@]}"; do
    # shellcheck disable=SC2086,SC2059
    printf "$formato" $linea
  done
}

# Descarga (si falta) la plantilla Debian <versión> amd64 más reciente y devuelve su volid.
# Ojo: pveam available lista también plantillas arm64; sin filtrar, sort -V puede elegirlas.
obtener_plantilla() {
  local version=$1 volid nombre
  local patron="debian-${version}-standard_.*_${ARQUITECTURA}[.]tar"
  volid=$(pveam list "$ALMACEN_PLANTILLAS" 2>/dev/null | awk -v p="$patron" '$1 ~ p {print $1}' | sort -V | tail -1)
  if [[ -n "$volid" ]]; then
    echo "$volid"; return
  fi
  log "Descargando la plantilla Debian $version $ARQUITECTURA en $ALMACEN_PLANTILLAS..." >&2
  pveam update >/dev/null
  nombre=$(pveam available --section system | awk -v p="$patron" '$2 ~ p {print $2}' | sort -V | tail -1)
  [[ -n "$nombre" ]] || error "No se encuentra debian-${version}-standard ($ARQUITECTURA) en pveam available"
  if (( SIMULAR )); then
    echo "$ALMACEN_PLANTILLAS:vztmpl/$nombre"; return
  fi
  pveam download "$ALMACEN_PLANTILLAS" "$nombre" >&2
  echo "$ALMACEN_PLANTILLAS:vztmpl/$nombre"
}

crear_ct() {
  local ctid=$1 nombre=$2 bridge0=$3 ip0=$4 bridge1=$5 ip1=$6 gw=$7 cores=$8 ram=$9 disco=${10} features=${12} plantilla=${13}
  local redes=()

  # Con dos interfaces, el gateway va solo en net1 (salida por OPNsense)
  if [[ "$bridge1" == "-" ]]; then
    redes=(--net0 "name=eth0,bridge=${bridge0},ip=${ip0},gw=${gw},firewall=1")
  else
    redes=(--net0 "name=eth0,bridge=${bridge0},ip=${ip0},firewall=1"
           --net1 "name=eth1,bridge=${bridge1},ip=${ip1},gw=${gw},firewall=1")
  fi

  if pct status "$ctid" &>/dev/null; then
    ok "CT $ctid ($nombre) ya existe: se salta"
    return
  fi

  if [[ "$bridge1" == "-" ]]; then
    log "Creando CT $ctid ($nombre): eth0 $bridge0 $ip0, gateway $gw"
  else
    log "Creando CT $ctid ($nombre): eth0 $bridge0 $ip0 (sin gateway), eth1 $bridge1 $ip1, gateway $gw"
  fi
  ejecutar pct create "$ctid" "$plantilla" \
    --hostname "$nombre" \
    --unprivileged 1 \
    --features "$features" \
    --cores "$cores" \
    --memory "$ram" \
    --swap 512 \
    --rootfs "${ALMACEN_DISCOS}:${disco}" \
    "${redes[@]}" \
    --nameserver "$DNS" \
    --searchdomain "$DOMINIO" \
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

  local linea campos encontrado plantilla ids=()
  declare -A plantillas=()
  for linea in "${CONTENEDORES[@]}"; do
    read -r -a campos <<<"$linea"
    if (( $# > 0 )); then
      encontrado=0
      for filtro in "$@"; do
        [[ "$filtro" == "${campos[0]}" || "$filtro" == "${campos[1]}" ]] && encontrado=1
      done
      (( encontrado )) || continue
    fi
    if [[ -z "${plantillas[${campos[10]}]:-}" ]]; then
      plantillas[${campos[10]}]=$(obtener_plantilla "${campos[10]}")
      log "Plantilla Debian ${campos[10]}: ${plantillas[${campos[10]}]}"
    fi
    plantilla=${plantillas[${campos[10]}]}
    crear_ct "${campos[@]}" "$plantilla"
    ids+=("${campos[0]}")
  done

  log "Estado final:"
  local filtro_ids
  filtro_ids=$(IFS='|'; echo "${ids[*]}")
  pct list | awk -v ids="^(${filtro_ids})$" 'NR==1 || $1 ~ ids'
}

main "$@"
