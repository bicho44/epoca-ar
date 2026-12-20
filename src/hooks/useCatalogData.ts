import { useEffect, useState, useCallback } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { Building, City, HistoricalPhoto, Tour } from '../types';
import {
  BARILOCHE_BUILDINGS,
  BARILOCHE_CITY,
  BARILOCHE_PHOTOS,
  BARILOCHE_TOURS,
} from '../../shared/barilocheSeed.js';

export function useCatalogData(isAdmin: boolean) {
  const [cities, setCities] = useState<City[]>([]);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [photos, setPhotos] = useState<HistoricalPhoto[]>([]);
  const [tours, setTours] = useState<Tour[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    let loadedMask = 0;
    const markLoaded = (bit: number) => {
      loadedMask |= bit;
      if (loadedMask === 15) setLoading(false);
    };

    const qCities = isAdmin
      ? collection(db, 'cities')
      : query(collection(db, 'cities'), where('isPublished', '==', true));

    const qBuildings = isAdmin
      ? collection(db, 'buildings')
      : query(collection(db, 'buildings'), where('isPublished', '==', true));

    const qPhotos = isAdmin
      ? collection(db, 'historicalPhotos')
      : query(collection(db, 'historicalPhotos'), where('isPublished', '==', true));

    const qTours = isAdmin
      ? collection(db, 'tours')
      : query(collection(db, 'tours'), where('isPublished', '==', true));

    const unsubs: Unsubscribe[] = [];

    unsubs.push(
      onSnapshot(
        qCities,
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<City, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name));
          setCities(items);
          markLoaded(1);
        },
        (err) => {
          setError('No se pudieron cargar las ciudades.');
          markLoaded(1);
          try {
            handleFirestoreError(err, OperationType.LIST, 'cities');
          } catch {
            // logged
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        qBuildings,
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Building, 'id'>) }))
            .sort((a, b) => a.yearBuilt - b.yearBuilt);
          setBuildings(items);
          markLoaded(2);
        },
        (err) => {
          setError('No se pudieron cargar los edificios históricos.');
          markLoaded(2);
          try {
            handleFirestoreError(err, OperationType.LIST, 'buildings');
          } catch {
            // logged
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        qPhotos,
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<HistoricalPhoto, 'id'>) }))
            .sort((a, b) => a.year - b.year || a.order - b.order);
          setPhotos(items);
          markLoaded(4);
        },
        (err) => {
          setError('No se pudieron cargar las fotos históricas.');
          markLoaded(4);
          try {
            handleFirestoreError(err, OperationType.LIST, 'historicalPhotos');
          } catch {
            // logged
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        qTours,
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Tour, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name));
          setTours(items);
          markLoaded(8);
        },
        (err) => {
          setError('No se pudieron cargar los recorridos.');
          markLoaded(8);
          try {
            handleFirestoreError(err, OperationType.LIST, 'tours');
          } catch {
            // logged
          }
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isAdmin]);

  const seedBarilocheClient = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const now = new Date().toISOString();
    const batch = writeBatch(db);

    const existingCity = cities.find((c) => c.id === BARILOCHE_CITY.id);
    const { id: cityId, ...cityData } = BARILOCHE_CITY;
    batch.set(
      doc(db, 'cities', cityId),
      {
        ...cityData,
        createdBy: existingCity?.createdBy || uid,
        createdAt: existingCity?.createdAt || now,
        updatedAt: now,
      },
      { merge: true }
    );

    for (const b of BARILOCHE_BUILDINGS) {
      const existingB = buildings.find((item) => item.id === b.id);
      const { id, ...data } = b;
      batch.set(
        doc(db, 'buildings', id),
        {
          ...data,
          createdBy: existingB?.createdBy || uid,
          createdAt: existingB?.createdAt || now,
          updatedAt: now,
        },
        { merge: true }
      );
    }
    for (const p of BARILOCHE_PHOTOS) {
      const { id, ...data } = p;
      batch.set(
        doc(db, 'historicalPhotos', id),
        { ...data, calibratedBy: uid, updatedAt: now },
        { merge: true }
      );
    }
    for (const t of BARILOCHE_TOURS) {
      const existingT = tours.find((item) => item.id === t.id);
      const { id, ...data } = t;
      batch.set(
        doc(db, 'tours', id),
        {
          ...data,
          createdBy: existingT?.createdBy || uid,
          createdAt: existingT?.createdAt || now,
          updatedAt: now,
        },
        { merge: true }
      );
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'cities/bariloche');
    }
  }, [cities, buildings, tours]);

  return { cities, buildings, photos, tours, loading, error, seedBarilocheClient };
}
