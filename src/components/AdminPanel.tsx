import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Camera,
  Clock,
  Globe2,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  Save,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { calculateBearingDeg, haversineMeters, parseRoutePolyline } from '../lib/geo';
import { compressImageFileToDataUrl } from '../lib/imageCompression';
import type {
  Building,
  City,
  GuidePreset,
  HistoricalPhoto,
  Tour,
  TourDifficulty,
  UserInvite,
  UserProfile,
  UserRole,
} from '../types';
import { CoordinatePickerMap } from './HeritageMap';
import { FormattedText } from './FormattedText';
import { RichTextEditor } from './RichTextEditor';

interface AdminPanelProps {
  adminUid: string;
  adminEmail?: string;
  cities: City[];
  buildings: Building[];
  photos: HistoricalPhoto[];
  tours: Tour[];
  onOpenFieldCalibrator: (building: Building, photo: HistoricalPhoto) => void;
  onSeedDemoData: () => Promise<void>;
}

type AdminTab = 'buildings' | 'photos' | 'tours' | 'cities' | 'users';

const ROLE_LABELS: Record<UserRole, string> = {
  usuario: 'Usuario (Turista)',
  guia: 'Guía (Tours en vivo)',
  admin: 'Administrador',
};

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function slugId(prefix: string, name: string): string {
  const clean = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 36);
  return `${prefix}-${clean || 'item'}-${Date.now().toString(36).slice(-4)}`;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  adminUid,
  adminEmail = '',
  cities,
  buildings,
  photos,
  tours,
  onOpenFieldCalibrator,
  onSeedDemoData,
}) => {
  const [tab, setTab] = useState<AdminTab>('buildings');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  // Users & pre-assigned invites (only subscribed when AdminPanel renders for verified Admin)
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invites, setInvites] = useState<UserInvite[]>([]);

  const isBootstrapCurrent =
    adminEmail.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

  useEffect(() => {
    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserProfile)
          .sort((a, b) => a.email.localeCompare(b.email));
        setUsers(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'users');
        } catch {
          // logged
        }
      }
    );

    const unsubInvites = onSnapshot(
      collection(db, 'userInvites'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserInvite)
          .sort((a, b) => a.email.localeCompare(b.email));
        setInvites(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'userInvites');
        } catch {
          // logged
        }
      }
    );

    return () => {
      unsubUsers();
      unsubInvites();
    };
  }, []);

  const registeredEmails = useMemo(
    () => new Set(users.map((u) => u.email.trim().toLowerCase())),
    [users]
  );

  const pendingInvites = useMemo(
    () => invites.filter((inv) => !registeredEmails.has(inv.email.trim().toLowerCase())),
    [invites, registeredEmails]
  );

  const flash = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 4000);
  };

  // ---------------- BUILDING FORM STATE ----------------
  const defaultCityId = cities[0]?.id || 'bariloche';
  const [editingBuildingId, setEditingBuildingId] = useState<string | null>(null);
  const [bForm, setBForm] = useState({
    cityId: defaultCityId,
    name: '',
    address: '',
    lat: cities[0]?.centerLat || -41.13347,
    lng: cities[0]?.centerLng || -71.31036,
    yearBuilt: 1940,
    architect: '',
    style: '',
    summary: '',
    curiositiesText: '',
    tagsText: '',
    coverPhotoUrl: '/images/bariloche/centro-civico-1940.jpg',
    isPublished: true,
  });

  const loadBuildingToForm = (b: Building) => {
    setEditingBuildingId(b.id);
    setBForm({
      cityId: b.cityId,
      name: b.name,
      address: b.address,
      lat: b.lat,
      lng: b.lng,
      yearBuilt: b.yearBuilt,
      architect: b.architect,
      style: b.style,
      summary: b.summary,
      curiositiesText: b.curiosities.join('\n'),
      tagsText: b.tags.join(', '),
      coverPhotoUrl: b.coverPhotoUrl,
      isPublished: b.isPublished,
    });
  };

  const resetBuildingForm = () => {
    const c = cities[0];
    setEditingBuildingId(null);
    setBForm({
      cityId: c?.id || 'bariloche',
      name: '',
      address: '',
      lat: c?.centerLat || -41.13347,
      lng: c?.centerLng || -71.31036,
      yearBuilt: 1940,
      architect: '',
      style: '',
      summary: '',
      curiositiesText: '',
      tagsText: '',
      coverPhotoUrl: '/images/bariloche/centro-civico-1940.jpg',
      isPublished: true,
    });
  };

  const saveBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bForm.name.trim()) return;
    const now = new Date().toISOString();
    const id = editingBuildingId || slugId('bld', bForm.name);
    const existing = buildings.find((b) => b.id === id);

    const payload = {
      cityId: bForm.cityId || defaultCityId,
      name: bForm.name.trim(),
      address: bForm.address.trim() || 'Dirección a confirmar',
      lat: Number(bForm.lat),
      lng: Number(bForm.lng),
      yearBuilt: Number(bForm.yearBuilt) || 1900,
      architect: bForm.architect.trim() || 'Autor desconocido',
      style: bForm.style.trim() || 'Arquitectura histórica',
      summary: bForm.summary.trim() || 'Reseña histórica en preparación.',
      curiosities: bForm.curiositiesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10),
      tags: bForm.tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10),
      coverPhotoUrl: bForm.coverPhotoUrl.trim() || '/images/bariloche/centro-civico-1940.jpg',
      isPublished: bForm.isPublished,
      createdBy: existing?.createdBy || adminUid,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'buildings', id), payload, { merge: true });
      flash(editingBuildingId ? 'Edificio actualizado' : 'Edificio creado en la base de datos');
      resetBuildingForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `buildings/${id}`);
    }
  };

  const removeBuilding = async (id: string) => {
    if (!window.confirm('¿Eliminar este edificio histórico?')) return;
    try {
      await deleteDoc(doc(db, 'buildings', id));
      flash('Edificio eliminado');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `buildings/${id}`);
    }
  };

  // ---------------- HISTORICAL PHOTO + AR CALIBRATION STATE ----------------
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [photoPickMode, setPhotoPickMode] = useState<'vantage' | 'target'>('vantage');
  const [pForm, setPForm] = useState({
    buildingId: buildings[0]?.id || '',
    title: '',
    year: 1940,
    eraLabel: '1940 · Archivo',
    description: '',
    credit: '',
    imageUrl: '',
    vantageLat: (buildings[0]?.lat || -41.13347) + 0.00025,
    vantageLng: (buildings[0]?.lng || -71.31036) + 0.0004,
    targetLat: buildings[0]?.lat || -41.13347,
    targetLng: buildings[0]?.lng || -71.31036,
    azimuthDeg: 255,
    pitchDeg: 4,
    rollDeg: 0,
    fovDeg: 58,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    perspectiveSkewX: 0,
    perspectiveSkewY: 0,
    guidePreset: 'tower' as GuidePreset,
    order: 1,
    isPublished: true,
  });

  useEffect(() => {
    if (!pForm.buildingId && buildings.length > 0) {
      const b = buildings[0];
      setPForm((prev) => ({
        ...prev,
        buildingId: b.id,
        targetLat: b.lat,
        targetLng: b.lng,
        vantageLat: Number((b.lat + 0.00025).toFixed(6)),
        vantageLng: Number((b.lng + 0.0004).toFixed(6)),
      }));
    }
  }, [buildings, pForm.buildingId]);

  const loadPhotoToForm = (p: HistoricalPhoto) => {
    setEditingPhotoId(p.id);
    setPForm({
      buildingId: p.buildingId,
      title: p.title,
      year: p.year,
      eraLabel: p.eraLabel,
      description: p.description,
      credit: p.credit,
      imageUrl: p.imageUrl,
      vantageLat: p.vantageLat,
      vantageLng: p.vantageLng,
      targetLat: p.targetLat,
      targetLng: p.targetLng,
      azimuthDeg: p.azimuthDeg,
      pitchDeg: p.pitchDeg,
      rollDeg: p.rollDeg,
      fovDeg: p.fovDeg,
      scale: p.scale,
      offsetX: p.offsetX,
      offsetY: p.offsetY,
      perspectiveSkewX: p.perspectiveSkewX,
      perspectiveSkewY: p.perspectiveSkewY,
      guidePreset: p.guidePreset,
      order: p.order,
      isPublished: p.isPublished,
    });
  };

  const resetPhotoForm = () => {
    const b = buildings.find((item) => item.id === pForm.buildingId) || buildings[0];
    setEditingPhotoId(null);
    const tLat = b?.lat || -41.13347;
    const tLng = b?.lng || -71.31036;
    const vLat = Number((tLat + 0.00025).toFixed(6));
    const vLng = Number((tLng + 0.0004).toFixed(6));
    setPForm({
      buildingId: b?.id || '',
      title: '',
      year: 1940,
      eraLabel: '1940 · Archivo',
      description: '',
      credit: '',
      imageUrl: '',
      vantageLat: vLat,
      vantageLng: vLng,
      targetLat: tLat,
      targetLng: tLng,
      azimuthDeg: calculateBearingDeg({ lat: vLat, lng: vLng }, { lat: tLat, lng: tLng }),
      pitchDeg: 4,
      rollDeg: 0,
      fovDeg: 58,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      perspectiveSkewX: 0,
      perspectiveSkewY: 0,
      guidePreset: 'facade',
      order: 1,
      isPublished: true,
    });
  };

  const handlePhotoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPForm((prev) => ({ ...prev, imageUrl: compressed }));
      flash('Foto comprimida y lista para guardar');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'No se pudo procesar la foto');
    }
  };

  const handleBuildingCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 960, 0.72);
      setBForm((prev) => ({ ...prev, coverPhotoUrl: compressed }));
      flash('Portada optimizada');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Error al comprimir portada');
    }
  };

  const savePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = buildings.find((item) => item.id === pForm.buildingId);
    if (!b || !pForm.title.trim() || !pForm.imageUrl.trim()) {
      flash('Completá edificio, título e imagen histórica.');
      return;
    }
    const id = editingPhotoId || slugId('photo', `${pForm.year}-${pForm.title}`);
    const payload: Omit<HistoricalPhoto, 'id'> = {
      buildingId: b.id,
      cityId: b.cityId,
      title: pForm.title.trim(),
      year: Number(pForm.year) || 1940,
      eraLabel: pForm.eraLabel.trim() || `${pForm.year}`,
      description: pForm.description.trim() || 'Fotografía histórica de archivo.',
      credit: pForm.credit.trim() || 'Archivo local',
      imageUrl: pForm.imageUrl.trim(),
      vantageLat: Number(pForm.vantageLat),
      vantageLng: Number(pForm.vantageLng),
      targetLat: Number(pForm.targetLat),
      targetLng: Number(pForm.targetLng),
      azimuthDeg: Number(pForm.azimuthDeg),
      pitchDeg: Number(pForm.pitchDeg),
      rollDeg: Number(pForm.rollDeg),
      fovDeg: Number(pForm.fovDeg),
      scale: Number(pForm.scale),
      offsetX: Number(pForm.offsetX),
      offsetY: Number(pForm.offsetY),
      perspectiveSkewX: Number(pForm.perspectiveSkewX),
      perspectiveSkewY: Number(pForm.perspectiveSkewY),
      guidePreset: pForm.guidePreset,
      order: Number(pForm.order) || 1,
      isPublished: pForm.isPublished,
      calibratedBy: adminUid,
      updatedAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'historicalPhotos', id), payload, { merge: true });
      flash(editingPhotoId ? 'Foto y calibración actualizadas' : 'Foto histórica agregada');
      resetPhotoForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `historicalPhotos/${id}`);
    }
  };

  const removePhoto = async (id: string) => {
    if (!window.confirm('¿Eliminar esta foto histórica?')) return;
    try {
      await deleteDoc(doc(db, 'historicalPhotos', id));
      flash('Foto histórica eliminada');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `historicalPhotos/${id}`);
    }
  };

  // ---------------- TOUR FORM STATE ----------------
  const [editingTourId, setEditingTourId] = useState<string | null>(null);
  const [computingRoute, setComputingRoute] = useState(false);
  const [tForm, setTForm] = useState({
    cityId: defaultCityId,
    name: '',
    description: '',
    difficulty: 'facil' as TourDifficulty,
    durationMin: 45,
    distanceKm: 1.5,
    stopIds: [] as string[],
    routePolylineJson: '[]',
    isPublished: true,
  });

  const loadTourToForm = (t: Tour) => {
    setEditingTourId(t.id);
    setTForm({
      cityId: t.cityId,
      name: t.name,
      description: t.description,
      difficulty: t.difficulty,
      durationMin: t.durationMin,
      distanceKm: t.distanceKm,
      stopIds: [...t.stopIds],
      routePolylineJson: t.routePolylineJson,
      isPublished: t.isPublished,
    });
  };

  const resetTourForm = () => {
    setEditingTourId(null);
    setTForm({
      cityId: cities[0]?.id || 'bariloche',
      name: '',
      description: '',
      difficulty: 'facil',
      durationMin: 45,
      distanceKm: 1.5,
      stopIds: [],
      routePolylineJson: '[]',
      isPublished: true,
    });
  };

  const toggleStopInTour = (buildingId: string) => {
    setTForm((prev) => ({
      ...prev,
      stopIds: prev.stopIds.includes(buildingId)
        ? prev.stopIds.filter((id) => id !== buildingId)
        : [...prev.stopIds, buildingId],
    }));
  };

  const moveStop = (idx: number, dir: -1 | 1) => {
    setTForm((prev) => {
      const next = [...prev.stopIds];
      const swapIdx = idx + dir;
      if (swapIdx < 0 || swapIdx >= next.length) return prev;
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return { ...prev, stopIds: next };
    });
  };

  const computePedestrianRoute = async () => {
    const waypoints = tForm.stopIds
      .map((id) => buildings.find((b) => b.id === id))
      .filter((b): b is Building => Boolean(b))
      .map((b) => ({ lat: b.lat, lng: b.lng }));

    if (waypoints.length < 2) {
      flash('Seleccioná al menos 2 paradas para calcular la ruta peatonal.');
      return;
    }

    setComputingRoute(true);
    try {
      const res = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waypoints }),
      });
      if (!res.ok) throw new Error('Error en cálculo de ruta');
      const data = (await res.json()) as {
        coordinates: [number, number][];
        distanceKm: number;
        durationMin: number;
        source: string;
      };
      setTForm((prev) => ({
        ...prev,
        distanceKm: data.distanceKm,
        durationMin: data.durationMin,
        routePolylineJson: JSON.stringify(data.coordinates),
      }));
      flash(
        data.source === 'osrm'
          ? `Ruta peatonal por calles calculada (${data.distanceKm} km · ${data.durationMin} min)`
          : `Ruta directa estimada (${data.distanceKm} km · ${data.durationMin} min)`
      );
    } catch {
      flash('No se pudo calcular la ruta; se guardará trazado directo.');
    } finally {
      setComputingRoute(false);
    }
  };

  const saveTour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tForm.name.trim() || tForm.stopIds.length < 1) {
      flash('Ingresá nombre y al menos una parada.');
      return;
    }
    const now = new Date().toISOString();
    const id = editingTourId || slugId('tour', tForm.name);
    const existing = tours.find((t) => t.id === id);

    let polylineJson = tForm.routePolylineJson;
    let nextDistanceKm = Number(tForm.distanceKm) || 1;
    let nextDurationMin = Number(tForm.durationMin) || 30;

    if (parseRoutePolyline(polylineJson).length < 15 && tForm.stopIds.length >= 2) {
      const waypoints = tForm.stopIds
        .map((sid) => buildings.find((b) => b.id === sid))
        .filter((b): b is Building => Boolean(b))
        .map((b) => ({ lat: b.lat, lng: b.lng }));
      if (waypoints.length >= 2) {
        try {
          const res = await fetch('/api/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ waypoints }),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              coordinates: [number, number][];
              distanceKm: number;
              durationMin: number;
            };
            if (Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
              polylineJson = JSON.stringify(data.coordinates);
              nextDistanceKm = data.distanceKm;
              nextDurationMin = data.durationMin;
            }
          }
        } catch {
          // fallback below if routing unreachable
        }
      }
    }

    if (parseRoutePolyline(polylineJson).length < 2) {
      const fallback = tForm.stopIds
        .map((sid) => buildings.find((b) => b.id === sid))
        .filter((b): b is Building => Boolean(b))
        .map((b) => [b.lat, b.lng]);
      polylineJson = JSON.stringify(fallback);
    }

    const payload = {
      cityId: tForm.cityId || defaultCityId,
      name: tForm.name.trim(),
      description: tForm.description.trim() || 'Recorrido patrimonial curado.',
      difficulty: tForm.difficulty,
      durationMin: nextDurationMin,
      distanceKm: nextDistanceKm,
      stopIds: tForm.stopIds,
      routePolylineJson: polylineJson,
      isPublished: tForm.isPublished,
      createdBy: existing?.createdBy || adminUid,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'tours', id), payload, { merge: true });
      flash(editingTourId ? 'Recorrido actualizado' : 'Recorrido publicado');
      resetTourForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `tours/${id}`);
    }
  };

  const removeTour = async (id: string) => {
    if (!window.confirm('¿Eliminar este recorrido?')) return;
    try {
      await deleteDoc(doc(db, 'tours', id));
      flash('Recorrido eliminado');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `tours/${id}`);
    }
  };

  // ---------------- CITY FORM STATE ----------------
  const [editingCityId, setEditingCityId] = useState<string | null>(null);
  const [cForm, setCForm] = useState({
    name: '',
    province: '',
    country: 'Argentina',
    description: '',
    centerLat: -41.13345,
    centerLng: -71.3072,
    defaultZoom: 15,
    isPublished: true,
  });

  const resetCityForm = () => {
    setEditingCityId(null);
    setCForm({
      name: '',
      province: '',
      country: 'Argentina',
      description: '',
      centerLat: -41.13345,
      centerLng: -71.3072,
      defaultZoom: 15,
      isPublished: true,
    });
  };

  const saveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cForm.name.trim()) return;
    const now = new Date().toISOString();
    const id = editingCityId || slugId('city', cForm.name);
    const existing = cities.find((c) => c.id === id);

    try {
      await setDoc(
        doc(db, 'cities', id),
        {
          name: cForm.name.trim(),
          province: cForm.province.trim() || 'Provincia',
          country: cForm.country.trim() || 'Argentina',
          description: cForm.description.trim() || 'Destino patrimonial.',
          centerLat: Number(cForm.centerLat),
          centerLng: Number(cForm.centerLng),
          defaultZoom: Number(cForm.defaultZoom) || 14,
          isPublished: cForm.isPublished,
          createdBy: existing?.createdBy || adminUid,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        },
        { merge: true }
      );
      flash(editingCityId ? 'Ciudad actualizada' : 'Nueva ciudad agregada');
      resetCityForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `cities/${id}`);
    }
  };

  // ---------------- USER CREATION & ROLE MANAGEMENT ----------------
  const [inviteForm, setInviteForm] = useState<{
    email: string;
    displayName: string;
    role: UserRole;
  }>({
    email: '',
    displayName: '',
    role: 'guia',
  });
  const [savingInvite, setSavingInvite] = useState(false);

  const saveUserInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmail = inviteForm.email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalizedEmail)) {
      flash('Ingresá un correo electrónico válido (ej. nombre@gmail.com).');
      return;
    }

    if (adminEmail && normalizedEmail === adminEmail.trim().toLowerCase()) {
      flash('No podés precargar ni modificar tu propia cuenta desde este formulario.');
      return;
    }

    const isTargetBootstrap = normalizedEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    if (isTargetBootstrap && !isBootstrapCurrent) {
      flash('Solo el administrador principal puede modificar esa cuenta.');
      return;
    }

    const cleanName = inviteForm.displayName.trim() || normalizedEmail.split('@')[0];
    const now = new Date().toISOString();
    setSavingInvite(true);

    try {
      // If user already signed in before, update their active /users/{uid} role atomically
      const existingActiveUser = users.find(
        (u) => u.email.trim().toLowerCase() === normalizedEmail
      );

      if (existingActiveUser) {
        if (existingActiveUser.uid === adminUid && inviteForm.role !== 'admin') {
          flash('No podés quitarte tu propio rol de administrador.');
          return;
        }
        if (existingActiveUser.uid === adminUid) {
          flash('Tu cuenta ya tiene rol de Administrador.');
          return;
        }

        const batch = writeBatch(db);
        batch.update(doc(db, 'users', existingActiveUser.uid), {
          role: inviteForm.role,
          updatedAt: now,
        });
        if (!isTargetBootstrap || isBootstrapCurrent) {
          batch.delete(doc(db, 'userInvites', normalizedEmail));
        }
        await batch.commit();

        flash(
          `Rol de ${existingActiveUser.displayName} actualizado a ${ROLE_LABELS[inviteForm.role]}`
        );
      } else {
        const existingInvite = invites.find((i) => i.email === normalizedEmail);
        if (existingInvite) {
          await updateDoc(doc(db, 'userInvites', normalizedEmail), {
            displayName: cleanName.slice(0, 120),
            role: inviteForm.role,
            updatedAt: now,
          });
          flash(
            `Rol precargado de ${normalizedEmail} actualizado a ${ROLE_LABELS[inviteForm.role]}`
          );
        } else {
          const payload: UserInvite = {
            email: normalizedEmail,
            displayName: cleanName.slice(0, 120),
            role: inviteForm.role,
            invitedBy: adminUid,
            createdAt: now,
            updatedAt: now,
          };
          await setDoc(doc(db, 'userInvites', normalizedEmail), payload);
          flash(
            `Usuario ${normalizedEmail} precargado como ${ROLE_LABELS[inviteForm.role]}. Recibirá el rol automáticamente al ingresar con Google.`
          );
        }
      }

      setInviteForm({ email: '', displayName: '', role: 'guia' });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `userInvites/${normalizedEmail}`);
    } finally {
      setSavingInvite(false);
    }
  };

  const updateInviteRole = async (invite: UserInvite, nextRole: UserRole) => {
    if (
      invite.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      !isBootstrapCurrent
    ) {
      flash('Solo el administrador principal puede modificar esa invitación.');
      return;
    }
    try {
      await updateDoc(doc(db, 'userInvites', invite.email), {
        role: nextRole,
        updatedAt: new Date().toISOString(),
      });
      flash(`Rol precargado de ${invite.displayName} actualizado a ${ROLE_LABELS[nextRole]}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `userInvites/${invite.email}`);
    }
  };

  const removeInvite = async (invite: UserInvite) => {
    if (!window.confirm(`¿Eliminar la precarga de ${invite.email}?`)) return;
    try {
      await deleteDoc(doc(db, 'userInvites', invite.email));
      flash('Usuario precargado eliminado');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `userInvites/${invite.email}`);
    }
  };

  const updateUserRole = async (targetUser: UserProfile, nextRole: UserRole) => {
    if (targetUser.uid === adminUid && nextRole !== 'admin') {
      flash('No podés quitarte tu propio rol de administrador.');
      return;
    }
    const normalizedEmail = targetUser.email.trim().toLowerCase();
    const isTargetBootstrap = normalizedEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    if (isTargetBootstrap && !isBootstrapCurrent) {
      flash('Solo el administrador principal puede modificar esta cuenta.');
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', targetUser.uid), {
        role: nextRole,
        updatedAt: new Date().toISOString(),
      });
      if (!isTargetBootstrap || isBootstrapCurrent) {
        batch.delete(doc(db, 'userInvites', normalizedEmail));
      }
      await batch.commit();
      flash(`Rol de ${targetUser.displayName} actualizado a ${ROLE_LABELS[nextRole]}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
    }
  };

  const removeActiveUser = async (targetUser: UserProfile) => {
    if (targetUser.uid === adminUid) {
      flash('No podés eliminar tu propia cuenta de administrador.');
      return;
    }
    const normalizedEmail = targetUser.email.trim().toLowerCase();
    const isTargetBootstrap = normalizedEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    if (isTargetBootstrap && !isBootstrapCurrent) {
      flash('No se puede eliminar al administrador principal.');
      return;
    }
    if (
      !window.confirm(
        `¿Quitar a ${targetUser.displayName} (${targetUser.email}) del panel de usuarios? Si vuelve a ingresar con Google se registrará como turista.`
      )
    ) {
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', targetUser.uid));
      if (!isTargetBootstrap || isBootstrapCurrent) {
        batch.delete(doc(db, 'userInvites', normalizedEmail));
      }
      await batch.commit();
      flash(`Usuario ${targetUser.displayName} eliminado`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${targetUser.uid}`);
    }
  };

  const handleReseed = async () => {
    setSeeding(true);
    try {
      await onSeedDemoData();
      flash('Datos históricos de San Carlos de Bariloche cargados correctamente');
    } catch {
      flash('No se pudieron cargar los datos de ejemplo.');
    } finally {
      setSeeding(false);
    }
  };

  const photoDistance = Math.round(
    haversineMeters(
      { lat: pForm.vantageLat, lng: pForm.vantageLng },
      { lat: pForm.targetLat, lng: pForm.targetLng }
    )
  );

  const selectedBuildingCityName =
    cities.find((c) => c.id === bForm.cityId)?.name || '';

  const selectedPhotoCityName =
    cities.find(
      (c) => c.id === buildings.find((b) => b.id === pForm.buildingId)?.cityId
    )?.name || '';

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 overflow-x-hidden px-3 py-4 pb-20 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-paper-300 pb-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-copper-600">
            Panel de Administración
          </p>
          <h1 className="font-editorial text-2xl font-bold leading-tight text-ink-900 sm:text-3xl">
            Gestión Patrimonial y Calibración AR
          </h1>
        </div>

        <button
          type="button"
          disabled={seeding}
          onClick={handleReseed}
          className="inline-flex max-w-full items-center gap-2 rounded-xl border border-paper-300 bg-paper-50 px-3.5 py-2 text-xs font-semibold text-ink-700 shadow-sm hover:bg-paper-200 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${seeding ? 'animate-spin' : ''}`} />
          <span className="truncate">
            {seeding ? 'Cargando...' : 'Cargar/Restaurar demo Bariloche'}
          </span>
        </button>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="rounded-xl border border-pine-600/30 bg-pine-100 px-3.5 py-2.5 text-xs font-medium text-pine-700 sm:text-sm"
        >
          {statusMsg}
        </div>
      )}

      {/* Tabs */}
      <div className="flex w-full max-w-full gap-2 overflow-x-auto pb-1">
        {[
          { id: 'buildings', label: `Edificios (${buildings.length})`, icon: Building2 },
          { id: 'photos', label: `Fotos y AR (${photos.length})`, icon: ImageIcon },
          { id: 'tours', label: `Recorridos (${tours.length})`, icon: RouteIcon },
          { id: 'cities', label: `Ciudades (${cities.length})`, icon: Globe2 },
          {
            id: 'users',
            label: `Usuarios (${users.length + pendingInvites.length})`,
            icon: Users,
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as AdminTab)}
              className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition ${
                active
                  ? 'bg-ink-900 text-paper-50 shadow'
                  : 'border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: BUILDINGS */}
      {tab === 'buildings' && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
          <form
            onSubmit={saveBuilding}
            className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3.5 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-editorial text-xl font-bold text-ink-900 sm:text-2xl">
                {editingBuildingId ? 'Editar edificio histórico' : 'Nuevo edificio histórico'}
              </h2>
              {editingBuildingId && (
                <button
                  type="button"
                  onClick={resetBuildingForm}
                  className="text-xs font-semibold text-copper-600 hover:underline"
                >
                  Cancelar edición
                </button>
              )}
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Ciudad
                <select
                  value={bForm.cityId}
                  disabled={Boolean(editingBuildingId)}
                  onChange={(e) => {
                    const nextCity = cities.find((c) => c.id === e.target.value);
                    setBForm((prev) => ({
                      ...prev,
                      cityId: e.target.value,
                      lat: !editingBuildingId && nextCity ? nextCity.centerLat : prev.lat,
                      lng: !editingBuildingId && nextCity ? nextCity.centerLng : prev.lng,
                    }));
                  }}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal disabled:opacity-60"
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Año de inauguración
                <input
                  type="number"
                  required
                  value={bForm.yearBuilt}
                  onChange={(e) => setBForm({ ...bForm, yearBuilt: Number(e.target.value) })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Nombre del edificio o sitio *
                <input
                  type="text"
                  required
                  value={bForm.name}
                  onChange={(e) => setBForm({ ...bForm, name: e.target.value })}
                  placeholder="Ej. Centro Cívico de Bariloche"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Dirección
                <input
                  type="text"
                  value={bForm.address}
                  onChange={(e) => setBForm({ ...bForm, address: e.target.value })}
                  placeholder="Ej. Libertad 56, Bariloche"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Arquitecto / Autor
                <input
                  type="text"
                  value={bForm.architect}
                  onChange={(e) => setBForm({ ...bForm, architect: e.target.value })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Estilo arquitectónico
                <input
                  type="text"
                  value={bForm.style}
                  onChange={(e) => setBForm({ ...bForm, style: e.target.value })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>

            <div className="min-w-0 max-w-full space-y-2 rounded-xl border border-paper-300 bg-paper-100/60 p-2.5 sm:p-3">
              <p className="text-xs font-bold text-ink-900">
                Ubicación en el mapa (hacé clic o arrastrá el pin E)
              </p>
              <CoordinatePickerMap
                center={{ lat: bForm.lat, lng: bForm.lng }}
                targetPin={{ lat: bForm.lat, lng: bForm.lng }}
                pickMode="target"
                cityHint={selectedBuildingCityName}
                onPick={(coords) =>
                  setBForm((prev) => ({ ...prev, lat: coords.lat, lng: coords.lng }))
                }
                onPickTarget={(coords) =>
                  setBForm((prev) => ({ ...prev, lat: coords.lat, lng: coords.lng }))
                }
              />

              <div className="grid min-w-0 grid-cols-2 gap-2.5 text-xs">
                <label className="block min-w-0 font-semibold text-ink-700">
                  Latitud
                  <input
                    type="number"
                    step="0.000001"
                    value={bForm.lat}
                    onChange={(e) => setBForm({ ...bForm, lat: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="block min-w-0 font-semibold text-ink-700">
                  Longitud
                  <input
                    type="number"
                    step="0.000001"
                    value={bForm.lng}
                    onChange={(e) => setBForm({ ...bForm, lng: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1.5 font-mono text-xs"
                  />
                </label>
              </div>
            </div>

            <RichTextEditor
              label="Reseña histórica"
              value={bForm.summary}
              onChange={(val) => setBForm((prev) => ({ ...prev, summary: val }))}
              rows={4}
              maxLength={2000}
              placeholder="Historia del edificio, hitos y valor patrimonial..."
            />

            <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
              Curiosidades (una por línea)
              <textarea
                rows={2}
                value={bForm.curiositiesText}
                onChange={(e) => setBForm({ ...bForm, curiositiesText: e.target.value })}
                className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
              />
            </label>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Etiquetas (separadas por coma)
                <input
                  type="text"
                  value={bForm.tagsText}
                  onChange={(e) => setBForm({ ...bForm, tagsText: e.target.value })}
                  placeholder="Monumento Histórico, Años 40"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Foto de portada (URL o subir)
                <div className="flex min-w-0 gap-2">
                  <input
                    type="text"
                    value={bForm.coverPhotoUrl}
                    onChange={(e) => setBForm({ ...bForm, coverPhotoUrl: e.target.value })}
                    className="min-w-0 flex-1 rounded-xl border border-paper-300 bg-paper-100 px-2.5 py-2 text-xs font-normal"
                  />
                  <label className="flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-paper-300 bg-paper-200 px-3 py-2 text-xs font-semibold hover:bg-paper-300">
                    <Upload className="h-3.5 w-3.5" />
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleBuildingCoverUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={bForm.isPublished}
                  onChange={(e) => setBForm({ ...bForm, isPublished: e.target.checked })}
                  className="h-4 w-4 accent-copper-600"
                />
                Visible para turistas (Publicado)
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-copper-500 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
              >
                <Save className="h-4 w-4" />
                {editingBuildingId ? 'Guardar cambios' : 'Crear edificio'}
              </button>
            </div>
          </form>

          <div className="min-w-0 max-w-full space-y-3">
            {buildings.map((b) => (
              <div
                key={b.id}
                className="flex min-w-0 max-w-full flex-wrap items-center gap-3 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3 shadow-sm sm:flex-nowrap"
              >
                <img
                  src={b.coverPhotoUrl}
                  alt={b.name}
                  className="h-16 w-20 shrink-0 rounded-xl object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-copper-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-copper-600">
                      {b.yearBuilt}
                    </span>
                    {!b.isPublished && (
                      <span className="rounded bg-paper-200 px-1.5 py-0.5 text-[10px] font-semibold text-ink-500">
                        Borrador
                      </span>
                    )}
                  </div>
                  <p className="truncate font-bold text-ink-900">{b.name}</p>
                  <p className="truncate text-xs text-ink-500">{b.address}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={() => loadBuildingToForm(b)}
                    className="rounded-lg border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs font-semibold text-ink-900 hover:bg-paper-200"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => removeBuilding(b.id)}
                    className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100"
                    title="Eliminar edificio"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: HISTORICAL PHOTOS & AR CALIBRATION */}
      {tab === 'photos' && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr]">
          <form
            onSubmit={savePhoto}
            className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3.5 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-editorial text-xl font-bold text-ink-900 sm:text-2xl">
                {editingPhotoId ? 'Editar foto y calibración AR' : 'Cargar foto histórica AR'}
              </h2>
              {editingPhotoId && (
                <button
                  type="button"
                  onClick={resetPhotoForm}
                  className="text-xs font-semibold text-copper-600 hover:underline"
                >
                  Nueva foto
                </button>
              )}
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Edificio asociado
                <select
                  value={pForm.buildingId}
                  disabled={Boolean(editingPhotoId)}
                  onChange={(e) => {
                    const b = buildings.find((item) => item.id === e.target.value);
                    setPForm((prev) => {
                      if (!b) return { ...prev, buildingId: e.target.value };
                      const vLat = Number((b.lat + 0.00025).toFixed(6));
                      const vLng = Number((b.lng + 0.0004).toFixed(6));
                      return {
                        ...prev,
                        buildingId: e.target.value,
                        targetLat: b.lat,
                        targetLng: b.lng,
                        vantageLat: editingPhotoId ? prev.vantageLat : vLat,
                        vantageLng: editingPhotoId ? prev.vantageLng : vLng,
                        azimuthDeg: calculateBearingDeg(
                          editingPhotoId
                            ? { lat: prev.vantageLat, lng: prev.vantageLng }
                            : { lat: vLat, lng: vLng },
                          { lat: b.lat, lng: b.lng }
                        ),
                      };
                    });
                  }}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal disabled:opacity-60"
                >
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Título de la toma *
                <input
                  type="text"
                  required
                  value={pForm.title}
                  onChange={(e) => setPForm({ ...pForm, title: e.target.value })}
                  placeholder="Ej. Inauguración 1940"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Año de la foto
                <input
                  type="number"
                  required
                  value={pForm.year}
                  onChange={(e) => setPForm({ ...pForm, year: Number(e.target.value) })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Etiqueta de línea de tiempo
                <input
                  type="text"
                  value={pForm.eraLabel}
                  onChange={(e) => setPForm({ ...pForm, eraLabel: e.target.value })}
                  placeholder="1940 · Inauguración"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Silueta guía AR
                <select
                  value={pForm.guidePreset}
                  onChange={(e) =>
                    setPForm({ ...pForm, guidePreset: e.target.value as GuidePreset })
                  }
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                >
                  <option value="tower">Torre y recova</option>
                  <option value="cathedral">Aguja neogótica / Catedral</option>
                  <option value="pier">Muelle y costa</option>
                  <option value="street">Perspectiva de calle</option>
                  <option value="lodge">Gran hotel alpino</option>
                  <option value="facade">Fachada clásica genérica</option>
                </select>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Imagen histórica (subí un archivo o pegá una URL) *
                <div className="flex min-w-0 flex-wrap gap-2 sm:flex-nowrap">
                  <input
                    type="text"
                    required
                    value={pForm.imageUrl}
                    onChange={(e) => setPForm({ ...pForm, imageUrl: e.target.value })}
                    placeholder="/images/bariloche/... o https://..."
                    className="min-w-0 flex-1 rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-xs font-normal"
                  />
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-ink-900 px-3 py-2 text-xs font-semibold text-paper-50 hover:bg-ink-700">
                    <Upload className="h-3.5 w-3.5" />
                    Subir foto
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Crédito / Fuente fotográfica
                <input
                  type="text"
                  value={pForm.credit}
                  onChange={(e) => setPForm({ ...pForm, credit: e.target.value })}
                  placeholder="Ej. Archivo Histórico Municipal / AGN"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>

            <RichTextEditor
              label="Descripción histórica de la fotografía"
              value={pForm.description}
              onChange={(val) => setPForm((prev) => ({ ...prev, description: val }))}
              rows={3}
              maxLength={1000}
              placeholder="Qué se observa en esta época, detalles arquitectónicos y contexto..."
            />

            {/* Dual-pin AR Calibration Map (click + drag both E and C pins) */}
            <div className="min-w-0 max-w-full space-y-2 rounded-xl border border-copper-400/40 bg-copper-100/35 p-2.5 sm:p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink-900">
                  Calibración espacial (Rumbo: {pForm.azimuthDeg}° · Distancia: {photoDistance} m)
                </span>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setPhotoPickMode('vantage')}
                    className={`rounded-lg px-2.5 py-1 font-semibold ${
                      photoPickMode === 'vantage'
                        ? 'bg-pine-700 text-paper-50'
                        : 'bg-paper-50 text-ink-700'
                    }`}
                  >
                    1. Punto cámara (C)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhotoPickMode('target')}
                    className={`rounded-lg px-2.5 py-1 font-semibold ${
                      photoPickMode === 'target'
                        ? 'bg-copper-500 text-paper-50'
                        : 'bg-paper-50 text-ink-700'
                    }`}
                  >
                    2. Edificio (E)
                  </button>
                </div>
              </div>

              <CoordinatePickerMap
                center={{ lat: pForm.targetLat, lng: pForm.targetLng }}
                targetPin={{ lat: pForm.targetLat, lng: pForm.targetLng }}
                vantagePin={{ lat: pForm.vantageLat, lng: pForm.vantageLng }}
                pickMode={photoPickMode}
                cityHint={selectedPhotoCityName}
                onPick={(coords) => {
                  setPForm((prev) => {
                    const nextVantage =
                      photoPickMode === 'vantage'
                        ? coords
                        : { lat: prev.vantageLat, lng: prev.vantageLng };
                    const nextTarget =
                      photoPickMode === 'target'
                        ? coords
                        : { lat: prev.targetLat, lng: prev.targetLng };
                    const autoBearing = calculateBearingDeg(nextVantage, nextTarget);
                    return {
                      ...prev,
                      vantageLat: nextVantage.lat,
                      vantageLng: nextVantage.lng,
                      targetLat: nextTarget.lat,
                      targetLng: nextTarget.lng,
                      azimuthDeg: autoBearing,
                    };
                  });
                }}
                onPickTarget={(coords) => {
                  setPForm((prev) => {
                    const nextVantage = { lat: prev.vantageLat, lng: prev.vantageLng };
                    return {
                      ...prev,
                      targetLat: coords.lat,
                      targetLng: coords.lng,
                      azimuthDeg: calculateBearingDeg(nextVantage, coords),
                    };
                  });
                }}
                onPickVantage={(coords) => {
                  setPForm((prev) => {
                    const nextTarget = { lat: prev.targetLat, lng: prev.targetLng };
                    return {
                      ...prev,
                      vantageLat: coords.lat,
                      vantageLng: coords.lng,
                      azimuthDeg: calculateBearingDeg(coords, nextTarget),
                    };
                  });
                }}
              />

              <div className="grid min-w-0 grid-cols-2 gap-2.5 pt-1 text-xs sm:grid-cols-4">
                <label className="block min-w-0 font-semibold text-ink-700">
                  Azimut (°)
                  <input
                    type="number"
                    min={0}
                    max={359}
                    value={pForm.azimuthDeg}
                    onChange={(e) => setPForm({ ...pForm, azimuthDeg: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1 font-mono"
                  />
                </label>
                <label className="block min-w-0 font-semibold text-ink-700">
                  Inclinación (°)
                  <input
                    type="number"
                    min={-45}
                    max={45}
                    value={pForm.pitchDeg}
                    onChange={(e) => setPForm({ ...pForm, pitchDeg: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1 font-mono"
                  />
                </label>
                <label className="block min-w-0 font-semibold text-ink-700">
                  FOV (°)
                  <input
                    type="number"
                    min={25}
                    max={100}
                    value={pForm.fovDeg}
                    onChange={(e) => setPForm({ ...pForm, fovDeg: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1 font-mono"
                  />
                </label>
                <label className="block min-w-0 font-semibold text-ink-700">
                  Escala
                  <input
                    type="number"
                    step={0.05}
                    min={0.4}
                    max={2.2}
                    value={pForm.scale}
                    onChange={(e) => setPForm({ ...pForm, scale: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={pForm.isPublished}
                  onChange={(e) => setPForm({ ...pForm, isPublished: e.target.checked })}
                  className="h-4 w-4 accent-copper-600"
                />
                Publicada
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-copper-500 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
              >
                <Save className="h-4 w-4" />
                {editingPhotoId ? 'Actualizar foto AR' : 'Guardar foto AR'}
              </button>
            </div>
          </form>

          <div className="min-w-0 max-w-full space-y-3">
            {photos.map((p) => {
              const parent = buildings.find((b) => b.id === p.buildingId);
              return (
                <div
                  key={p.id}
                  className="flex min-w-0 max-w-full flex-wrap items-center gap-3 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3 shadow-sm sm:flex-nowrap"
                >
                  <img
                    src={p.imageUrl}
                    alt={p.title}
                    className="h-16 w-20 shrink-0 rounded-xl object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-copper-600">
                      {parent?.name || p.buildingId} · {p.year}
                    </p>
                    <p className="truncate text-sm font-bold text-ink-900">{p.title}</p>
                    <p className="truncate font-mono text-[11px] text-ink-500">
                      Rumbo {p.azimuthDeg}° · Pitch {p.pitchDeg}° · Escala {p.scale}x
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-row gap-1.5 sm:flex-col">
                    {parent && (
                      <button
                        type="button"
                        onClick={() => onOpenFieldCalibrator(parent, p)}
                        className="flex items-center justify-center gap-1 rounded-lg bg-ink-900 px-2.5 py-1.5 text-[11px] font-semibold text-paper-50 hover:bg-ink-700"
                        title="Abrir Modo Calibrador en cámara en vivo"
                      >
                        <Camera className="h-3.5 w-3.5 text-copper-400" />
                        Calibrar
                      </button>
                    )}
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => loadPhotoToForm(p)}
                        className="flex-1 rounded-lg border border-paper-300 bg-paper-100 px-2 py-1 text-[11px] font-semibold text-ink-900 hover:bg-paper-200"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => removePhoto(p.id)}
                        className="rounded-lg border border-red-200 bg-red-50 p-1 text-red-600 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: TOURS */}
      {tab === 'tours' && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
          <form
            onSubmit={saveTour}
            className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3.5 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-editorial text-xl font-bold text-ink-900 sm:text-2xl">
                {editingTourId ? 'Editar recorrido' : 'Nuevo recorrido turístico'}
              </h2>
              {editingTourId && (
                <button
                  type="button"
                  onClick={resetTourForm}
                  className="text-xs font-semibold text-copper-600 hover:underline"
                >
                  Nuevo recorrido
                </button>
              )}
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Ciudad
                <select
                  value={tForm.cityId}
                  disabled={Boolean(editingTourId)}
                  onChange={(e) => setTForm({ ...tForm, cityId: e.target.value, stopIds: [] })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal disabled:opacity-60"
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Dificultad
                <select
                  value={tForm.difficulty}
                  onChange={(e) =>
                    setTForm({ ...tForm, difficulty: e.target.value as TourDifficulty })
                  }
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                >
                  <option value="facil">Fácil (peatonal llano)</option>
                  <option value="moderada">Moderada</option>
                  <option value="exigente">Exigente</option>
                </select>
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Nombre del recorrido *
                <input
                  type="text"
                  required
                  value={tForm.name}
                  onChange={(e) => setTForm({ ...tForm, name: e.target.value })}
                  placeholder="Ej. Casco Histórico y Costanera Pionera"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>

            <RichTextEditor
              label="Descripción del recorrido"
              value={tForm.description}
              onChange={(val) => setTForm((prev) => ({ ...prev, description: val }))}
              rows={3}
              maxLength={1200}
              placeholder="Qué va a descubrir el visitante a lo largo de las paradas..."
            />

            {/* Stop Selection & Ordering */}
            <div className="min-w-0 max-w-full space-y-2 rounded-xl border border-paper-300 bg-paper-100/70 p-3">
              <p className="text-xs font-bold text-ink-900">
                Paradas del recorrido ({tForm.stopIds.length} seleccionadas)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {buildings
                  .filter((b) => b.cityId === tForm.cityId)
                  .map((b) => {
                    const selected = tForm.stopIds.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleStopInTour(b.id)}
                        className={`max-w-full rounded-full px-3 py-1.5 text-left text-xs font-semibold transition ${
                          selected
                            ? 'bg-pine-700 text-paper-50'
                            : 'border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200'
                        }`}
                      >
                        <span className="break-words">
                          {selected ? '✓ ' : '+ '}
                          {b.name}
                        </span>
                      </button>
                    );
                  })}
              </div>

              {tForm.stopIds.length > 0 && (
                <div className="mt-2 space-y-1.5 border-t border-paper-300 pt-2">
                  {tForm.stopIds.map((sid, idx) => {
                    const b = buildings.find((item) => item.id === sid);
                    return (
                      <div
                        key={sid}
                        className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-paper-50 px-2.5 py-1.5 text-xs"
                      >
                        <span className="min-w-0 flex-1 truncate font-semibold text-ink-900">
                          {idx + 1}. {b?.name || sid}
                        </span>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => moveStop(idx, -1)}
                            className="rounded p-1 hover:bg-paper-200"
                            title="Subir parada"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStop(idx, 1)}
                            className="rounded p-1 hover:bg-paper-200"
                            title="Bajar parada"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={computingRoute || tForm.stopIds.length < 2}
                  onClick={computePedestrianRoute}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink-900 px-3 py-2 text-xs font-semibold text-paper-50 hover:bg-ink-700 disabled:opacity-50"
                >
                  <RouteIcon className="h-3.5 w-3.5 text-copper-400" />
                  {computingRoute ? 'Calculando ruta...' : 'Calcular ruta por calles'}
                </button>
                <span className="font-mono text-xs text-ink-700">
                  {tForm.distanceKm} km · {tForm.durationMin} min
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={tForm.isPublished}
                  onChange={(e) => setTForm({ ...tForm, isPublished: e.target.checked })}
                  className="h-4 w-4 accent-copper-600"
                />
                Recorrido publicado
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-copper-500 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
              >
                <Save className="h-4 w-4" />
                {editingTourId ? 'Guardar recorrido' : 'Crear recorrido'}
              </button>
            </div>
          </form>

          <div className="min-w-0 max-w-full space-y-3">
            {tours.map((t) => (
              <div
                key={t.id}
                className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-editorial text-lg font-bold text-ink-900 sm:text-xl">
                      {t.name}
                    </p>
                    <p className="text-xs text-ink-500">
                      {t.stopIds.length} paradas · {t.distanceKm} km · {t.durationMin} min ·{' '}
                      {t.difficulty}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => loadTourToForm(t)}
                      className="rounded-lg border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs font-semibold"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTour(t.id)}
                      className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <FormattedText text={t.description} className="mt-2 text-xs text-ink-700" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: CITIES */}
      {tab === 'cities' && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
          <form
            onSubmit={saveCity}
            className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-3.5 shadow-card sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-editorial text-xl font-bold text-ink-900 sm:text-2xl">
                {editingCityId ? 'Editar ciudad' : 'Agregar ciudad patrimonial'}
              </h2>
              {editingCityId && (
                <button
                  type="button"
                  onClick={resetCityForm}
                  className="text-xs font-semibold text-copper-600 hover:underline"
                >
                  Cancelar edición
                </button>
              )}
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700 sm:col-span-2">
                Nombre de la ciudad *
                <input
                  type="text"
                  required
                  value={cForm.name}
                  onChange={(e) => setCForm({ ...cForm, name: e.target.value })}
                  placeholder="Ej. Buenos Aires"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Provincia / Estado
                <input
                  type="text"
                  value={cForm.province}
                  onChange={(e) => setCForm({ ...cForm, province: e.target.value })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                País
                <input
                  type="text"
                  value={cForm.country}
                  onChange={(e) => setCForm({ ...cForm, country: e.target.value })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>

            <div className="min-w-0 max-w-full space-y-2 rounded-xl border border-paper-300 bg-paper-100/60 p-2.5 sm:p-3">
              <p className="text-xs font-bold text-ink-900">
                Centro del mapa (hacé clic o arrastrá el pin)
              </p>
              <CoordinatePickerMap
                center={{ lat: cForm.centerLat, lng: cForm.centerLng }}
                targetPin={{ lat: cForm.centerLat, lng: cForm.centerLng }}
                pickMode="target"
                cityHint={cForm.country || 'Argentina'}
                onPick={(coords) =>
                  setCForm((prev) => ({
                    ...prev,
                    centerLat: coords.lat,
                    centerLng: coords.lng,
                  }))
                }
                onPickTarget={(coords) =>
                  setCForm((prev) => ({
                    ...prev,
                    centerLat: coords.lat,
                    centerLng: coords.lng,
                  }))
                }
              />
              <div className="grid min-w-0 grid-cols-2 gap-2.5 text-xs">
                <label className="block min-w-0 font-semibold text-ink-700">
                  Centro Latitud
                  <input
                    type="number"
                    step="0.00001"
                    value={cForm.centerLat}
                    onChange={(e) => setCForm({ ...cForm, centerLat: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1.5 font-mono text-xs font-normal"
                  />
                </label>
                <label className="block min-w-0 font-semibold text-ink-700">
                  Centro Longitud
                  <input
                    type="number"
                    step="0.00001"
                    value={cForm.centerLng}
                    onChange={(e) => setCForm({ ...cForm, centerLng: Number(e.target.value) })}
                    className="mt-1 w-full min-w-0 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1.5 font-mono text-xs font-normal"
                  />
                </label>
              </div>
            </div>

            <RichTextEditor
              label="Descripción"
              value={cForm.description}
              onChange={(val) => setCForm((prev) => ({ ...prev, description: val }))}
              rows={3}
              maxLength={600}
              placeholder="Breve presentación patrimonial de la ciudad..."
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={cForm.isPublished}
                  onChange={(e) => setCForm({ ...cForm, isPublished: e.target.checked })}
                  className="h-4 w-4 accent-copper-600"
                />
                Ciudad visible
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-xl bg-copper-500 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
              >
                <Plus className="h-4 w-4" />
                {editingCityId ? 'Guardar ciudad' : 'Crear ciudad'}
              </button>
            </div>
          </form>

          <div className="min-w-0 max-w-full space-y-3">
            {cities.map((c) => (
              <div
                key={c.id}
                className="flex min-w-0 max-w-full flex-wrap items-start justify-between gap-3 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-sm sm:flex-nowrap"
              >
                <div className="min-w-0 flex-1">
                  <h3 className="font-editorial text-xl font-bold text-ink-900">{c.name}</h3>
                  <p className="text-xs text-ink-500">
                    {c.province}, {c.country} · ({c.centerLat.toFixed(4)}, {c.centerLng.toFixed(4)})
                  </p>
                  <FormattedText text={c.description} className="mt-1.5 text-xs text-ink-700" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCityId(c.id);
                    setCForm({
                      name: c.name,
                      province: c.province,
                      country: c.country,
                      description: c.description,
                      centerLat: c.centerLat,
                      centerLng: c.centerLng,
                      defaultZoom: c.defaultZoom,
                      isPublished: c.isPublished,
                    });
                  }}
                  className="shrink-0 rounded-lg border border-paper-300 bg-paper-100 px-3 py-1.5 text-xs font-semibold"
                >
                  Editar
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: USERS & ROLES */}
      {tab === 'users' && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-5 lg:grid-cols-[0.95fr_1.25fr]">
          {/* Pre-assign / Add User Form */}
          <form
            onSubmit={saveUserInvite}
            className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 p-4 shadow-card sm:p-5"
          >
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-copper-600">
                Alta y asignación de roles
              </p>
              <h2 className="font-editorial text-xl font-bold text-ink-900 sm:text-2xl">
                Cargar usuario y asignar rol
              </h2>
              <p className="mt-1 text-xs text-ink-500">
                Ingresá el correo de Google de la persona. Si ya ingresó antes, actualizamos su rol
                al instante; si todavía no ingresó, quedará precargado y recibirá el rol
                automáticamente al iniciar sesión.
              </p>
            </div>

            <div className="space-y-3">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Correo electrónico de Google *
                <input
                  type="email"
                  required
                  value={inviteForm.email}
                  onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                  placeholder="guia.bariloche@gmail.com"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Nombre o referencia
                <input
                  type="text"
                  maxLength={120}
                  value={inviteForm.displayName}
                  onChange={(e) => setInviteForm({ ...inviteForm, displayName: e.target.value })}
                  placeholder="Ej. María Gómez (Guía Histórica)"
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-ink-700">
                Rol asignado
                <select
                  value={inviteForm.role}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, role: e.target.value as UserRole })
                  }
                  className="w-full min-w-0 max-w-full rounded-xl border border-paper-300 bg-paper-100 px-3 py-2 text-sm font-normal"
                >
                  <option value="usuario">Usuario (Turista)</option>
                  <option value="guia">Guía (Tours en vivo y GPS)</option>
                  <option value="admin">Administrador (Control total)</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              disabled={savingInvite}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-copper-500 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-copper-600 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              {savingInvite ? 'Guardando...' : 'Cargar usuario y asignar rol'}
            </button>
          </form>

          {/* Lists: Active Users + Pending Pre-Assigned Invites */}
          <div className="min-w-0 max-w-full space-y-4">
            {/* Pending pre-assigned users */}
            <div className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 shadow-card">
              <div className="border-b border-paper-300 bg-copper-100/40 px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-copper-600" />
                  <h3 className="font-editorial text-lg font-bold text-ink-900">
                    Usuarios precargados ({pendingInvites.length})
                  </h3>
                </div>
                <p className="text-xs text-ink-500">
                  Pendientes de primer ingreso con Google. Podés cambiarles el rol o quitarlos.
                </p>
              </div>
              <div className="divide-y divide-paper-200">
                {pendingInvites.map((inv) => {
                  const locked =
                    inv.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
                    !isBootstrapCurrent;
                  return (
                    <div
                      key={inv.email}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-ink-900">
                          {inv.displayName}
                        </p>
                        <p className="truncate text-xs text-ink-500">{inv.email}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <select
                          value={inv.role}
                          disabled={locked}
                          onChange={(e) => updateInviteRole(inv, e.target.value as UserRole)}
                          className="rounded-xl border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs font-semibold text-ink-900 disabled:opacity-60"
                        >
                          <option value="usuario">Usuario</option>
                          <option value="guia">Guía</option>
                          <option value="admin">Admin</option>
                        </select>
                        {!locked && (
                          <button
                            type="button"
                            onClick={() => removeInvite(inv)}
                            className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100"
                            title="Quitar precarga"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {pendingInvites.length === 0 && (
                  <p className="px-4 py-5 text-center text-xs text-ink-500">
                    No hay usuarios precargados pendientes de primer ingreso.
                  </p>
                )}
              </div>
            </div>

            {/* Active users */}
            <div className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-paper-300 bg-paper-50 shadow-card">
              <div className="border-b border-paper-300 bg-paper-100/70 px-4 py-3 sm:px-5">
                <h3 className="font-editorial text-lg font-bold text-ink-900">
                  Usuarios activos ({users.length})
                </h3>
                <p className="text-xs text-ink-500">
                  Personas que ya ingresaron con Google. Cambiá sus permisos cuando necesites.
                </p>
              </div>
              <div className="divide-y divide-paper-200">
                {users.map((u) => {
                  const isSelf = u.uid === adminUid;
                  const isProtectedBootstrap =
                    u.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
                    !isBootstrapCurrent;
                  const locked = isSelf || isProtectedBootstrap;

                  return (
                    <div
                      key={u.uid}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {u.photoURL ? (
                          <img
                            src={u.photoURL}
                            alt={u.displayName}
                            className="h-9 w-9 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-copper-100 font-bold text-copper-600">
                            {u.displayName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-ink-900">
                            {u.displayName}{' '}
                            {isSelf && (
                              <span className="ml-1 rounded bg-copper-100 px-1.5 py-0.5 text-[10px] font-semibold text-copper-600">
                                Vos
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-ink-500">{u.email}</p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <select
                          value={u.role}
                          disabled={locked}
                          onChange={(e) => updateUserRole(u, e.target.value as UserRole)}
                          className="rounded-xl border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs font-semibold text-ink-900 disabled:opacity-60"
                        >
                          <option value="usuario">Usuario (Turista)</option>
                          <option value="guia">Guía (Tours en vivo)</option>
                          <option value="admin">Administrador</option>
                        </select>
                        {!locked && (
                          <button
                            type="button"
                            onClick={() => removeActiveUser(u)}
                            className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100"
                            title="Quitar usuario"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {users.length === 0 && (
                  <p className="p-6 text-center text-sm text-ink-500">
                    Aún no hay usuarios registrados. Aparecerán aquí al iniciar sesión con Google.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
