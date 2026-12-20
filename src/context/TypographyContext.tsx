import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { doc, onSnapshot, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from './AuthContext';
import type { FontMode, TypographyPrefs, UserPreferences } from '../types';

export const DEFAULT_TYPOGRAPHY: TypographyPrefs = {
  fontScale: 1,
  fontWeight: 450,
  fontSoftness: 45,
  lineHeight: 1.62,
  letterSpacing: 0,
  fontMode: 'editorial',
  highContrast: false,
};

export const TYPOGRAPHY_PRESETS: { id: string; label: string; desc: string; prefs: TypographyPrefs }[] = [
  {
    id: 'compact',
    label: 'Compacto',
    desc: 'Más contenido por pantalla',
    prefs: {
      fontScale: 0.9,
      fontWeight: 430,
      fontSoftness: 30,
      lineHeight: 1.48,
      letterSpacing: 0,
      fontMode: 'editorial',
      highContrast: false,
    },
  },
  {
    id: 'standard',
    label: 'Estándar',
    desc: 'Balance editorial cálido',
    prefs: DEFAULT_TYPOGRAPHY,
  },
  {
    id: 'comfort',
    label: 'Lectura cómoda',
    desc: 'Texto amplio sin serifas',
    prefs: {
      fontScale: 1.15,
      fontWeight: 470,
      fontSoftness: 60,
      lineHeight: 1.78,
      letterSpacing: 0.01,
      fontMode: 'sans',
      highContrast: false,
    },
  },
  {
    id: 'sunlight',
    label: 'Exterior / Sol',
    desc: 'Alto contraste y trazo firme',
    prefs: {
      fontScale: 1.2,
      fontWeight: 540,
      fontSoftness: 20,
      lineHeight: 1.75,
      letterSpacing: 0.015,
      fontMode: 'sans',
      highContrast: true,
    },
  },
];

const LOCAL_STORAGE_KEY = 'epoca_ar_typography_v1';

function clampPrefs(raw: Partial<TypographyPrefs>): TypographyPrefs {
  const fontScale = Math.min(1.4, Math.max(0.85, Number(raw.fontScale ?? DEFAULT_TYPOGRAPHY.fontScale) || 1));
  const fontWeight = Math.min(650, Math.max(350, Math.round(Number(raw.fontWeight ?? DEFAULT_TYPOGRAPHY.fontWeight) || 450)));
  const fontSoftness = Math.min(100, Math.max(0, Math.round(Number(raw.fontSoftness ?? DEFAULT_TYPOGRAPHY.fontSoftness) || 45)));
  const lineHeight = Math.min(1.95, Math.max(1.35, Number(raw.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight) || 1.62));
  const letterSpacing = Math.min(0.05, Math.max(-0.01, Number(raw.letterSpacing ?? DEFAULT_TYPOGRAPHY.letterSpacing) || 0));
  const validModes: FontMode[] = ['editorial', 'sans', 'serif'];
  const fontMode: FontMode = validModes.includes(raw.fontMode as FontMode)
    ? (raw.fontMode as FontMode)
    : DEFAULT_TYPOGRAPHY.fontMode;
  const highContrast = Boolean(raw.highContrast);

  return {
    fontScale: Number(fontScale.toFixed(2)),
    fontWeight,
    fontSoftness,
    lineHeight: Number(lineHeight.toFixed(2)),
    letterSpacing: Number(letterSpacing.toFixed(3)),
    fontMode,
    highContrast,
  };
}

function readLocalPrefs(): TypographyPrefs {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) return clampPrefs(JSON.parse(raw) as Partial<TypographyPrefs>);
  } catch {
    // ignore storage restrictions
  }
  return DEFAULT_TYPOGRAPHY;
}

