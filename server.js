import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  BARILOCHE_BUILDINGS,
  BARILOCHE_CITY,
  BARILOCHE_PHOTOS,
  BARILOCHE_TOURS,
  BOOTSTRAP_ADMIN_EMAIL,
} from './shared/barilocheSeed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));

let adminApp = null;
let adminDb = null;
let adminAuth = null;

try {
  adminApp = getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });
  adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
  adminAuth = getAuth(adminApp);
} catch (err) {
  console.warn('Firebase Admin init deferred:', err?.message || err);
}

async function seedBarilocheIfEmpty(force = false) {
  if (!adminDb) return { seeded: false, reason: 'admin-db-unavailable' };
  const cityRef = adminDb.collection('cities').doc(BARILOCHE_CITY.id);
  const snap = await cityRef.get();

  if (snap.exists && !force) {
    // Upgrade existing seeded Bariloche tours if they still hold old short estimated polylines (<20 pts)
    let upgradedTours = 0;
    for (const t of BARILOCHE_TOURS) {
      const tourRef = adminDb.collection('tours').doc(t.id);
      const tourSnap = await tourRef.get();
      if (tourSnap.exists) {
        const existingJson = tourSnap.data()?.routePolylineJson || '[]';
        let ptsCount = 0;
        try {
          const parsed = JSON.parse(existingJson);
          if (Array.isArray(parsed)) ptsCount = parsed.length;
        } catch {
          ptsCount = 0;
        }
        if (ptsCount < 20) {
          await tourRef.update({
            routePolylineJson: t.routePolylineJson,
            distanceKm: t.distanceKm,
            durationMin: t.durationMin,
            description: t.description,
            updatedAt: new Date().toISOString(),
          });
          upgradedTours += 1;
        }
      }
    }
    return { seeded: false, reason: 'already-exists', upgradedTours };
  }

  const batch = adminDb.batch();
  const { id: cityId, ...cityData } = BARILOCHE_CITY;
  batch.set(cityRef, cityData, { merge: true });

  for (const b of BARILOCHE_BUILDINGS) {
    const { id, ...data } = b;
    batch.set(adminDb.collection('buildings').doc(id), data, { merge: true });
  }
  for (const p of BARILOCHE_PHOTOS) {
    const { id, ...data } = p;
    batch.set(adminDb.collection('historicalPhotos').doc(id), data, { merge: true });
  }
  for (const t of BARILOCHE_TOURS) {
    const { id, ...data } = t;
    batch.set(adminDb.collection('tours').doc(id), data, { merge: true });
  }

  await batch.commit();
  return {
    seeded: true,
    counts: {
      cities: 1,
      buildings: BARILOCHE_BUILDINGS.length,
      photos: BARILOCHE_PHOTOS.length,
      tours: BARILOCHE_TOURS.length,
    },
  };
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

function simplifyPolyline(pts, epsilon = 0.00008) {
  if (pts.length <= 250) return pts;
  const perpDist = (pt, a, b) => {
    const [y, x] = pt;
    const [y1, x1] = a;
    const [y2, x2] = b;
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
  };
  const rdp = (arr) => {
    if (arr.length <= 2) return arr;
    let maxD = 0;
    let idx = 0;
    for (let i = 1; i < arr.length - 1; i += 1) {
      const d = perpDist(arr[i], arr[0], arr[arr.length - 1]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > epsilon) {
      const left = rdp(arr.slice(0, idx + 1));
      const right = rdp(arr.slice(idx));
      return left.slice(0, -1).concat(right);
    }
    return [arr[0], arr[arr.length - 1]];
  };
  return rdp(pts);
}

const app = express();
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: 'epoca-ar' });
});

