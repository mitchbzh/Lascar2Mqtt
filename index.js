const HID = require("node-hid");
const mqtt = require("mqtt");

const VID = 0x1781;
const PID = 0x0ec4;

const MQTT_URL = process.env.MQTT_URL || "mqtt://mqtt-broker:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "lascar/sensor";
const MQTT_DISCOVERY_PREFIX = process.env.MQTT_DISCOVERY_PREFIX || "homeassistant";

const DEVICE_ID = "lascar_usb_probe";
const MQTT_USERNAME = process.env.MQTT_USERNAME || undefined;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || undefined;

// Variation minimale avant publication (0 = publier à chaque lecture)
const TEMP_THRESHOLD = readThreshold("TEMP_THRESHOLD", 0.1); // °C
const HUM_THRESHOLD = readThreshold("HUM_THRESHOLD", 2); // %

// Tolérance de comparaison : en virgule flottante, 21.2 + 0.1 ne vaut pas
// exactement 21.3, ce qui faisait ignorer environ un tiers des variations de 0,1 °C.
const EPSILON = 1e-9;

function readThreshold(name, defaultValue) {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? defaultValue : Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`❌ ${name} invalide : ${raw}`);
    process.exit(1);
  }
  return value;
}

// Première valeur (previous === null) toujours prise en compte.
function hasChanged(previous, current, threshold) {
  return previous === null || Math.abs(current - previous) >= threshold - EPSILON;
}

// Ouverture de la sonde avant la connexion MQTT : sans sonde, inutile d'aller plus loin.
const deviceInfo = HID.devices().find(d => d.vendorId === VID && d.productId === PID);
if (!deviceInfo) {
  console.error("❌ Sonde non détectée");
  process.exit(1);
}

const device = new HID.HID(deviceInfo.path);

const client = mqtt.connect(MQTT_URL, {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD
});

client.on("connect", () => {
  console.log("✅ MQTT connecté");

  // Déclarations Home Assistant auto-discovery
  const tempConfig = {
    name: "Lascar Température",
    unique_id: DEVICE_ID + "_temp",
    device_class: "temperature",
    unit_of_measurement: "°C",
    state_topic: MQTT_TOPIC,
    value_template: "{{ value_json.temperature }}",
    device: {
      identifiers: [DEVICE_ID],
      name: "Sonde USB Lascar",
      manufacturer: "Lascar",
      model: "EL-USB-RT"
    }
  };

  const humConfig = {
    name: "Lascar Humidité",
    unique_id: DEVICE_ID + "_humidity",
    device_class: "humidity",
    unit_of_measurement: "%",
    state_topic: MQTT_TOPIC,
    value_template: "{{ value_json.humidity }}",
    device: {
      identifiers: [DEVICE_ID],
      name: "Sonde USB Lascar",
      manufacturer: "Lascar",
      model: "EL-USB-RT"
    }
  };

  client.publish(`${MQTT_DISCOVERY_PREFIX}/sensor/${DEVICE_ID}/temperature/config`, JSON.stringify(tempConfig), { retain: true });
  client.publish(`${MQTT_DISCOVERY_PREFIX}/sensor/${DEVICE_ID}/humidity/config`, JSON.stringify(humConfig), { retain: true });
});

let lastTemperature = null;
let lastHumidity = null;

device.on("data", (data) => {
  const type = data[0];
  let changed = false;

  if (type === 0x02 && data.length >= 2) {
    const hum = data[1] / 2;
    if (hum >= 0 && hum <= 100) {
      if (hasChanged(lastHumidity, hum, HUM_THRESHOLD)) {
        lastHumidity = hum;
        changed = true;
        console.log(`💧 Humidité : ${hum.toFixed(1)} %`);
      }
    } else {
      console.warn(`⛔ Humidité hors plage : ${hum}`);
    }
  }

  if (type === 0x03 && data.length >= 3) {
    const rawTemp = data.readInt16LE(1);
    const temp = (rawTemp - 2000) / 10;
    if (temp >= -10 && temp <= 60) {
      if (hasChanged(lastTemperature, temp, TEMP_THRESHOLD)) {
        lastTemperature = temp;
        changed = true;
        console.log(`🌡️ Température : ${temp.toFixed(1)} °C`);
      }
    } else {
      console.warn(`⛔ Température hors plage : ${temp}`);
    }
  }

  // Un seul message contenant les deux valeurs : chaque capteur Home Assistant
  // y trouve sa clé (value_json.temperature / value_json.humidity).
  if (changed && lastTemperature !== null && lastHumidity !== null) {
    const payload = JSON.stringify({
      temperature: lastTemperature,
      humidity: lastHumidity
    });
    console.log("📡 Envoi MQTT :", payload);
    client.publish(MQTT_TOPIC, payload);
  }
});

// Sonde débranchée ou en erreur : on quitte pour que Docker relance le conteneur.
device.on("error", err => {
  console.error("❌ Erreur HID :", err);
  process.exit(1);
});
client.on("error", (err) => {
  console.error("❌ Erreur MQTT :", err);
});
