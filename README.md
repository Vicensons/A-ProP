# A-ProP
# A ProP (Analyze Peak Performance) - Infraestructura como Código (IaC)

**Autor:** Vicente Ortiz Lluch  
**Ciclo Formativo:** 2º C.F.G.S. Administración de Sistemas Informáticos en Red (ASIR)  
**Centro:** IES Conselleria (València)  

---

## 1. Descripción del Proyecto
**A ProP** es una plataforma tecnológica de *Edge Computing* e *Internet de las Cosas (IoT)* enfocada en el análisis biomecánico, prevención de lesiones y optimización del rendimiento en el baloncesto. Mediante una red local de sensores no invasivos (plantillas inteligentes, parche biomecánico en codo/tríceps y toalla de análisis), el sistema recopila e ingesta telemetría en tiempo real a pie de pista con latencia ultrabaja (<10 ms) y custodia 100% local de los datos en la Comunitat Valenciana.

---

## 2. Objetivo de la Infraestructura
Desplegar, configurar y mantener de forma automatizada, idempotente y segura un clúster *Edge* de ultra-bajo consumo (15 W TDP) capaz de operar *in-situ* sin dependencia de conexión a Internet ni nubes públicas foráneas, garantizando el cumplimiento estricto del **RGPD (Art. 9)**, el **Esquema Nacional de Seguridad (ENS)** y los principios de sostenibilidad **Green IT** ($PUE \le 1.25$).

---

## 3. Tecnologías Utilizadas
* **Virtualización:** Proxmox VE 9.3 (nodo `pve-edge-01`, PVE 9.3.1 sobre VirtualBox; arquitectura híbrida KVM + contenedores ligeros LXC).
* **Sistema Operativo:** Debian 13 Trixie en el hipervisor (base oficial de PVE 9.x) y Debian 12 Bookworm en los contenedores LXC y máquinas virtuales.
* **Automatización e IaC:** Ansible + Bash Shell Scripts + Ansible Vault (cifrado AES-256).
* **Ingesta y Base de Datos:** Broker MQTT (EMQX / Mosquitto) + PostgreSQL 16 con extensión TimescaleDB.
* **Servidor Web y Visualización:** Nginx (Proxy Inverso + TLS 1.2/1.3, redirección HTTP→HTTPS) + Grafana.
* **Seguridad Perimetral y VPN:** Firewall OPNsense (KVM), segmentación VLAN 802.1Q y VPN WireGuard.
* **Monitorización y Respaldo:** Prometheus + Node Exporter + Proxmox Backup Server (PBS) bajo estrategia 3-2-1.

---

## 4. Estructura del Repositorio

