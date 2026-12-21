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

## 3. Tecnologías utilizadas (estado del laboratorio)
* **Virtualización:** Proxmox VE 9.3 (nodo `pve-edge-01`, PVE 9.3.1 sobre VirtualBox) con una VM KVM (OPNsense) y contenedores LXC.
* **Sistema operativo:** Debian 13 Trixie en el hipervisor (base oficial de PVE 9.x) y en `pbs-01` (PBS 4); Debian 12 Bookworm en el resto de contenedores.
* **Automatización e IaC:** Ansible (roles idempotentes) + Bash (`scripts/crear_lxc.sh`) + Ansible Vault (AES-256).
* **Ingesta y base de datos:** Mosquitto 2 (MQTT) + servicio de ingesta en Python + PostgreSQL 16 con TimescaleDB, todo en Docker Compose en `docker-01`.
* **Web:** Nginx como proxy inverso HTTPS (TLS 1.2/1.3, 80→443, cabeceras de seguridad) delante de Adminer.
* **Web pública:** la web de A ProP está en `web/`. La publica Ansible (rol `proxy_adminer`) en el mismo Nginx de `docker-01`: <https://192.168.56.30:8443/> o `https://aprop.lab` (pasos en `web/despliegue/LEEME.md` y en el apartado 10).
* **Seguridad perimetral:** OPNsense (VM 200) como puerta de enlace y NAT de la red de servicios; `nftables` con denegación por defecto en cada contenedor.
* **Monitorización:** Prometheus + node_exporter + postgres_exporter + Grafana (dashboards de nodos, PostgreSQL y datos IoT) con reglas de alerta.
* **Copias de seguridad:** Proxmox Backup Server 4 con deduplicación, verificación y GC programados.

Previsto para producción y **no desplegado** en el laboratorio: VLAN 802.1Q, VPN WireGuard, MQTTS (8883), Alertmanager y la *sync job* de PBS a un segundo PBS (ver apartado 12). La tercera copia fuera del laboratorio se hace con `scripts/copia_externa.sh` desde el PC.

---

## 4. Arquitectura desplegada

Todo corre en un único nodo Proxmox VE dentro de VirtualBox. Hay tres redes:

| Puente | Red | Función |
|--------|-----|---------|
| `vmbr0` | `10.112.206.0/26` | **WAN**: red del colegio, salida a Internet (gateway `10.112.206.1`) |
| `vmbr1` | `192.168.56.0/24` | **Gestión**: *host-only* de VirtualBox. PC, Ansible, Prometheus, web de Proxmox/PBS |
| `vmbr3` | `192.168.30.0/24` | **Servicios**: detrás de OPNsense (`.1` es la puerta de enlace) con NAT hacia la WAN |

Los contenedores tienen dos interfaces: `eth0` en gestión **sin gateway** y `eth1` en servicios, que sale a Internet por OPNsense. Si OPNsense no está arriba, los CT no tienen salida, por eso arranca el primero.

```mermaid
flowchart TB
    INET(["Internet<br/>red del colegio"])
    PC(["PC del administrador<br/>VirtualBox host-only"])

    WAN["vmbr0 · WAN 10.112.206.0/26<br/>gateway 10.112.206.1"]

    subgraph GEST["vmbr1 · Gestión 192.168.56.0/24"]
        PVE["pve-edge-01 · .10<br/>Proxmox VE :8006"]
        BAS["bastion-ansible · .11<br/>CT 111"]
        PRO["prometheus-srv · .12<br/>CT 112 · Prometheus + Grafana"]
        OPNG["opnsense · .20<br/>VM 200 · web de gestión"]
        DOC["docker-01 · .30<br/>CT 101 · TimescaleDB, MQTT,<br/>ingesta, Nginx + Adminer"]
        PBS["pbs-01 · .40<br/>CT 140 · PBS :8007"]
    end

    subgraph SERV["vmbr3 · Servicios 192.168.30.0/24"]
        GW["OPNsense · .1<br/>gateway + NAT"]
        B30["bastion-ansible · .11"]
        P30["prometheus-srv · .12"]
        D30["docker-01 · .30"]
        K30["pbs-01 · .40"]
    end

    INET --- WAN
    WAN --- PVE
    WAN ---|"NAT a WAN"| GW
    PC --- GEST
    OPNG -.-|"misma VM"| GW
    B30 & P30 & D30 & K30 -->|"default via .1"| GW
    BAS -.- B30
    PRO -.- P30
    DOC -.- D30
    PBS -.- K30
    PRO -->|"scrape 9100 / 9187"| PVE & BAS & DOC & PBS
    PRO -->|"5432 lector"| DOC
    PVE -->|"vzdump L-V 18:30"| PBS
```

### 4.1. Máquinas, servicios y puertos

