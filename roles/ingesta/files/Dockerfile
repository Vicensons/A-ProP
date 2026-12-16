# Servicio de ingesta MQTT -> TimescaleDB de A ProP
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt \
 && useradd --system --uid 10001 --home-dir /app ingesta

COPY ingesta.py /app/ingesta.py

USER ingesta
WORKDIR /app
CMD ["python", "/app/ingesta.py"]
