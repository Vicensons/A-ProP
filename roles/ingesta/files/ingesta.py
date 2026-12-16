"""Ingesta MQTT -> TimescaleDB de A ProP.

Se suscribe a aprop/+/+ y guarda cada mensaje como una fila de la hypertable
lecturas(ts, sensor_id, magnitud, valor).

Formato (documentacion/ingesta_mqtt.md):
    topic    aprop/<sensor_id>/<magnitud>     sensor_id entero, magnitud [a-z0-9_]
    payload  23.5                             número: ts = hora de llegada
             {"valor": 23.5, "ts": "..."}     JSON: ts opcional, ISO 8601 o epoch (s o ms)

Configuración por variables de entorno (fichero .env del proyecto Compose):
    MQTT_HOST, MQTT_PORT, MQTT_USUARIO, MQTT_PASSWORD, MQTT_TOPIC, MQTT_CLIENT_ID
    PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD   (las lee libpq)

Garantía de entrega: suscripción QoS 1 con sesión persistente (clean_session=False).
El PUBACK se envía al volver de on_message, es decir, después del INSERT. Si la
base de datos no responde, el proceso termina sin confirmar el mensaje, Docker lo
reinicia y el broker vuelve a entregar lo pendiente (al menos una vez).
"""

import json
import logging
import math
import os
import re
import signal
import sys
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt
import psycopg

FICHERO_SALUD = "/tmp/salud"
INTERVALO_SALUD = 15  # segundos
SQL_INSERT = "INSERT INTO lecturas (ts, sensor_id, magnitud, valor) VALUES (%s, %s, %s, %s)"
RE_TOPIC = re.compile(r"^aprop/(?P<sensor_id>[0-9]{1,9})/(?P<magnitud>[a-z0-9_]{1,32})$")

log = logging.getLogger("ingesta")


class MensajeInvalido(ValueError):
    """Mensaje que no cumple el formato: se descarta (no se reintenta)."""


def interpretar_ts(valor):
    """ISO 8601 (con zona o UTC) o epoch en segundos o milisegundos."""
    if isinstance(valor, bool):
        raise MensajeInvalido("ts no puede ser booleano")
    if isinstance(valor, (int, float)):
        segundos = valor / 1000 if valor > 1e11 else valor
        return datetime.fromtimestamp(segundos, tz=timezone.utc)
    if isinstance(valor, str):
        try:
            ts = datetime.fromisoformat(valor)
        except ValueError as e:
            raise MensajeInvalido(f"ts no es ISO 8601: {valor!r}") from e
        return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
    raise MensajeInvalido(f"ts de tipo no válido: {type(valor).__name__}")


def interpretar(topic, payload, recibido):
    """Devuelve (ts, sensor_id, magnitud, valor) o lanza MensajeInvalido."""
    m = RE_TOPIC.match(topic)
    if not m:
        raise MensajeInvalido(f"topic fuera de formato: {topic!r}")
    try:
        texto = payload.decode("utf-8").strip()
        dato = json.loads(texto)
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise MensajeInvalido(f"payload no es número ni JSON: {payload[:80]!r}") from e

    ts = recibido
    if isinstance(dato, dict):
        if "valor" not in dato:
            raise MensajeInvalido("el JSON no tiene 'valor'")
        if dato.get("ts") is not None:
            ts = interpretar_ts(dato["ts"])
        dato = dato["valor"]

    if isinstance(dato, bool) or not isinstance(dato, (int, float)):
        raise MensajeInvalido(f"valor no numérico: {dato!r}")
    valor = float(dato)
    if not math.isfinite(valor):
        raise MensajeInvalido(f"valor no finito: {valor!r}")
    return ts, int(m["sensor_id"]), m["magnitud"], valor


