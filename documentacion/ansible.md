# Automatización con Ansible y Bash

Guía de uso del playbook `playbooks/site.yml`, del rol `seguridad` y del script `scripts/crear_lxc.sh`.

## 1. Qué hay en el repositorio

| Fichero | Para qué sirve |
|---------|----------------|
| `ansible.cfg` | Configuración de Ansible: inventario, ruta de roles, SSH con `accept-new` y *pipelining* |
| `requirements.yml` | Colecciones necesarias (`ansible.posix`, `community.general`, `community.docker`) |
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
| `Permission denied (publickey)` como `debian` al lanzar Ansible desde Proxmox | La clave de `root@pve-edge-01` no está en el CT: cópiala con `pct push` (README, apartado 6) |
| `HTTP Error 405` en "Descargar dashboards" con `--check` | `get_url` hace `HEAD` en check mode y grafana.com no lo admite; la tarea se salta en `--check` |
| Un host con Docker pierde red | Docker gestiona sus propias reglas: pon `seguridad_firewall_activo: false` en ese host |

## 8. Stack de servicios (docker-01, prometheus-srv, pbs-01)

Reproduce con Ansible lo que se montó a mano en el laboratorio.

| Playbook | Hosts | Roles | Qué deja funcionando |
|----------|-------|-------|----------------------|
| `servicios.yml` | `docker` (CT 101, `.30`) | `docker`, `node_exporter`, `timescaledb`, `proxy_adminer`, `mqtt`, `ingesta` | Docker CE + compose (repo oficial); `/opt/aprop/db` con `timescale/timescaledb:latest-pg16` en `:5432` y la hypertable `lecturas`; `/opt/aprop/proxy` con Nginx en `:80` delante de Adminer; `/opt/aprop/mqtt` con Mosquitto en `:1883` (usuarios y ACL); `/opt/aprop/ingesta` con el servicio MQTT → `lecturas` ([ingesta_mqtt.md](ingesta_mqtt.md)); node_exporter en `:9100` |
| `monitorizacion.yml` | `monitorizacion` (CT 112, `.12`) | `node_exporter`, `monitorizacion` | Prometheus con el job `aprop-nodes` y la alerta `NodoCaido`; Grafana (apt.grafana.com) en `:3000` con data source y dashboard 1860 por *provisioning* |
| `backups.yml` | `backups` (CT 140, `.40`) y `proxmox` | `pbs`, `pve_backup` | PBS desde `pbs-no-subscription`, datastore `aprop`, usuario `backup@pbs` con `DatastoreBackup`; en PVE el storage `pbs-aprop` y la tarea `aprop-diario` (L-V 18:30, todo menos el 140, snapshot, 7 diarias + 4 semanales) |

Notas:

- **Firewall.** En `prometheus-srv` lo pone el rol `seguridad` (22 y 9100 desde `.12`, 9090 y 3000 desde gestión). En `docker-01` se desactiva (`group_vars/docker.yml`) porque el `flush ruleset` borraría las reglas de Docker.
- **Secretos.** `vault_db_password`, `vault_db_ingesta_password`, `vault_mqtt_sensor_password`, `vault_mqtt_ingesta_password` y `vault_pbs_backup_password` en `variables/vault.yml`. La huella del certificado de PBS no se guarda: el rol `pbs` la lee y el rol `pve_backup` la usa en la misma ejecución.
- **Contraseña de PostgreSQL.** Solo se aplica al crear el volumen `db_pgdata`. Cambiarla en el Vault no la cambia en la base de datos: `docker compose exec db psql -U aprop -c "\password aprop"`.
- **Dashboard importado a mano.** El 1860 provisionado tiene el mismo UID que el importado desde la web: borra el importado antes de ejecutar `monitorizacion.yml`.
- **Plantillas.** `crear_lxc.sh` elige solo plantillas `amd64` (`pveam available` también lista `arm64`).
- **Idempotencia.** La segunda ejecución de cada playbook debe terminar con `changed=0`.

### Verificación

```bash
# docker-01
ssh debian@192.168.56.30 'sudo docker compose -f /opt/aprop/db/compose.yaml ps'          # db (healthy)
ssh debian@192.168.56.30 "sudo docker compose -f /opt/aprop/db/compose.yaml exec -T db psql -U aprop -d aprop -c \"SELECT hypertable_name FROM timescaledb_information.hypertables\""   # lecturas
curl -sI http://192.168.56.30/ | head -1                                                # HTTP/1.1 200 OK (Adminer)
curl -s http://192.168.56.30:9100/metrics | grep -m1 node_uname_info
ssh debian@192.168.56.30 'sudo docker ps --format "{{.Names}} {{.Status}}"'           # mqtt-mosquitto-1 e ingesta-ingesta-1 (healthy)
# Pruebas completas de MQTT e ingesta: ingesta_mqtt.md, apartado 5

# prometheus-srv
curl -s http://192.168.56.12:9090/api/v1/targets | grep -o '"health":"[a-z]*"' | sort | uniq -c   # todos "up"
curl -s http://192.168.56.12:9090/api/v1/rules | grep -o NodoCaido
curl -s -u admin:<contraseña> http://192.168.56.12:3000/api/datasources | grep -o '"uid":"prometheus"'
curl -s -u admin:<contraseña> 'http://192.168.56.12:3000/api/search?query=Node%20Exporter' | grep -o '"title":"[^"]*"'

# pbs-01 y Proxmox
ssh root@192.168.56.40 'proxmox-backup-manager datastore list; proxmox-backup-manager acl list'
ssh root@192.168.56.10 'pvesm status | grep pbs-aprop; pvesh get /cluster/backup --output-format yaml'
ssh root@192.168.56.10 'vzdump 101 --storage pbs-aprop --mode snapshot'                 # copia manual de prueba
```
