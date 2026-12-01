# Lascar2Mqtt

Docker bridge that reads a **Lascar EL-USB-RT** USB temperature and humidity probe and publishes the readings to **MQTT**, with **Home Assistant** auto-discovery.

```
EL-USB-RT probe ──USB/HID──▶ lascar2mqtt (Docker) ──MQTT──▶ broker ──▶ Home Assistant
```

## Requirements

- A Linux host with Docker and Docker Compose, with the probe plugged into a USB port
- An MQTT broker (Mosquitto, for example)
- Home Assistant with the MQTT integration (optional, for auto-discovery)

## Installation

### 1. Get the code

```bash
git clone https://github.com/mitchbzh/Lascar2Mqtt.git
cd Lascar2Mqtt
```

### 2. Create the `/dev/lascar` symlink

The kernel numbers HID devices (`/dev/hidraw0`, `/dev/hidraw1`…) in detection order, so the probe's number can change after a reboot. The udev rule [`udev/99-lascar.rules`](udev/99-lascar.rules) creates a `/dev/lascar` symlink that always points to the probe:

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

No prebuilt image is published: build it locally, then start the container.

```bash
docker build -t lascar2mqtt:latest .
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

## Configuration

All settings live in `.env`:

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
| The container does not start: `error gathering device information … /dev/lascar` | Probe unplugged or udev rule missing: `ls -l /dev/lascar` must show the symlink (step 2). |
| `❌ Probe not found: … is not a Lascar EL-USB-RT probe` | `LASCAR_DEVICE` points to another HID device. |
| `MQTT_HOST must be set in .env` | `.env` is missing or incomplete (step 3). |

## License

[MIT](LICENSE)
