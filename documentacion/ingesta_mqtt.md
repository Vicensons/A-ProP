# Ingesta IoT por MQTT (issue #13)

Los sensores publican por MQTT en el broker **Mosquitto** y un servicio de **ingesta** guarda cada lectura en la hypertable `lecturas` de **TimescaleDB**. Todo corre en `docker-01` (CT 101, `192.168.56.30`) y lo despliega `playbooks/servicios.yml` con los roles `mqtt` e `ingesta`.

```text
sensor ──MQTT 1883 (usuario sensor, QoS 1)──▶ Mosquitto (/opt/aprop/mqtt)
                                                  │ aprop/+/+  (usuario ingesta, solo lectura)
                                                  ▼
                                      ingesta (/opt/aprop/ingesta)
                                                  │ INSERT (usuario PostgreSQL ingesta, solo INSERT)
                                                  ▼
                                      TimescaleDB (/opt/aprop/db) ─ lecturas(ts, sensor_id, magnitud, valor)
```

---

## 1. Formato de los mensajes

| Parte | Formato | Ejemplo |
|-------|---------|---------|
| Topic | `aprop/<sensor_id>/<magnitud>` | `aprop/7/temperatura` |
| `sensor_id` | Entero, 1 a 9 cifras | `7` |
| `magnitud` | Minúsculas, cifras y `_`, hasta 32 caracteres | `frecuencia_cardiaca`, `aceleracion_x` |
| Payload simple | Un número | `23.5` |
| Payload JSON | `{"valor": <número>, "ts": <marca de tiempo>}`; `ts` es opcional | `{"valor": 142, "ts": "2026-12-16T17:00:00+01:00"}` |
| `ts` | ISO 8601 (sin zona = UTC) o *epoch* en segundos o milisegundos | `1797440400123` |
| QoS | 1 (al menos una vez) | `-q 1` |

- Sin `ts`, la lectura se guarda con la **hora de llegada** al servicio de ingesta.
- Cada mensaje es **una fila**: `aprop/7/temperatura` con `23.5` → `(ts, 7, 'temperatura', 23.5)`.
- Lo que no cumple el formato (topic distinto, texto, `NaN`, JSON sin `valor`) se **descarta** y queda en el log de la ingesta con el motivo.

## 2. Usuarios y permisos

| Usuario | Dónde | Puede | Contraseña (`variables/vault.yml`) |
|---------|-------|-------|------------------------------------|
| `sensor` | Mosquitto | Publicar en `aprop/#` (no puede suscribirse) | `vault_mqtt_sensor_password` |
| `ingesta` | Mosquitto | Leer `aprop/#` y `$SYS/broker/uptime` (healthcheck). No puede publicar | `vault_mqtt_ingesta_password` |
| `ingesta` | PostgreSQL | Solo `INSERT` en `lecturas` (ni `SELECT` ni `DELETE`) | `vault_db_ingesta_password` |
| anónimo | Mosquitto | Nada (`allow_anonymous false`) | — |

Con MQTT 3.1.1 el broker descarta en silencio una publicación que la ACL no permite; con MQTT 5 (`-V mqttv5`) responde con el código `135` (*not authorized*).

## 3. Qué deja el despliegue en docker-01

| Ruta | Contenido |
|------|-----------|
| `/opt/aprop/mqtt/compose.yaml` | Servicio `mosquitto` (`eclipse-mosquitto:2`), puerto `1883`, `restart: unless-stopped`, healthcheck con usuario y contraseña |
| `/opt/aprop/mqtt/config/` | `mosquitto.conf`, `acl` y `passwd` (hashes, nunca texto plano) |
| `/opt/aprop/mqtt/data/`, `log/` | Persistencia (`mosquitto.db`) y `mosquitto.log` (rotado semanalmente por `/etc/logrotate.d/aprop-mosquitto`) |
| `/opt/aprop/mqtt/.env`, `.passwd.sha256` | Credencial del healthcheck y huella de las contraseñas aplicadas (solo `root`, `0600`) |
| `/opt/aprop/ingesta/compose.yaml` | Servicio `ingesta` (imagen `aprop/ingesta:<huella>` construida en el host), `restart: unless-stopped`, healthcheck |
| `/opt/aprop/ingesta/app/` | `ingesta.py`, `Dockerfile`, `requirements.txt` (Python 3.12, paho-mqtt 2.1, psycopg 3.2) |
| `/opt/aprop/ingesta/.env` | Credenciales MQTT y PostgreSQL de la ingesta (solo `root`, `0600`) |
| Base de datos `aprop` | Columna `lecturas.magnitud` (las filas antiguas quedan como `valor`), índice `(sensor_id, magnitud, ts DESC)` y usuario `ingesta` |

