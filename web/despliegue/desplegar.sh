#!/usr/bin/env bash
# A ProP · Despliegue de la web en el contenedor Nginx (Debian 12)
# Uso (como root, en el contenedor):  bash desplegar.sh /tmp/aprop-web.tar.gz
set -euo pipefail

PAQUETE="${1:-/tmp/aprop-web.tar.gz}"
WEB=/var/www/aprop
CONF=/etc/nginx/sites-available/aprop-web.conf
SSL=/etc/nginx/ssl
DOMINIO=aprop.lab

[ -f "$PAQUETE" ] || { echo "No encuentro $PAQUETE"; exit 1; }
command -v nginx >/dev/null || { apt-get update && apt-get install -y nginx; }

echo "1/5 Copiando la web a $WEB"
mkdir -p "$WEB"
TMP=$(mktemp -d)
tar -xzf "$PAQUETE" -C "$TMP"
# Copia limpia: sustituye la versión anterior y no publica capturas ni despliegue
rm -rf "${WEB:?}"/*
cp -a "$TMP"/. "$WEB"/
rm -rf "$WEB/capturas" "$WEB/despliegue"
rm -rf "$TMP"
chown -R www-data:www-data "$WEB"
find "$WEB" -type d -exec chmod 755 {} \;
find "$WEB" -type f -exec chmod 644 {} \;

echo "2/5 Certificado"
mkdir -p "$SSL"
if [ ! -f "$SSL/aprop.crt" ]; then
  # Autofirmado para el laboratorio (el navegador avisará la primera vez)
  openssl req -x509 -nodes -newkey rsa:2048 -days 825 \
    -keyout "$SSL/aprop.key" -out "$SSL/aprop.crt" \
    -subj "/CN=$DOMINIO" -addext "subjectAltName=DNS:$DOMINIO,DNS:www.$DOMINIO"
  chmod 600 "$SSL/aprop.key"
fi

echo "3/5 Configuración de Nginx"
install -m 644 /tmp/aprop-web.conf "$CONF"
ln -sf "$CONF" /etc/nginx/sites-enabled/aprop-web.conf

echo "4/5 Comprobando la configuración"
nginx -t

echo "5/5 Recargando Nginx"
systemctl reload nginx

echo
echo "Comprobación:"
curl -skI "https://127.0.0.1/" -H "Host: $DOMINIO" | head -n 1
curl -sk  "https://127.0.0.1/" -H "Host: $DOMINIO" | grep -o '<title>.*</title>'
echo "Listo. Abre https://$DOMINIO desde tu PC (añade el nombre al fichero hosts)."