class Ingesta:
    def __init__(self):
        self.topic = os.environ.get("MQTT_TOPIC", "aprop/+/+")
        self.db = None
        self.cliente = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=os.environ.get("MQTT_CLIENT_ID", "aprop-ingesta"),
            clean_session=False,
        )
        self.cliente.username_pw_set(os.environ["MQTT_USUARIO"], os.environ["MQTT_PASSWORD"])
        self.cliente.reconnect_delay_set(min_delay=1, max_delay=30)
        self.cliente.on_connect = self.al_conectar
        self.cliente.on_disconnect = self.al_desconectar
        self.cliente.on_message = self.al_recibir
        self.guardadas = 0
        self.descartadas = 0

    # --- PostgreSQL ---
    def conectar_db(self):
        while True:
            try:
                self.db = psycopg.connect(autocommit=True, connect_timeout=5,
                                          application_name="aprop-ingesta")
                log.info("Conectado a PostgreSQL %s/%s", os.environ.get("PGHOST"),
                         os.environ.get("PGDATABASE"))
                return
            except psycopg.OperationalError as e:
                log.error("PostgreSQL no disponible (%s); reintento en 5 s", str(e).strip())
                time.sleep(5)

    def guardar(self, fila):
        for intento in (1, 2, 3):
            try:
                self.db.execute(SQL_INSERT, fila)
                return
            except psycopg.OperationalError as e:
                log.error("Fallo al insertar (intento %d/3): %s", intento, str(e).strip())
                time.sleep(2 * intento)
                try:
                    self.db.close()
                    self.db = psycopg.connect(autocommit=True, connect_timeout=5,
                                              application_name="aprop-ingesta")
                except psycopg.OperationalError:
                    pass
        # Sin confirmar el mensaje: el broker lo reenvía cuando Docker reinicie el servicio
        log.critical("PostgreSQL no responde: salgo sin confirmar el mensaje")
        os._exit(1)

    # --- MQTT ---
    def al_conectar(self, cliente, _userdata, _flags, reason_code, _properties):
        if reason_code.is_failure:
            log.error("El broker rechaza la conexión: %s", reason_code)
            return
        cliente.subscribe(self.topic, qos=1)
        log.info("Conectado al broker y suscrito a %s (QoS 1)", self.topic)

    def al_desconectar(self, _cliente, _userdata, _flags, reason_code, _properties):
        log.warning("Desconectado del broker (%s); paho reconecta solo", reason_code)

    def al_recibir(self, _cliente, _userdata, msg):
        recibido = datetime.now(timezone.utc)
        try:
            fila = interpretar(msg.topic, msg.payload, recibido)
        except MensajeInvalido as e:
            self.descartadas += 1
            log.warning("Descartado %s: %s", msg.topic, e)
            return
        try:
            self.guardar(fila)
        except psycopg.Error as e:
            # Error de datos (p. ej. tipo de columna): no se arregla reintentando
            self.descartadas += 1
            log.error("Descartado %s por error de PostgreSQL: %s", msg.topic, str(e).strip())
            return
        self.guardadas += 1
        log.debug("Guardado %s", fila)

    # --- Bucle principal ---
    def salud(self):
        """Marca /tmp/salud si broker y base de datos responden (lo lee el healthcheck)."""
        try:
            self.db.execute("SELECT 1")
            db_ok = True
        except psycopg.Error:
            db_ok = False
        if self.cliente.is_connected() and db_ok:
            with open(FICHERO_SALUD, "w", encoding="utf-8") as f:
                f.write(f"{time.time():.0f} guardadas={self.guardadas} descartadas={self.descartadas}\n")
        else:
            log.warning("Salud: broker=%s postgresql=%s", self.cliente.is_connected(), db_ok)

    def ejecutar(self):
        self.conectar_db()
        host = os.environ.get("MQTT_HOST", "localhost")
        puerto = int(os.environ.get("MQTT_PORT", "1883"))
        self.cliente.connect_async(host, puerto, keepalive=30)
        self.cliente.loop_start()
        log.info("Ingesta iniciada: %s:%d -> lecturas", host, puerto)
        while True:
            time.sleep(INTERVALO_SALUD)
            self.salud()


def comprobar_salud():
    """Uso: python ingesta.py --salud  (healthcheck de Docker)."""
    try:
        edad = time.time() - os.path.getmtime(FICHERO_SALUD)
    except OSError:
        sys.exit(1)
    sys.exit(0 if edad < 3 * INTERVALO_SALUD else 1)


def main():
    if "--salud" in sys.argv:
        comprobar_salud()
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(message)s",
    )
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    Ingesta().ejecutar()


if __name__ == "__main__":
    main()