**Adopción de la instalación a mano.** El rol usa el mismo directorio `/opt/aprop/mqtt` (mismo proyecto Compose `mqtt`) y conserva `data/` y `log/`. Sustituye `mosquitto.conf` y `passwd` por los gestionados, añade la `acl`, y recrea el contenedor. El usuario `sensor` pasa a tener la contraseña del Vault.

**Garantía de entrega.** La ingesta se suscribe con QoS 1 y sesión persistente, y confirma cada mensaje al broker *después* del `INSERT`. Si se para la ingesta o se cae PostgreSQL, el broker guarda los mensajes y los entrega al volver (probado: no se pierde ninguno). Puede haber algún duplicado tras un corte (entrega "al menos una vez").

**Idempotencia.** `mosquitto_passwd` genera hashes con sal distintos cada vez, así que el fichero solo se regenera cuando cambian usuarios o contraseñas del Vault (se compara la huella SHA-256 guardada en `.passwd.sha256`). La segunda ejecución termina con `changed=0`.

---

## 4. Despliegue paso a paso

Todo se ejecuta en la shell de Proxmox como `root` (`ssh root@192.168.56.10`), en `/root/A-ProP`.

### 4.1 Actualizar el repositorio

```bash
cd /root/A-ProP
git checkout main && git pull
ls roles/mqtt roles/ingesta            # deben existir los dos roles
```

### 4.2 Añadir los tres secretos al Vault

```bash
# Genera contraseñas (base64 no tiene ':' ni '<', que el rol rechaza)
openssl rand -base64 18    # para vault_mqtt_ingesta_password
openssl rand -base64 18    # para vault_db_ingesta_password

ansible-vault edit variables/vault.yml
```

Añade al final (con tus valores):

```yaml
vault_mqtt_sensor_password: "<CONTRASEÑA_MQTT_SENSOR>"      # mín. 8 caracteres
vault_mqtt_ingesta_password: "<CONTRASEÑA_MQTT_INGESTA>"    # mín. 8 caracteres
vault_db_ingesta_password: "<CONTRASEÑA_POSTGRESQL_INGESTA>" # mín. 12 caracteres
```

Para `vault_mqtt_sensor_password` puedes poner la misma que usaste a mano con `mosquitto_passwd` si quieres que los sensores ya configurados sigan entrando sin cambios. Comprueba que se guardó:

```bash
ansible-vault view variables/vault.yml | grep -E '^vault_(mqtt|db_ingesta)' | cut -d: -f1
# vault_mqtt_sensor_password
# vault_mqtt_ingesta_password
# vault_db_ingesta_password
```

### 4.3 Comprobaciones previas

```bash
ansible-playbook playbooks/servicios.yml --syntax-check
ansible docker -m ping                                         # docker-01 | SUCCESS
pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml ps  # db ... (healthy)
```

### 4.4 Desplegar broker e ingesta

```bash
ansible-playbook playbooks/servicios.yml --tags mqtt,ingesta --ask-vault-pass
```

La primera vez construye la imagen de la ingesta en docker-01 (descarga `python:3.12-slim` y dos paquetes de PyPI, 1-3 minutos). Debe terminar con `failed=0`.

### 4.5 Idempotencia

```bash
ansible-playbook playbooks/servicios.yml --tags mqtt,ingesta --ask-vault-pass
# PLAY RECAP: docker-01 ... changed=0 ... failed=0
```

Para el despliegue completo de docker-01 (Docker, TimescaleDB, proxy, MQTT e ingesta) basta con `ansible-playbook playbooks/servicios.yml --ask-vault-pass`.

