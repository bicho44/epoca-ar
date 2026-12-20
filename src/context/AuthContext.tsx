import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, onSnapshot, setDoc, writeBatch, type Unsubscribe } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  BOOTSTRAP_ADMIN_EMAIL,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserProfile, UserProgress, UserRole } from '../types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  progress: UserProgress | null;
  role: UserRole;
  isAdmin: boolean;
  isGuide: boolean;
  authReady: boolean;
  authError: string | null;
  needsExternalBrowser: boolean;
  standaloneUrl: string;
  signInWithGoogle: () => Promise<User | null>;
  signOut: () => Promise<void>;
  toggleFavoriteBuilding: (buildingId: string) => Promise<void>;
  markBuildingVisited: (buildingId: string, tourId?: string, allTourStops?: string[]) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function computeStandaloneUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [progress, setProgress] = useState<UserProgress | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsExternalBrowser, setNeedsExternalBrowser] = useState(false);

  const standaloneUrl = computeStandaloneUrl();

  useEffect(() => {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.hostname === '127.0.0.1') {
      currentUrl.hostname = 'localhost';
      window.location.replace(currentUrl.toString());
    }
  }, []);

  useEffect(() => {
    let unsubProfile: Unsubscribe | null = null;
    let unsubProgress: Unsubscribe | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      unsubProfile?.();
      unsubProgress?.();
      unsubProfile = null;
      unsubProgress = null;

      setUser(fbUser);
      setAuthError(null);

      if (!fbUser) {
        setProfile(null);
        setProgress(null);
        setAuthReady(true);
        return;
      }

      const userRef = doc(db, 'users', fbUser.uid);
      const isBootstrapAdmin =
        fbUser.email?.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
        fbUser.emailVerified === true;

      try {
        const snap = await getDoc(userRef);
        const now = new Date().toISOString();
        if (!snap.exists()) {
          let assignedRole: UserRole = isBootstrapAdmin ? 'admin' : 'usuario';
          let invitedName = '';
          let inviteRefToConsume: ReturnType<typeof doc> | null = null;
          if (fbUser.email && fbUser.emailVerified) {
            try {
              const candidateRef = doc(db, 'userInvites', fbUser.email.trim().toLowerCase());
              const inviteSnap = await getDoc(candidateRef);
              if (inviteSnap.exists()) {
                inviteRefToConsume = candidateRef;
                const inviteData = inviteSnap.data() as { role?: UserRole; displayName?: string };
                if (
                  !isBootstrapAdmin &&
                  (inviteData.role === 'usuario' ||
                    inviteData.role === 'guia' ||
                    inviteData.role === 'admin')
                ) {
                  assignedRole = inviteData.role;
                }
                if (inviteData.displayName) {
                  invitedName = inviteData.displayName;
                }
              }
            } catch {
              // no invite or permission denied; keep default role
            }
          }

          const initialProfile: UserProfile = {
            uid: fbUser.uid,
            email: fbUser.email || '',
            displayName: fbUser.displayName || invitedName || 'Visitante',
            photoURL: fbUser.photoURL || '',
            role: assignedRole,
            createdAt: now,
            updatedAt: now,
          };

          if (inviteRefToConsume) {
            const batch = writeBatch(db);
            batch.set(userRef, initialProfile);
            batch.delete(inviteRefToConsume);
            await batch.commit();
          } else {
            await setDoc(userRef, initialProfile);
          }
        } else {
          const existing = snap.data() as UserProfile;
          if (
            existing.displayName !== (fbUser.displayName || 'Visitante') ||
            existing.photoURL !== (fbUser.photoURL || '')
          ) {
            await setDoc(
              userRef,
              {
                displayName: fbUser.displayName || existing.displayName,
                photoURL: fbUser.photoURL || existing.photoURL,
                updatedAt: now,
              },
              { merge: true }
            );
          }
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
        } catch (wrapped) {
          console.error(wrapped);
        }
      }

      unsubProfile = onSnapshot(
        userRef,
        (snap) => {
          if (snap.exists()) {
            setProfile(snap.data() as UserProfile);
          }
          setAuthReady(true);
        },
        (err) => {
          setAuthReady(true);
          try {
            handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
          } catch {
            // surfaced in console
          }
        }
      );

      const progRef = doc(db, 'userProgress', fbUser.uid);
      unsubProgress = onSnapshot(
        progRef,
        (snap) => {
          if (snap.exists()) {
            setProgress(snap.data() as UserProgress);
          } else {
            setProgress({
              ownerId: fbUser.uid,
              favoriteBuildingIds: [],
              visitedBuildingIds: [],
              completedTourIds: [],
              updatedAt: new Date().toISOString(),
            });
          }
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.GET, `userProgress/${fbUser.uid}`);
          } catch {
            // surfaced in console
          }
        }
      );
    });

    return () => {
      unsubAuth();
      unsubProfile?.();
      unsubProgress?.();
    };
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setAuthError(null);
    const currentUrl = new URL(window.location.href);
    if (currentUrl.hostname === '127.0.0.1') {
      currentUrl.hostname = 'localhost';
      window.location.replace(currentUrl.toString());
      return null;
    }

    if (window.self !== window.top) {
      setNeedsExternalBrowser(true);
    }

    try {
      const result = await signInWithPopup(auth, googleProvider);
      setNeedsExternalBrowser(false);
      return result.user;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        setNeedsExternalBrowser(true);
        setAuthError(
          code === 'auth/unauthorized-domain'
            ? 'Dominio en propagación o embebido. Abrí la app en una pestaña del navegador para iniciar sesión.'
            : 'La ventana de inicio de sesión se bloqueó o cerró. Podés abrir la app directo en tu navegador.'
        );
      } else {
        setAuthError('No se pudo completar el inicio de sesión con Google.');
      }
      return null;
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
  }, []);

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    return signInWithGoogle();
  }, [signInWithGoogle]);

  const toggleFavoriteBuilding = useCallback(
    async (buildingId: string) => {
      const activeUser = await ensureSignedIn();
      if (!activeUser) return;

      const progRef = doc(db, 'userProgress', activeUser.uid);
      const currentFavs = progress?.favoriteBuildingIds || [];
      const nextFavs = currentFavs.includes(buildingId)
        ? currentFavs.filter((id) => id !== buildingId)
        : [...currentFavs, buildingId];

      const payload: UserProgress = {
        ownerId: activeUser.uid,
        favoriteBuildingIds: nextFavs,
        visitedBuildingIds: progress?.visitedBuildingIds || [],
        completedTourIds: progress?.completedTourIds || [],
        updatedAt: new Date().toISOString(),
      };

      try {
        await setDoc(progRef, payload, { merge: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `userProgress/${activeUser.uid}`);
      }
    },
    [ensureSignedIn, progress]
  );

  const markBuildingVisited = useCallback(
    async (buildingId: string, tourId?: string, allTourStops?: string[]) => {
      const activeUser = await ensureSignedIn();
      if (!activeUser) return;

      const progRef = doc(db, 'userProgress', activeUser.uid);
      const currentVisited = progress?.visitedBuildingIds || [];
      const nextVisited = currentVisited.includes(buildingId)
        ? currentVisited
        : [...currentVisited, buildingId];

      const currentCompleted = progress?.completedTourIds || [];
      let nextCompleted = currentCompleted;
      if (
        tourId &&
        allTourStops &&
        allTourStops.length > 0 &&
        allTourStops.every((id) => nextVisited.includes(id)) &&
        !currentCompleted.includes(tourId)
      ) {
        nextCompleted = [...currentCompleted, tourId];
      }

      const payload: UserProgress = {
        ownerId: activeUser.uid,
        favoriteBuildingIds: progress?.favoriteBuildingIds || [],
        visitedBuildingIds: nextVisited,
        completedTourIds: nextCompleted,
        updatedAt: new Date().toISOString(),
      };

      try {
        await setDoc(progRef, payload, { merge: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `userProgress/${activeUser.uid}`);
      }
    },
    [ensureSignedIn, progress]
  );

  const effectiveRole: UserRole =
    user?.email?.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() && user.emailVerified
      ? 'admin'
      : profile?.role || 'usuario';

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        progress,
        role: effectiveRole,
        isAdmin: effectiveRole === 'admin',
        isGuide: effectiveRole === 'guia' || effectiveRole === 'admin',
        authReady,
        authError,
        needsExternalBrowser,
        standaloneUrl,
        signInWithGoogle,
        signOut,
        toggleFavoriteBuilding,
        markBuildingVisited,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
