#!/usr/bin/env bash
# A ProP · Publicar la web en docker-01 (CT 101) con Ansible.
# La web la sirve el Nginx en Docker del rol proxy_adminer (/opt/aprop/proxy):
# copia web/ a /var/www/aprop, escribe aprop-web.conf y publica el 8443.
# Uso, desde la shell de Proxmox (root), en cualquier carpeta del repositorio:
#   bash web/despliegue/desplegar.sh
set -euo pipefail

RAIZ=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$RAIZ"

ansible-playbook playbooks/servicios.yml --limit docker-01 --tags proxy --ask-vault-pass

IP=$(ansible-inventory --host docker-01 | python3 -c 'import json,sys; print(json.load(sys.stdin)["ansible_host"])')
echo
echo "Comprobación:"
curl -skI "https://$IP:8443/" | head -n 1
curl -sk "https://$IP:8443/" | grep -o '<title>.*</title>'
echo "Listo: https://$IP:8443/ (o https://aprop.lab con el nombre en el fichero hosts)."