```text
aprop-infraestructura/
├── playbooks/              # Orquestación principal de tareas de despliegue
│   ├── site.yml            # Playbook maestro que ejecuta todos los roles
│   ├── servicios.yml       # docker-01
│   ├── monitorizacion.yml  # exporters en todos los nodos + prometheus-srv
│   ├── backups.yml         # pbs-01 y pve-edge-01
│   └── proxmox.yml         # pve-edge-01: arranque automático de VM 200 (OPNsense)
├── ansible.cfg             # Configuración de Ansible (inventario, roles, SSH)
├── requirements.yml        # Colecciones de Ansible necesarias
├── roles/                  # Módulos reutilizables organizados por función
│   ├── seguridad/          # Bastionado SSH, usuarios, políticas ENS/RGPD
│   ├── docker/             # Docker CE + compose desde el repositorio oficial
│   ├── timescaledb/        # PostgreSQL 16 + TimescaleDB en Compose (hypertable de prueba)
│   ├── proxy_adminer/      # Nginx (HTTPS autofirmado) como proxy inverso de Adminer en Compose
│   ├── mqtt/               # Broker Mosquitto 2 en Compose: usuarios del Vault, ACL y healthcheck
│   ├── ingesta/            # Ingesta MQTT -> TimescaleDB (servicio Python en Compose)
│   ├── simulador/          # Simulador de sensores IoT (temperatura, humedad, consumo) por MQTT
│   ├── grafana_lector/     # Usuario de PostgreSQL de solo lectura para Grafana
│   ├── node_exporter/      # prometheus-node-exporter
│   ├── postgres_exporter/  # postgres_exporter con usuario de solo lectura (pg_monitor)
│   ├── firewall_exporters/ # Tabla nftables: exporters y 5432 de Docker solo desde prometheus-srv
│   ├── monitorizacion/     # Prometheus + Grafana (data sources Prometheus y TimescaleDB, dashboards)
│   ├── pbs/                # Proxmox Backup Server: datastore, usuario y ACL
│   ├── pve_backup/         # Storage PBS y tarea vzdump en Proxmox VE
│   ├── pve_arranque/       # onboot y orden de arranque de VMs/CTs (OPNsense primero)
│   ├── servicios_web/      # Configuración de Nginx, TLS y paneles Grafana
│   └── firewall/           # Reglas de filtrado, segmentación VLAN y WireGuard
├── variables/              # Variables globales y secretos cifrados con Ansible Vault
│   └── vault.yml.example   # Plantilla de secretos (vault.yml real fuera de Git)
├── plantillas/             # Archivos de configuración dinámicos en formato Jinja2 (.j2)
├── inventario/             # Definición de nodos, grupos e IPs por VLAN (inventory.ini)
│   └── group_vars/         # Variables por grupo (usuario admin, puertos del firewall)
├── scripts/
│   └── crear_lxc.sh        # Creación de los LXC en Proxmox con pct create
├── documentacion/          # Memorias técnicas, diagramas de red y guías de despliegue
│   ├── arquitectura.md     # Arquitectura de sistemas y red desplegada
│   ├── ansible.md          # Uso de Ansible y del script de LXC paso a paso
│   ├── evidencias.md       # Qué se ha hecho en cada issue y cómo demostrarlo
│   ├── ingesta_mqtt.md     # Formato MQTT, despliegue y pruebas de la ingesta IoT
│   ├── grafana_iot.md      # Simulador, data source TimescaleDB y dashboard A-ProP IoT
│   └── flujo_git.md        # Flujo de trabajo en Git y GitHub
└── README.md               # Documentación principal del repositorio
```

---

## 5. Gestión de secretos (Ansible Vault)
El fichero real `variables/vault.yml` **no se versiona** (está en `.gitignore`). En el repositorio solo existe la plantilla `variables/vault.yml.example`.

```bash
# 1. Crear el fichero de secretos a partir de la plantilla
cp variables/vault.yml.example variables/vault.yml

# 2. Editar los valores reales
nano variables/vault.yml

# 3. Cifrarlo con AES-256 (pide una contraseña de Vault)
ansible-vault encrypt variables/vault.yml

# 4. Comprobar que está cifrado (debe empezar por $ANSIBLE_VAULT;1.1;AES256)
head -1 variables/vault.yml

# Editar o ver más adelante
ansible-vault edit variables/vault.yml
ansible-vault view variables/vault.yml

# 5. Ejecutar el playbook pidiendo la contraseña de Vault
ansible-playbook -i inventario/inventory.ini playbooks/site.yml --ask-vault-pass
```

---

## 6. Despliegue rápido (orden de ejecución)

Desde la raíz del repositorio, en el PC o el bastión (red `192.168.56.0/24`):

```bash
# 0) Una vez: colecciones y secretos
ansible-galaxy collection install -r requirements.yml
cp variables/vault.yml.example variables/vault.yml && nano variables/vault.yml
ansible-vault encrypt variables/vault.yml

# 1) Contenedores en Proxmox: scp scripts/crear_lxc.sh y tu clave .pub a root@192.168.56.10 y allí
./crear_lxc.sh -k /root/id_ed25519.pub docker-01 prometheus-srv pbs-01

# 1b) Proxmox: OPNsense (VM 200) arranca la primera al encender (onboot, order=1, up=60)
ansible-playbook playbooks/proxmox.yml

# 2) Bastionado. Primera vez como root: crea el usuario debian y cierra root
ansible-playbook playbooks/site.yml --tags seguridad --limit docker,monitorizacion -e ansible_user=root --ask-vault-pass

# 3) Servicios (ya como debian)
ansible-playbook playbooks/servicios.yml --ask-vault-pass        # docker-01: Docker, TimescaleDB, Nginx+Adminer, MQTT, ingesta y simulador
ansible-playbook playbooks/monitorizacion.yml --ask-vault-pass  # exporters en todos los nodos + Prometheus + Grafana (con datos IoT)
ansible-playbook playbooks/backups.yml --ask-vault-pass          # pbs-01 + storage y job en Proxmox VE
```

