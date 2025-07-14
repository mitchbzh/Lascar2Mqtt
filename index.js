const HID = require("node-hid");
const mqtt = require("mqtt");

const VID = 0x1781;
const PID = 0x0ec4;

const MQTT_URL = process.env.MQTT_URL || "mqtt://mqtt-broker:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "lascar/sensor";
const MQTT_DISCOVERY_PREFIX = process.env.MQTT_DISCOVERY_PREFIX || "homeassistant";

const DEVICE_ID = "lascar_usb_probe";
const MQTT_USERNAME = process.env.MQTT_USERNAME;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD;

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

const deviceInfo = HID.devices().find(d => d.vendorId === VID && d.productId === PID);
if (!deviceInfo) {
  console.error("❌ Sonde non détectée");
  process.exit(1);
}

const device = new HID.HID(deviceInfo.path);

let lastTemperature = null;
let lastHumidity = null;
let TemperatureChange = true;
let HumidityChange = true;

device.on("data", (data) => {
  //const hex = data.toString("hex");
  //console.log("📦 Données reçues :", hex);

  const type = data[0];

  if (type === 0x02 && data.length >= 2) {
    const hum = data[1] / 2;
    if (hum >= 0 && hum <= 100) {
      if (hum >= lastHumidity + 5 || hum <= lastHumidity - 5){
        lastHumidity = hum;
        HumidityChange=true;
        console.log(`💧 Humidité : ${hum.toFixed(1)} %`);
      }
    } else {
        console.warn(`⛔ Humidité hors plage : ${hum}`);
    }
  }

  if (type === 0x03 && data.length >= 3) {
    const rawTemp = data.readInt16LE(1);
    const temp = (rawTemp -2000) / 10;
    if (temp >= -10 && temp <= 60) {
      if (temp >= lastTemperature + 0.5 || temp <= lastTemperature - 0.5){
        lastTemperature = temp;
        TemperatureChange = true;
        console.log(`🌡️ Température : ${temp.toFixed(1)} °C`);
      }
    } else {
        console.warn(`⛔ Température hors plage : ${temp}`);
    }
  }

  if (lastTemperature !== null && lastHumidity !== null) {
    if (TemperatureChange === true || HumidityChange === true){    
      if (TemperatureChange === true){
        TemperatureChange = false;
        let payload = JSON.stringify({
          temperature: lastTemperature
        });
        console.log("📡 Envoi MQTT :", payload);
        client.publish(MQTT_TOPIC, payload);
      }
      if (HumidityChange === true){
        HumidityChange = false;
        let payload = JSON.stringify({
          humidity: lastHumidity
        });
        console.log("📡 Envoi MQTT :", payload);
        client.publish(MQTT_TOPIC, payload);
      }
    }
  }
});

device.on("error", err => {
  console.error("❌ Erreur HID :", err);
});
client.on('error', (err) => {
  console.error('❌ Erreur MQTT :', err);
});
