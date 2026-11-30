const HID = require("node-hid");
const mqtt = require("mqtt");
const { version } = require("./package.json");

// Sonde Lascar EL-USB-RT
const VID = 0x1781;
const PID = 0x0ec4;
// Chemin fixe de la sonde (ex. /dev/lascar, lien créé par la règle udev).
// Vide : recherche du périphérique par VID/PID.
const HID_PATH = process.env.HID_PATH || "";

const MQTT_URL = process.env.MQTT_URL || "mqtt://mqtt-broker:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "lascar/sensor";
const MQTT_DISCOVERY_PREFIX = process.env.MQTT_DISCOVERY_PREFIX || "homeassistant";
// "online" / "offline" (retenus) : Home Assistant affiche les capteurs
// indisponibles quand la passerelle est arrêtée.
const AVAILABILITY_TOPIC = `${MQTT_TOPIC}/status`;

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

// Auto-discovery Home Assistant. Les unique_id et les topics de configuration
// sont ceux des versions précédentes : les entités existantes et leur historique
// sont conservés.
const HA_DEVICE = {
  identifiers: [DEVICE_ID],
  name: "Sonde USB Lascar",
  manufacturer: "Lascar",
  model: "EL-USB-RT"
};

const HA_ORIGIN = {
  name: "lascar2mqtt",
  sw_version: version
};

const HA_SENSORS = [
  { key: "temperature", uniqueId: `${DEVICE_ID}_temp`, name: "Température", deviceClass: "temperature", unit: "°C" },
  { key: "humidity", uniqueId: `${DEVICE_ID}_humidity`, name: "Humidité", deviceClass: "humidity", unit: "%" }
];

function publishDiscovery() {
  for (const sensor of HA_SENSORS) {
    const config = {
      name: sensor.name, // affiché « Sonde USB Lascar Température » (nom de l'appareil + nom du capteur)
      unique_id: sensor.uniqueId,
      device_class: sensor.deviceClass,
      state_class: "measurement", // active les statistiques long terme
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

// Un seul message contenant les deux valeurs : chaque capteur Home Assistant
// y trouve sa clé. Retenu : la dernière valeur est disponible dès le
// redémarrage de Home Assistant.
function publishState() {
  if (lastTemperature === null || lastHumidity === null) return;
  const payload = JSON.stringify({
    temperature: lastTemperature,
    humidity: lastHumidity
  });
  console.log("📡 Envoi MQTT :", payload);
  client.publish(MQTT_TOPIC, payload, { retain: true });
}

// Ouvre la sonde par son chemin fixe (HID_PATH) en vérifiant qu'il s'agit bien
// d'une EL-USB-RT, ou à défaut la recherche par VID/PID. La recherche renvoie le
// nom /dev/hidrawN lu dans le sysfs de l'hôte, qui doit alors exister à
// l'identique dans le conteneur ; le chemin fixe évite cette contrainte.
function openProbe() {
  if (HID_PATH) {
    const probe = new HID.HID(HID_PATH);
    const { vendorId, productId } = probe.getDeviceInfo();
    if (vendorId !== VID || productId !== PID) {
      probe.close();
      throw new Error(`${HID_PATH} n'est pas une sonde Lascar EL-USB-RT`);
    }
    return { probe, path: HID_PATH };
  }
  const info = HID.devices().find(d => d.vendorId === VID && d.productId === PID);
  if (!info) throw new Error("aucun périphérique 1781:0ec4");
  return { probe: new HID.HID(info.path), path: info.path };
}

// Ouverture de la sonde avant la connexion MQTT : sans sonde, inutile d'aller plus loin.
let device;
try {
  const opened = openProbe();
  device = opened.probe;
  console.log(`🔌 Sonde ouverte : ${opened.path}`);
} catch (err) {
  console.error(`❌ Sonde non détectée : ${err.message}`);
  process.exit(1);
}

const client = mqtt.connect(MQTT_URL, {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  // Publié par le broker si la connexion est perdue sans arrêt propre
  will: { topic: AVAILABILITY_TOPIC, payload: "offline", qos: 1, retain: true }
});

client.on("connect", () => {
  console.log(`✅ MQTT connecté (lascar2mqtt ${version})`);
  publishDiscovery();
  client.publish(AVAILABILITY_TOPIC, "online", { qos: 1, retain: true });
  publishState(); // rétablit l'état après une reconnexion
});

client.on("error", (err) => {
  console.error("❌ Erreur MQTT :", err);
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

  if (changed) publishState();
});

// Arrêt propre : signale "offline" à Home Assistant avant de quitter.
let stopping = false;
function shutdown(exitCode) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(exitCode), 3000).unref(); // si le broker ne répond pas
  if (!client.connected) {
    process.exit(exitCode);
    return;
  }
  client.publish(AVAILABILITY_TOPIC, "offline", { qos: 1, retain: true }, () => {
    client.end(false, () => process.exit(exitCode));
  });
}

// Sonde débranchée ou en erreur : on quitte pour que Docker relance le conteneur.
device.on("error", (err) => {
  console.error("❌ Erreur HID :", err);
  shutdown(1);
});

// docker stop / Ctrl+C
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