**Después del rol `seguridad`, `root` ya no entra por SSH** en los CT bastionados. Cualquier arreglo a mano se hace desde Proxmox con `pct exec` / `pct enter`:

```bash
pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml ps
pct enter 112
```

Si lanzas Ansible desde el propio nodo Proxmox (como `root`), su clave `/root/.ssh/id_ed25519.pub` debe estar en `~debian/.ssh/authorized_keys` de cada CT. Si el CT se bastionó con otra clave, ponla con `pct push`:

```bash
for ct in 101 112; do
  pct exec "$ct" -- install -d -m 700 -o debian -g debian /home/debian/.ssh
  pct push "$ct" /root/.ssh/id_ed25519.pub /home/debian/.ssh/authorized_keys --user debian --group debian --perms 600
done
ssh debian@192.168.56.30 true && echo OK
```

Para que la siguiente pasada del rol no la quite, la misma clave debe estar en `seguridad_admin_claves_ssh` (por defecto, `~/.ssh/id_ed25519.pub` del equipo que lanza Ansible).

Todo de una vez (cuando ya existen los CT y el usuario `debian`):
`ansible-playbook playbooks/site.yml --limit proxmox,docker,monitorizacion,backups --ask-vault-pass`

Guía completa y verificación: [documentacion/ansible.md](documentacion/ansible.md). Monitorización de toda la infraestructura (exporters, puertos y paso a paso desde Proxmox): [documentacion/ansible.md, apartado 9](documentacion/ansible.md#9-monitorización-de-toda-la-infraestructura).

---

## 7. Ingesta IoT por MQTT

Los sensores publican en Mosquitto (`192.168.56.30:1883`) y el servicio de ingesta guarda cada lectura en la hypertable `lecturas` de TimescaleDB. Detalle completo, pruebas y problemas habituales en [documentacion/ingesta_mqtt.md](documentacion/ingesta_mqtt.md).

**Formato:** topic `aprop/<sensor_id>/<magnitud>` (p. ej. `aprop/7/temperatura`), payload `23.5` o `{"valor": 23.5, "ts": "2026-12-16T17:00:00+01:00"}` (`ts` opcional: ISO 8601 o *epoch* en s/ms), QoS 1.

**Usuarios:** `sensor` solo publica en `aprop/#`; `ingesta` solo lee `aprop/#`; anónimos no entran. En PostgreSQL, el usuario `ingesta` solo puede hacer `INSERT` en `lecturas`.

Orden de ejecución, en la shell de Proxmox (`root`, `/root/A-ProP`):

```bash
# 1) Código actualizado
cd /root/A-ProP && git checkout main && git pull

# 2) Tres secretos nuevos en el Vault (ver variables/vault.yml.example)
openssl rand -base64 18                     # genera una contraseña; repite para cada una
ansible-vault edit variables/vault.yml
#   vault_mqtt_sensor_password: "..."       # mín. 8
#   vault_mqtt_ingesta_password: "..."      # mín. 8
#   vault_db_ingesta_password: "..."        # mín. 12

# 3) Desplegar broker + ingesta (adopta el Mosquitto hecho a mano en /opt/aprop/mqtt)
ansible-playbook playbooks/servicios.yml --tags mqtt,ingesta --ask-vault-pass

# 4) Idempotencia: la segunda vez, changed=0
ansible-playbook playbooks/servicios.yml --tags mqtt,ingesta --ask-vault-pass

# 5) Prueba de extremo a extremo
read -rsp 'Contraseña MQTT sensor: ' SENSOR; echo
pct exec 101 -- docker compose -f /opt/aprop/mqtt/compose.yaml exec -T mosquitto \
  mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/7/temperatura -m 23.5
pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml exec -T db \
  psql -U aprop -d aprop -c "SELECT ts, sensor_id, magnitud, valor FROM lecturas ORDER BY ts DESC LIMIT 5;"
#  ... |         7 | temperatura | 23.5
```

---

## 8. Datos IoT en Grafana

Un simulador de sensores (docker-01) publica temperatura, humedad y consumo de los sensores `101`, `102` y `103` cada 5 s; Grafana (`http://192.168.56.12:3000/d/aprop-iot`) los lee de TimescaleDB con el usuario de solo lectura `grafana_lector`. El 5432 de docker-01 solo se abre a `192.168.56.12`. Paso a paso, verificación y problemas habituales en [documentacion/grafana_iot.md](documentacion/grafana_iot.md).

```bash
cd /root/A-ProP && git checkout main && git pull
openssl rand -base64 18                     # copia la contraseña
ansible-vault edit variables/vault.yml      # vi: G, o, pega la línea, Esc, :wq
#   vault_db_grafana_password: "..."        # mín. 12
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags simulador --ask-vault-pass
ansible-playbook playbooks/monitorizacion.yml --tags firewall_exporters,grafana_lector,monitorizacion --ask-vault-pass
```

Parar el simulador: `-e simulador_activo=false` en el primer playbook (o `simulador_activo: false` en `inventario/group_vars/docker.yml`).

---

## 9. HTTPS en Nginx (Adminer)

El Nginx de `docker-01` (rol `proxy_adminer`) sirve Adminer solo por HTTPS:

- **Certificado autofirmado** que genera Ansible con `openssl` la primera vez (ECDSA P-256, 825 días). Está en `/opt/aprop/proxy/ssl/` y cubre `docker-01`, `docker-01.aprop.local` y `192.168.56.30`.
- **`http://` redirige a `https://`** (301). Solo admite TLS 1.2 y 1.3.
- **Cabeceras de seguridad:** HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` y `Permissions-Policy`. Además, `server_tokens off`.
- **Adminer solo desde la red de gestión `192.168.56.0/24`.** Cualquier otro origen recibe `403`. La lista está en `proxy_adminer_redes_permitidas`.

Desplegar desde la shell de Proxmox (`root`):

```bash
cd /root/A-ProP && git checkout main && git pull
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags proxy --ask-vault-pass
```

Verificar (todo desde Proxmox, que está en gestión):

```bash
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' http://192.168.56.30/      # 301 https://192.168.56.30/
curl -sk -o /dev/null -w '%{http_code}\n' https://192.168.56.30/                     # 200
curl -skI https://192.168.56.30/ | grep -iE '^(strict-transport|x-frame|x-content|referrer|permissions)'
pct exec 101 -- openssl x509 -in /opt/aprop/proxy/ssl/aprop.crt -noout -subject -ext subjectAltName -enddate
echo | openssl s_client -connect 192.168.56.30:443 -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' 2>&1 | grep -c 'alert protocol version'   # 1 (TLS 1.1 rechazado)
# Desde fuera de gestión (eth1 de prometheus-srv, red 192.168.30.0/24): 403
pct exec 112 -- sh -c 'command -v curl >/dev/null || apt-get install -y -qq curl'
pct exec 112 -- curl -sk -o /dev/null -w '%{http_code}\n' --interface 192.168.30.12 https://192.168.30.30/   # 403
```

En el navegador: <https://192.168.56.30/>. La primera vez avisa de que el certificado es autofirmado: acepta la excepción. Para regenerar el certificado, borra `/opt/aprop/proxy/ssl/aprop.*` (`pct exec 101 -- rm /opt/aprop/proxy/ssl/aprop.crt /opt/aprop/proxy/ssl/aprop.key`) y relanza el comando de despliegue.

---

## 10. Documentación
* [Arquitectura de sistemas y red](documentacion/arquitectura.md)
* [Automatización con Ansible y Bash](documentacion/ansible.md)
* [Flujo de trabajo en Git y GitHub](documentacion/flujo_git.md)
* [Ingesta IoT por MQTT](documentacion/ingesta_mqtt.md)
* [Datos IoT en Grafana](documentacion/grafana_iot.md)
* [Evidencias por issue](documentacion/evidencias.md)
