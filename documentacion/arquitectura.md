# Arquitectura de sistemas y red — A ProP

Documento de referencia de la infraestructura *Edge* de A ProP. Recoge la red del **laboratorio** (Proxmox VE sobre VirtualBox), su segmentación con OPNsense y la **equivalencia con el diseño de producción** definido en el *Blueprint* (Tarea 10).

---

## 1. Visión general

| Capa | Tecnología | Estado |
|------|------------|--------|
| Hipervisor | Proxmox VE 9.3.1 (nodo `pve-edge-01`) sobre Debian 13 Trixie, virtualizado en VirtualBox | Desplegado |
| Invitados | Contenedores LXC (Debian 12; PBS en Debian 13) y VM KVM de OPNsense | CT 101, 111, 112, 140 y VM 200 desplegados |
| Red base | Puentes `vmbr0` (WAN) y `vmbr1` (gestión) | Desplegado |
| Segmentación | Puente `vmbr3` (servicios) detrás de OPNsense, con NAT hacia la WAN | Desplegado |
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

El laboratorio usa **tres puentes**. No hay red de tránsito ni zona de datos aparte: TimescaleDB y MQTT corren en `docker-01`.

| Puente | Red | Puerto físico | Zona | Puerta de enlace de la zona |
|--------|-----|---------------|------|-----------------------------|
| `vmbr0` | `10.112.206.0/26` (Proxmox `.31` hoy; la asigna el DHCP del colegio y puede cambiar) | `nic0` | **WAN**: red del colegio, salida a Internet. Aquí está la WAN de OPNsense | `10.112.206.1` |
| `vmbr1` | `192.168.56.0/24` (Proxmox `.10`, OPNsense `.20`) | `enp0s8` | **Gestión** (*host-only* de VirtualBox, acceso desde el PC) | — (sin gateway en los CT) |
| `vmbr3` | `192.168.30.0/24` | ninguno | **Servicios**: `eth1` de los CT, salida a Internet con NAT de OPNsense | OPNsense `192.168.30.1` |

```text
                       Red del colegio / Internet
                                  │ gw 10.112.206.1
                    ┌─────────────┴──────────────┐
                    │ vmbr0 (nic0) 10.112.206.0/26│
                    └──────┬──────────────┬──────┘
                 Proxmox .31│              │ WAN OPNsense
   PC (VirtualBox)          │       ┌──────┴──────┐
        │                   │       │  OPNsense   │ VM 200
  ┌─────┴───────────────────┴──┐    │  NAT a WAN  │
  │ vmbr1 enp0s8 · Gestión     │    └──┬───────┬──┘
  │ 192.168.56.0/24            │       │.20    │.1
  │ .10 pve-edge-01            │───────┘       │
  │ .11 bastion-ansible (eth0) │        ┌──────┴────────────────┐
  │ .12 prometheus-srv  (eth0) │        │ vmbr3 · Servicios     │
  │ .20 OPNsense (web)         │        │ 192.168.30.0/24       │
  │ .30 docker-01       (eth0) │        │ .11 / .12 / .30 / .40 │
  │ .40 pbs-01          (eth0) │        │ (eth1 de los CT)      │
  └────────────────────────────┘        └───────────────────────┘
```

### 2.1. Inventario de máquinas (laboratorio)

| Host | Tipo | SO | Puentes | IP | vCPU | RAM | Disco |
|------|------|----|---------|----|------|-----|-------|
| `pve-edge-01` | Hipervisor | Proxmox VE 9.3.1 | vmbr0 / vmbr1 | `10.112.206.31` / `192.168.56.10` | — | — | — |
| `opnsense-gw` (VM 200) | KVM | OPNsense (FreeBSD) | vmbr0 / vmbr1 / vmbr3 | WAN colegio / `192.168.56.20` / `192.168.30.1` | 2 | 2 GB | 20 GB |
| `bastion-ansible` (CT 111) | LXC | Debian 12 | vmbr1 / vmbr3 | `192.168.56.11` / `192.168.30.11` | 1 | 1 GB | 15 GB |
| `prometheus-srv` (CT 112) | LXC | Debian 12 (Prometheus + Grafana) | vmbr1 / vmbr3 | `192.168.56.12` / `192.168.30.12` | 1 | 2 GB | 30 GB |
| `docker-01` (CT 101) | LXC | Debian 12 (Docker: TimescaleDB, Nginx, Adminer, MQTT, ingesta, simulador) | vmbr1 / vmbr3 | `192.168.56.30` / `192.168.30.30` | 2 | 2 GB | 16 GB |
| `pbs-01` (CT 140) | LXC | Debian 13 (Proxmox Backup Server 4) | vmbr1 / vmbr3 | `192.168.56.40` / `192.168.30.40` | 2 | 2 GB | 20 GB |

El inventario de Ansible (`inventario/inventory.ini`) usa estas mismas direcciones. No hay CT de DMZ ni de datos: el proxy Nginx, TimescaleDB y MQTT corren en `docker-01` y Grafana en `prometheus-srv`. En `vmbr1` va la IP de `ansible_host` (gestión) y en `vmbr3` la salida a Internet (apartado 2.4).

### 2.2. `/etc/network/interfaces` de Proxmox (configuración de referencia)

```text
auto lo
iface lo inet loopback

iface nic0 inet manual
iface enp0s8 inet manual

# WAN: red del colegio (también la usa la WAN de OPNsense)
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

# Servicios: eth1 de los CT (sin IP en Proxmox: la puerta de enlace es OPNsense 192.168.30.1)
auto vmbr3
iface vmbr3 inet manual
    bridge-ports none
    bridge-stp off
    bridge-fd 0
```

