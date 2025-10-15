services:
  lascar-sensor:
    container_name: lascar2mqtt
    image: lascar2mqtt:latest
    devices:
      - "/dev/hidraw1:/dev/hidraw1"
    environment:
      - NODE_ENV=production
      - MQTT_USERNAME=user
      - MQTT_PASSWORD=password
      - MQTT_URL=mqtt://192.168.1.xxx:1883
      - MQTT_TOPIC=lascar/sensor
      - MQTT_DISCOVERY_PREFIX=homeassistant
