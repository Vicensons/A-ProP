# Pruebas realizadas — A ProP

Pruebas de funcionamiento, resiliencia y seguridad hechas sobre el laboratorio (Proxmox VE 9.3.1 sobre VirtualBox) con la infraestructura desplegada desde `main`. Sirven como evidencia para la memoria del proyecto.

Salvo que se indique otra cosa, los comandos se lanzan en la shell de Proxmox (`root@pve-edge-01`, `192.168.56.10`).

## Resumen

| # | Prueba | Resultado |
|---|--------|-----------|
| 1 | Restauración desde PBS en un CT nuevo (CT 199) | ✅ Restaurado y arrancado en **40 s** |
| 2 | Resiliencia MQTT con la base de datos caída | ✅ **3 de 3 lecturas** guardadas al volver la BD, sin pérdidas |
| 3 | Alerta `NodoCaido` al parar `node_exporter` de `pbs-01` | ✅ Alerta en estado **firing** y vuelta a normal al arrancarlo |
| 4 | Reinicio completo del host con arranque ordenado | ✅ OPNsense arranca primero (`order=1`) y **7/7 targets `up`** en Prometheus |
| 5 | HTTPS en Nginx (`docker-01`) | ✅ `301` → `443`, cabeceras de seguridad y **`403` fuera de gestión** |
| 6 | Deduplicación y verificación en PBS | ✅ **~98 %** de los datos reutilizados y verificación **OK** |
| 7 | Tareas programadas de copia y mantenimiento | ✅ Backup L-V 18:30 (`repeat-missed`), GC L-V 19:00 y verify L-V 19:15 |
| 8 | Recuperación tras una caída no planificada de VirtualBox | ✅ Arranque ordenado sin intervención: VM 200, CT 140, 101, 112 y 111 |
| 9 | Copia externa 3-2-1 en el PC y restauración desde ella | ✅ CT 101 copiado al PC en **116 s** (1,8 GB) y restaurado desde esa copia en **79 s** |

---

## 1. Restauración desde Proxmox Backup Server

