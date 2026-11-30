# Lascar2Mqtt

Passerelle Docker qui lit une sonde USB **Lascar EL-USB-RT** (température et humidité) et publie ses mesures sur un broker **MQTT**. Les capteurs sont déclarés automatiquement dans **Home Assistant** (MQTT discovery).

```
Sonde EL-USB-RT ──USB/HID──▶ lascar2mqtt (Docker) ──MQTT──▶ broker ──▶ Home Assistant
```

- La sonde est lue en HID (VID `0x1781`, PID `0x0ec4`) via le lien fixe `/dev/lascar` créé par une règle udev.
- Une mesure est publiée dès qu'elle varie d'au moins **0,1 °C** ou **2 %** (seuils réglables).
- Température et humidité partent dans un seul message JSON, retenu par le broker.

## Prérequis

- Un hôte Linux avec Docker et Docker Compose, la sonde branchée en USB
- Un broker MQTT accessible (Mosquitto par exemple)
- Home Assistant avec l'intégration MQTT, pour l'auto-discovery

## Installation

### 1. Créer le lien fixe `/dev/lascar`

Le noyau numérote les périphériques HID (`/dev/hidraw0`, `/dev/hidraw1`…) dans l'ordre où il les détecte : le numéro de la sonde peut changer après un redémarrage ou un rebranchement. La règle [`udev/99-lascar.rules`](udev/99-lascar.rules) crée un lien `/dev/lascar` qui désigne toujours la sonde :

```bash
sudo install -m 644 udev/99-lascar.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=hidraw
ls -l /dev/lascar
```

`ls` doit afficher `/dev/lascar -> hidrawN`. Sans cette règle, indiquez directement le périphérique dans `LASCAR_DEVICE` (étape 2) ; il se trouve avec `ls -l /sys/class/hidraw/ | grep -i "1781:0EC4"`.

### 2. Configurer

```bash
cp .env.example .env
nano .env
```

```dotenv
# Serveur MQTT
MQTT_HOST=192.168.1.xxx
MQTT_PORT=1883
MQTT_USERNAME=user
MQTT_PASSWORD='password'

# Sonde sur l'hôte : lien fixe créé par la règle udev
LASCAR_DEVICE=/dev/lascar
```

Le fichier `.env` contient le mot de passe : il est exclu de git (`.gitignore`) et de l'image Docker (`.dockerignore`).

### 3. Construire l'image

```bash
docker build -t lascar2mqtt:latest .
```

L'image est basée sur `node:22-slim`. Les dépendances sont installées par `npm ci` aux versions exactes de `package-lock.json` ; node-hid 3 fournit ses binaires précompilés (Linux x64, arm64, arm), aucun outil de compilation n'est nécessaire. Pour mettre à jour une dépendance, lancer `npm update` (ou `npm install <paquet>@<version>`) puis committer le nouveau `package-lock.json`.

Pour construire l'image sur une autre machine (téléversement d'un contexte de build dans Portainer, par exemple), générez une archive à partir d'une version :

```bash
git archive --format=tar -o lascar2mqtt_1.3.1.tar v1.3.1
```

### 4. Démarrer

```bash
docker compose up -d
docker compose logs -f
```

```
🔌 Sonde ouverte : /dev/lascar
✅ MQTT connecté (lascar2mqtt 1.3.1)
💧 Humidité : 45.5 %
🌡️ Température : 21.3 °C
📡 Envoi MQTT : {"temperature":21.3,"humidity":45.5}
```

## Docker Compose

Le fichier [`docker-compose.yaml`](docker-compose.yaml) du dépôt lit ses valeurs dans `.env` :

