/// <reference types="vite/client" />

declare module '../../shared/barilocheSeed.js' {
  import type { Building, City, HistoricalPhoto, Tour } from './types';
  export const BOOTSTRAP_ADMIN_EMAIL: string;
  export const BARILOCHE_CITY: City;
  export const BARILOCHE_BUILDINGS: Building[];
  export const BARILOCHE_PHOTOS: HistoricalPhoto[];
  export const BARILOCHE_TOURS: Tour[];
}
