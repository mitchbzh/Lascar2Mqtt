# Lascar2Mqtt

Docker bridge that reads a **Lascar EL-USB-RT** USB temperature and humidity probe and publishes the readings to **MQTT**, with **Home Assistant** auto-discovery.

```
EL-USB-RT probe ──USB/HID──▶ lascar2mqtt (Docker) ──MQTT──▶ broker ──▶ Home Assistant
```

## Requirements

- A Linux host with Docker and Docker Compose, with the probe plugged into a USB port (the published image runs on amd64, arm64 and armv7)
- An MQTT broker (Mosquitto, for example)
- Home Assistant with the MQTT integration (optional, for auto-discovery)

## Quick start

The image is published on GitHub Container Registry: a single `docker-compose.yaml` file is enough, with no clone, no build and no `.env` file.

### 1. Give the probe a fixed name (recommended)

The kernel numbers HID devices (`/dev/hidraw0`, `/dev/hidraw1`…) in detection order, so the probe's number can change after a reboot. This udev rule creates a `/dev/lascar` symlink that always points to the probe:

```bash
echo 'SUBSYSTEM=="hidraw", ATTRS{idVendor}=="1781", ATTRS{idProduct}=="0ec4", SYMLINK+="lascar"' \
  | sudo tee /etc/udev/rules.d/99-lascar.rules
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=hidraw
ls -l /dev/lascar   # expected: /dev/lascar -> hidrawN
```

**Without the symlink**, find the probe's `hidrawN` device instead:

```bash
grep -l 00001781:00000EC4 /sys/class/hidraw/*/device/uevent
# /sys/class/hidraw/hidraw1/device/uevent  →  the probe is /dev/hidraw1
```

This number can change after a reboot or when the probe is plugged into another port: check it again if the container no longer starts.

### 2. Create `docker-compose.yaml`

In an empty folder, create `docker-compose.yaml` and set your MQTT broker address and credentials:

```yaml
services:
  lascar-sensor:
    container_name: lascar2mqtt
    image: ghcr.io/mitchbzh/lascar2mqtt:latest
    restart: unless-stopped
    devices:
      # With the udev rule: the /dev/lascar symlink
      - /dev/lascar:/dev/lascar
      # Without it: the probe's hidrawN device instead (see step 1)
      # - /dev/hidraw1:/dev/lascar
    environment:
      - HID_PATH=/dev/lascar
      - MQTT_URL=mqtt://192.168.1.xxx:1883
      - MQTT_USERNAME=user
      # In the password, write each $ as $$
      - MQTT_PASSWORD=password
      # Optional (defaults shown)
      # - MQTT_TOPIC=lascar/sensor
      # - MQTT_DISCOVERY_PREFIX=homeassistant
      # - TEMP_THRESHOLD=0.1
      # - HUM_THRESHOLD=2
```

Inside the container, the probe is always `/dev/lascar`: only the host side of the `devices:` line differs between the two variants.

### 3. Start

```bash
docker compose up -d
docker compose logs -f
```

```
🔌 Probe opened: /dev/lascar
✅ MQTT connected (lascar2mqtt 1.3.1)
💧 Humidity: 45.5 %
🌡️ Temperature: 21.3 °C
📡 MQTT publish: {"temperature":21.3,"humidity":45.5}
```

To update: `docker compose pull && docker compose up -d`.

## Installation with a `.env` file

This variant clones the repository, builds the image locally and keeps the settings in a `.env` file.

### 1. Get the code

```bash
git clone https://github.com/mitchbzh/Lascar2Mqtt.git
cd Lascar2Mqtt
```

### 2. Create the `/dev/lascar` symlink

As in the [Quick start](#1-give-the-probe-a-fixed-name-recommended), the udev rule [`udev/99-lascar.rules`](udev/99-lascar.rules) creates a `/dev/lascar` symlink that always points to the probe:

```bash
sudo install -m 644 udev/99-lascar.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=hidraw
ls -l /dev/lascar   # expected: /dev/lascar -> hidrawN
```

### 3. Configure

```bash
cp .env.example .env
```

Edit `.env` and set at least your MQTT broker address and credentials:

```dotenv
MQTT_HOST=192.168.1.xxx
MQTT_PORT=1883
MQTT_USERNAME=user
MQTT_PASSWORD='password'
```

### 4. Build and start

Build the image from the cloned sources, then start the container:

```bash
docker build -t lascar2mqtt:latest .
docker compose up -d
docker compose logs -f
```

The logs are the same as in the [Quick start](#3-start).

## Configuration

With the `.env` installation, all settings live in `.env`:

| Variable | Default | Description |
|---|---|---|
| `MQTT_HOST` | *required* | MQTT broker address |
| `MQTT_PORT` | `1883` | MQTT broker port |
| `MQTT_USERNAME`, `MQTT_PASSWORD` | — | MQTT credentials (wrap the password in single quotes if it contains `$`) |
| `LASCAR_DEVICE` | `/dev/lascar` | Probe on the host (`/dev/hidrawN` if the udev rule is not installed) |
| `MQTT_TOPIC` | `lascar/sensor` | State topic |
| `MQTT_DISCOVERY_PREFIX` | `homeassistant` | Home Assistant discovery prefix |
| `TEMP_THRESHOLD` | `0.1` | Minimum temperature change (°C) before publishing; `0` = every reading |
| `HUM_THRESHOLD` | `2` | Minimum humidity change (%) before publishing |

In the Quick start `docker-compose.yaml`, the same variables go under `environment:`, with three differences: the broker is set as `MQTT_URL=mqtt://host:port` instead of `MQTT_HOST` and `MQTT_PORT`, the probe is set on the `devices:` line instead of `LASCAR_DEVICE`, and each `$` in the password is written `$$` instead of using quotes.

## Home Assistant

With the MQTT integration enabled, a **Lascar EL-USB-RT** device appears automatically with two sensors, temperature and humidity, named in your Home Assistant language. They become unavailable when the bridge stops, and long-term statistics are recorded.

## MQTT topics

| Topic | Retained | Payload |
|---|---|---|
| `lascar/sensor` | yes | `{"temperature":21.3,"humidity":45.5}` |
| `lascar/sensor/status` | yes | `online` / `offline` |

## Troubleshooting

| Symptom | Fix |
|---|---|
| The container does not start: `error gathering device information … /dev/lascar` (or `/dev/hidrawN`) | Probe unplugged or udev rule missing: `ls -l /dev/lascar` must show the symlink. Without the symlink, the probe's `hidrawN` number may have changed: find it again (Quick start, step 1). |
| `❌ Probe not found: … is not a Lascar EL-USB-RT probe` | The device on the host points to another HID device: check `LASCAR_DEVICE` or the `devices:` line. Without the symlink, the `hidrawN` number may have changed. |
| `MQTT_HOST must be set in .env` | `.env` is missing or incomplete (`.env` installation, step 3). |

## License

[MIT](LICENSE)
