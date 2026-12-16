# Arquitectura de sistemas y red — A ProP

Documento de referencia de la infraestructura *Edge* de A ProP. Recoge la red del **laboratorio** (Proxmox VE sobre VirtualBox), su segmentación con OPNsense y la **equivalencia con el diseño de producción** definido en el *Blueprint* (Tarea 10).

---

## 1. Visión general

| Capa | Tecnología | Estado |
|------|------------|--------|
| Hipervisor | Proxmox VE 9.3.1 (nodo `pve-edge-01`) sobre Debian 13 Trixie, virtualizado en VirtualBox | Desplegado |
| Invitados | Contenedores LXC (Debian 12; PBS en Debian 13) y VM KVM de OPNsense | CT 101, 111, 112, 140 y VM 200 desplegados |
| Red base | Puentes `vmbr0` / `vmbr1` / `vmbr2` + NAT MASQUERADE | Desplegado |
| Segmentación | Puentes `vmbr3` (servicios, salida de los CT por OPNsense) y `vmbr4` (datos) detrás de OPNsense | `vmbr3` desplegado; `vmbr4` pendiente |
| Firewall perimetral | OPNsense (VM 200): gateway y NAT de `vmbr3`, arranca la primera | Desplegado |
| Ingesta IoT | Broker MQTT (Mosquitto) + servicio de ingesta → TimescaleDB | Desplegado en `docker-01` (laboratorio, [ingesta_mqtt.md](ingesta_mqtt.md)) |
| Base de datos | PostgreSQL 16 + TimescaleDB | Desplegado en `docker-01` (Docker Compose) |
| Web | Nginx (proxy inverso) en `docker-01` y Grafana en `prometheus-srv` (sin CT de DMZ) | Desplegado en el laboratorio |
| Monitorización | Prometheus + node_exporter + postgres_exporter + Grafana | Desplegado en `prometheus-srv` (7/7 targets `up`) |
| Copias de seguridad | Proxmox Backup Server 4 en `pbs-01` | Desplegado (3-2-1 pendiente: falta copia externa) |
| Automatización | Ansible + Bash (desde Proxmox o el bastión) | Desplegado |

