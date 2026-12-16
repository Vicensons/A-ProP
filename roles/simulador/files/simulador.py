"""Simulador de sensores IoT de A ProP.

Publica cada SIM_INTERVALO segundos, por cada sensor, tres lecturas en el broker
MQTT con el formato de la ingesta (documentacion/ingesta_mqtt.md):

    aprop/<sensor_id>/temperatura   °C   ciclo diario (mínimo hacia las 4 h, máximo hacia las 16 h)
    aprop/<sensor_id>/humedad       %    baja cuando sube la temperatura
    aprop/<sensor_id>/consumo       kW   carga base + jornada laboral (8 a 20 h) + picos ocasionales

Payload JSON {"valor": 21.84, "ts": "2026-12-16T17:00:05.123+00:00"} con QoS 1.

Variables de entorno (fichero .env del proyecto Compose):
    MQTT_HOST, MQTT_PORT, MQTT_USUARIO, MQTT_PASSWORD, MQTT_CLIENT_ID
    SIM_SENSORES   ids separados por comas (p. ej. 101,102,103)
    SIM_INTERVALO  segundos entre rondas (p. ej. 5)
"""

import json
import logging
import math
import os
import random
import signal
import sys
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt

FICHERO_SALUD = "/tmp/salud"
log = logging.getLogger("simulador")


class Sensor:
    """Estado de un sensor: cada uno tiene su propio clima y su propia carga."""

    def __init__(self, sensor_id):
        self.id = sensor_id
        azar = random.Random(sensor_id)          # mismo perfil en cada arranque
        self.temp_base = azar.uniform(19.0, 24.0)
        self.temp_amplitud = azar.uniform(1.5, 3.5)
        self.hum_base = azar.uniform(45.0, 60.0)
        self.kw_base = azar.uniform(0.8, 2.0)
        self.kw_jornada = azar.uniform(2.0, 6.0)
        self.deriva = 0.0                        # paseo aleatorio lento de la temperatura
        self.pico = 0                            # rondas que quedan de un pico de consumo

    def leer(self, ahora):
        hora = ahora.tm_hour + ahora.tm_min / 60
        self.deriva = max(-1.5, min(1.5, self.deriva + random.gauss(0, 0.05)))
        temperatura = (self.temp_base + self.deriva
                       + self.temp_amplitud * math.sin(2 * math.pi * (hora - 10) / 24)
                       + random.gauss(0, 0.1))
        humedad = (self.hum_base - 2.0 * (temperatura - self.temp_base)
                   + random.gauss(0, 0.8))
        humedad = max(20.0, min(95.0, humedad))

        consumo = self.kw_base
        if 8 <= hora < 20 and ahora.tm_wday < 5:
            consumo += self.kw_jornada
        if self.pico == 0 and random.random() < 0.02:
            self.pico = random.randint(3, 12)
        if self.pico:
            consumo += random.uniform(2.0, 4.0)
            self.pico -= 1
        consumo = max(0.1, consumo * random.uniform(0.95, 1.05))

        return {
            "temperatura": round(temperatura, 2),
            "humedad": round(humedad, 1),
            "consumo": round(consumo, 3),
        }


def main():
    if "--salud" in sys.argv:
        # Healthcheck de Docker: ha publicado en las últimas 3 rondas
        intervalo = float(os.environ.get("SIM_INTERVALO", "5"))
        try:
            edad = time.time() - os.path.getmtime(FICHERO_SALUD)
        except OSError:
            sys.exit(1)
        sys.exit(0 if edad < max(30, 3 * intervalo) else 1)

    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper(),
                        format="%(asctime)s %(levelname)s %(message)s")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    intervalo = float(os.environ.get("SIM_INTERVALO", "5"))
    sensores = [Sensor(int(s)) for s in os.environ.get("SIM_SENSORES", "101,102,103").split(",") if s.strip()]

    cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                          client_id=os.environ.get("MQTT_CLIENT_ID", "aprop-simulador"))
    cliente.username_pw_set(os.environ["MQTT_USUARIO"], os.environ["MQTT_PASSWORD"])
    cliente.reconnect_delay_set(min_delay=1, max_delay=30)
    cliente.on_connect = lambda _c, _u, _f, rc, _p: (
        log.error("El broker rechaza la conexión: %s", rc) if rc.is_failure
        else log.info("Conectado al broker"))
    host = os.environ.get("MQTT_HOST", "localhost")
    puerto = int(os.environ.get("MQTT_PORT", "1883"))
    cliente.connect_async(host, puerto, keepalive=30)
    cliente.loop_start()
    log.info("Simulando sensores %s cada %.0f s en %s:%d",
             [s.id for s in sensores], intervalo, host, puerto)

    rondas = 0
    while True:
        inicio = time.monotonic()
        if cliente.is_connected():
            ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
            ahora = time.localtime()                 # hora local (TZ del host)
            enviados = 0
            for sensor in sensores:
                for magnitud, valor in sensor.leer(ahora).items():
                    info = cliente.publish(f"aprop/{sensor.id}/{magnitud}",
                                           json.dumps({"valor": valor, "ts": ts}), qos=1)
                    enviados += info.rc == mqtt.MQTT_ERR_SUCCESS
            rondas += 1
            with open(FICHERO_SALUD, "w", encoding="utf-8") as f:
                f.write(f"{time.time():.0f} rondas={rondas}\n")
            if rondas == 1 or rondas % 60 == 0:
                log.info("Ronda %d: %d mensajes publicados", rondas, enviados)
        else:
            log.warning("Sin conexión con el broker; espero")
        time.sleep(max(0.0, intervalo - (time.monotonic() - inicio)))


if __name__ == "__main__":
    main()
