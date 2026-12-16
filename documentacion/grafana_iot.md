# Datos IoT en Grafana

Un **simulador de sensores** publica lecturas en el broker MQTT de `docker-01`, la **ingesta** las guarda en la hypertable `lecturas` de TimescaleDB y **Grafana** (`prometheus-srv`) las muestra en el dashboard **A-ProP IoT** con un usuario de PostgreSQL de **solo lectura**.

```text
simulador (/opt/aprop/simulador) ──MQTT 1883, usuario sensor──▶ Mosquitto ──▶ ingesta ──INSERT──▶ TimescaleDB (lecturas)
                                                                                                    ▲
                     Grafana 192.168.56.12 ──5432, usuario grafana_lector (solo SELECT)─────────────┘
                     (el 5432 de docker-01 solo acepta conexiones de 192.168.56.12)
```

---

## 1. Qué se despliega

| Pieza | Dónde | Rol / playbook | Detalle |
|-------|-------|----------------|---------|
| Simulador de sensores | docker-01, `/opt/aprop/simulador` | `simulador` / `servicios.yml` | Contenedor Python (`aprop/simulador:<huella>`). Cada 5 s publica, por cada sensor `101`, `102` y `103`, `temperatura` (°C), `humedad` (%) y `consumo` (kW) en `aprop/<sensor>/<magnitud>` con QoS 1. Total: 108 mensajes/min |
| Interruptor del simulador | `inventario/group_vars/docker.yml` | — | `simulador_activo: true` lo arranca; `false` para y borra el contenedor (los datos quedan) |
| Usuario `grafana_lector` | TimescaleDB de docker-01 | `grafana_lector` / `monitorizacion.yml` | Solo `SELECT` en `lecturas`, `default_transaction_read_only = on`, `statement_timeout = 30s`, máx. 20 conexiones |
| Filtro del 5432 | docker-01, tabla nftables `aprop_exporters` | `firewall_exporters` / `monitorizacion.yml` | Cadena `prerouting_docker`: el 5432 solo desde `192.168.56.12`. El propio docker-01 (`postgres_exporter` por `127.0.0.1`) y sus contenedores (ingesta, Adminer) siguen entrando |
| Data source `TimescaleDB` | prometheus-srv, `/etc/grafana/provisioning/datasources/aprop-timescaledb.yml` (`0640 root:grafana`) | `monitorizacion` | UID `aprop-timescaledb`, `192.168.56.30:5432`, BD `aprop`, TimescaleDB activado |
| Dashboard `A-ProP IoT` | prometheus-srv, `/var/lib/grafana/dashboards/aprop-iot.json`, carpeta **A-ProP** | `monitorizacion` | UID `aprop-iot`, refresco 10 s |

### Valores del simulador

Cada sensor tiene su propio perfil (fijo entre reinicios) para que las curvas se distingan:

| Magnitud | Unidad | Comportamiento |
|----------|--------|----------------|
| `temperatura` | °C | 19-24 °C de base, ciclo diario de ±1,5-3,5 °C (mínimo hacia las 4 h, máximo hacia las 16 h) y deriva lenta |
| `humedad` | % | 45-60 % de base; baja cuando sube la temperatura; limitada a 20-95 % |
| `consumo` | kW | Carga base 0,8-2 kW, +2-6 kW en jornada laboral (lunes a viernes de 8 a 20 h) y picos ocasionales de +2-4 kW |

El payload lleva la hora de la medida: `{"valor": 22.41, "ts": "2026-12-16T17:00:05.123+00:00"}`.

### Paneles del dashboard (todos con `time_bucket` sobre `lecturas`)

