FROM node:18-slim

# Crée un dossier d'app
WORKDIR /app

# Dépendances système nécessaires à node-hid
RUN apt-get update && apt-get install -y \
    build-essential \
    libusb-1.0-0-dev \
    python3 \
 && rm -rf /var/lib/apt/lists/*

# Copie le code source
COPY package*.json ./
RUN npm install

COPY . .

# Lance le script principal
CMD ["node", "index.js"]