Notas de diseño:

- Los CT no usan Proxmox como puerta de enlace: `eth0` (`192.168.56.0/24`) no tiene gateway y salen a Internet por `eth1` (`192.168.30.0/24`) a través de OPNsense, que hace NAT hacia su WAN en `vmbr0`.
- `vmbr3` no tiene IP en Proxmox. Así el hipervisor no puede saltarse el firewall y todo el tráfico de servicios pasa por OPNsense.
- La web de OPNsense se administra desde gestión (`https://192.168.56.20`).
- La red del colegio es privada, así que en la WAN de OPNsense hay que desactivar *Block private networks*.

Aplicar y verificar:

```bash
ifreload -a
ip -br addr show | grep vmbr               # vmbr0 10.112.206.31/26, vmbr1 192.168.56.10/24, vmbr3 sin IP
ip route                                   # default via 10.112.206.1 dev vmbr0
```

### 2.3. Comprobaciones

```bash
# Desde cualquier CT (salida por OPNsense)
pct exec 101 -- ip route                   # default via 192.168.30.1 dev eth1
pct exec 101 -- apt-get update             # salida a Internet por OPNsense

# Desde Proxmox: la gestión llega a todos los CT
for ip in 11 12 30 40; do nc -zw2 192.168.56.$ip 22 && echo "192.168.56.$ip OK"; done
```

> **Nota:** la red del centro bloquea el ICMP saliente, así que `ping 8.8.8.8` falla aunque la salida funcione. Para comprobar la conectividad se usa `apt update` o `curl -I https://deb.debian.org`.

### 2.4. Red de los CT y arranque de OPNsense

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
| Servicios `192.168.30.0/24` | Internet (WAN) | TCP/80, TCP/443, UDP/53 | Permitir + NAT | `apt`, imágenes Docker y PyPI de los CT |
| Gestión `192.168.56.0/24` | Web de OPNsense `192.168.56.20` | TCP/443 | Permitir | Administración del firewall |
| WAN | Gestión / Servicios | Todo | Bloquear | No se publica ningún servicio hacia la red del colegio |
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
| WAN | WAN física del firewall | `10.112.206.0/26` (red del colegio) | `vmbr0` (WAN de OPNsense) |
| DMZ | VLAN 20 · `10.90.20.0/24` | — (Nginx va en `docker-01` y Grafana en `prometheus-srv`) | — |
| Servicios internos | VLAN 30 · `10.90.30.0/24` | `192.168.30.0/24` (`eth1` de los CT, salida por OPNsense) | `vmbr3` (puente interno) |
| Base de datos | VLAN 40 · `10.90.40.0/24` | — (TimescaleDB en `docker-01`) | — |

| Host | Blueprint | Laboratorio |
|------|-----------|-------------|
| Proxmox VE | `10.90.10.2` | `192.168.56.10` |
| Bastión Ansible | `10.90.10.5` | `192.168.56.11` |
| PBS | `10.90.10.10` | `192.168.56.40` |
| Prometheus | `10.90.10.15` | `192.168.56.12` |
| Broker MQTT | `10.90.20.5` (DMZ) | `docker-01` (`192.168.56.30`, 1883) |
| Grafana / Nginx | `10.90.20.10` | `docker-01` (Nginx) y `prometheus-srv` (Grafana) |
| TimescaleDB | `10.90.40.10` | `docker-01` (`192.168.56.30`, 5432) |

**Por qué el laboratorio usa este esquema:**

1. **VirtualBox no permite usar VLAN reales de forma fiable.** Proxmox va anidado dentro de VirtualBox, y las etiquetas 802.1Q dependen del adaptador virtual y del modo promiscuo. Un puente Linux sin puertos (`vmbr3`) da el mismo aislamiento de capa 2 sin depender de eso.
2. **Las redes vienen dadas por el entorno.** `192.168.56.0/24` es la red *host-only* por defecto de VirtualBox, y la de `vmbr0` la asigna el centro. Rehacerlas a `10.90.X` no aporta nada a las pruebas.
3. **El tercer octeto mantiene el ID de la zona.** `192.168.30.0/24` coincide con la VLAN 30 del Blueprint, así que la correspondencia es directa.
4. **Base de datos y MQTT juntos en `docker-01`.** En el laboratorio los sensores se simulan dentro de la misma infraestructura, así que no hace falta una zona de datos ni una DMZ propias. En producción TimescaleDB va en la VLAN 40 y el broker en la DMZ, con MQTTS en el 8883, para recibir los sensores reales del pabellón.
5. **Se valida el diseño completo con un único nodo.** El firewall, las reglas, el NAT y el inventario de Ansible son los mismos. Al pasar a producción solo cambian las direcciones del inventario y el puente (VLAN-aware con etiquetas en vez de un puente por zona).

### 4.1. Migración a producción

1. Hacer el puente de servicios *VLAN-aware* (`bridge-vlan-aware yes`) y crear las VLAN 10/20/30/40 en OPNsense.
2. Sustituir `vmbr3` por la etiqueta VLAN correspondiente en cada LXC/VM (`tag=30`) y separar TimescaleDB (VLAN 40) y el broker (DMZ) en sus propios invitados.
3. Cambiar los prefijos `192.168.{56,30}` por `10.90.{10,30}` en `inventario/inventory.ini`.
4. Pasar la WAN de OPNsense a la interfaz física del micro-nodo.