---

## 5. Verificación (comandos exactos)

En la shell de Proxmox. Primero, dos atajos y las contraseñas en variables (no se ven al escribirlas ni quedan en el historial):

```bash
mqtt() { pct exec 101 -- docker compose -f /opt/aprop/mqtt/compose.yaml exec -T mosquitto "$@"; }
sql()  { pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml exec -T db psql -U aprop -d aprop -c "$1"; }
read -rsp 'Contraseña MQTT sensor: '  SENSOR;  echo
read -rsp 'Contraseña MQTT ingesta: ' INGESTA; echo
```

**1. Contenedores sanos**

```bash
pct exec 101 -- docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
# mqtt-mosquitto-1    Up ... (healthy)   0.0.0.0:1883->1883/tcp
# ingesta-ingesta-1   Up ... (healthy)
# db-db-1             Up ... (healthy)   0.0.0.0:5432->5432/tcp
```

**2. Sin usuario o con contraseña mala no entra nadie**

```bash
mqtt mosquitto_pub -h 127.0.0.1 -t aprop/7/temperatura -m 1
# Connection error: Connection Refused: not authorised.
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P mala -t aprop/7/temperatura -m 1
# Connection error: Connection Refused: not authorised.
```

**3. El sensor publica y la ingesta lo recibe**

```bash
# Escucha como ingesta en segundo plano (sale al recibir 1 mensaje o a los 30 s) y publica como sensor
mqtt mosquitto_sub -h 127.0.0.1 -u ingesta -P "$INGESTA" -t 'aprop/#' -v -C 1 -W 30 </dev/null &
sleep 2
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -t aprop/7/temperatura -m 23.5 -q 1
wait
# aprop/7/temperatura 23.5
```

**4. ACL: el sensor no puede leer y la ingesta no puede publicar**

```bash
mqtt mosquitto_sub -h 127.0.0.1 -u sensor -P "$SENSOR" -t 'aprop/#' -C 1 -W 5; echo "rc=$?"
# Timed out / rc=27  (la suscripción no recibe nada)
mqtt mosquitto_pub -V mqttv5 -d -h 127.0.0.1 -u ingesta -P "$INGESTA" -t aprop/7/temperatura -m 1 -q 1 2>&1 | grep PUBACK
# ... received PUBACK (Mid: 1, RC:135)   <- 135 = not authorized
```

**5. Las lecturas llegan a TimescaleDB**

```bash
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/7/temperatura -m 24.1
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/7/frecuencia_cardiaca -m '{"valor": 142, "ts": "2026-12-16T17:00:00+01:00"}'
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/12/aceleracion_x -m '{"valor": -0.98}'
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/7/temperatura -m hola    # se descarta

sql "SELECT ts, sensor_id, magnitud, valor FROM lecturas ORDER BY ts DESC LIMIT 10;"
#              ts               | sensor_id |      magnitud       | valor
# ------------------------------+-----------+---------------------+-------
#  2026-12-16 17:20:05.1+00     |        12 | aceleracion_x       | -0.98
#  2026-12-16 17:20:04.9+00     |         7 | temperatura         |  24.1
#  2026-12-16 16:00:00+00       |         7 | frecuencia_cardiaca |   142
#  ...
sql "SELECT sensor_id, magnitud, count(*), round(avg(valor)::numeric, 2) AS media, max(ts) AS ultima FROM lecturas GROUP BY 1, 2 ORDER BY 1, 2;"
```

Los `ts` se muestran en UTC (las `17:00+01:00` son las `16:00+00`).

**6. Log de la ingesta** (debe aparecer el mensaje `hola` descartado)

```bash
pct exec 101 -- docker compose -f /opt/aprop/ingesta/compose.yaml logs --tail 20
# ... INFO Conectado a PostgreSQL 192.168.56.30/aprop
# ... INFO Conectado al broker y suscrito a aprop/+/+ (QoS 1)
# ... WARNING Descartado aprop/7/temperatura: payload no es número ni JSON: b'hola'
```

**7. No se pierden lecturas si la ingesta está parada**

