# Issue #7 · Automatización con Ansible y Bash

## Qué se ha hecho

- **Script Bash `scripts/crear_lxc.sh`**: crea en Proxmox los contenedores LXC Debian 12 de la arquitectura (IP, puente, CPU, RAM y disco de cada uno) con `pct create`. Si un contenedor ya existe, lo salta.
- **Playbook `playbooks/site.yml` con el rol `seguridad`**: deja cada contenedor bastionado igual, de forma automática: usuario `debian` con `sudo` y clave SSH, SSH sin `root` ni contraseña, firewall `nftables` que deniega todo lo no permitido, actualizaciones de seguridad automáticas y hora de Madrid.
- **Por qué**: así la infraestructura se puede reconstruir desde el repositorio en minutos (Infraestructura como Código), y todos los nodos cumplen la misma política de seguridad del ENS sin configurarlos a mano. Ejecutarlo dos veces no cambia nada (idempotencia).

## Cómo demostrarlo

```bash
# 1. Crear los contenedores (en Proxmox)
./crear_lxc.sh -k /root/id_ed25519.pub bastion-ansible prometheus-srv

# 2. Aplicar la seguridad dos veces (en el PC)
ansible-playbook playbooks/site.yml --limit automatizacion,monitorizacion -e ansible_user=root
ansible-playbook playbooks/site.yml --limit automatizacion,monitorizacion

# 3. Comprobar
ssh root@192.168.56.11
ssh debian@192.168.56.11 'sudo nft list chain inet filter input'
```

## Hecho cuando…

- [ ] El paso 1 termina con `CT 111 (bastion-ansible) creado y arrancado` y `pct list` muestra el CT en `running`.
- [ ] La segunda ejecución del paso 2 termina con `changed=0` y `failed=0` en todos los hosts.
- [ ] `ssh root@…` responde `Permission denied (publickey)`.
- [ ] `nft list chain` muestra `policy drop` y la regla `SSH desde gestion`.

## Capturas

<!-- Arrastra aquí las capturas de cada paso -->
