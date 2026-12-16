# Automatización con Ansible y Bash

Guía de uso del playbook `playbooks/site.yml`, del rol `seguridad` y del script `scripts/crear_lxc.sh`.

## 1. Qué hay en el repositorio

| Fichero | Para qué sirve |
|---------|----------------|
| `ansible.cfg` | Configuración de Ansible: inventario, ruta de roles, SSH con `accept-new` y *pipelining* |
| `requirements.yml` | Colecciones necesarias (`ansible.posix`, `community.general`, `community.docker`) |
| `inventario/inventory.ini` | Hosts y grupos por zona (gestión, datos) |
| `inventario/group_vars/all.yml` | Variables comunes: redes, usuario admin, clave SSH, zona horaria |
| `inventario/group_vars/<grupo>.yml` | Puertos que abre el firewall de cada grupo |
| `playbooks/site.yml` | Playbook maestro |
| `roles/seguridad/` | Bastionado base de Debian 12 |
| `scripts/crear_lxc.sh` | Crea los LXC en Proxmox con `pct create` |

## 2. Qué hace el rol `seguridad`

Se aplica a los grupos `automatizacion`, `monitorizacion`, `docker` y `datos` (los LXC/VMs Debian 12). Proxmox, PBS y OPNsense quedan fuera porque tienen su propio firewall.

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

**Requisito:** los CT de gestión salen a Internet por `eth1` (`vmbr3`) a través de OPNsense (`192.168.30.1`); `eth0` (`vmbr1`) no lleva gateway. OPNsense (VM 200) tiene que estar arrancado (ver `arquitectura.md`, apartado 2.2):

```bash
qm status 200                                  # status: running
pct exec 101 -- ip route | grep default        # default via 192.168.30.1 dev eth1
pct exec 101 -- apt-get update -qq && echo OK  # salida a Internet por OPNsense
```

Sin argumentos crea los seis. Todos salen a Internet por OPNsense (los de gestión por `eth1` en `vmbr3`, gateway `192.168.30.1`; los de datos, `4xx`, por `vmbr4`), así que OPNsense (VM 200) debe estar arrancado. Si un CT ya existe, el script lo salta.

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

Para llegar a la zona de datos desde el PC, cuando OPNsense esté listo:

