export interface LatLng {
  lat: number;
  lng: number;
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function calculateBearingDeg(from: LatLng, to: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

export function shortestAngleDelta(currentDeg: number, targetDeg: number): number {
  let diff = ((targetDeg - currentDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

export function cardinalDirectionEs(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function parseRoutePolyline(jsonStr: string): [number, number][] {
  try {
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (pt): pt is [number, number] =>
          Array.isArray(pt) &&
          pt.length === 2 &&
          typeof pt[0] === 'number' &&
          typeof pt[1] === 'number'
      );
    }
  } catch {
    // ignore invalid polyline JSON
  }
  return [];
}

export function generateSessionCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'B';
  for (let i = 0; i < 5; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/**
 * Computes rear-camera heading (0..360 deg from North clockwise) and pitch (-45..45 deg)
 * independently of portrait vs. landscape orientation using W3C Z-X'-Y'' Euler angles.
 */
export function computeCameraOrientationFromEuler(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number
): { headingDeg: number; pitchDeg: number } {
  const deg2rad = Math.PI / 180;
  const a = alphaDeg * deg2rad;
  const b = betaDeg * deg2rad;
  const g = gammaDeg * deg2rad;

  const sA = Math.sin(a);
  const cA = Math.cos(a);
  const sB = Math.sin(b);
  const cB = Math.cos(b);
  const sG = Math.sin(g);
  const cG = Math.cos(g);

  // Rear camera look vector (0, 0, -1) rotated by Rz(alpha) * Rx(beta) * Ry(gamma) in ENU frame
  const fx = -(cA * sG + sA * sB * cG);
  const fy = -(sA * sG - cA * sB * cG);
  const fz = -(cB * cG);

  const headingDeg = ((Math.atan2(fx, fy) * 180) / Math.PI + 360) % 360;
  const clampedZ = Math.max(-1, Math.min(1, fz));
  const pitchDeg = Math.max(-45, Math.min(45, (Math.asin(clampedZ) * 180) / Math.PI));

  return { headingDeg, pitchDeg };
}

