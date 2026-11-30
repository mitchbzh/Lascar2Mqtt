FROM node:22-slim

# Crée un dossier d'app
WORKDIR /app

# Bibliothèque requise par les binaires précompilés de node-hid 3
# (y compris la variante hidraw utilisée sous Linux)
RUN apt-get update && apt-get install -y --no-install-recommends libusb-1.0-0 \
 && rm -rf /var/lib/apt/lists/*

# Installe exactement les versions de package-lock.json.
# node-hid 3 fournit ses binaires précompilés : aucun outil de compilation requis.
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Lance le script principal
CMD ["node", "index.js"]