| Panel | Tipo | Consulta |
|-------|------|----------|
| Temperatura / Humedad / Consumo actual | Stat | Última lectura de cada sensor (`DISTINCT ON (sensor_id)`, últimos 15 min) |
| Mensajes último minuto | Stat | `count(*)` del último minuto (con el simulador: ~108) |
| Sensores activos | Stat | Sensores con lecturas en los últimos 5 min |
| Temperatura / Humedad / Consumo energético por sensor | Series temporales | `avg(valor)` por `time_bucket('$__interval', ts)` y sensor |
| Mensajes por minuto | Barras apiladas por magnitud | `count(*)` por `time_bucket('1 minute', ts)` |
| Últimas lecturas | Tabla | 100 filas más recientes del intervalo elegido |

Arriba hay un selector **Sensor** (todos por defecto) con los sensores que han enviado datos en el último día.

---

## 2. Despliegue paso a paso (shell de Proxmox)

Todo se ejecuta como `root` en el host Proxmox (`ssh root@192.168.56.10`).

### 2.1 Actualizar el repositorio

```bash
cd /root/A-ProP
git checkout main && git pull
ls roles/simulador roles/grafana_lector       # deben existir los dos roles
```

### 2.2 Añadir la contraseña de `grafana_lector` al Vault

Genera la contraseña y **cópiala** (selecciónala con el ratón):

```bash
openssl rand -base64 18
```

Abre el Vault (pide la contraseña del Vault y abre `vi`):

```bash
ansible-vault edit variables/vault.yml
```

Dentro de `vi`, pulsa exactamente:

1. `G` (mayúscula): va a la última línea.
2. `o` (minúscula): abre una línea nueva debajo y entra en modo inserción (abajo aparece `-- INSERT --`).
3. Pega esta línea cambiando el texto entre comillas por la contraseña generada (clic derecho o `Shift+Insert` en el terminal):

   ```yaml
   vault_db_grafana_password: "PEGA_AQUI_LA_CONTRASEÑA"
   ```

4. `Esc`: sale del modo inserción.
5. Escribe `:wq` y pulsa `Enter`: guarda y sale.

Comprueba que está (solo muestra el nombre, no la contraseña) y que el fichero sigue cifrado:

```bash
ansible-vault view variables/vault.yml | grep -c '^vault_db_grafana_password:'   # 1
ansible-vault view variables/vault.yml | grep -c '^vault_mqtt_sensor_password:'  # 1 (lo usa el simulador)
head -1 variables/vault.yml                                                      # $ANSIBLE_VAULT;1.1;AES256
```

### 2.3 Comprobaciones previas

```bash
ansible-playbook playbooks/servicios.yml --syntax-check
ansible-playbook playbooks/monitorizacion.yml --syntax-check
ansible docker-01,prometheus-srv -m ping                         # SUCCESS en los dos
pct exec 101 -- docker compose -f /opt/aprop/ingesta/compose.yaml ps   # ingesta ... (healthy)
```

### 2.4 Arrancar el simulador (docker-01)

```bash
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags simulador --ask-vault-pass
```

La primera vez construye la imagen en docker-01 (1-2 minutos). Termina con `failed=0`.

### 2.5 Usuario de lectura, firewall del 5432, data source y dashboard

```bash
ansible-playbook playbooks/monitorizacion.yml --tags firewall_exporters,grafana_lector,monitorizacion --ask-vault-pass
```

Debe terminar con `failed=0` en todos los hosts. Grafana se reinicia para cargar el data source.

### 2.6 Idempotencia

```bash
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags simulador --ask-vault-pass
ansible-playbook playbooks/monitorizacion.yml --tags firewall_exporters,grafana_lector,monitorizacion --ask-vault-pass
# PLAY RECAP: changed=0 failed=0 en todos los hosts
```

---

## 3. Verificación (comandos exactos)

En la shell de Proxmox. Primero un atajo para SQL como administrador:

```bash
sql() { pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml exec -T db psql -U aprop -d aprop -c "$1"; }
```

**1. El simulador está sano y publica**

```bash
pct exec 101 -- docker compose -f /opt/aprop/simulador/compose.yaml ps
# simulador-simulador-1   ...   Up ... (healthy)
pct exec 101 -- docker compose -f /opt/aprop/simulador/compose.yaml logs --tail 5
# ... INFO Simulando sensores [101, 102, 103] cada 5 s en 192.168.56.30:1883
# ... INFO Conectado al broker
# ... INFO Ronda 1: 9 mensajes publicados
```