```bash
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
| `Permission denied (publickey)` como `debian` al lanzar Ansible desde Proxmox | La clave de `root@pve-edge-01` no está en el CT: cópiala con `pct push` (README, apartado 7) |
| `HTTP Error 405` en "Descargar dashboards" con `--check` | `get_url` hace `HEAD` en check mode y grafana.com no lo admite; la tarea se salta en `--check` |
| Un host con Docker pierde red | Docker gestiona sus propias reglas: pon `seguridad_firewall_activo: false` en ese host |

## 8. Stack de servicios (docker-01, prometheus-srv, pbs-01)

Reproduce con Ansible lo que se montó a mano en el laboratorio.

| Playbook | Hosts | Roles | Qué deja funcionando |
|----------|-------|-------|----------------------|
| `servicios.yml` | `docker` (CT 101, `.30`) | `docker`, `node_exporter`, `timescaledb`, `proxy_adminer`, `mqtt`, `ingesta` | Docker CE + compose (repo oficial); `/opt/aprop/db` con `timescale/timescaledb:latest-pg16` en `:5432` y la hypertable `lecturas`; `/opt/aprop/proxy` con Nginx en `:443` (HTTPS autofirmado, `:80` redirige) delante de Adminer, solo desde gestión ([README, apartado 10](../README.md#10-https-en-nginx-adminer)); `/opt/aprop/mqtt` con Mosquitto en `:1883` (usuarios y ACL); `/opt/aprop/ingesta` con el servicio MQTT → `lecturas` ([ingesta_mqtt.md](ingesta_mqtt.md)); node_exporter en `:9100` |
| `monitorizacion.yml` | `node_exporter`, `postgres_exporter` y `monitorizacion` (CT 112, `.12`) | `node_exporter`, `firewall_exporters`, `postgres_exporter`, `monitorizacion` | Exporters en todos los nodos (apartado 9); Prometheus con los jobs `aprop-nodes` y `aprop-postgres` y las alertas `NodoCaido` y `PostgreSQLCaido`; Grafana (apt.grafana.com) en `:3000` con data source y dashboards 1860 y 9628 por *provisioning* |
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
curl -skI https://192.168.56.30/ | head -1                                              # HTTP/2 200 (Adminer, certificado autofirmado)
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

## 9. Monitorización de toda la infraestructura

`playbooks/monitorizacion.yml` instala los exporters en todos los nodos de gestión y configura Prometheus para recogerlos. Cada serie lleva la etiqueta `host` con el nombre del inventario.

| Host | IP | Exporter | Puerto | Quién filtra el puerto |
|------|----|----------|--------|------------------------|
| `pve-edge-01` (nodo Proxmox) | `.10` | node_exporter | 9100 | tabla `inet aprop_exporters` (rol `firewall_exporters`) |
| `bastion-ansible` (CT 111) | `.11` | node_exporter | 9100 | nftables del rol `seguridad` (regla común de `group_vars/all.yml`) |
| `prometheus-srv` (CT 112) | `.12` | node_exporter | 9100 | nftables del rol `seguridad` |
| `docker-01` (CT 101) | `.30` | node_exporter + postgres_exporter | 9100, 9187 | tabla `inet aprop_exporters` |
| `pbs-01` (CT 140) | `.40` | node_exporter | 9100 | tabla `inet aprop_exporters` |

Qué hace cada pieza:

- **Grupos del inventario.** `node_exporter` (proxmox, automatizacion, monitorizacion, docker, backups) y `postgres_exporter` (docker). Prometheus genera sus targets a partir de ellos: para añadir un nodo basta con meterlo en uno de esos grupos.
- **Rol `firewall_exporters`.** En los hosts sin el firewall del rol `seguridad` (Proxmox, PBS y Docker) crea una tabla nftables **propia** (`/etc/aprop/exporters.nft`, servicio `aprop-exporters-nft`) que solo acepta 9100/9187 desde `192.168.56.12` y descarta el resto. No hace `flush ruleset`, así que no toca las reglas de Docker ni del firewall de Proxmox. Se activa con `firewall_exporters_activo: true` en `group_vars/proxmox.yml`, `backups.yml` y `docker.yml`.
- **Rol `postgres_exporter`.** Crea en la TimescaleDB el usuario `aprop_monitor` con el rol `pg_monitor` (solo estadísticas, sin acceso a las tablas de datos, transacciones de solo lectura) e instala `prometheus-postgres-exporter` de Debian **en el host**, no en Docker, para que su puerto pase por la cadena `input` de nftables. La contraseña es `vault_db_monitor_password` y va en `/etc/prometheus-postgres-exporter/password` (`0640 root:prometheus`). El servicio usa una unidad propia, `/etc/systemd/system/prometheus-postgres-exporter.service`, con `DATA_SOURCE_URI`, `DATA_SOURCE_USER` y `DATA_SOURCE_PASS_FILE`; no lee `/etc/default`. Al final el rol comprueba que `/metrics` da `pg_up 1`.
- **Prometheus.** Jobs `prometheus`, `aprop-nodes` (todos los node_exporter, también el propio `192.168.56.12:9100`) y `aprop-postgres`. El job `node` antiguo (`localhost:9100`) desaparece porque ahora `prometheus-srv` está en `aprop-nodes`. Nueva alerta `PostgreSQLCaido` (`pg_up == 0`).
- **Grafana.** Dashboard **9628 (PostgreSQL Database)** en la carpeta `A-ProP`, junto al 1860. Sus variables están pensadas para Kubernetes (`kubernetes_namespace`, `release`): por eso el job `aprop-postgres` añade esas dos etiquetas (`aprop` y el nombre del host) y el dashboard funciona sin tocar el JSON.
- **Métricas de PBS.** PBS 4 no publica métricas en formato Prometheus (`:8007` no tiene `/metrics`); solo envía a un *metric server* InfluxDB. Se queda con node_exporter, que ya da CPU, RAM, disco del datastore y red.

### Paso a paso desde el nodo Proxmox

Todo como `root` en `pve-edge-01`, desde `/root/A-ProP`.

**1) Código y secreto nuevo**

```bash
cd /root/A-ProP
git pull                                   # después de fusionar el PR

