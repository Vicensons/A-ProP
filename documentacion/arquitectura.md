# Arquitectura de sistemas y red — A ProP

Documento de referencia de la infraestructura *Edge* de A ProP. Recoge el **estado desplegado hoy** en el laboratorio (Proxmox VE sobre VirtualBox) y el **diseño objetivo** definido en el *Blueprint* (Tarea 10).

---

## 1. Visión general

| Capa | Tecnología | Estado |
|------|------------|--------|
| Hipervisor | Proxmox VE 9.3.1 (nodo `pve-edge-01`) sobre Debian 13 Trixie, virtualizado en VirtualBox | Desplegado |
| Invitados | Contenedores LXC y VMs KVM con Debian 12 Bookworm | CT 100 desplegado |
| Red | Puentes Linux `vmbr0` / `vmbr1` / `vmbr2` + NAT MASQUERADE | Desplegado |
| Firewall perimetral | OPNsense (KVM) | Pendiente |
| Ingesta IoT | Broker MQTT (Mosquitto) | Pendiente |
| Base de datos | PostgreSQL 16 + TimescaleDB | Pendiente |
| Web | Nginx (proxy inverso, TLS 1.2/1.3) → Grafana | Pendiente |
| Monitorización | Prometheus + node_exporter + Grafana | Pendiente |
| Copias de seguridad | Proxmox Backup Server (estrategia 3-2-1) | Pendiente |
| Automatización | Ansible + Bash desde el bastión | Pendiente |

---

## 2. Red desplegada en el laboratorio

```text
                  Red del centro (Internet)
                           │  gw 10.112.206.1
                    ┌──────┴──────┐
                    │   nic0      │
   ┌────────────────┤   vmbr0     ├───────────────────────────┐
   │ pve-edge-01    │ 10.112.206.31/26                        │
   │ (PVE 9.3.1)    └─────────────┘                           │
   │                       ▲ NAT MASQUERADE (salida por vmbr0)│
   │                       │                                  │
   │   ┌─────────────┐  ┌──┴──────────┐                       │
   │   │   vmbr1     │  │   vmbr2     │ sin puertos físicos   │
   │   │192.168.56.10│  │192.168.10.1 │ (LAN interna)         │
   │   └──────┬──────┘  └──────┬──────┘                       │
   └──────────┼────────────────┼──────────────────────────────┘
              │ enp0s8         │
     Host-only VirtualBox   CT 100 (Debian 12)
     (gestión desde el PC)  192.168.10.100
```

| Puente | Dirección | Puerto físico | Función |
|--------|-----------|---------------|---------|
| `vmbr0` | `10.112.206.31/26`, gw `10.112.206.1` | `nic0` | Salida a Internet a través de la red del centro |
| `vmbr1` | `192.168.56.10/24` | `enp0s8` | Red *host-only* de VirtualBox: gestión desde el PC (`https://192.168.56.10:8006`) |
| `vmbr2` | `192.168.10.1/24` | ninguno | LAN interna para LXC y VMs; Proxmox actúa de puerta de enlace |

### 2.1. `/etc/network/interfaces`

```text
auto lo
iface lo inet loopback

iface nic0 inet manual

auto vmbr0
iface vmbr0 inet static
    address 10.112.206.31/26
    gateway 10.112.206.1
    bridge-ports nic0
    bridge-stp off
    bridge-fd 0

auto vmbr1
iface vmbr1 inet static
    address 192.168.56.10/24
    bridge-ports enp0s8
    bridge-stp off
    bridge-fd 0

auto vmbr2
iface vmbr2 inet static
    address 192.168.10.1/24
    bridge-ports none
    bridge-stp off
    bridge-fd 0
    post-up   echo 1 > /proc/sys/net/ipv4/ip_forward
    post-up   iptables -t nat -A POSTROUTING -s 192.168.10.0/24 -o vmbr0 -j MASQUERADE
    post-down iptables -t nat -D POSTROUTING -s 192.168.10.0/24 -o vmbr0 -j MASQUERADE
```

Aplicar y verificar:

```bash
ifreload -a
ip -br addr show | grep vmbr
ip route                                   # default via 10.112.206.1 dev vmbr0
sysctl net.ipv4.ip_forward                 # = 1
iptables -t nat -S POSTROUTING             # regla MASQUERADE de 192.168.10.0/24
```

### 2.2. Comprobación desde un invitado

El CT 100 (`192.168.10.100/24`, gw `192.168.10.1`, en `vmbr2`) sale a Internet por NAT:

