# Publicar la web de A ProP en el laboratorio

Esta carpeta tiene todo lo necesario para dejar la web servida por Nginx con HTTPS
en el contenedor LXC (Debian 12) del laboratorio Proxmox.

| Archivo | Qué es |
|---|---|
| `aprop-web.tar.gz` | La web empaquetada, sin esta carpeta. No está en Git: se genera con el paso 2 |
| `aprop-web.conf` | Bloque `server` de Nginx: HTTP → HTTPS, cabeceras de seguridad, caché y gzip |
| `desplegar.sh` | Script que copia la web, crea un certificado si no hay, activa el sitio y recarga Nginx |

## 1. Activar el formulario (Formspree)

Solo hay que hacerlo una vez.

1. Entra en https://formspree.io/register y crea la cuenta con **a-prop@gmail.com**.
2. Confirma el correo que te envían.
3. Pulsa **+ New Form**, ponle de nombre `Web A ProP` y elige como destino a-prop@gmail.com.
4. Copia el enlace del formulario, que tiene esta forma: `https://formspree.io/f/abcdwxyz`.
5. Abre `index.html`, busca `data-endpoint=""` y pega el enlace entre las comillas:
   `data-endpoint="https://formspree.io/f/abcdwxyz"`.

Mientras `data-endpoint` esté vacío, el formulario sigue funcionando como plan B:
abre el programa de correo con la solicitud escrita.

## 2. Volver a empaquetar (solo si has cambiado algo)

En PowerShell, desde la carpeta `web` del repositorio:

```powershell
tar -czf despliegue\aprop-web.tar.gz --exclude=capturas --exclude=despliegue index.html css js img
```

## 3. Subir y desplegar

Cambia `IP_NGINX` por la IP del contenedor Nginx. Si entras por el bastión, añade
`-J usuario@IP_BASTION` a los dos comandos.

```powershell
scp despliegue\aprop-web.tar.gz despliegue\aprop-web.conf despliegue\desplegar.sh root@IP_NGINX:/tmp/
```

```powershell
ssh root@IP_NGINX "bash /tmp/desplegar.sh /tmp/aprop-web.tar.gz"
```

El script termina con una comprobación. Debe mostrar `HTTP/2 200` y el título
`A ProP · Analyze Peak Performance`.

## 4. Abrirla desde tu PC

Añade esta línea al fichero `C:\Windows\System32\drivers\etc\hosts` (como administrador):

```
IP_NGINX  aprop.lab www.aprop.lab
```

Abre https://aprop.lab. Como el certificado es autofirmado, el navegador avisará la
primera vez. Si ya tienes un certificado del laboratorio, cópialo a
`/etc/nginx/ssl/aprop.crt` y `/etc/nginx/ssl/aprop.key` antes de ejecutar el script
y no se generará uno nuevo.

Si el acceso desde fuera pasa por OPNsense, la regla de reenvío del puerto 443 hacia
el contenedor Nginx tiene que estar creada.

## Comprobaciones útiles en el contenedor

```bash
nginx -t
systemctl status nginx --no-pager
tail -n 20 /var/log/nginx/aprop.error.log
curl -skI https://127.0.0.1/ -H "Host: aprop.lab"
```