```bash
pct exec 101 -- docker compose -f /opt/aprop/ingesta/compose.yaml stop
mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/99/prueba_corte -m 5
pct exec 101 -- docker compose -f /opt/aprop/ingesta/compose.yaml start
sleep 10
sql "SELECT ts, sensor_id, magnitud, valor FROM lecturas WHERE sensor_id = 99;"
# 1 fila: 99 | prueba_corte | 5
```

**8. El usuario de PostgreSQL de la ingesta solo puede insertar**

```bash
sql "SELECT has_table_privilege('ingesta','lecturas','INSERT') AS insertar, has_table_privilege('ingesta','lecturas','SELECT') AS leer, has_table_privilege('ingesta','lecturas','DELETE') AS borrar;"
#  insertar | leer | borrar
#  t        | f    | f
```

**9. Desde la red, como un sensor real** (opcional; instala los clientes en Proxmox)

```bash
apt install -y mosquitto-clients
mosquitto_pub -h 192.168.56.30 -p 1883 -u sensor -P "$SENSOR" -q 1 -t aprop/3/temperatura -m 21.7
sql "SELECT * FROM lecturas WHERE sensor_id = 3 ORDER BY ts DESC LIMIT 1;"
```

**10. Borrar las filas de prueba** (cuando ya tengas las capturas)

```bash
sql "DELETE FROM lecturas WHERE sensor_id IN (3, 7, 12, 99);"
```

Configuración de un sensor (ESP32, script, etc.): broker `192.168.56.30`, puerto `1883`, usuario `sensor`, contraseña la del Vault, topic `aprop/<sensor_id>/<magnitud>`, QoS 1.

---

## 6. Problemas habituales

| Síntoma | Causa y solución |
|---------|------------------|
| `Define la contraseña del usuario MQTT …` o `Define vault_mqtt_ingesta_password …` | Faltan las variables del apartado 4.2 en `variables/vault.yml` o son demasiado cortas |
| `Bind for 0.0.0.0:1883 failed: port is already allocated` | Queda un contenedor de Mosquitto hecho a mano fuera del proyecto `mqtt`. Míralo con `pct exec 101 -- docker ps -a` y bórralo con `pct exec 101 -- docker rm -f <nombre>`; vuelve a lanzar el playbook |
| `Levantar Mosquitto` termina por *timeout* (unhealthy) | Mira el motivo: `pct exec 101 -- docker compose -f /opt/aprop/mqtt/compose.yaml logs --tail 30`. Un error de `passwd` o `acl` se arregla forzando la regeneración: `pct exec 101 -- rm /opt/aprop/mqtt/.passwd.sha256` y relanzar |
| `Levantar la ingesta` termina por *timeout* | `pct exec 101 -- docker compose -f /opt/aprop/ingesta/compose.yaml logs --tail 30`. `password authentication failed for user "ingesta"`: relanza el rol (la tarea de comprobación vuelve a poner la contraseña del Vault). `El broker rechaza la conexión: Not authorized`: la contraseña MQTT de `ingesta` no coincide; relanza con `--tags mqtt,ingesta` |
| Falla la construcción de la imagen (`pip install`) | docker-01 no sale a Internet: comprueba el NAT de gestión (`documentacion/ansible.md`, apartado 4) y `pct exec 101 -- curl -sI https://pypi.org \| head -1` |
| El sensor conecta pero no aparecen filas | Revisa el topic: debe ser exactamente `aprop/<número>/<magnitud>` en minúsculas. El log de la ingesta dice por qué se descarta cada mensaje |
| `column "magnitud" … does not exist` | No se ha ejecutado el rol `ingesta` después de recrear la base de datos: relanza `--tags timescaledb,ingesta` |
| Se acumulan imágenes `aprop/ingesta` antiguas | Cada cambio del código crea una etiqueta nueva: `pct exec 101 -- docker image prune -f` |

Cambiar una contraseña: edítala en el Vault (`ansible-vault edit variables/vault.yml`) y relanza `--tags mqtt,ingesta`. El rol regenera `passwd`, recrea el broker y la ingesta, y actualiza la contraseña del usuario `ingesta` en PostgreSQL.