**2. Las lecturas llegan a TimescaleDB** (unas 12 por sensor y magnitud en el último minuto)

```bash
sql "SELECT sensor_id, magnitud, count(*) AS ultimo_minuto, round(avg(valor)::numeric, 2) AS media, max(ts) AS ultima
     FROM lecturas WHERE ts > now() - INTERVAL '1 minute' GROUP BY 1, 2 ORDER BY 1, 2;"
#  sensor_id |  magnitud   | ultimo_minuto | media |            ultima
# -----------+-------------+---------------+-------+-------------------------------
#        101 | consumo     |            12 |  5.81 | 2026-12-16 17:22:01.123+00
#        101 | humedad     |            12 | 57.10 | ...
#        101 | temperatura |            12 | 23.20 | ...
#        ... (9 filas)
```

**3. `time_bucket` funciona** (la misma agregación que usan los paneles)

```bash
sql "SELECT time_bucket('1 minute', ts) AS minuto, count(*) AS mensajes
     FROM lecturas WHERE ts > now() - INTERVAL '5 minutes' GROUP BY 1 ORDER BY 1;"
# minutos completos con 108 mensajes
```

**4. `grafana_lector` es de solo lectura**

```bash
sql "SELECT rolname, rolconfig FROM pg_roles WHERE rolname = 'grafana_lector';"
# grafana_lector | {default_transaction_read_only=on,statement_timeout=30s}
sql "SELECT has_table_privilege('grafana_lector','lecturas','SELECT') AS leer,
            has_table_privilege('grafana_lector','lecturas','INSERT') AS insertar,
            has_table_privilege('grafana_lector','lecturas','DELETE') AS borrar;"
#  leer | insertar | borrar
#  t    | f        | f
```

Prueba real con su contraseña (no se ve al escribirla):

```bash
read -rsp 'Contraseña grafana_lector: ' GL; echo
printf '%s\n' "$GL" | pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml exec -T db sh -c \
  'read -r PGPASSWORD; export PGPASSWORD; psql -h "$(hostname)" -U grafana_lector -d aprop -c "SELECT count(*) FROM lecturas" -c "DELETE FROM lecturas"'
#  count
# -------
#  12345
# ERROR:  cannot execute DELETE in a read-only transaction
```

**5. El 5432 solo se abre a prometheus-srv**

```bash
pct exec 101 -- nft list chain inet aprop_exporters prerouting_docker
# ... iif "lo" accept comment "Trafico local (postgres_exporter)"
# ... ip saddr { 192.168.56.12 } tcp dport { 5432 } accept ...
# ... tcp dport { 5432 } counter packets 0 bytes 0 drop ...

# Desde el propio docker-01 (lo usa postgres_exporter): abierto
pct exec 101 -- timeout 3 bash -c '</dev/tcp/127.0.0.1/5432' && echo ABIERTO || echo CERRADO
# ABIERTO
pct exec 101 -- curl -s 127.0.0.1:9187/metrics | grep '^pg_up'
# pg_up 1

# Desde Proxmox (192.168.56.10): bloqueado
timeout 3 bash -c '</dev/tcp/192.168.56.30/5432' && echo ABIERTO || echo CERRADO
# CERRADO

# Desde prometheus-srv: abierto (CT 112; compruébalo con: pct list)
pct exec 112 -- timeout 3 bash -c '</dev/tcp/192.168.56.30/5432' && echo ABIERTO || echo CERRADO
# ABIERTO

pct exec 101 -- nft list chain inet aprop_exporters prerouting_docker | grep drop
# ... counter packets 1 bytes 60 drop ...   <- el intento desde Proxmox
```

**6. Grafana conecta con TimescaleDB**

