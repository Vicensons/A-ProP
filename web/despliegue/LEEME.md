# Publicar la web de A ProP en el laboratorio

La web (`web/` del repositorio) la publica **Ansible**, con el rol `proxy_adminer`
de `playbooks/servicios.yml`. La sirve el mismo Nginx en Docker que hace de proxy de
Adminer en `docker-01` (CT 101, `192.168.56.30`). No hace falta Nginx del sistema ni
entrar como `root` por SSH: el rol lo para y lo desactiva si lo encuentra.

| Qué | Dónde (en `docker-01`) | De dónde sale |
|---|---|---|
| Ficheros de la web | `/var/www/aprop` (montado en el contenedor en `/usr/share/nginx/aprop`, solo lectura) | `index.html`, `css/`, `js/` e `img/` de `web/` |
| Bloque `server` de la web | `/opt/aprop/proxy/aprop-web.conf` | `roles/proxy_adminer/templates/aprop-web.conf.j2` |
| Puertos y volúmenes | `/opt/aprop/proxy/compose.yaml` | `roles/proxy_adminer/templates/compose.yaml.j2` |
| Certificado | `/opt/aprop/proxy/ssl/aprop.{crt,key}` | El mismo autofirmado de Adminer |

Accesos:

- `https://192.168.56.30:8443/`: solo la web, sin tocar el fichero hosts.
- `https://aprop.lab` y `https://www.aprop.lab` (puerto 443): la web.
- `https://192.168.56.30/` (o cualquier otro nombre en el 443): Adminer, como siempre.

Las variables están en `roles/proxy_adminer/defaults/main.yml` (`proxy_adminer_web_*`).
Con `proxy_adminer_web_activa: false` el rol deja solo Adminer.

## 1. Desplegar o actualizar la web

Desde la shell de Proxmox (`root`), donde ya se lanzan los playbooks:

```bash
cd /root/A-ProP && git checkout main && git pull
ansible-playbook playbooks/servicios.yml --limit docker-01 --tags proxy --ask-vault-pass
```

`web/despliegue/desplegar.sh` hace lo mismo y al final comprueba la web. Lanzar el
playbook dos veces seguidas no cambia nada la segunda vez.

El rol copia los ficheros nuevos o cambiados, pero no borra de `/var/www/aprop` los que
quites del repositorio. Si borras alguno, quítalo también a mano:
`pct exec 101 -- rm /var/www/aprop/<ruta>`.

## 2. Comprobar

```bash
curl -skI https://192.168.56.30:8443/ | head -1                                   # HTTP/2 200
curl -sk  https://192.168.56.30:8443/ | grep -o '<title>.*</title>'              # A ProP · Analyze Peak Performance
curl -sk  https://192.168.56.30/ --resolve aprop.lab:443:192.168.56.30 -H 'Host: aprop.lab' | grep -o '<title>.*</title>'
curl -sk -o /dev/null -w '%{http_code}\n' https://192.168.56.30/                 # 200 (Adminer sigue igual)
pct exec 101 -- docker compose -f /opt/aprop/proxy/compose.yaml exec -T nginx nginx -t
pct exec 101 -- systemctl is-enabled nginx                                        # disabled (o "not-found")
```

## 3. Abrirla desde tu PC

Sin configurar nada: <https://192.168.56.30:8443/>.

Para usar el nombre, añade esta línea a `C:\Windows\System32\drivers\etc\hosts`
(como administrador):

```
192.168.56.30  aprop.lab www.aprop.lab
```

y abre <https://aprop.lab>. El certificado es autofirmado: el navegador avisa la primera vez.
Un certificado generado a partir de ahora ya incluye `aprop.lab` y `www.aprop.lab`; para
regenerar el actual, borra `/opt/aprop/proxy/ssl/aprop.*` y relanza el playbook.

En `docker-01` no hay ningún filtro sobre el 8443 (la tabla nftables `aprop_exporters`
solo filtra 9100, 9187 y 5432). Si se entra desde fuera de la red de gestión, la regla
de reenvío hacia `192.168.30.30:8443` (o `:443`) se crea en OPNsense, que no se gestiona
con Ansible.

## 4. Activar el formulario (Formspree)

Solo hay que hacerlo una vez.

1. Entra en https://formspree.io/register y crea la cuenta con **a-prop@gmail.com**.
2. Confirma el correo que te envían.
3. Pulsa **+ New Form**, ponle de nombre `Web A ProP` y elige como destino a-prop@gmail.com.
4. Copia el enlace del formulario, que tiene esta forma: `https://formspree.io/f/abcdwxyz`.
5. Abre `web/index.html`, busca `data-endpoint=""` y pega el enlace entre las comillas:
   `data-endpoint="https://formspree.io/f/abcdwxyz"`.
6. Haz commit, `git pull` en Proxmox y relanza el playbook (apartado 1).

Mientras `data-endpoint` esté vacío, el formulario sigue funcionando como plan B:
abre el programa de correo con la solicitud escrita.
