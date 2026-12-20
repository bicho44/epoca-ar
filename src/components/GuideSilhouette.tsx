import React from 'react';
import type { GuidePreset } from '../types';

interface GuideSilhouetteProps {
  preset: GuidePreset;
  aligned: boolean;
}

export const GuideSilhouette: React.FC<GuideSilhouetteProps> = ({ preset, aligned }) => {
  const stroke = aligned ? '#6EE7B7' : '#F2C185';
  const strokeOpacity = aligned ? 0.92 : 0.78;

  return (
    <svg
      viewBox="0 0 400 300"
      className="pointer-events-none absolute inset-0 h-full w-full"
      preserveAspectRatio="xMidYMid meet"
    >
      {/* Subtle framing corner reticles */}
      <g stroke={stroke} strokeWidth="1.5" strokeOpacity={strokeOpacity} fill="none">
        <path d="M 24 44 L 24 24 L 44 24" />
        <path d="M 356 24 L 376 24 L 376 44" />
        <path d="M 24 256 L 24 276 L 44 276" />
        <path d="M 356 276 L 376 276 L 376 256" />
        {/* Horizon reference ticks */}
        <line x1="16" y1="185" x2="36" y2="185" strokeDasharray="3 3" opacity="0.6" />
        <line x1="364" y1="185" x2="384" y2="185" strokeDasharray="3 3" opacity="0.6" />
      </g>

      {preset === 'tower' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          {/* Clock tower silhouette */}
          <path d="M 168 235 L 168 74 L 200 42 L 232 74 L 232 235" />
          <circle cx="200" cy="86" r="13" />
          {/* Left wing arches */}
          <path d="M 48 235 L 48 148 L 80 120 L 168 120" />
          <path d="M 78 235 L 78 205 A 14 14 0 0 1 106 205 L 106 235" />
          <path d="M 118 235 L 118 205 A 14 14 0 0 1 146 205 L 146 235" />
          {/* Right wing */}
          <path d="M 232 142 L 348 142 L 348 235" />
          <line x1="36" y1="235" x2="364" y2="235" strokeDasharray="4 4" />
        </g>
      )}

      {preset === 'cathedral' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          {/* Neo-Gothic spire */}
          <path d="M 200 22 L 182 110 L 218 110 Z" />
          <path d="M 176 110 L 176 245 L 224 245 L 224 110" />
          {/* Side naves */}
          <path d="M 118 245 L 118 175 L 176 146" />
          <path d="M 282 245 L 282 175 L 224 146" />
          {/* Pointed arch portal */}
          <path d="M 186 245 L 186 206 Q 200 184 214 206 L 214 245" />
          <line x1="60" y1="245" x2="340" y2="245" strokeDasharray="4 4" />
        </g>
      )}

      {preset === 'pier' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          {/* Mountain ridge & lake horizon */}
          <path d="M 25 128 L 88 86 L 145 112 L 215 92 L 288 122 L 375 102" />
          <line x1="25" y1="158" x2="375" y2="158" />
          {/* Perspective wooden pier */}
          <path d="M 55 265 L 165 162 L 225 162 L 170 265" />
          {/* Boathouse */}
          <path d="M 58 178 L 58 134 L 94 116 L 130 134 L 130 178" />
        </g>
      )}

      {preset === 'street' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          {/* Vanishing perspective street lines */}
          <line x1="35" y1="268" x2="188" y2="165" />
          <line x1="365" y1="268" x2="212" y2="165" />
          {/* Left gabled facades */}
          <path d="M 28 245 L 28 110 L 82 72 L 132 110 L 132 198" />
          {/* Right gabled facades */}
          <path d="M 372 245 L 372 110 L 318 72 L 268 110 L 268 198" />
        </g>
      )}

      {preset === 'lodge' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          {/* Grand Alpine Lodge rooflines */}
          <path d="M 52 225 L 52 135 L 95 92 L 140 135 L 210 135 L 258 84 L 308 135 L 348 135 L 348 225" />
          {/* Chimneys */}
          <rect x="118" y="68" width="14" height="40" />
          <rect x="218" y="68" width="14" height="52" />
          {/* Entrance portico */}
          <path d="M 220 225 L 220 175 L 268 158 L 312 175 L 312 225" />
          <line x1="36" y1="225" x2="364" y2="225" strokeDasharray="4 4" />
        </g>
      )}

      {preset === 'facade' && (
        <g
          stroke={stroke}
          strokeWidth="2"
          strokeDasharray="7 5"
          strokeOpacity={strokeOpacity}
          fill="none"
        >
          <rect x="70" y="75" width="260" height="165" rx="4" />
          <line x1="70" y1="145" x2="330" y2="145" />
          <path d="M 176 240 L 176 184 A 24 24 0 0 1 224 184 L 224 240" />
        </g>
      )}
    </svg>
  );
};