| Host | ID | Tipo | IP gestión (`vmbr1`) | IP servicios (`vmbr3`) | Servicios | Puertos |
|------|----|------|----------------------|------------------------|-----------|---------|
| `pve-edge-01` | — | Hipervisor PVE 9.3.1 | `192.168.56.10` | — (WAN en `vmbr0`) | Proxmox VE, node_exporter | 8006, 22, 9100 |
| `opnsense` | VM 200 | KVM, OPNsense | `192.168.56.20` | `192.168.30.1` (gateway) | Firewall, NAT, DNS | 443 (web, solo gestión) |
| `bastion-ansible` | CT 111 | LXC Debian 12 | `192.168.56.11` | `192.168.30.11` | Ansible, node_exporter | 22, 9100 |
| `prometheus-srv` | CT 112 | LXC Debian 12 | `192.168.56.12` | `192.168.30.12` | Prometheus, Grafana, node_exporter | 9090, 3000, 22, 9100 |
| `docker-01` | CT 101 | LXC Debian 12 + Docker | `192.168.56.30` | `192.168.30.30` | TimescaleDB, Mosquitto, ingesta, simulador, Nginx + Adminer + web, node/postgres_exporter | 80→443, 8443 (web), 1883, 5432 (solo `.12`), 22, 9100, 9187 |
| `pbs-01` | CT 140 | LXC Debian 13 + PBS 4 | `192.168.56.40` | `192.168.30.40` | Proxmox Backup Server, node_exporter | 8007, 22, 9100 |

Los puertos de los exporters (9100, 9187) y el 5432 solo admiten conexiones desde `prometheus-srv` (tabla nftables `aprop_exporters`). Adminer responde `403` fuera de `192.168.56.0/24`. El detalle de red está en [documentacion/arquitectura.md](documentacion/arquitectura.md).

---

## 5. Estructura del repositorio

```text
A-ProP/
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
│   ├── proxy_adminer/      # Nginx (HTTPS autofirmado) en Compose: proxy de Adminer y web de A ProP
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
│   ├── servicios_web/      # Vacío (reservado; Nginx lo hace proxy_adminer)
│   └── firewall/           # Vacío (reservado; OPNsense se configura por su web)
├── variables/              # Variables globales y secretos cifrados con Ansible Vault
│   └── vault.yml.example   # Plantilla de secretos (vault.yml real fuera de Git)
├── web/                    # Web pública de A ProP (HTML, CSS, JS, imágenes)
│   └── despliegue/         # Sitio Nginx, script de despliegue y LEEME con los pasos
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
│   ├── pruebas.md          # Pruebas realizadas y resultados (para la memoria)
│   └── flujo_git.md        # Flujo de trabajo en Git y GitHub
└── README.md               # Documentación principal del repositorio
```

---

## 6. Gestión de secretos (Ansible Vault)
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

## 7. Despliegue rápido (orden de ejecución)

| Paso | Comando | Hosts | Qué hace |
|------|---------|-------|----------|
| 0 | `ansible-galaxy collection install -r requirements.yml` + Vault | — | Colecciones y secretos (una vez) |
| 1 | `scripts/crear_lxc.sh` (en Proxmox) | `pve-edge-01` | Crea los CT 101, 111, 112 y 140 con sus dos interfaces |
| 2 | `playbooks/proxmox.yml` | `pve-edge-01` | Arranque automático: OPNsense (VM 200) primero, `order=1,up=60` |
| 3 | `playbooks/site.yml --tags seguridad` (como `root`, solo la primera vez) | CT Debian 12 | Usuario `debian`, SSH por clave, nftables, actualizaciones automáticas |
| 4 | `playbooks/servicios.yml` | `docker-01` | Docker, TimescaleDB, Nginx + Adminer (HTTPS), MQTT, ingesta y simulador |
| 5 | `playbooks/monitorizacion.yml` | todos + `prometheus-srv` | Exporters, nftables de exporters, usuario lector, Prometheus y Grafana |
| 6 | `playbooks/backups.yml` | `pbs-01` + `pve-edge-01` | Datastore, usuario, GC y verify en PBS; storage y tarea de backup en PVE |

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

## 8. Ingesta IoT por MQTT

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

## 9. Datos IoT en Grafana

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

## 10. HTTPS en Nginx (Adminer)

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

### Web de A ProP

El mismo comando publica la web (`web/` del repositorio): la copia a `/var/www/aprop` de `docker-01`, escribe `/opt/aprop/proxy/aprop-web.conf` y publica el puerto `8443`. Se ve en <https://192.168.56.30:8443/> y, en el `443`, con los nombres `aprop.lab` y `www.aprop.lab` (cualquier otro nombre sigue yendo a Adminer). Si el CT tiene el Nginx del sistema, el rol lo para y lo desactiva. Detalles y comprobaciones en [web/despliegue/LEEME.md](web/despliegue/LEEME.md).

