# TruthCheck production image: Node 22 (node:sqlite) + Python 3 for the image/video forensics worker.
# Used by Render (render.yaml) and works anywhere Docker runs:
#   docker build -t truthcheck .
#   docker run -p 10000:10000 -v truthcheck-data:/data --env-file .env truthcheck

# ---------- build: front end (Vite) + bundled server (esbuild) ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv libglib2.0-0 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Python packages for ELA / noise analysis / video key frames (OpenCV, NumPy, PyWavelets) and C2PA checks
ENV VIRTUAL_ENV=/opt/venv
ENV PATH=/opt/venv/bin:$PATH
COPY requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/venv && pip install --no-cache-dir --retries 10 --timeout 120 -r /tmp/requirements.txt

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
COPY server/*.py server/c2pa_trust_anchors.pem ./server/

# The database lives on a persistent disk mounted at /data (see render.yaml); without it data is lost on redeploy
ENV NODE_ENV=production \
    PORT=10000 \
    TRUTHCHECK_DB_PATH=/data/truthcheck.db \
    PYTHON_BIN=/opt/venv/bin/python
RUN mkdir -p /data
EXPOSE 10000
CMD ["node", "dist/server.cjs"]