**Objetivo:** demostrar que una copia guardada en PBS se puede restaurar en un contenedor nuevo, que arranca y conserva los datos (requisito del issue #10).

**Procedimiento:**

```bash
# Copias disponibles en el storage PBS
pvesm list pbs-aprop --content backup | grep ct/

# Restaurar la última copia del CT de origen con un ID nuevo (199) sin tocar el original
time pct restore 199 pbs-aprop:backup/ct/<ID_ORIGEN>/<FECHA> --storage local-lvm --unique 1
pct set 199 --onboot 0 --net0 name=eth0,bridge=vmbr1,ip=dhcp,link_down=1   # sin red: evita IP duplicada
pct start 199 && pct status 199
pct exec 199 -- hostname

# Limpieza
pct stop 199 && pct destroy 199
```

**Resultado:** la restauración tardó **40 s**. El CT 199 arrancó (`status: running`) con el contenido del original. Después se destruyó.

---

## 2. Resiliencia de la ingesta MQTT con la base de datos caída

**Objetivo:** comprobar que si TimescaleDB se para, las lecturas de los sensores no se pierden: Mosquitto las retiene (QoS 1 y sesión persistente del cliente `ingesta`) y la ingesta las escribe cuando la base de datos vuelve.

**Procedimiento:**

```bash
db()   { pct exec 101 -- docker compose -f /opt/aprop/db/compose.yaml "$@"; }
mqtt() { pct exec 101 -- docker compose -f /opt/aprop/mqtt/compose.yaml exec -T mosquitto "$@"; }
read -rsp 'Contraseña MQTT sensor: ' SENSOR; echo

db stop                                   # BD caída
for v in 1 2 3; do
  mqtt mosquitto_pub -h 127.0.0.1 -u sensor -P "$SENSOR" -q 1 -t aprop/99/prueba -m "$v"
done
db start                                  # BD de nuevo arriba
sleep 30
db exec -T db psql -U aprop -d aprop -c \
  "SELECT ts, sensor_id, magnitud, valor FROM lecturas WHERE sensor_id = 99 ORDER BY ts DESC LIMIT 5;"
```

**Resultado:** las **3 lecturas** publicadas con la base de datos parada aparecen en `lecturas` al volver. No se perdió ninguna.

---

## 3. Alerta `NodoCaido`

**Objetivo:** comprobar que Prometheus detecta un nodo caído con la regla `NodoCaido` (`up == 0` durante 2 min).

**Procedimiento:**

```bash
ssh root@192.168.56.40 systemctl stop prometheus-node-exporter        # pbs-01
sleep 150
ssh debian@192.168.56.12 "curl -s localhost:9090/api/v1/alerts" \
  | python3 -m json.tool | grep -E '"(alertname|state|host)"'
ssh root@192.168.56.40 systemctl start prometheus-node-exporter
```

**Resultado:** la alerta **`NodoCaido`** pasó a **firing** para `pbs-01` y se resolvió sola al arrancar de nuevo el exporter. También se ve en `http://192.168.56.12:9090/alerts`.

> Las alertas solo se ven en Prometheus y Grafana: no hay Alertmanager ni canal de aviso (ver *Riesgos y mejoras pendientes* en el README).

---

## 4. Reinicio completo del host y arranque ordenado

**Objetivo:** comprobar que, tras apagar y encender Proxmox, todo vuelve solo y en el orden correcto. Los CT salen a Internet por OPNsense (`192.168.30.1`), así que la VM 200 debe arrancar la primera.

**Procedimiento:**

```bash
qm config 200 | grep -E '^(onboot|startup)'   # onboot: 1 / startup: order=1,up=60
reboot
# Tras el arranque
qm list; pct list                              # VM 200 y CT 101/111/112/140 running
ssh debian@192.168.56.12 "curl -s localhost:9090/api/v1/targets" \
  | grep -o '"health":"[a-z]*"' | sort | uniq -c
```

**Resultado:** OPNsense arrancó la primera (`order=1`, espera de 60 s) y después los contenedores. Prometheus mostró **7/7 targets `up`** (Prometheus, los 5 `node_exporter` y `postgres_exporter`).

---

## 5. HTTPS en Nginx (`docker-01`)

**Objetivo:** comprobar la redirección a HTTPS, las cabeceras de seguridad y que Adminer solo responde desde la red de gestión.

**Procedimiento:**

```bash
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags proxy --ask-vault-pass
curl -s  -o /dev/null -w '%{http_code} %{redirect_url}\n' http://192.168.56.30/
curl -sk -o /dev/null -w '%{http_code}\n' https://192.168.56.30/
curl -skI https://192.168.56.30/ | grep -iE '^(strict-transport|x-frame|x-content|referrer|permissions)'
pct exec 112 -- curl -sk -o /dev/null -w '%{http_code}\n' --interface 192.168.30.12 https://192.168.30.30/
```

**Resultado:**

```text
301 https://192.168.56.30/
200
strict-transport-security: max-age=31536000
x-content-type-options: nosniff
x-frame-options: DENY
referrer-policy: no-referrer
permissions-policy: camera=(), microphone=(), geolocation=()
403
```

El playbook terminó con `failed=0` y sus propias comprobaciones (`nginx -t` y respuesta HTTPS) pasaron. Desde fuera de la red de gestión (`192.168.30.0/24`) la respuesta es **403**.

---

## 6. Deduplicación y verificación en PBS

**Objetivo:** comprobar que PBS no guarda dos veces los mismos datos y que las copias son íntegras.

**Procedimiento:** lanzar dos copias seguidas del mismo CT y revisar el log de la segunda. Después, verificar el datastore.

```bash
vzdump 101 --storage pbs-aprop --mode snapshot      # en el log: "reused ... (xx%)"
ssh root@192.168.56.40 proxmox-backup-manager verify aprop
```

**Resultado:** en la segunda copia se reutilizó **~98 %** de los datos (solo se subieron los bloques nuevos). La verificación terminó **OK**.

---

## 7. Tareas programadas

**Objetivo:** dejar las copias y el mantenimiento del datastore automatizados (roles `pve_backup` y `pbs`).

| Tarea | Dónde | Horario | Detalle |
|-------|-------|---------|---------|
| Backup `aprop-diario` | Proxmox VE | L-V 18:30 | Modo `snapshot`, excluye el CT 140 (PBS), `keep-daily 7`, `keep-weekly 4`, `repeat-missed` |
| Garbage collection | PBS, datastore `aprop` | L-V 19:00 | Libera los bloques que ya no usa ninguna copia |
| Verify `verificar-aprop` | PBS, datastore `aprop` | L-V 19:15 | No reverifica durante 7 días lo ya verificado |

```bash
pvesh get /cluster/backup/aprop-diario                                    # schedule mon..fri 18:30, repeat-missed 1
ssh root@192.168.56.40 proxmox-backup-manager datastore show aprop        # gc-schedule mon..fri 19:00
ssh root@192.168.56.40 proxmox-backup-manager verify-job list             # verificar-aprop mon..fri 19:15
```

**Resultado:** las tres tareas están creadas con esos horarios. Con `repeat-missed`, si el laboratorio está apagado a las 18:30 la copia se lanza al encenderlo.

---

## 8. Recuperación tras una caída no planificada (incidencia real)

**Qué pasó:** tras **3 h 40 min** encendida, VirtualBox paró la VM de Proxmox con un *Guru Meditation*. Es un error interno de VirtualBox con la virtualización anidada, no de Proxmox ni de los servicios. Así queda en el log de VirtualBox del equipo anfitrión:

```bash
grep -aiE "VERR_|VINF_EM_TRIPLE|Guru Meditation" ~/"VirtualBox VMs/Proxmox-AProP/Logs/VBox.log.1" | head -5
```

```text
03:40:25.102353 !!         VCPU1: Guru Meditation -1676 (VERR_PGM_MAPPING_IPE)
03:40:25.132787   rcLastExitToR3     = VERR_PGM_MAPPING_IPE
03:40:25.154209 emR3Debug: rc=VERR_PGM_MAPPING_IPE
03:41:10.109845 GUI: User requested to power VM off on Guru Meditation.
```

**Recuperación:** se volvió a arrancar la VM de Proxmox. El orden de arranque (rol `pve_arranque`, `onboot`) levantó **la VM 200 (OPNsense) y después los CT 140, 101, 112 y 111** sin intervención manual.

```bash
qm list; pct list                              # VM 200 y CT 101/111/112/140 running
ssh debian@192.168.56.12 "curl -s localhost:9090/api/v1/targets" \
  | grep -o '"health":"[a-z]*"' | sort | uniq -c
```

**Mitigación:** `onboot` con OPNsense primero y copias diarias en PBS (L-V 18:30 con `repeat-missed`, que lanza la copia perdida al volver a encender). El riesgo de fondo, la virtualización anidada en VirtualBox, desaparece en producción con Proxmox sobre hardware físico. Ver *Riesgos y mejoras pendientes* en el README.

> La IP de `vmbr0` la asigna el DHCP del colegio (hoy `10.112.206.31`) y puede cambiar entre arranques: comprobarla con `ip -br addr show vmbr0`.

---

## 9. Copia externa (regla 3-2-1) y restauración desde ella

**Objetivo:** tener una tercera copia fuera de la VM de Proxmox (el *Guru Meditation* de VirtualBox demostró que el disco virtual no es fiable como única ubicación) y demostrar que se restaura **sin PBS**.

| Copia | Dónde | Medio |
|-------|-------|-------|
| 1 | CT/VM en `local-lvm` | Disco virtual de la VM de Proxmox |
| 2 | PBS, datastore `aprop` (CT 140) | El mismo disco virtual |
| 3 | `~/aprop-copia-externa` en el PC Ubuntu (y opcional un USB) | Disco del PC, fuera de la VM |

El PC tira de Proxmox por SSH, sin sudo: `vzdump <ID> --stdout --mode snapshot | zstd` corre en `pve-edge-01` y el flujo llega directo a un fichero del PC (en Proxmox no se escribe nada). Se guarda un `.sha256` por volcado y se conservan las 2 últimas copias de cada guest. El CT 140 (PBS) no se incluye porque contiene la copia 2 entera.

**Procedimiento** (todo en el PC Ubuntu, en `~/A-ProP`):

```bash
# Copia externa de 101, 111, 112 y 200 (pide la contraseña de root de Proxmox una vez)
scripts/copia_externa.sh
ls -lh ~/aprop-copia-externa/ && tail -n 8 ~/aprop-copia-externa/copia_externa.log

# Restauración desde la copia externa en el CT 199, sin red; arranca, muestra hostname y se destruye
scripts/restaurar_copia_externa.sh ~/aprop-copia-externa/vzdump-lxc-101-*.tar.zst
```

Para dejarla programada (L-V 19:30, tras backup, GC y verify de PBS) hace falta una clave SSH, sin sudo:

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519   # solo si no existe
ssh-copy-id root@192.168.56.10
(crontab -l 2>/dev/null; echo '30 19 * * 1-5 $HOME/A-ProP/scripts/copia_externa.sh >/dev/null 2>&1') | crontab -
```

**Resultado:**

| Paso | Salida |
|------|--------|
| Copia externa del CT 101 (`docker-01`) | OK en **116 s**, **1,8 GB** (`.tar.zst` + `.sha256`), 0 fallos; quedan 235 GB libres en el PC |
| Integridad | `sha256sum -c`: **OK** |
| Envío del PC a Proxmox | 1757 MB en **14 s** |
| Restauración en CT 199 sin red | Restaurado y arrancado en **79 s** (envío incluido), `hostname`: `docker-01`, disco `4.4G/16G` |
| Limpieza | `ID 199 destruido` |

La copia 3 existe fuera de la VM de Proxmox y se recupera sin PBS: con esto se cumple la regla 3-2-1 en el laboratorio.