function applyPrefsToDom(prefs: TypographyPrefs) {
  const root = document.documentElement;
  root.style.setProperty('--typo-scale', String(prefs.fontScale));
  root.style.setProperty('--typo-weight', String(prefs.fontWeight));
  root.style.setProperty('--typo-heading-weight', String(Math.min(800, prefs.fontWeight + 230)));
  root.style.setProperty('--typo-soft', String(prefs.fontSoftness));
  root.style.setProperty('--typo-leading', String(prefs.lineHeight));
  root.style.setProperty('--typo-tracking', `${prefs.letterSpacing}em`);
  root.dataset.fontMode = prefs.fontMode;
  root.dataset.contrast = prefs.highContrast ? 'high' : 'normal';
}

interface TypographyContextValue {
  prefs: TypographyPrefs;
  syncingCloud: boolean;
  updatePrefs: (patch: Partial<TypographyPrefs>) => void;
  applyPreset: (prefs: TypographyPrefs) => void;
  resetPrefs: () => void;
  saveToAccount: () => Promise<void>;
}

const TypographyContext = createContext<TypographyContextValue | null>(null);

export function TypographyProvider({ children }: { children: React.ReactNode }) {
  const { user, signInWithGoogle } = useAuth();
  const [prefs, setPrefs] = useState<TypographyPrefs>(() => readLocalPrefs());
  const [syncingCloud, setSyncingCloud] = useState(false);
  const saveTimerRef = useRef<number | null>(null);

  // Apply to DOM immediately whenever preferences change
  useEffect(() => {
    applyPrefsToDom(prefs);
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  }, [prefs]);

  // Subscribe to per-user Firestore preferences when authenticated
  useEffect(() => {
    if (!user) return;
    const prefRef = doc(db, 'userPreferences', user.uid);
    const unsub: Unsubscribe = onSnapshot(
      prefRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<UserPreferences>;
          setPrefs(clampPrefs(data));
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `userPreferences/${user.uid}`);
        } catch {
          // logged
        }
      }
    );

    return () => {
      unsub();
    };
  }, [user]);

  const persistToFirestore = useCallback(async (uid: string, nextPrefs: TypographyPrefs) => {
    setSyncingCloud(true);
    const payload: UserPreferences = {
      ownerId: uid,
      ...nextPrefs,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'userPreferences', uid), payload, { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `userPreferences/${uid}`);
      } catch {
        // logged
      }
    } finally {
      setSyncingCloud(false);
    }
  }, []);

  const scheduleCloudPersist = useCallback(
    (nextPrefs: TypographyPrefs) => {
      if (!user) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        persistToFirestore(user.uid, nextPrefs);
      }, 380);
    },
    [user, persistToFirestore]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const updatePrefs = useCallback(
    (patch: Partial<TypographyPrefs>) => {
      setPrefs((prev) => {
        const next = clampPrefs({ ...prev, ...patch });
        scheduleCloudPersist(next);
        return next;
      });
    },
    [scheduleCloudPersist]
  );

  const applyPreset = useCallback(
    (nextRaw: TypographyPrefs) => {
      const next = clampPrefs(nextRaw);
      setPrefs(next);
      scheduleCloudPersist(next);
    },
    [scheduleCloudPersist]
  );

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_TYPOGRAPHY);
    scheduleCloudPersist(DEFAULT_TYPOGRAPHY);
  }, [scheduleCloudPersist]);

  const saveToAccount = useCallback(async () => {
    const activeUser = user || (await signInWithGoogle());
    if (!activeUser) return;
    await persistToFirestore(activeUser.uid, prefs);
  }, [user, signInWithGoogle, persistToFirestore, prefs]);

  return (
    <TypographyContext.Provider
      value={{
        prefs,
        syncingCloud,
        updatePrefs,
        applyPreset,
        resetPrefs,
        saveToAccount,
      }}
    >
      {children}
    </TypographyContext.Provider>
  );
}

export function useTypography(): TypographyContextValue {
  const ctx = useContext(TypographyContext);
  if (!ctx) throw new Error('useTypography debe usarse dentro de TypographyProvider');
  return ctx;
}