# Añade la contraseña del usuario de monitorización (mín. 12 caracteres)
openssl rand -base64 18                    # genera una
ansible-vault edit variables/vault.yml
#   vault_db_monitor_password: "<la contraseña generada>"
```

**2) Acceso SSH a todos los nodos**

```bash
ansible node_exporter -m ping --one-line
```

Tienen que salir los cinco con `SUCCESS`. Si alguno falla:

- **`pve-edge-01`** (Ansible entra por SSH en el propio nodo como `root`). Autoriza tu clave en el nodo:

  ```bash
  grep -qF "$(cat /root/.ssh/id_ed25519.pub)" /etc/pve/priv/authorized_keys \
    || cat /root/.ssh/id_ed25519.pub >> /etc/pve/priv/authorized_keys
  ssh root@192.168.56.10 true && echo OK
  ```

- **`pbs-01` (CT 140)**. Se gestiona como `root` (inventario): el rol `seguridad` no se aplica a PBS, así que `root` sigue pudiendo entrar con clave. Añade la clave sin borrar las que ya haya:

  ```bash
  pct exec 140 -- install -d -m 700 /root/.ssh
  pct push 140 /root/.ssh/id_ed25519.pub /root/pve.pub
  pct exec 140 -- sh -c 'touch /root/.ssh/authorized_keys; grep -qxFf /root/pve.pub /root/.ssh/authorized_keys || cat /root/pve.pub >> /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys; rm /root/pve.pub'
  ssh root@192.168.56.40 true && echo OK
  ```

- **`docker-01`, `prometheus-srv` o `bastion-ansible`** (CT 101, 112, 111) con `Permission denied` como `debian`: copia la clave con `pct push` como en el README, apartado 7 (`for ct in 101 111 112; do …`).

- **`bastion-ansible` (CT 111) sin bastionar** (no existe el usuario `debian`): aplícale primero el rol `seguridad` como `root`, que además le abre el 9100 a Prometheus:

  ```bash
  # Clave de root en el CT 111 (mismos pasos que en pbs-01, sin borrar las que haya)
  pct exec 111 -- install -d -m 700 /root/.ssh
  pct push 111 /root/.ssh/id_ed25519.pub /root/pve.pub
  pct exec 111 -- sh -c 'touch /root/.ssh/authorized_keys; grep -qxFf /root/pve.pub /root/.ssh/authorized_keys || cat /root/pve.pub >> /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys; rm /root/pve.pub'
  ansible bastion-ansible -m ping -e ansible_user=root
  ansible-playbook playbooks/site.yml --tags seguridad --limit automatizacion -e ansible_user=root
  ```

  Si el bastión está apagado o no lo quieres monitorizar aún, añade `--limit '!bastion-ansible'` a los comandos del paso 4 y quítalo del grupo `[node_exporter:children]` (si no, Prometheus lo verá caído y saltará `NodoCaido`).

**3) Requisito: la base de datos debe estar levantada**

```bash
pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml ps   # db (healthy)
# si no: ansible-playbook playbooks/servicios.yml --ask-vault-pass
```

**4) Simulación y ejecución**

```bash
# Simulación (la primera vez, los servicios que aún no existen dan error ignorado)
ansible-playbook playbooks/monitorizacion.yml --ask-vault-pass --check --diff

# Ejecución real
ansible-playbook playbooks/monitorizacion.yml --ask-vault-pass

