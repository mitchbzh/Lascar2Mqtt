# Lascar2Mqtt

Passerelle Docker qui lit une sonde USB **Lascar EL-USB-RT** (température et humidité) et publie ses mesures sur un broker **MQTT**. Les capteurs sont déclarés automatiquement dans **Home Assistant** (MQTT discovery).

```
Sonde EL-USB-RT ──USB/HID──▶ lascar2mqtt (Docker) ──MQTT──▶ broker ──▶ Home Assistant
```

- La sonde est lue en HID (VID `0x1781`, PID `0x0ec4`) via `/dev/hidrawN`.
- Une mesure est publiée dès qu'elle varie d'au moins **0,1 °C** ou **2 %** (seuils réglables).
- Température et humidité partent dans un seul message JSON, retenu par le broker.

## Prérequis

- Un hôte Linux avec Docker et Docker Compose, la sonde branchée en USB
- Un broker MQTT accessible (Mosquitto par exemple)
- Home Assistant avec l'intégration MQTT, pour l'auto-discovery

## Installation

### 1. Repérer la sonde

```bash
ls -l /sys/class/hidraw/ | grep -i "1781:0EC4"
```

La ligne affichée commence par le nom du périphérique, par exemple `hidraw1` : la sonde est alors `/dev/hidraw1`.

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

# Périphérique hidraw de la sonde sur l'hôte
LASCAR_DEVICE=/dev/hidraw1
```

Le fichier `.env` contient le mot de passe : il est exclu de git (`.gitignore`) et de l'image Docker (`.dockerignore`).

### 3. Construire l'image

```bash
docker build -t lascar2mqtt:latest .
```

L'image est basée sur `node:22-slim`. Les dépendances sont installées par `npm ci` aux versions exactes de `package-lock.json` ; node-hid 3 fournit ses binaires précompilés (Linux x64, arm64, arm), aucun outil de compilation n'est nécessaire. Pour mettre à jour une dépendance, lancer `npm update` (ou `npm install <paquet>@<version>`) puis committer le nouveau `package-lock.json`.

Pour construire l'image sur une autre machine (téléversement d'un contexte de build dans Portainer, par exemple), générez une archive à partir d'une version :

```bash
git archive --format=tar -o lascar2mqtt_1.2.0.tar v1.2.0
```

### 4. Démarrer

```bash
docker compose up -d
docker compose logs -f
```

```
✅ MQTT connecté (lascar2mqtt 1.2.0)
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
      # Même chemin des deux côtés : node-hid retrouve la sonde via le sysfs de l'hôte
      - "${LASCAR_DEVICE:-/dev/hidraw1}:${LASCAR_DEVICE:-/dev/hidraw1}"
    environment:
      - NODE_ENV=production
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
      - "/dev/hidraw1:/dev/hidraw1"
    environment:
      - NODE_ENV=production
      - MQTT_USERNAME=user
      - MQTT_PASSWORD=password
      - MQTT_URL=mqtt://192.168.1.xxx:1883
      - MQTT_TOPIC=lascar/sensor
      - MQTT_DISCOVERY_PREFIX=homeassistant
```

> Le chemin du périphérique doit être identique des deux côtés du `:`. node-hid lit le nom `hidrawN` dans le sysfs de l'hôte : `/dev/hidraw2:/dev/hidraw1` ne fonctionne pas.

## Configuration

| Variable | Défaut | Description |
|---|---|---|
| `MQTT_HOST` | *obligatoire* | IP ou nom du broker MQTT |
| `MQTT_PORT` | `1883` | Port du broker |
| `MQTT_USERNAME` | — | Compte MQTT |
| `MQTT_PASSWORD` | — | Mot de passe MQTT (entre guillemets simples s'il contient un `$`) |
| `LASCAR_DEVICE` | `/dev/hidraw1` | Périphérique hidraw de la sonde sur l'hôte |
| `MQTT_TOPIC` | `lascar/sensor` | Topic des mesures ; la disponibilité est publiée sur `<MQTT_TOPIC>/status` |
| `MQTT_DISCOVERY_PREFIX` | `homeassistant` | Préfixe de discovery de Home Assistant |
| `TEMP_THRESHOLD` | `0.1` | Variation minimale de température avant publication, en °C (`0` = à chaque lecture) |
| `HUM_THRESHOLD` | `2` | Variation minimale d'humidité avant publication, en % |

Le compose assemble `MQTT_HOST` et `MQTT_PORT` en `MQTT_URL`, seule variable de connexion lue par le programme. Hors compose, `MQTT_URL` peut être fournie directement (par exemple `mqtts://broker:8883`).

## Home Assistant

Les capteurs apparaissent sans configuration, sur l'appareil **Sonde USB Lascar** (Lascar EL-USB-RT) :

| Entité | `unique_id` | Unité |
|---|---|---|
| Sonde USB Lascar Température | `lascar_usb_probe_temp` | °C |
| Sonde USB Lascar Humidité | `lascar_usb_probe_humidity` | % |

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
| `❌ Sonde non détectée` dans les logs | Sonde débranchée, ou numéro `hidrawN` changé après un redémarrage ou un rebranchement. Refaire l'étape 1, corriger `LASCAR_DEVICE` dans `.env`, puis `docker compose up -d`. |
| Le conteneur redémarre en boucle | Sans sonde, le programme s'arrête et Docker le relance (`restart: unless-stopped`). Voir `docker compose logs`. |
| `MQTT_HOST doit être défini dans .env` | Le fichier `.env` est absent ou incomplet (étape 2). |
| Capteurs « Indisponible » dans Home Assistant | Vérifier que `lascar/sensor/status` vaut `online` et que le conteneur tourne. |

## Mise à jour depuis 1.0.x

- Les `unique_id` sont inchangés : les entités existantes et leur historique sont conservés. Seul le nom affiché change (`Sonde USB Lascar Température` au lieu de `Sonde USB Lascar Lascar Température`), sauf si vous l'aviez personnalisé.
- Le message `lascar/sensor` contient désormais les deux valeurs à chaque publication. Rien à modifier dans Home Assistant.
- Les identifiants MQTT sont à reporter dans `.env` (étape 2), puis : reconstruire l'image et `docker compose up -d`.

## Historique des versions

| Version | Date | Changements |
|---|---|---|
| 1.2.0 | 2026-11-30 | node-hid 3.4.0 (binaires précompilés embarqués, fin de `prebuild-install`) ; image sans outils de compilation |
| 1.1.1 | 2026-11-30 | Node 22 (`node:22-slim`) ; `package-lock.json` (node-hid 2.2.0, mqtt 5.16.1) et installation par `npm ci` |
| 1.1.0 | 2026-11-30 | Configuration par `.env` ; corrections : 0,1 °C ratés (arrondis), première mesure ignorée, messages partiels, sonde débranchée non détectée ; Home Assistant : disponibilité, statistiques long terme, valeur retenue ; seuils réglables ; README |
| 1.0.2 | 2025-07-20 | Seuils de publication abaissés : ±0,1 °C et ±2 % |
| 1.0.1 | 2025-07-17 | Image `node:18-slim` avec les dépendances de compilation de node-hid |
| 1.0.0 | 2025-07-14 | Première version |

Chaque version est un tag git : `git log --oneline --decorate`, `git show v1.0.0`.
