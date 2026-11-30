FROM node:22-slim

# Crée un dossier d'app
WORKDIR /app

# Installe exactement les versions de package-lock.json.
# node-hid 3 fournit ses binaires précompilés : aucun outil de compilation requis.
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Lance le script principal
CMD ["node", "index.js"]