# Idempotencia: la segunda pasada debe dar changed=0 en todos
ansible-playbook playbooks/monitorizacion.yml --ask-vault-pass
```

Por partes, con etiquetas: `--tags node_exporter,firewall_exporters`, `--tags monitorizacion` o `--tags postgres_exporter`. Los plays van en ese orden: Prometheus se configura antes que postgres_exporter, así un fallo en la base de datos no le impide recibir los targets nuevos.

### Verificación

```bash
# Targets: los 7 deben salir "up" (prometheus + 5 nodos + postgres)
curl -s http://192.168.56.12:9090/api/v1/targets | python3 -c '
import json, sys
for t in json.load(sys.stdin)["data"]["activeTargets"]:
    print(t["labels"]["job"].ljust(15), t["labels"].get("host", "-").ljust(16), t["scrapeUrl"].ljust(40), t["health"])'

# PostgreSQL visto por el exporter: pg_up 1
ssh debian@192.168.56.12 'curl -s http://192.168.56.30:9187/metrics | grep "^pg_up"'

# Firewall: desde Proxmox (.10) a pbs-01 debe dar timeout; desde prometheus-srv, métricas
curl -m 3 -s http://192.168.56.40:9100/metrics >/dev/null || echo "bloqueado (correcto)"
ssh debian@192.168.56.12 'curl -s http://192.168.56.40:9100/metrics | grep -m1 node_uname_info'
ssh root@192.168.56.40 'nft list table inet aprop_exporters'         # reglas y contador del drop
pct exec 101 -- nft list table inet aprop_exporters

# Usuario de monitorización: sin superusuario y miembro de pg_monitor
pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml exec -T db \
  psql -U aprop -d aprop -c '\du aprop_monitor'

# Alertas cargadas
curl -s http://192.168.56.12:9090/api/v1/rules | grep -o '"name":"[A-Za-z]*Caido"'

# Grafana: carpeta A-ProP con "Node Exporter Full" y "PostgreSQL Database"
curl -s -u admin:<contraseña> 'http://192.168.56.12:3000/api/search?query=PostgreSQL' | grep -o '"title":"[^"]*"'
```

En Grafana (`http://192.168.56.12:3000` → *Dashboards* → *A-ProP* → *PostgreSQL Database*) elige `namespace = aprop`, `release = docker-01`. En *Node Exporter Full* elige `job = aprop-nodes` y el host en `instance`.

### Problemas habituales

| Síntoma | Causa y solución |
|---------|------------------|
| `Failed to create PostgresCollector … malformed dsn ""` en `journalctl -u prometheus-postgres-exporter` | El exporter arrancó sin cadena de conexión (la unidad del paquete con `/etc/default`). Lo corrige la unidad propia del rol: vuelve a ejecutar `--tags postgres_exporter` |
| `Define vault_db_monitor_password` | Falta la variable en `variables/vault.yml` (paso 1) |
| `pg_up 0` o alerta `PostgreSQLCaido` | El contenedor `db` está parado o la contraseña no coincide. Para volver a fijarla desde el Vault: `ansible-playbook playbooks/monitorizacion.yml --ask-vault-pass --tags postgres_exporter -e postgres_exporter_actualizar_password=true` |
| Target `down` con `context deadline exceeded` | El puerto está filtrado: revisa `nft list ruleset` en ese host. En los CT con el rol `seguridad` el 9100 se abre en `group_vars/all.yml` (`seguridad_nft_reglas_comunes`) |
| Dashboard 9628 vacío | Elige `namespace = aprop` y `release = docker-01` arriba; el panel de versión (`pg_static`) puede quedar vacío según la versión del exporter |
| `401 Unauthorized` de `enterprise.proxmox.com` al instalar en `pve-edge-01` o `pbs-01` | El repositorio *enterprise* está activo sin suscripción: desactívalo (`Enabled: no` en `/etc/apt/sources.list.d/pve-enterprise.sources`) y usa `pve-no-subscription` |
| `Unable to start service aprop-exporters-nft` en `--check` | Normal la primera vez: la unidad aún no existe. En la ejecución real se crea |