El estado final verificado y las pruebas están en el [README](../README.md#4-arquitectura-desplegada) y en [pruebas.md](pruebas.md).

---

## 2. Segmentos de red del laboratorio

| Puente | Red | Puerto físico | Zona | Puerta de enlace de la zona |
|--------|-----|---------------|------|-----------------------------|
| `vmbr0` | `10.112.206.0/26` (Proxmox `.31`) | `nic0` | Salida a Internet (red del centro) | `10.112.206.1` |
| `vmbr1` | `192.168.56.0/24` (Proxmox `.10`) | `enp0s8` | **Gestión** (*host-only* de VirtualBox, acceso desde el PC) | Proxmox `192.168.56.10` |
| `vmbr2` | `192.168.10.0/24` | ninguno | **Tránsito** Proxmox ↔ WAN de OPNsense | Proxmox `192.168.10.1` |
| `vmbr3` | `192.168.30.0/24` | ninguno | **Servicios**: `eth1` de los CT de gestión, salida a Internet | OPNsense `192.168.30.1` |
| `vmbr4` | `192.168.40.0/24` | ninguno | **Datos** (PostgreSQL/TimescaleDB, MQTT) | OPNsense `192.168.40.1` |

```text
                        Red del centro / Internet
                                  │ gw 10.112.206.1
                           ┌──────┴──────┐
                           │ vmbr0 (nic0)│ 10.112.206.31/26
   PC (VirtualBox)         └──────┬──────┘
        │                         │  NAT MASQUERADE
  ┌─────┴───────┐          ┌──────┴──────────────┐
  │vmbr1 enp0s8 │──────────│   pve-edge-01       │
  │192.168.56.0 │ Gestión  │   (enruta y hace NAT)│
  │ .10 Proxmox │          └──────┬──────────────┘
  │ .11 bastión │                 │ vmbr2 192.168.10.0/24 (tránsito)
  │ .12 Prometh.│                 │ .1 Proxmox ── .2 WAN OPNsense
  │ .30 docker  │                 │
  │ .40 PBS     │          ┌──────┴──────┐
  └─────────────┘          │  OPNsense   │ firewall entre zonas
                           └──┬───────┬──┘
              vmbr3 .30.1 ────┘       └──── vmbr4 .40.1
          ┌──────────────────────┐  ┌──────────────────────┐
          │ Servicios 192.168.30 │  │ Datos 192.168.40.0   │
          │ eth1 de los CT:      │  │ .10 timescale-db     │
          │ .11 bastión          │  │ .20 broker-mqtt      │
          │ .12 prometheus-srv   │  └──────────────────────┘
          │ .30 docker-01        │
          │ .40 pbs-01           │
          └──────────────────────┘
```

### 2.1. Inventario de máquinas (laboratorio)

| Host | Tipo | SO | Puente | IP | vCPU | RAM | Disco |
|------|------|----|--------|----|------|-----|-------|
| `pve-edge-01` | Hipervisor | Proxmox VE 9.3.1 | vmbr1 / vmbr2 | `192.168.56.10` / `192.168.10.1` | — | — | — |
| `opnsense-gw` (VM 200) | KVM | OPNsense (FreeBSD) | vmbr2 / vmbr3 / vmbr4 | `.10.2` / `.30.1` / `.40.1` | 2 | 2 GB | 20 GB |
| `bastion-ansible` (CT 111) | LXC | Debian 12 | vmbr1 / vmbr3 | `192.168.56.11` / `192.168.30.11` | 1 | 1 GB | 15 GB |
| `prometheus-srv` (CT 112) | LXC | Debian 12 (Prometheus + Grafana) | vmbr1 / vmbr3 | `192.168.56.12` / `192.168.30.12` | 1 | 2 GB | 30 GB |
| `docker-01` (CT 101) | LXC | Debian 12 (Docker: TimescaleDB, Nginx, Adminer, MQTT, ingesta) | vmbr1 / vmbr3 | `192.168.56.30` / `192.168.30.30` | 2 | 2 GB | 16 GB |
| `pbs-01` (CT 140) | LXC | Debian 13 (Proxmox Backup Server 4) | vmbr1 / vmbr3 | `192.168.56.40` / `192.168.30.40` | 2 | 2 GB | 20 GB |
| `timescale-db` | LXC | Debian 12 (PostgreSQL 16) | vmbr4 | `192.168.40.10` | 4 | 8 GB | 200 GB |
| `broker-mqtt` | LXC | Debian 12 (Mosquitto) | vmbr4 | `192.168.40.20` | 2 | 2 GB | 30 GB |

El inventario de Ansible (`inventario/inventory.ini`) usa estas mismas direcciones y agrupa los hosts en `gestion` y `datos`. No hay CT de DMZ: el proxy Nginx corre en `docker-01` y Grafana en `prometheus-srv`. En `vmbr1` va la IP de `ansible_host` (gestión) y en `vmbr3` la salida a Internet (apartado 2.2).

### 2.2. `/etc/network/interfaces` de Proxmox (configuración de referencia)

```text
auto lo
iface lo inet loopback

iface nic0 inet manual
iface enp0s8 inet manual

# Salida a Internet
auto vmbr0
iface vmbr0 inet static
    address 10.112.206.31/26
    gateway 10.112.206.1
    bridge-ports nic0
    bridge-stp off
    bridge-fd 0

# Gestión (host-only VirtualBox)
auto vmbr1
iface vmbr1 inet static
    address 192.168.56.10/24
    bridge-ports enp0s8
    bridge-stp off
    bridge-fd 0
    post-up   iptables -t nat -A POSTROUTING -s 192.168.56.0/24 -o vmbr0 -j MASQUERADE
    post-down iptables -t nat -D POSTROUTING -s 192.168.56.0/24 -o vmbr0 -j MASQUERADE

# Tránsito Proxmox <-> WAN OPNsense
auto vmbr2
iface vmbr2 inet static
    address 192.168.10.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
    post-up   echo 1 > /proc/sys/net/ipv4/ip_forward
    post-up   iptables -t nat -A POSTROUTING -s 192.168.10.0/24 -o vmbr0 -j MASQUERADE
    post-down iptables -t nat -D POSTROUTING -s 192.168.10.0/24 -o vmbr0 -j MASQUERADE
    # Ruta hacia la zona de datos, detrás de OPNsense
    post-up   ip route add 192.168.40.0/24 via 192.168.10.2
    post-down ip route del 192.168.40.0/24 via 192.168.10.2

# Servicios: eth1 de los CT (sin IP en Proxmox: la puerta de enlace es OPNsense 192.168.30.1)
auto vmbr3
iface vmbr3 inet manual
    bridge-ports none
    bridge-stp off
    bridge-fd 0

# Datos (sin IP en Proxmox: la puerta de enlace es OPNsense)
auto vmbr4
iface vmbr4 inet manual
    bridge-ports none
    bridge-stp off
    bridge-fd 0
```

Notas de diseño:

- Los LXC de gestión ya no usan Proxmox como puerta de enlace: `eth0` (`192.168.56.0/24`) no tiene gateway y salen a Internet por `eth1` (`192.168.30.0/24`) a través de OPNsense (apartado 2.2). El `MASQUERADE` de `vmbr1` queda solo para equipos de gestión que usen `192.168.56.10` como gateway.
- `vmbr3` y `vmbr4` no tienen IP en Proxmox. Así el hipervisor no puede saltarse el firewall y todo el tráfico de servicios y de datos pasa por OPNsense.
- OPNsense hace NAT de servicios y de datos hacia su WAN (`192.168.10.2`), y Proxmox hace NAT de `192.168.10.0/24` hacia `vmbr0`. Es un doble NAT, aceptable en el laboratorio.
- Las rutas estáticas permiten que la red de gestión (Prometheus, bastión, PBS) llegue a la zona de datos a través de OPNsense, que filtra ese tráfico.
- En OPNsense hay que desactivar *Block private networks* en la WAN, porque `192.168.10.0/24` es una red privada.

Aplicar y verificar:

```bash
ifreload -a
ip -br addr show | grep vmbr
ip route                                   # default via 10.112.206.1 + ruta .40 via 192.168.10.2
sysctl net.ipv4.ip_forward                 # = 1
iptables -t nat -S POSTROUTING             # MASQUERADE de 192.168.56.0/24 y 192.168.10.0/24
```

### 2.3. Comprobaciones

```bash
# Desde un LXC de gestión (eth1) o de datos (gw OPNsense)
ip route                                   # default via 192.168.30.1 dev eth1 / via 192.168.40.1
apt update                                 # salida a Internet por OPNsense + Proxmox

# Desde el bastión (gestión)
ssh debian@192.168.40.10                   # permitido por OPNsense
nc -zv 192.168.40.10 5432                  # PostgreSQL alcanzable desde gestión
```

> **Nota:** la red del centro bloquea el ICMP saliente, así que `ping 8.8.8.8` falla aunque la salida funcione. Para comprobar la conectividad se usa `apt update` o `curl -I https://deb.debian.org`.
>
> El CT 100 de prueba (`192.168.10.100`) está hoy en la red de tránsito. Cuando OPNsense esté desplegado, ese contenedor se mueve a su zona (o se elimina), porque en `vmbr2` solo deben estar Proxmox y la WAN de OPNsense.

### 2.2. Red actual de los CT de gestión y arranque de OPNsense

Los CT de gestión tienen dos interfaces. `eth0` queda **solo para gestión** (PC, Ansible, Prometheus) y no lleva gateway. `eth1` está en `vmbr3` y **sale a Internet por OPNsense** (`192.168.30.1`).

| CT | Nombre | `net0` / `eth0` (`vmbr1`, sin gw) | `net1` / `eth1` (`vmbr3`) | Gateway |
|----|--------|-----------------------------------|---------------------------|---------|
| 101 | `docker-01` | `192.168.56.30/24` | `192.168.30.30/24` | `192.168.30.1` (OPNsense) |
| 111 | `bastion-ansible` | `192.168.56.11/24` | `192.168.30.11/24` | `192.168.30.1` |
| 112 | `prometheus-srv` | `192.168.56.12/24` | `192.168.30.12/24` | `192.168.30.1` |
| 140 | `pbs-01` | `192.168.56.40/24` | `192.168.30.40/24` | `192.168.30.1` |

`scripts/crear_lxc.sh` crea así los CT nuevos. Un CT que ya existe se salta, así que en uno antiguo hay que hacerlo a mano. Ejemplo con el 101:

```bash
pct set 101 --net0 name=eth0,bridge=vmbr1,ip=192.168.56.30/24,firewall=1 \
            --net1 name=eth1,bridge=vmbr3,ip=192.168.30.30/24,gw=192.168.30.1,firewall=1
pct reboot 101
pct exec 101 -- ip route        # default via 192.168.30.1 dev eth1
```

Como los CT dependen de OPNsense para salir, la **VM 200 (OPNsense) arranca la primera** al encender Proxmox, y Proxmox espera 60 s antes de arrancar el resto. Lo aplica el rol `pve_arranque`:

```bash
ansible-playbook playbooks/proxmox.yml       # qm set 200 --onboot 1 --startup order=1,up=60
qm config 200 | grep -E '^(onboot|startup)'  # onboot: 1 / startup: order=1,up=60
```

---

## 3. Política de firewall (OPNsense)

| Origen | Destino | Puerto | Acción | Motivo |
|--------|---------|--------|--------|--------|
| Gestión `192.168.56.0/24` | Datos | TCP/22, TCP/9100, ICMP | Permitir | SSH desde el bastión y *scraping* de node_exporter |
| Gestión `192.168.56.0/24` | Datos `192.168.40.10` | TCP/5432 | Permitir | Administración de la base de datos |
| Usuarios (vía WAN/VPN) | Nginx en `docker-01 192.168.30.30` | TCP/443, TCP/80 | Permitir | Acceso al dashboard (80 solo redirige a 443) |
| Servicios `192.168.30.0/24` | Internet | TCP/80, TCP/443, UDP/53 | Permitir | `apt`, imágenes Docker y PyPI de los CT |
| Sensores IoT (vía WAN/VPN) | `broker-mqtt 192.168.40.20` | TCP/8883 (MQTTS) | Permitir | Ingesta de telemetría |
| Grafana `prometheus-srv` | `timescale-db 192.168.40.10` | TCP/5432 | Permitir | Consultas del dashboard (cuando exista el CT de datos) |
| Servicios | Datos | Todo lo demás | Bloquear | Evita el movimiento lateral |
| Datos | Gestión | Todo | Bloquear | Gestión solo accesible desde sí misma |
| Cualquiera | Cualquiera | Todo | Bloquear | Denegación por defecto |

### 3.1. Flujo de datos

```text
Sensores / simulador ──MQTT 1883──▶ Mosquitto ──▶ ingesta ──▶ TimescaleDB (todo en docker-01)
                                                                   ▲ 5432 (solo desde 192.168.56.12)
Técnicos ──HTTPS──▶ Nginx (docker-01) ──▶ Grafana :3000 (prometheus-srv) ┘
                                    ▲
     prometheus-srv ── node_exporter 9100 en todos los nodos (desde gestión 192.168.56.0/24)
     pbs-01 ── backups programados de LXC/VMs
```

El filtro del 5432 entre `prometheus-srv` y `docker-01` no lo hace OPNsense (están en el mismo segmento de gestión), sino la tabla nftables `aprop_exporters` de `docker-01` (ver [grafana_iot.md](grafana_iot.md)).

### 3.2. Acceso administrativo

- Único punto de entrada SSH: el bastión `bastion-ansible` (`192.168.56.11`).
- SSH solo con claves Ed25519, sin contraseña ni login directo de `root`.
- Interfaz web de Proxmox solo en gestión: `https://192.168.56.10:8006`.
- Secretos en Ansible Vault (`variables/vault.yml`, cifrado y fuera de Git; ver README).

---

## 4. Equivalencia con el Blueprint (producción)

El *Blueprint* (Tarea 10) define para producción un micro-nodo físico con VLAN 802.1Q y el esquema `10.90.X.0/24`, donde X es el ID de VLAN. El laboratorio mantiene **las mismas zonas, los mismos servicios y la misma política de firewall**, pero cambia el medio de segmentación y el direccionamiento:

| Zona | Blueprint (producción) | Laboratorio | Medio en el laboratorio |
|------|------------------------|-------------|-------------------------|
| Gestión | VLAN 10 · `10.90.10.0/24` | `192.168.56.0/24` | `vmbr1` (*host-only* de VirtualBox) |
| Tránsito / WAN | WAN física del firewall | `192.168.10.0/24` | `vmbr2` (puente interno) |
| DMZ | VLAN 20 · `10.90.20.0/24` | — (Nginx va en `docker-01` y Grafana en `prometheus-srv`) | — |
| Servicios internos | VLAN 30 · `10.90.30.0/24` | `192.168.30.0/24` (`eth1` de los CT, salida por OPNsense) | `vmbr3` (puente interno) |
| Base de datos | VLAN 40 · `10.90.40.0/24` | `192.168.40.0/24` | `vmbr4` (puente interno) |

| Host | Blueprint | Laboratorio |
|------|-----------|-------------|
| Proxmox VE | `10.90.10.2` | `192.168.56.10` |
| Bastión Ansible | `10.90.10.5` | `192.168.56.11` |
| PBS | `10.90.10.10` | `192.168.56.40` |
| Prometheus | `10.90.10.15` | `192.168.56.12` |
| Broker MQTT | `10.90.20.5` (DMZ) | `192.168.40.20` (datos) |
| Grafana / Nginx | `10.90.20.10` | `docker-01` (Nginx) y `prometheus-srv` (Grafana) |
| TimescaleDB | `10.90.40.10` | `192.168.40.10` |

**Por qué el laboratorio usa este esquema:**

1. **VirtualBox no permite usar VLAN reales de forma fiable.** Proxmox va anidado dentro de VirtualBox, y las etiquetas 802.1Q dependen del adaptador virtual y del modo promiscuo. Un puente Linux sin puertos por zona (`vmbr3`, `vmbr4`) da el mismo aislamiento de capa 2 sin depender de eso.
2. **Las redes vienen dadas por el entorno.** `192.168.56.0/24` es la red *host-only* por defecto de VirtualBox, y la de `vmbr0` la asigna el centro. Rehacerlas a `10.90.X` no aporta nada a las pruebas.
3. **El tercer octeto mantiene el ID de la zona.** `.10`, `.30` y `.40` coinciden con las VLAN 10, 30 y 40 del Blueprint, así que la correspondencia es directa y migrar consiste en cambiar el prefijo de red.
4. **El broker MQTT va en la zona de datos.** En el laboratorio los sensores se simulan dentro de la misma infraestructura, y colocarlo junto a TimescaleDB evita abrir el puerto 1883/8883 en la DMZ. En producción se coloca en la DMZ, con MQTTS en el 8883, para recibir los sensores reales del pabellón.
5. **Se valida el diseño completo con un único nodo.** El firewall, las reglas, el NAT y el inventario de Ansible son los mismos. Al pasar a producción solo cambian las direcciones del inventario y el puente (VLAN-aware con etiquetas en vez de un puente por zona).

### 4.1. Migración a producción

1. Hacer el puente de servicios *VLAN-aware* (`bridge-vlan-aware yes`) y crear las VLAN 10/20/30/40 en OPNsense.
2. Sustituir `vmbr3`/`vmbr4` por la etiqueta VLAN correspondiente en cada LXC/VM (`tag=30`, `tag=40`).
3. Cambiar los prefijos `192.168.{56,30,40}` por `10.90.{10,30,40}` en `inventario/inventory.ini`.
4. Pasar la WAN de OPNsense a la interfaz física y quitar el NAT y las rutas estáticas de Proxmox.