```bash
pct exec 100 -- ip route                   # default via 192.168.10.1
pct exec 100 -- apt update                 # OK: NAT y DNS funcionando
```

> **Nota:** la red del centro bloquea el ICMP saliente, así que `ping 8.8.8.8` falla aunque la salida funcione. Para comprobar la conectividad se usa `apt update` o `curl -I https://deb.debian.org`.

---

## 3. Diseño objetivo (Blueprint)

En producción OPNsense asume el enrutamiento y el NAT, y la red se segmenta en VLAN 802.1Q con el esquema `10.90.X.0/24` (X = ID de VLAN):

| VLAN | Zona | Rango | Servicios |
|------|------|-------|-----------|
| 10 | Gestión | `10.90.10.0/24` | Proxmox VE (.2), bastión Ansible (.5), PBS (.10), Prometheus (.15) |
| 20 | DMZ | `10.90.20.0/24` | Broker MQTT (.5), Grafana + Nginx (.10) |
| 30 | Servicios internos | `10.90.30.0/24` | Lógica de procesamiento y APIs internas |
| 40 | Base de datos | `10.90.40.0/24` | PostgreSQL 16 + TimescaleDB (.10) |

### 3.1. Inventario de máquinas

| Host | Tipo | SO | vCPU | RAM | Disco |
|------|------|----|------|-----|-------|
| `fw-opnsense` | KVM | OPNsense (FreeBSD) | 2 | 2 GB | 20 GB |
| `bastion-ansible` | LXC | Debian 12 | 1 | 1 GB | 15 GB |
| `broker-mqtt` | LXC | Debian 12 (Mosquitto) | 2 | 2 GB | 30 GB |
| `db-timescale` | LXC | Debian 12 (PostgreSQL 16) | 4 | 8 GB | 200 GB |
| `app-grafana` | LXC | Debian 12 (Nginx + Grafana) | 1 | 2 GB | 20 GB |
| `srv-backup-pbs` | VM/LXC | Proxmox Backup Server | 2 | 4 GB | 500 GB |
| `srv-monitor` | LXC | Debian 12 (Prometheus) | 1 | 2 GB | 30 GB |

### 3.2. Matriz de firewall (OPNsense)

| Origen | Destino | Puerto | Acción |
|--------|---------|--------|--------|
| Internet / VPN | DMZ `10.90.20.10` | TCP/443 (HTTPS) | Permitir |
| Sensores IoT | DMZ `10.90.20.5` | TCP/8883 (MQTTS) | Permitir |
| DMZ (Grafana / broker) | BD `10.90.40.10` | TCP/5432 | Permitir |
| DMZ | Servicios internos | Todos | Bloquear |
| Gestión `10.90.10.0/24` | Todas las VLAN | TCP/22, ICMP | Permitir |
| Cualquiera | Cualquiera | Todo | Bloquear (deny all) |

### 3.3. Flujo de datos

```text
Sensores IoT ──MQTTS 8883──▶ Mosquitto ──▶ TimescaleDB ◀── Grafana ◀──HTTPS 443── Nginx ◀── Técnicos
                                                  ▲
                         Prometheus ── métricas ──┘ (node_exporter en todos los nodos)
                         PBS ── backups programados de LXC/VMs
```

### 3.4. Acceso administrativo

- Único punto de entrada SSH: el bastión `bastion-ansible`.
- SSH solo con claves Ed25519; sin contraseña ni login directo de `root`.
- Acceso remoto mediante VPN WireGuard.
- Secretos en Ansible Vault (`variables/vault.yml`, cifrado y fuera de Git; ver README).

---

## 4. Transición del laboratorio al diseño objetivo

1. Desplegar OPNsense como VM con WAN en `vmbr0` y LAN en `vmbr2`.
2. Mover el NAT de Proxmox a OPNsense y quitar la regla MASQUERADE de `vmbr2`.
3. Hacer `vmbr2` *VLAN-aware* y crear las VLAN 10/20/30/40.
4. Reasignar los invitados a su VLAN y actualizar `inventario/inventory.ini`.

> **Pendiente de decidir:** `inventario/inventory.ini` usa hoy `192.168.10.x`, `192.168.20.x` y `192.168.40.x`, que no coincide ni con el laboratorio (solo `192.168.10.0/24` en `vmbr2`) ni con el Blueprint (`10.90.X.0/24`). Además asigna `192.168.10.1` a `opnsense-gw`, dirección que ahora usa Proxmox en `vmbr2`.
