# Evidencias de trabajo — A ProP

Resumen de lo hecho en cada issue y cómo demostrarlo. Los comandos se ejecutan en la shell de Proxmox (`ssh root@192.168.56.10`).

---

## Issue #2 — Virtualización: Proxmox VE 9.3

**Qué se ha hecho:** se ha instalado Proxmox VE 9.3.1 (nodo `pve-edge-01`) sobre VirtualBox y se gestiona desde el PC en `https://192.168.56.10:8006`. El hipervisor va sobre Debian 13 y los contenedores sobre Debian 12. Se ha elegido Proxmox porque reúne en un solo nodo las VMs KVM (para OPNsense) y los contenedores LXC (para los servicios), sin coste de licencia.

**Cómo demostrarlo:**
```bash
pveversion          # pve-manager/9.3.1/...
pct list            # CT 100 en estado running
pct exec 100 -- cat /etc/debian_version   # 12.x
```
> 📸 Captura: …

---

## Issue #12 — Red Proxmox: vmbr0/vmbr1/vmbr2, NAT y DNS

**Qué se ha hecho:** se han creado tres puentes de red. `vmbr0` (`10.112.206.31/26`) da la salida a Internet, `vmbr1` (`192.168.56.10/24`) sirve para gestionar Proxmox desde el PC y `vmbr2` (`192.168.10.1/24`) es una red interna para los contenedores, sin tarjeta física. Una regla NAT permite que los contenedores de `vmbr2` salgan a Internet por `vmbr0`. Así la gestión, la salida y los servicios van separados. El CT 100 (`192.168.10.100`) ya tiene salida.

**Cómo demostrarlo:**
```bash
ip a show vmbr2                        # inet 192.168.10.1/24
iptables -t nat -L POSTROUTING -n      # MASQUERADE  all  --  192.168.10.0/24  0.0.0.0/0
pct exec 100 -- apt update             # descarga índices de deb.debian.org sin errores
```
> 📸 Captura: …

> ⚠️ No se usa `ping` porque la red del centro bloquea el ICMP saliente, así que `ping 8.8.8.8` falla aunque haya conexión. `apt update` lo demuestra por TCP y además comprueba que el DNS funciona.

**Pendiente:** los nombres internos `*.aprop.local` se resolverán con el DNS de OPNsense (issue #8).

---

## Issue #7 — Automatización: Ansible + Bash

**Qué se ha hecho:** un script Bash (`scripts/crear_lxc.sh`) crea en Proxmox los contenedores Debian 12 de la arquitectura con `pct create`, cada uno con su IP, puente, CPU, RAM y disco. Después, el playbook `playbooks/site.yml` con el rol `seguridad` los deja todos bastionados igual: usuario `debian` con `sudo` y clave SSH, SSH sin `root` ni contraseña, firewall `nftables` que deniega todo lo no permitido, actualizaciones de seguridad automáticas y hora de Madrid. Así la infraestructura se reconstruye desde el repositorio (Infraestructura como Código) y todos los nodos cumplen la misma política del ENS sin tocarlos a mano. Ejecutarlo dos veces no cambia nada (idempotencia). Guía completa en [ansible.md](ansible.md).

**Cómo demostrarlo:**
```bash
# En Proxmox: crear los contenedores de gestión
./crear_lxc.sh -k /root/id_ed25519.pub bastion-ansible prometheus-srv   # "CT 111 (bastion-ansible) creado y arrancado"

# En el PC: la segunda ejecución debe terminar con changed=0 y failed=0
ansible-playbook playbooks/site.yml --limit automatizacion,monitorizacion

# En el PC: root ya no entra y el firewall deniega por defecto
ssh root@192.168.56.11                                              # Permission denied (publickey)
ssh debian@192.168.56.11 'sudo nft list chain inet filter input'    # policy drop + "SSH desde gestion"
```
> 📸 Captura: …