```yaml
services:
  lascar-sensor:
    container_name: lascar2mqtt
    image: lascar2mqtt:latest
    restart: unless-stopped
    devices:
      # Sonde sur l'hôte (lien fixe créé par la règle udev), toujours /dev/lascar dans le conteneur
      - "${LASCAR_DEVICE:-/dev/lascar}:/dev/lascar"
    environment:
      - NODE_ENV=production
      - HID_PATH=/dev/lascar
      - MQTT_URL=mqtt://${MQTT_HOST:?MQTT_HOST doit être défini dans .env}:${MQTT_PORT:-1883}
      - MQTT_USERNAME=${MQTT_USERNAME:-}
      - MQTT_PASSWORD=${MQTT_PASSWORD:-}
      - MQTT_TOPIC=${MQTT_TOPIC:-lascar/sensor}
      - MQTT_DISCOVERY_PREFIX=${MQTT_DISCOVERY_PREFIX:-homeassistant}
      - TEMP_THRESHOLD=${TEMP_THRESHOLD:-0.1}
      - HUM_THRESHOLD=${HUM_THRESHOLD:-2}
```

### Variante sans fichier `.env`

Pour coller la configuration directement dans un éditeur de stack, remplacez les valeurs d'exemple :

```yaml
services:
  lascar-sensor:
    container_name: lascar2mqtt
    image: lascar2mqtt:latest
    restart: unless-stopped
    devices:
      - "/dev/lascar:/dev/lascar"
    environment:
      - NODE_ENV=production
      - HID_PATH=/dev/lascar
      - MQTT_USERNAME=user
      - MQTT_PASSWORD=password
      - MQTT_URL=mqtt://192.168.1.xxx:1883
      - MQTT_TOPIC=lascar/sensor
      - MQTT_DISCOVERY_PREFIX=homeassistant
```

> Dans le conteneur, la sonde est toujours `/dev/lascar` : le programme ouvre ce chemin directement (`HID_PATH`) et vérifie qu'il s'agit bien d'une EL-USB-RT. Côté hôte, à gauche du `:`, mettez `/dev/lascar` si la règle udev est installée, sinon `/dev/hidrawN`. Docker relit ce lien à chaque démarrage du conteneur : après un rebranchement, le programme s'arrête et Docker le relance sur le bon périphérique.

## Configuration

