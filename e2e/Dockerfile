# ---------------------------------------------------------
# sessionsnap E2E Test Image
# Node.js + Chromium — everything needed to run the full
# pipeline test without any external dependencies.
# ---------------------------------------------------------

FROM node:20-slim

# Install Chromium and its dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    fonts-liberation \
    fonts-noto-color-emoji \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libx11-xcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    xdg-utils \
    && rm -rf /var/lib/apt/lists/*

# Tell sessionsnap where Chromium lives
ENV CHROME_PATH=/usr/bin/chromium
ENV CI=true

WORKDIR /app

# Install dependencies first (layer cache)
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

# Copy source
COPY . .

# Run E2E test
CMD ["node", "--test", "e2e/test.js"]
