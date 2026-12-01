FROM node:22-slim

# Application directory
WORKDIR /app

# Library required by the node-hid 3 prebuilt binaries
# (including the hidraw variant used on Linux)
RUN apt-get update && apt-get install -y --no-install-recommends libusb-1.0-0 \
 && rm -rf /var/lib/apt/lists/*

# Install the exact versions from package-lock.json.
# node-hid 3 ships prebuilt binaries: no build tools required.
COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Start the main script
CMD ["node", "index.js"]