| Variable | Défaut | Description |
|---|---|---|
| `MQTT_HOST` | *obligatoire* | IP ou nom du broker MQTT |
| `MQTT_PORT` | `1883` | Port du broker |
| `MQTT_USERNAME` | — | Compte MQTT |
| `MQTT_PASSWORD` | — | Mot de passe MQTT (entre guillemets simples s'il contient un `$`) |
| `LASCAR_DEVICE` | `/dev/lascar` | Sonde sur l'hôte : lien udev, ou `/dev/hidrawN` sans la règle |
| `MQTT_TOPIC` | `lascar/sensor` | Topic des mesures ; la disponibilité est publiée sur `<MQTT_TOPIC>/status` |
| `MQTT_DISCOVERY_PREFIX` | `homeassistant` | Préfixe de discovery de Home Assistant |
| `TEMP_THRESHOLD` | `0.1` | Variation minimale de température avant publication, en °C (`0` = à chaque lecture) |
| `HUM_THRESHOLD` | `2` | Variation minimale d'humidité avant publication, en % |

Le compose assemble `MQTT_HOST` et `MQTT_PORT` en `MQTT_URL`, seule variable de connexion lue par le programme, et fixe `HID_PATH=/dev/lascar`. Hors compose, `MQTT_URL` peut être fournie directement (par exemple `mqtts://broker:8883`) ; sans `HID_PATH`, le programme cherche la sonde par VID/PID.

## Home Assistant

Les capteurs apparaissent sans configuration, sur l'appareil **Sonde USB Lascar** (Lascar EL-USB-RT) :

| Entité | `entity_id` | `unique_id` | Unité |
|---|---|---|---|
| Sonde USB Lascar Température | `sensor.sonde_usb_lascar_temperature` | `lascar_usb_probe_temp` | °C |
| Sonde USB Lascar Humidité | `sensor.sonde_usb_lascar_humidite` | `lascar_usb_probe_humidity` | % |

- **Disponibilité** : les capteurs passent « Indisponible » quand la passerelle s'arrête, plante ou perd la connexion (message LWT).
- **Statistiques long terme** (`state_class: measurement`) : historiques et graphiques statistiques disponibles.
- **Valeur conservée** : la dernière mesure est retenue par le broker et s'affiche dès le redémarrage de Home Assistant.

## Messages MQTT

| Topic | Retenu | Contenu |
|---|---|---|
| `lascar/sensor` | oui | `{"temperature":21.3,"humidity":45.5}` |
| `lascar/sensor/status` | oui | `online` ou `offline` |
| `homeassistant/sensor/lascar_usb_probe/temperature/config` | oui | Discovery du capteur de température |
| `homeassistant/sensor/lascar_usb_probe/humidity/config` | oui | Discovery du capteur d'humidité |

Pour les observer :

```bash
mosquitto_sub -h 192.168.1.xxx -u user -P 'password' -t 'lascar/#' -v
```

## Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| Le conteneur ne démarre pas : `error gathering device information … /dev/lascar` | Sonde débranchée, ou règle udev absente : `ls -l /dev/lascar` doit afficher le lien (étape 1). |
| `❌ Sonde non détectée : /dev/lascar n'est pas une sonde Lascar EL-USB-RT` | `LASCAR_DEVICE` désigne un autre périphérique HID. Utiliser `/dev/lascar` (règle udev) ou le bon `/dev/hidrawN`. |
| Le conteneur redémarre en boucle | Sans sonde, le programme s'arrête et Docker le relance (`restart: unless-stopped`). Voir `docker compose logs`. |
| `MQTT_HOST doit être défini dans .env` | Le fichier `.env` est absent ou incomplet (étape 2). |
| Capteurs « Indisponible » dans Home Assistant | Vérifier que `lascar/sensor/status` vaut `online` et que le conteneur tourne. |

## Mise à jour

### Depuis 1.2.0

1. Installer la règle udev (étape 1) et vérifier `ls -l /dev/lascar`.
2. Dans `.env`, remplacer `LASCAR_DEVICE=/dev/hidrawN` par `LASCAR_DEVICE=/dev/lascar`.
3. Reconstruire l'image et `docker compose up -d`.

Sans la règle udev, la 1.3.0 fonctionne aussi en gardant `LASCAR_DEVICE=/dev/hidrawN`.

### Depuis 1.0.x

- Les `unique_id` sont inchangés : les entités existantes et leur historique sont conservés. Seul le nom affiché change (`Sonde USB Lascar Température` au lieu de `Sonde USB Lascar Lascar Température`), sauf si vous l'aviez personnalisé.
- Le message `lascar/sensor` contient désormais les deux valeurs à chaque publication. Rien à modifier dans Home Assistant.
- Les identifiants MQTT sont à reporter dans `.env` (étape 2), puis : reconstruire l'image et `docker compose up -d`.

## Historique des versions

| Version | Date | Changements |
|---|---|---|
| 1.3.1 | 2026-12-01 | Suppression de `Dockerfile.old` (aucun changement de fonctionnement) |
| 1.3.0 | 2026-12-01 | Lien fixe `/dev/lascar` (règle udev) ; ouverture directe de la sonde par `HID_PATH` avec contrôle du VID/PID |
| 1.2.0 | 2026-11-30 | node-hid 3.4.0 (binaires précompilés embarqués, fin de `prebuild-install`) ; image sans outils de compilation |
| 1.1.1 | 2026-11-30 | Node 22 (`node:22-slim`) ; `package-lock.json` (node-hid 2.2.0, mqtt 5.16.1) et installation par `npm ci` |
| 1.1.0 | 2026-11-30 | Configuration par `.env` ; corrections : 0,1 °C ratés (arrondis), première mesure ignorée, messages partiels, sonde débranchée non détectée ; Home Assistant : disponibilité, statistiques long terme, valeur retenue ; seuils réglables ; README |
| 1.0.2 | 2025-07-20 | Seuils de publication abaissés : ±0,1 °C et ±2 % |
| 1.0.1 | 2025-07-17 | Image `node:18-slim` avec les dépendances de compilation de node-hid |
| 1.0.0 | 2025-07-14 | Première version |

Chaque version est un tag git : `git log --oneline --decorate`, `git show v1.0.0`.