```bash
read -rsp 'Contraseña admin de Grafana: ' GA; echo
curl -s -u "admin:$GA" http://192.168.56.12:3000/api/datasources/uid/aprop-timescaledb/health; echo
# {"message":"Database Connection OK","status":"OK"}
curl -s -u "admin:$GA" 'http://192.168.56.12:3000/api/search?query=IoT' | grep -o '"title":"[^"]*"' 
# "title":"A-ProP IoT"
# "title":"A-ProP"        <- carpeta
```

**7. Dashboard en el navegador**

Abre <http://192.168.56.12:3000/d/aprop-iot> (o *Dashboards → A-ProP → A-ProP IoT*). Debe verse: tres paneles de valores actuales por sensor, *Mensajes último minuto* ≈ 108, *Sensores activos* = 3, las tres series por sensor, las barras de mensajes por minuto apiladas por magnitud y la tabla de últimas lecturas, refrescando cada 10 s.

**8. Parar y volver a arrancar el simulador**

```bash
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags simulador -e simulador_activo=false --ask-vault-pass
pct exec 101 -- docker ps --format '{{.Names}}' | grep -c simulador     # 0
# En Grafana, "Mensajes último minuto" baja a 0 (rojo) en 1 minuto
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags simulador --ask-vault-pass
```

Para dejarlo parado de forma permanente, pon `simulador_activo: false` en `inventario/group_vars/docker.yml`.

**9. Borrar los datos simulados** (opcional, cuando ya tengas las capturas)

```bash
sql "DELETE FROM lecturas WHERE sensor_id IN (101, 102, 103);"
```

---

## 4. Problemas habituales

| Síntoma | Causa y solución |
|---------|------------------|
| `Define vault_db_grafana_password …` | Falta la línea del apartado 2.2 en el Vault o tiene menos de 12 caracteres |
| `Levantar el simulador` termina por *timeout* | `pct exec 101 -- docker compose -f /opt/aprop/simulador/compose.yaml logs --tail 20`. Con `El broker rechaza la conexión: Not authorized`, la contraseña del usuario `sensor` del broker no es la del Vault: relanza `--tags mqtt,simulador` |
| Falla la construcción de la imagen (`pip install`) | docker-01 no sale a Internet: comprueba el NAT (`pct exec 101 -- curl -sI https://pypi.org \| head -1`) |
| Data source: `password authentication failed for user "grafana_lector"` | Relanza `--tags grafana_lector`: la comprobación entra con la contraseña del Vault y, si no puede, la vuelve a poner |
| Data source: `dial tcp 192.168.56.30:5432: i/o timeout` | El filtro del 5432 no deja pasar a Grafana: revisa `firewall_exporters_docker_origenes` en `inventario/group_vars/docker.yml` y `pct exec 101 -- nft list table inet aprop_exporters` |
| `docker-01:9187` caído en Prometheus (`pg_up` no responde) tras aplicar el filtro | Versión antigua de la tabla sin `iif "lo" accept`: relanza `monitorizacion.yml --tags firewall_exporters` |
| Necesito entrar al 5432 desde otro equipo (DBeaver, bastión) | Añade su IP a `firewall_exporters_docker_origenes` en `inventario/group_vars/docker.yml` y relanza `monitorizacion.yml --tags firewall_exporters` |
| Paneles en *No data* | Simulador parado (punto 8) o intervalo de tiempo sin datos. Si el selector **Sensor** está vacío, no hay lecturas en el último día |
| El dashboard no aparece | `pct exec 112 -- ls -l /var/lib/grafana/dashboards/` debe mostrar `aprop-iot.json`; `pct exec 112 -- journalctl -u grafana-server -n 30` |
| Se acumulan imágenes `aprop/simulador` antiguas | `pct exec 101 -- docker image prune -f` |

Cambiar la contraseña de `grafana_lector`: edítala en el Vault y relanza `ansible-playbook playbooks/monitorizacion.yml --tags grafana_lector,monitorizacion --ask-vault-pass` (cambia el usuario en PostgreSQL y el data source).
