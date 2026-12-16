# Simulador de sensores IoT de A ProP (publica en el broker MQTT)
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt \
 && useradd --system --uid 10002 --home-dir /app simulador

COPY simulador.py /app/simulador.py

USER simulador
WORKDIR /app
CMD ["python", "/app/simulador.py"]
