export function registerServiceWorker(): void {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          reg.update().catch(() => {});
        })
        .catch((err) => {
          console.warn('Service worker registration skipped:', err);
        });
    });
  }
}

export async function cacheTourOffline(
  tourId: string,
  mediaUrls: string[]
): Promise<{ ok: boolean; cachedCount: number }> {
  const uniqueUrls = Array.from(
    new Set(mediaUrls.filter((u) => typeof u === 'string' && u.length > 0 && !u.startsWith('data:')))
  );

  try {
    if ('caches' in window) {
      const cache = await caches.open('epoca-ar-media-v2');
      let cachedCount = 0;
      await Promise.all(
        uniqueUrls.map(async (url) => {
          try {
            const res = await fetch(url);
            if (res.ok) {
              await cache.put(url, res.clone());
              cachedCount += 1;
            }
          } catch {
            // external CORS URLs may fail direct cache put; ignore safely
          }
        })
      );

      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: 'CACHE_TOUR_MEDIA',
          tourId,
          urls: uniqueUrls,
        });
      }

      return { ok: true, cachedCount };
    }
  } catch (err) {
    console.warn('Offline caching error:', err);
  }
  return { ok: false, cachedCount: 0 };
}