```bash
curl -sk https://192.168.56.30:8443/ | grep -o '<title>.*</title>'   # A ProP · Analyze Peak Performance
```

---

## 11. Pruebas realizadas

Resultados obtenidos en el laboratorio. Procedimiento y salidas en [documentacion/pruebas.md](documentacion/pruebas.md).

| Prueba | Resultado |
|--------|-----------|
| Restauración desde PBS en un CT nuevo (CT 199) | Restaurado y arrancado en **40 s** |
| Resiliencia MQTT con la base de datos caída | **3 lecturas** publicadas con la BD parada, guardadas al volver, sin pérdidas |
| Alerta `NodoCaido` al parar `node_exporter` de `pbs-01` | Alerta en **firing** y resuelta al volver a arrancarlo |
| Reinicio completo del host | Arranque ordenado (OPNsense `order=1`) y **7/7 targets `up`** en Prometheus |
| HTTPS en Nginx | `301` → `443`, HSTS y cabeceras de seguridad, **`403`** desde fuera de gestión |
| Deduplicación y verificación PBS | **~98 %** de los datos reutilizados; verificación **OK** |
| Tareas programadas | Backup L-V 18:30 con `repeat-missed`; GC L-V 19:00 y verify L-V 19:15 |
| Recuperación tras caída de VirtualBox (*Guru Meditation*) | Al rearrancar, la VM 200 y los CT 140, 101, 112 y 111 se levantaron en orden **sin intervención** |
| Copia externa 3-2-1 y restauración desde ella | CT 101 copiado al PC en **116 s** (1,8 GB) y restaurado desde esa copia en **79 s** |

---

## 12. Riesgos y mejoras pendientes

| Riesgo | Impacto | Mejora propuesta |
|--------|---------|------------------|
| **Contraseñas de laboratorio débiles** (algunas cuentas y servicios usan contraseñas sencillas para las pruebas) | Acceso no autorizado si se reutilizan fuera del laboratorio | Rotarlas todas antes de producción con `openssl rand -base64 24`, guardarlas solo en Ansible Vault y relanzar los playbooks |
| **Alertas sin canal de notificación**: no hay Alertmanager | Una alerta en *firing* solo se ve si alguien abre Prometheus o Grafana | Desplegar Alertmanager en `prometheus-srv` con aviso por correo o Telegram y añadirlo a `alerting:` de Prometheus |
| **Regla 3-2-1 en el laboratorio**: PBS guarda la copia 2 en el mismo disco virtual que los CT | Un fallo de la VM de Proxmox o de VirtualBox se lleva a la vez datos y copias PBS | **Mitigado:** `scripts/copia_externa.sh`, lanzado desde el PC Ubuntu sin sudo, vuelca por SSH (`vzdump --stdout \| zstd`) los CT 101, 111, 112 y la VM 200 al disco del PC (copia 3, fuera de la VM), con sha256 y rotación. Se restaura sin PBS con `scripts/restaurar_copia_externa.sh` (prueba 9). En producción: *sync job* de PBS a un segundo PBS o NAS fuera del centro |
| **Inestabilidad de VirtualBox con la virtualización anidada**: tras 3 h 40 min encendida, VirtualBox paró la VM de Proxmox con un *Guru Meditation* (`VERR_PGM_MAPPING_IPE`, error interno de VirtualBox) | Caída de todo el laboratorio de golpe | Mitigado con `onboot` y orden de arranque (al volver levantó 200, 140, 101, 112 y 111 sin intervención) y copias PBS diarias. En producción desaparece al ir Proxmox sobre hardware físico |
| **IP de la WAN asignada por el DHCP del colegio** (hoy `10.112.206.31`) | Si cambia, deja de valer la dirección documentada del host en `vmbr0` y la WAN de OPNsense | Comprobarla al arrancar (`ip -br addr show vmbr0`) y pedir una reserva DHCP o una IP fija. Gestión (`192.168.56.0/24`) y servicios (`192.168.30.0/24`) no dependen de ella |
| **Certificado autofirmado** en Nginx | El navegador avisa y no hay confianza real en el servidor | Usar una CA interna (p. ej. la de OPNsense) o Let's Encrypt con DNS-01 si hay dominio público |

---

## 13. Documentación
* [Arquitectura de sistemas y red](documentacion/arquitectura.md)
* [Automatización con Ansible y Bash](documentacion/ansible.md)
* [Flujo de trabajo en Git y GitHub](documentacion/flujo_git.md)
* [Ingesta IoT por MQTT](documentacion/ingesta_mqtt.md)
* [Datos IoT en Grafana](documentacion/grafana_iot.md)
* [Pruebas realizadas](documentacion/pruebas.md)
* [Evidencias por issue](documentacion/evidencias.md)
