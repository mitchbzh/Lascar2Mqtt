const HID = require("node-hid");
const mqtt = require("mqtt");
const { version } = require("./package.json");

// Lascar EL-USB-RT probe
const VID = 0x1781;
const PID = 0x0ec4;
// Fixed path of the probe (e.g. /dev/lascar, symlink created by the udev rule).
// Empty: look the device up by VID/PID.
const HID_PATH = process.env.HID_PATH || "";

const MQTT_URL = process.env.MQTT_URL || "mqtt://mqtt-broker:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "lascar/sensor";
const MQTT_DISCOVERY_PREFIX = process.env.MQTT_DISCOVERY_PREFIX || "homeassistant";
// "online" / "offline" (retained): Home Assistant shows the sensors as
// unavailable when the bridge is stopped.
const AVAILABILITY_TOPIC = `${MQTT_TOPIC}/status`;

const DEVICE_ID = "lascar_usb_probe";
const MQTT_USERNAME = process.env.MQTT_USERNAME || undefined;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || undefined;

// Minimum change before publishing (0 = publish every reading)
const TEMP_THRESHOLD = readThreshold("TEMP_THRESHOLD", 0.1); // °C
const HUM_THRESHOLD = readThreshold("HUM_THRESHOLD", 2); // %

// Comparison tolerance: in floating point, 21.2 + 0.1 is not exactly 21.3,
// which used to make about a third of the 0.1 °C changes go unnoticed.
const EPSILON = 1e-9;

function readThreshold(name, defaultValue) {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? defaultValue : Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`❌ ${name} invalid: ${raw}`);
    process.exit(1);
  }
  return value;
}

// The first value (previous === null) is always taken into account.
function hasChanged(previous, current, threshold) {
  return previous === null || Math.abs(current - previous) >= threshold - EPSILON;
}

// Home Assistant auto-discovery. The unique_ids and configuration topics are
// kept stable across versions, so existing entities and their history are preserved.
const HA_DEVICE = {
  identifiers: [DEVICE_ID],
  name: "Lascar EL-USB-RT",
  manufacturer: "Lascar",
  model: "EL-USB-RT"
};

const HA_ORIGIN = {
  name: "lascar2mqtt",
  sw_version: version
};

const HA_SENSORS = [
  { key: "temperature", uniqueId: `${DEVICE_ID}_temp`, deviceClass: "temperature", unit: "°C" },
  { key: "humidity", uniqueId: `${DEVICE_ID}_humidity`, deviceClass: "humidity", unit: "%" }
];

function publishDiscovery() {
  for (const sensor of HA_SENSORS) {
    // No `name`: Home Assistant names each sensor after its device class, in the
    // user's language ("Temperature", "Température"…), prefixed with the device name.
    const config = {
      unique_id: sensor.uniqueId,
      device_class: sensor.deviceClass,
      state_class: "measurement", // enables long-term statistics
      unit_of_measurement: sensor.unit,
      suggested_display_precision: 1,
      state_topic: MQTT_TOPIC,
      value_template: `{{ value_json.${sensor.key} }}`,
      availability_topic: AVAILABILITY_TOPIC,
      device: HA_DEVICE,
      origin: HA_ORIGIN
    };
    client.publish(
      `${MQTT_DISCOVERY_PREFIX}/sensor/${DEVICE_ID}/${sensor.key}/config`,
      JSON.stringify(config),
      { qos: 1, retain: true }
    );
  }
}

let lastTemperature = null;
let lastHumidity = null;

// A single message holding both values: each Home Assistant sensor reads its own
// key from it. Retained, so the last value is available as soon as Home Assistant
// restarts.
function publishState() {
  if (lastTemperature === null || lastHumidity === null) return;
  const payload = JSON.stringify({
    temperature: lastTemperature,
    humidity: lastHumidity
  });
  console.log("📡 MQTT publish:", payload);
  client.publish(MQTT_TOPIC, payload, { retain: true });
}

// Opens the probe through its fixed path (HID_PATH), checking that it really is an
// EL-USB-RT, or otherwise looks it up by VID/PID. The lookup returns the
// /dev/hidrawN name read from the host's sysfs, which must then exist under the
// same name inside the container; the fixed path avoids that constraint.
function openProbe() {
  if (HID_PATH) {
    const probe = new HID.HID(HID_PATH);
    const { vendorId, productId } = probe.getDeviceInfo();
    if (vendorId !== VID || productId !== PID) {
      probe.close();
      throw new Error(`${HID_PATH} is not a Lascar EL-USB-RT probe`);
    }
    return { probe, path: HID_PATH };
  }
  const info = HID.devices().find(d => d.vendorId === VID && d.productId === PID);
  if (!info) throw new Error("no 1781:0ec4 device found");
  return { probe: new HID.HID(info.path), path: info.path };
}

// Open the probe before connecting to MQTT: without a probe there is no point going further.
let device;
try {
  const opened = openProbe();
  device = opened.probe;
  console.log(`🔌 Probe opened: ${opened.path}`);
} catch (err) {
  console.error(`❌ Probe not found: ${err.message}`);
  process.exit(1);
}

const client = mqtt.connect(MQTT_URL, {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  // Published by the broker if the connection is lost without a clean shutdown
  will: { topic: AVAILABILITY_TOPIC, payload: "offline", qos: 1, retain: true }
});

client.on("connect", () => {
  console.log(`✅ MQTT connected (lascar2mqtt ${version})`);
  publishDiscovery();
  client.publish(AVAILABILITY_TOPIC, "online", { qos: 1, retain: true });
  publishState(); // restores the state after a reconnection
});

client.on("error", (err) => {
  console.error("❌ MQTT error:", err);
});

device.on("data", (data) => {
  const type = data[0];
  let changed = false;

  if (type === 0x02 && data.length >= 2) {
    const hum = data[1] / 2;
    if (hum >= 0 && hum <= 100) {
      if (hasChanged(lastHumidity, hum, HUM_THRESHOLD)) {
        lastHumidity = hum;
        changed = true;
        console.log(`💧 Humidity: ${hum.toFixed(1)} %`);
      }
    } else {
      console.warn(`⛔ Humidity out of range: ${hum}`);
    }
  }

  if (type === 0x03 && data.length >= 3) {
    const rawTemp = data.readInt16LE(1);
    const temp = (rawTemp - 2000) / 10;
    if (temp >= -10 && temp <= 60) {
      if (hasChanged(lastTemperature, temp, TEMP_THRESHOLD)) {
        lastTemperature = temp;
        changed = true;
        console.log(`🌡️ Temperature: ${temp.toFixed(1)} °C`);
      }
    } else {
      console.warn(`⛔ Temperature out of range: ${temp}`);
    }
  }

  if (changed) publishState();
});

// Clean shutdown: report "offline" to Home Assistant before exiting.
let stopping = false;
function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(exitCode), 3000).unref(); // if the broker does not answer
  if (!client.connected) {
    process.exit(exitCode);
    return;
  }
  client.publish(AVAILABILITY_TOPIC, "offline", { qos: 1, retain: true }, () => {
    client.end(false, () => process.exit(exitCode));
  });
}

// Probe unplugged or failing: exit so that Docker restarts the container.
device.on("error", (err) => {
  console.error("❌ HID error:", err);
  shutdown(1);
});

// docker stop / Ctrl+C
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
