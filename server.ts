import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

interface AdsbAircraftPayload {
  hex: string;
  callsign: string;
  type: string;
  lat: number;
  lon: number;
  altFt: number;
  gsKt: number;
  trackDeg: number;
}

interface AdsbCacheEntry {
  expiresAt: number;
  source: 'adsb.lol' | 'fallback';
  aircraft: AdsbAircraftPayload[];
}

const adsbCache = new Map<string, AdsbCacheEntry>();

async function handleAdsbQuery(lat: number, lon: number): Promise<AdsbCacheEntry> {
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  const now = Date.now();
  const cached = adsbCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  try {
    const url = `https://api.adsb.lol/v2/lat/${lat.toFixed(3)}/lon/${lon.toFixed(3)}/dist/60`;
    const resp = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });

    if (!resp.ok) {
      const entry: AdsbCacheEntry = {
        expiresAt: now + (resp.status === 429 ? 20000 : 10000),
        source: 'fallback',
        aircraft: [],
      };
      adsbCache.set(key, entry);
      return entry;
    }

    const json = (await resp.json()) as { ac?: Array<Record<string, unknown>> };
    const rawList = Array.isArray(json.ac) ? json.ac : [];
    const aircraft: AdsbAircraftPayload[] = [];

    for (const ac of rawList) {
      if (aircraft.length >= 36) break;
      const acLat = Number(ac.lat);
      const acLon = Number(ac.lon);
      if (!Number.isFinite(acLat) || !Number.isFinite(acLon)) continue;

      const altRaw = ac.alt_baro === 'ground' ? 0 : Number(ac.alt_baro ?? ac.alt_geom ?? 3000);
      const altFt = Number.isFinite(altRaw) ? Math.max(0, Math.round(altRaw)) : 3000;
      const gsRaw = Number(ac.gs ?? 220);
      const gsKt = Number.isFinite(gsRaw) ? Math.max(0, Math.round(gsRaw)) : 220;
      const trkRaw = Number(ac.track ?? 0);
      const trackDeg = Number.isFinite(trkRaw) ? ((trkRaw % 360) + 360) % 360 : 0;
      const callsign = String(ac.flight ?? ac.r ?? ac.hex ?? 'TFC').trim() || 'TFC';

      aircraft.push({
        hex: String(ac.hex ?? aircraft.length),
        callsign: callsign.slice(0, 10),
        type: String(ac.t ?? 'JET').slice(0, 8),
        lat: acLat,
        lon: acLon,
        altFt,
        gsKt,
        trackDeg,
      });
    }

    const entry: AdsbCacheEntry = {
      expiresAt: now + 9000,
      source: 'adsb.lol',
      aircraft,
    };
    adsbCache.set(key, entry);
    if (adsbCache.size > 48) {
      const oldest = adsbCache.keys().next().value;
      if (oldest) adsbCache.delete(oldest);
    }
    return entry;
  } catch {
    const entry: AdsbCacheEntry = {
      expiresAt: now + 10000,
      source: 'fallback',
      aircraft: [],
    };
    adsbCache.set(key, entry);
    return entry;
  }
}

async function startServer() {
  const app = express();

  app.get('/api/adsb', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      res.status(400).json({ error: 'Invalid lat/lon query parameters' });
      return;
    }

    const result = await handleAdsbQuery(lat, lon);
    res.setHeader('Cache-Control', 'public, max-age=8');
    res.json({
      source: result.source,
      aircraft: result.aircraft,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Flight simulator server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
