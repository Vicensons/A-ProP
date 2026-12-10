# Automatización con Ansible y Bash

Guía de uso del playbook `playbooks/site.yml`, del rol `seguridad` y del script `scripts/crear_lxc.sh`.

## 1. Qué hay en el repositorio

| Fichero | Para qué sirve |
|---------|----------------|
| `ansible.cfg` | Configuración de Ansible: inventario, ruta de roles, SSH con `accept-new` y *pipelining* |
| `requirements.yml` | Colecciones necesarias (`ansible.posix`, `community.general`) |
| `inventario/inventory.ini` | Hosts y grupos por zona (gestión, DMZ, datos) |
| `inventario/group_vars/all.yml` | Variables comunes: redes, usuario admin, clave SSH, zona horaria |
| `inventario/group_vars/<grupo>.yml` | Puertos que abre el firewall de cada grupo |
| `playbooks/site.yml` | Playbook maestro |
| `roles/seguridad/` | Bastionado base de Debian 12 |
| `scripts/crear_lxc.sh` | Crea los LXC en Proxmox con `pct create` |

## 2. Qué hace el rol `seguridad`

Se aplica a los grupos `automatizacion`, `monitorizacion`, `dmz` y `datos` (los LXC/VMs Debian 12). Proxmox, PBS y OPNsense quedan fuera porque tienen su propio firewall.

1. **Paquetes**: `sudo`, `openssh-server`, `nftables`, `unattended-upgrades`.
2. **Usuario `debian`**: miembro de `sudo`, sin contraseña utilizable, solo entra con tu clave Ed25519.
3. **SSH** (`/etc/ssh/sshd_config.d/10-aprop.conf`): sin `root`, sin contraseña, solo clave pública, `AllowUsers debian`, 3 intentos. Se valida con `sshd -t` antes de aplicarlo.
4. **Firewall nftables**: entrada denegada por defecto. Solo se permite SSH desde gestión, `node_exporter` (9100) desde Prometheus y los puertos de cada grupo (tabla de la sección 3 de `arquitectura.md`). Se valida con `nft -c` antes de aplicarlo.
5. **Mirror de Debian** `ftp.es.debian.org` (variable `seguridad_apt_mirror`) y **actualizaciones automáticas** de seguridad diarias, sin reinicio automático.
6. **Zona horaria** `Europe/Madrid`.

Es **idempotente**: la segunda ejecución debe terminar con `changed=0`.

## 3. Preparación (una vez, en el Linux del dual boot)

```bash
# Ansible reciente (el de apt puede ser antiguo)
sudo apt install -y pipx git && pipx ensurepath
pipx install --include-deps ansible
pipx inject ansible ansible-lint        # opcional, para el lint

cd ~/A-ProP && git pull
ansible-galaxy collection install -r requirements.yml

# Clave SSH del administrador (si no la tienes ya)
[ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -C "admin-aprop"
```

Si no puedes instalar Ansible en el PC, puedes lanzarlo desde el propio nodo Proxmox como `root` (`apt install ansible git`): también está en la red de gestión.

El PC está en la red *host-only* `192.168.56.0/24` (normalmente `192.168.56.1`), que es la red de gestión, así que puede hacer de controlador de Ansible mientras no exista el bastión.

## 4. Crear los contenedores en Proxmox

```bash
scp ~/.ssh/id_ed25519.pub scripts/crear_lxc.sh root@192.168.56.10:/root/
ssh root@192.168.56.10

./crear_lxc.sh -l                                   # ver la tabla de CTs
./crear_lxc.sh -n bastion-ansible prometheus-srv    # simulación
./crear_lxc.sh -k /root/id_ed25519.pub bastion-ansible prometheus-srv
```

**Requisito:** los CT de gestión salen a Internet por NAT de Proxmox. Comprueba que existe la regla y, si no, añádela y déjala fija en el `post-up` de `vmbr1` (ver `arquitectura.md`, apartado 2):

```bash
iptables -t nat -S POSTROUTING | grep 192.168.56.0/24 \
  || iptables -t nat -A POSTROUTING -s 192.168.56.0/24 -o vmbr0 -j MASQUERADE
sysctl net.ipv4.ip_forward     # = 1
```

Sin argumentos crea los seis. Los de DMZ y datos (`2xx` y `4xx`) necesitan OPNsense desplegado para tener salida, así que la primera prueba se hace con los dos de gestión. Si un CT ya existe, el script lo salta.

## 5. Ejecutar el playbook

```bash
cd ~/A-ProP

# 1) Conectividad. Los CT recién creados solo tienen root con tu clave
ansible automatizacion,monitorizacion -m ping -e ansible_user=root

# 2) Primera ejecución como root: crea el usuario debian y cierra root
ansible-playbook playbooks/site.yml --limit automatizacion,monitorizacion -e ansible_user=root

# 3) A partir de aquí, siempre como debian (el del inventario)
ansible-playbook playbooks/site.yml --limit automatizacion,monitorizacion

# Simulación sin cambiar nada y ver diferencias
ansible-playbook playbooks/site.yml --check --diff
```

Para llegar a DMZ y datos desde el PC, cuando OPNsense esté listo:

```bash
sudo ip route add 192.168.20.0/24 via 192.168.56.10
sudo ip route add 192.168.40.0/24 via 192.168.56.10
```

## 6. Verificación

```bash
ssh root@192.168.56.11                 # Permission denied (publickey): root bloqueado
ssh debian@192.168.56.11 'sudo sshd -T | grep -E "^(permitrootlogin|passwordauthentication)"'
#   permitrootlogin no
#   passwordauthentication no
ssh debian@192.168.56.11 'sudo nft list chain inet filter input'   # policy drop + reglas
ssh debian@192.168.56.11 'timedatectl | grep "Time zone"'           # Europe/Madrid
ssh debian@192.168.56.11 'systemctl is-enabled unattended-upgrades' # enabled
```

## 7. Problemas habituales

| Síntoma | Causa y solución |
|---------|------------------|
| `No inventory was parsed` | No estás en la raíz del repo o Ansible ignora `ansible.cfg` por permisos: `export ANSIBLE_CONFIG=$PWD/ansible.cfg` |
| `No hay clave pública válida…` | Falta `~/.ssh/id_ed25519.pub` en el controlador |
| `Permission denied` como root tras el primer despliegue | Es lo esperado: usa `debian` (sin `-e ansible_user=root`) |
| El script avisa de que no pudo instalar `python3` en el CT 111/112 | Falta el NAT de gestión en Proxmox: `iptables -t nat -S POSTROUTING` debe mostrar `192.168.56.0/24` (ver `arquitectura.md`, apartado 2) |
| `404 Not Found` al instalar paquetes, incluso tras `apt update` | El proxy del centro sirve índices viejos de `deb.debian.org`. El rol y `crear_lxc.sh` cambian el mirror a `ftp.es.debian.org` (variable `seguridad_apt_mirror` en `group_vars/all.yml`, o `APT_MIRROR=… ./crear_lxc.sh` en el script). Prueba a mano: `pct exec 111 -- apt update` |
| Te quedas sin SSH | Entra por consola desde Proxmox: `pct enter 111` |
| Un host con Docker pierde red | Docker gestiona sus propias reglas: pon `seguridad_firewall_activo: false` en ese host |
