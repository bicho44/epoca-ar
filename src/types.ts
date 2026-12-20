export type UserRole = 'usuario' | 'guia' | 'admin';

export type GuidePreset = 'tower' | 'cathedral' | 'facade' | 'street' | 'pier' | 'lodge';

export type TourDifficulty = 'facil' | 'moderada' | 'exigente';

export type FontMode = 'editorial' | 'sans' | 'serif';

export interface TypographyPrefs {
  fontScale: number;
  fontWeight: number;
  fontSoftness: number;
  lineHeight: number;
  letterSpacing: number;
  fontMode: FontMode;
  highContrast: boolean;
}

export interface UserPreferences extends TypographyPrefs {
  ownerId: string;
  updatedAt: string;
}

export interface City {
  id: string;
  name: string;
  province: string;
  country: string;
  description: string;
  centerLat: number;
  centerLng: number;
  defaultZoom: number;
  isPublished: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Building {
  id: string;
  cityId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  yearBuilt: number;
  architect: string;
  style: string;
  summary: string;
  curiosities: string[];
  tags: string[];
  coverPhotoUrl: string;
  isPublished: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface HistoricalPhoto {
  id: string;
  buildingId: string;
  cityId: string;
  title: string;
  year: number;
  eraLabel: string;
  description: string;
  credit: string;
  imageUrl: string;
  vantageLat: number;
  vantageLng: number;
  targetLat: number;
  targetLng: number;
  azimuthDeg: number;
  pitchDeg: number;
  rollDeg: number;
  fovDeg: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  perspectiveSkewX: number;
  perspectiveSkewY: number;
  guidePreset: GuidePreset;
  order: number;
  isPublished: boolean;
  calibratedBy: string;
  updatedAt: string;
}

export interface Tour {
  id: string;
  cityId: string;
  name: string;
  description: string;
  difficulty: TourDifficulty;
  durationMin: number;
  distanceKm: number;
  stopIds: string[];
  routePolylineJson: string;
  isPublished: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LiveSession {
  sessionCode: string;
  tourId: string;
  cityId: string;
  tourName: string;
  guideUid: string;
  guideName: string;
  status: 'active' | 'ended';
  activeStopId: string;
  activePhotoId: string;
  shareGuideLocation: boolean;
  guideLat: number;
  guideLng: number;
  announcement: string;
  announcementAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface UserProgress {
  ownerId: string;
  favoriteBuildingIds: string[];
  visitedBuildingIds: string[];
  completedTourIds: string[];
  updatedAt: string;
}

export interface UserInvite {
  email: string;
  displayName: string;
  role: UserRole;
  invitedBy: string;
  createdAt: string;
  updatedAt: string;
}
