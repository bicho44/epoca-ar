import React from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Heart,
  LogIn,
  LogOut,
  Minus,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  ShieldCheck,
  Sun,
  Type,
  User as UserIcon,
  X,
} from 'lucide-react';
import { TYPOGRAPHY_PRESETS, useTypography } from '../context/TypographyContext';
import { useAuth } from '../context/AuthContext';
import type { FontMode } from '../types';

interface UserProfileSheetProps {
  onClose: () => void;
}

export const UserProfileSheet: React.FC<UserProfileSheetProps> = ({ onClose }) => {
  const { user, profile, progress, role, signInWithGoogle, signOut } = useAuth();
  const { prefs, syncingCloud, updatePrefs, applyPreset, resetPrefs, saveToAccount } =
    useTypography();

  const roleLabels: Record<string, { label: string; cls: string }> = {
    admin: { label: 'Administrador', cls: 'bg-copper-100 text-copper-600' },
    guia: { label: 'Guía de Tours', cls: 'bg-pine-100 text-pine-700' },
    usuario: { label: 'Turista', cls: 'bg-paper-200 text-ink-700' },
  };

  const roleBadge = roleLabels[role] || roleLabels.usuario;

  const fontModes: { id: FontMode; label: string; sample: string }[] = [
    { id: 'editorial', label: 'Editorial', sample: 'Fraunces + Sans' },
    { id: 'sans', label: 'Sin serifas', sample: 'Máxima claridad' },
    { id: 'serif', label: 'Clásico', sample: 'Todo Fraunces' },
  ];

  const visitedCount = progress?.visitedBuildingIds?.length || 0;
  const favCount = progress?.favoriteBuildingIds?.length || 0;
  const completedToursCount = progress?.completedTourIds?.length || 0;

  return (
    <div
      className="fixed inset-0 z-[1250] flex items-end justify-center bg-ink-900/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-paper-300 bg-white text-ink-900 shadow-editorial sm:max-w-lg sm:rounded-3xl">
        {/* Sheet Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-paper-300 bg-paper-50 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-copper-100 text-copper-600">
              <UserIcon className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-editorial text-xl font-bold leading-tight text-ink-900">
                Ficha de Usuario
              </h2>
              <p className="text-xs text-ink-500">Cuenta, pasaporte y preferencias de lectura</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-paper-300 bg-white text-ink-700 hover:bg-paper-100"
            aria-label="Cerrar ficha de usuario"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="touch-scroll flex-1 space-y-5 overflow-y-auto p-4 pb-6">
          {/* User Identity & Passport Card */}
          <section className="rounded-2xl border border-paper-300 bg-paper-50 p-4">
            {user ? (
              <div className="space-y-3.5">
                <div className="flex items-center gap-3">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Usuario'}
                      className="h-12 w-12 rounded-full border border-paper-300 object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-copper-100 text-copper-600">
                      <ShieldCheck className="h-6 w-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate font-bold text-ink-900">
                        {profile?.displayName || user.displayName || 'Visitante'}
                      </p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${roleBadge.cls}`}
                      >
                        {roleBadge.label}
                      </span>
                    </div>
                    <p className="truncate text-xs text-ink-500">{user.email}</p>
                  </div>
                </div>

                {/* Passport Stats */}
                <div className="grid grid-cols-3 gap-2 border-t border-paper-300/70 pt-3 text-center">
                  <div className="rounded-xl bg-white p-2 border border-paper-200">
                    <CheckCircle2 className="mx-auto h-4 w-4 text-pine-700" />
                    <span className="mt-0.5 block font-mono text-base font-bold text-ink-900">
                      {visitedCount}
                    </span>
                    <span className="block text-[10px] text-ink-500">Visitados</span>
                  </div>
                  <div className="rounded-xl bg-white p-2 border border-paper-200">
                    <Heart className="mx-auto h-4 w-4 text-copper-500" />
                    <span className="mt-0.5 block font-mono text-base font-bold text-ink-900">
                      {favCount}
                    </span>
                    <span className="block text-[10px] text-ink-500">Favoritos</span>
                  </div>
                  <div className="rounded-xl bg-white p-2 border border-paper-200">
                    <RouteIcon className="mx-auto h-4 w-4 text-ink-700" />
                    <span className="mt-0.5 block font-mono text-base font-bold text-ink-900">
                      {completedToursCount}
                    </span>
                    <span className="block text-[10px] text-ink-500">Recorridos</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    await signOut();
                    onClose();
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-paper-300 bg-white px-3 py-2 text-xs font-semibold text-ink-700 hover:bg-paper-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Cerrar sesión
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-center">
                <p className="font-editorial text-xl font-bold text-ink-900">
                  Explorando como visitante
                </p>
                <p className="reading-copy text-xs text-ink-600">
                  Iniciá sesión con Google para guardar tus edificios favoritos, tu progreso en los
                  recorridos y sincronizar tus preferencias de tipografía en todos tus dispositivos.
                </p>
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink-900 px-4 py-2.5 text-xs font-bold text-paper-50 shadow hover:bg-ink-700"
                >
                  <LogIn className="h-4 w-4 text-copper-400" />
                  Ingresar con Google
                </button>
              </div>
            )}
          </section>

          {/* Variable Typography Section inside User Profile */}
          <section className="space-y-4 border-t border-paper-200 pt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Type className="h-4 w-4 text-copper-600" />
                <h3 className="font-editorial text-xl font-bold text-ink-900">
                  Tipografía y lectura
                </h3>
              </div>
              <span className="text-[11px] text-ink-500">
                {user
                  ? syncingCloud
                    ? 'Sincronizando...'
                    : 'Guardado en tu cuenta'
                  : 'Guardado en este dispositivo'}
              </span>
            </div>

            {/* Live Variable Font Preview */}
            <div className="rounded-2xl border border-paper-300 bg-paper-50 p-3.5">
              <span className="mb-1 inline-block rounded-full bg-copper-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-copper-600">
                Vista previa en vivo
              </span>
              <h4 className="font-editorial text-xl leading-snug text-ink-900">
                Centro Cívico de Bariloche · 1940
              </h4>
              <p className="reading-copy mt-1 text-sm text-ink-700">
                Construido con piedra toba verde del Cerro Carbón y madera de alerce, enmarca el
                lago Nahuel Huapi y la memoria fundacional de la ciudad.
              </p>
            </div>

            {/* Quick Presets */}
            <div className="grid grid-cols-2 gap-2">
              {TYPOGRAPHY_PRESETS.map((preset) => {
                const isActive =
                  Math.abs(prefs.fontScale - preset.prefs.fontScale) < 0.01 &&
                  prefs.fontWeight === preset.prefs.fontWeight &&
                  prefs.fontMode === preset.prefs.fontMode &&
                  prefs.highContrast === preset.prefs.highContrast;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.prefs)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      isActive
                        ? 'border-copper-500 bg-copper-100/60 ring-1 ring-copper-500'
                        : 'border-paper-300 bg-white hover:bg-paper-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-ink-900">{preset.label}</span>
                      {isActive && <Check className="h-3.5 w-3.5 text-copper-600" />}
                    </div>
                    <span className="mt-0.5 block text-[11px] text-ink-500">{preset.desc}</span>
                  </button>
                );
              })}
            </div>

            {/* Scale Control */}
            <div className="space-y-2 rounded-2xl border border-paper-300 bg-paper-50/70 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-ink-900">Tamaño de letra</span>
                <span className="font-mono text-xs font-semibold text-copper-600">
                  {Math.round(prefs.fontScale * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale - 0.05 })}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-paper-300 bg-white text-ink-900 active:scale-95"
                  aria-label="Reducir tamaño de texto"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="range"
                  min={0.85}
                  max={1.4}
                  step={0.05}
                  value={prefs.fontScale}
                  onChange={(e) => updatePrefs({ fontScale: Number(e.target.value) })}
                  className="light-range flex-1"
                  aria-label="Escala de tamaño de texto"
                />
                <button
                  type="button"
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale + 0.05 })}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-paper-300 bg-white text-ink-900 active:scale-95"
                  aria-label="Aumentar tamaño de texto"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Variable Font Continuous Axes */}
            <div className="space-y-3 rounded-2xl border border-paper-300 bg-paper-50/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                Ejes de tipografía variable
              </p>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-ink-900">Grosor del trazo (wght)</span>
                  <span className="font-mono text-ink-500">{prefs.fontWeight}</span>
                </div>
                <input
                  type="range"
                  min={350}
                  max={650}
                  step={10}
                  value={prefs.fontWeight}
                  onChange={(e) => updatePrefs({ fontWeight: Number(e.target.value) })}
                  className="light-range w-full"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-ink-900">Interlineado en reseñas</span>
                  <span className="font-mono text-ink-500">{prefs.lineHeight.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={1.35}
                  max={1.95}
                  step={0.05}
                  value={prefs.lineHeight}
                  onChange={(e) => updatePrefs({ lineHeight: Number(e.target.value) })}
                  className="light-range w-full"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-ink-900">Espaciado de letras</span>
                  <span className="font-mono text-ink-500">
                    {prefs.letterSpacing >= 0 ? '+' : ''}
                    {prefs.letterSpacing.toFixed(2)}em
                  </span>
                </div>
                <input
                  type="range"
                  min={-0.01}
                  max={0.05}
                  step={0.005}
                  value={prefs.letterSpacing}
                  onChange={(e) => updatePrefs({ letterSpacing: Number(e.target.value) })}
                  className="light-range w-full"
                />
              </label>

              {prefs.fontMode !== 'sans' && (
                <label className="block space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-ink-900">Suavidad serif (SOFT)</span>
                    <span className="font-mono text-ink-500">{prefs.fontSoftness}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={prefs.fontSoftness}
                    onChange={(e) => updatePrefs({ fontSoftness: Number(e.target.value) })}
                    className="light-range w-full"
                  />
                </label>
              )}
            </div>

            {/* Font Family */}
            <div className="grid grid-cols-3 gap-2">
              {fontModes.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => updatePrefs({ fontMode: mode.id })}
                  className={`rounded-xl border px-2.5 py-2 text-center transition ${
                    prefs.fontMode === mode.id
                      ? 'border-ink-900 bg-ink-900 text-paper-50'
                      : 'border-paper-300 bg-white text-ink-700 hover:bg-paper-50'
                  }`}
                >
                  <span className="block text-xs font-bold">{mode.label}</span>
                  <span className="mt-0.5 block text-[10px] opacity-80">{mode.sample}</span>
                </button>
              ))}
            </div>

            {/* High Contrast Outdoor Toggle */}
            <button
              type="button"
              onClick={() => updatePrefs({ highContrast: !prefs.highContrast })}
              className={`flex w-full items-center justify-between rounded-2xl border p-3.5 text-left transition ${
                prefs.highContrast
                  ? 'border-ink-900 bg-ink-900 text-paper-50'
                  : 'border-paper-300 bg-paper-50 text-ink-900 hover:bg-paper-100'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Sun
                  className={`h-5 w-5 ${prefs.highContrast ? 'text-copper-400' : 'text-copper-600'}`}
                />
                <div>
                  <span className="block text-xs font-bold">Modo alto contraste exterior</span>
                  <span className="block text-[11px] opacity-80">
                    Mejora la nitidez al leer bajo luz solar directa
                  </span>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  prefs.highContrast ? 'bg-copper-500 text-paper-50' : 'bg-paper-200 text-ink-700'
                }`}
              >
                {prefs.highContrast ? 'Activo' : 'Off'}
              </span>
            </button>
          </section>
        </div>

        {/* Footer */}
        <div className="safe-bottom flex shrink-0 items-center justify-between gap-2 border-t border-paper-300 bg-paper-50 px-4 pt-3">
          <button
            type="button"
            onClick={resetPrefs}
            className="inline-flex items-center gap-1.5 rounded-xl border border-paper-300 bg-white px-3 py-2 text-xs font-semibold text-ink-700 hover:bg-paper-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restablecer
          </button>

          {!user ? (
            <button
              type="button"
              onClick={saveToAccount}
              className="inline-flex items-center gap-1.5 rounded-xl bg-copper-500 px-3.5 py-2 text-xs font-bold text-paper-50 shadow hover:bg-copper-600"
            >
              <Cloud className="h-3.5 w-3.5" />
              Sincronizar con Google
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-ink-900 px-4 py-2 text-xs font-bold text-paper-50"
            >
              Listo
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