app.post('/api/route', async (req, res) => {
  const waypoints = req.body?.waypoints;
  if (!Array.isArray(waypoints) || waypoints.length < 2 || waypoints.length > 25) {
    return res.status(400).json({ error: 'Se requieren entre 2 y 25 paradas válidas.' });
  }

  const valid = waypoints.every(
    (w) =>
      w &&
      typeof w.lat === 'number' &&
      typeof w.lng === 'number' &&
      w.lat >= -90 &&
      w.lat <= 90 &&
      w.lng >= -180 &&
      w.lng <= 180
  );
  if (!valid) {
    return res.status(400).json({ error: 'Coordenadas inválidas.' });
  }

  let straightKm = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    straightKm += haversineKm(waypoints[i - 1], waypoints[i]);
  }

  const requestedProfile = req.body?.profile;
  const useDriving = requestedProfile === 'car' || (requestedProfile !== 'foot' && straightKm > 8);
  const coordStr = waypoints.map((w) => `${w.lng},${w.lat}`).join(';');

  const endpoints = useDriving
    ? [
        `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordStr}?overview=full&geometries=geojson`,
        `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`,
      ]
    : [
        `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coordStr}?overview=full&geometries=geojson`,
        `https://router.project-osrm.org/route/v1/foot/${coordStr}?overview=full&geometries=geojson`,
      ];

  for (const osrmUrl of endpoints) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const response = await fetch(osrmUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'EpocaAR-TourismPWA/1.0' },
      });
      clearTimeout(timeout);

      if (response.ok) {
        const json = await response.json();
        const route = json?.routes?.[0];
        if (route?.geometry?.coordinates?.length >= 2) {
          const rawCoords = route.geometry.coordinates.map(([lng, lat]) => [
            Number(lat.toFixed(5)),
            Number(lng.toFixed(5)),
          ]);
          const coordinates = simplifyPolyline(rawCoords);
          const distanceKm = Number((route.distance / 1000).toFixed(2));
          const durationMin = Math.max(5, Math.round(route.duration / 60));
          return res.json({ coordinates, distanceKm, durationMin, source: 'osrm' });
        }
      }
    } catch (err) {
      console.warn('Street router attempt failed:', osrmUrl, err?.message || err);
    }
  }

  const walkingKm = Number((straightKm * 1.18).toFixed(2));
  const durationMin = Math.max(5, Math.round((walkingKm / 4.2) * 60));
  const coordinates = waypoints.map((w) => [Number(w.lat.toFixed(5)), Number(w.lng.toFixed(5))]);
  return res.json({ coordinates, distanceKm: walkingKm, durationMin, source: 'direct' });
});

app.post('/api/admin/seed-bariloche', async (req, res) => {
  if (!adminAuth || !adminDb) {
    return res.status(503).json({ error: 'Servicio administrativo no disponible.' });
  }
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!token) {
    return res.status(401).json({ error: 'Token de autenticación requerido.' });
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const isBootstrap =
      decoded.email === BOOTSTRAP_ADMIN_EMAIL && decoded.email_verified === true;
    let isAdmin = isBootstrap;
    if (!isAdmin) {
      const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
      isAdmin = userSnap.exists && userSnap.data()?.role === 'admin';
    }
    if (!isAdmin) {
      return res.status(403).json({ error: 'Se requiere rol de administrador.' });
    }
    const result = await seedBarilocheIfEmpty(true);
    return res.json(result);
  } catch (err) {
    console.error('Seed endpoint error:', err);
    return res.status(401).json({ error: 'No se pudo verificar la sesión.' });
  }
});

const distDir = path.join(__dirname, 'dist');
app.use(
  express.static(distDir, {
    setHeaders(res, filePath) {
      if (
        filePath.endsWith('sw.js') ||
        filePath.endsWith('manifest.webmanifest') ||
        filePath.endsWith('index.html')
      ) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (filePath.includes(`${path.sep}mediapipe${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

app.get('*', (_req, res) => {
  const indexFile = path.join(distDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(indexFile);
  } else {
    res.status(503).send('Build not found. Run npm run build first.');
  }
});

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`Época AR running at http://localhost:${port}`);
  if (process.env.K_SERVICE) {
    seedBarilocheIfEmpty(false)
      .then((res) => console.log('Startup Bariloche seed check:', JSON.stringify(res)))
      .catch((err) => console.warn('Startup seed skipped:', err?.message || err));
  }
});
