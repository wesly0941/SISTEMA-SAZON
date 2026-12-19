import React from 'react';
import { EffectiveTheme } from '../../lib/themes';

interface ThemeAtmosphereProps {
  theme: EffectiveTheme;
}

interface ParticleConfig {
  left: string;
  size: string;
  duration: string;
  delay: string;
  drift: string;
  opacity: number;
  glyph: string;
  color: string;
}

const PRESETS: Partial<Record<EffectiveTheme, { glyphs: string[]; colors: string[]; opacity: number }>> = {
  navidad: {
    glyphs: ['❄', '❅', '✦', '❄'],
    colors: ['#DC2626', '#15803D', '#D4AF37', '#94A3B8'],
    opacity: 0.28,
  },
  halloween: {
    glyphs: ['✦', '🎃', '✧', '•'],
    colors: ['#FB923C', '#A855F7', '#F59E0B', '#C084FC'],
    opacity: 0.3,
  },
  san_valentin: {
    glyphs: ['♥', '♡', '✦', '♥'],
    colors: ['#E11D48', '#FB7185', '#F43F5E', '#FDA4AF'],
    opacity: 0.26,
  },
  carnaval: {
    glyphs: ['●', '◆', '✦', '▲'],
    colors: ['#0F766E', '#EAB308', '#EC4899', '#2563EB'],
    opacity: 0.26,
  },
};

function buildParticles(theme: EffectiveTheme): ParticleConfig[] {
  const preset = PRESETS[theme];
  if (!preset) return [];
  const count = 14;
  return Array.from({ length: count }, (_, idx) => {
    const leftPct = Math.round(((idx * 7.3 + 3) % 94) + 2);
    const duration = 12 + (idx % 6) * 2.4;
    const delay = -((idx * 1.9) % duration);
    const drift = idx % 2 === 0 ? `${18 + (idx % 4) * 10}px` : `-${18 + (idx % 4) * 10}px`;
    const size = `${11 + (idx % 4) * 3}px`;
    return {
      left: `${leftPct}%`,
      size,
      duration: `${duration.toFixed(1)}s`,
      delay: `${delay.toFixed(1)}s`,
      drift,
      opacity: preset.opacity,
      glyph: preset.glyphs[idx % preset.glyphs.length],
      color: preset.colors[idx % preset.colors.length],
    };
  });
}

export const ThemeAtmosphere: React.FC<ThemeAtmosphereProps> = ({ theme }) => {
  const particles = buildParticles(theme);
  if (particles.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden"
    >
      {particles.map((p, i) => (
        <span
          key={`${theme}_${i}`}
          className="sazon-particle"
          style={
            {
              left: p.left,
              fontSize: p.size,
              color: p.color,
              '--p-duration': p.duration,
              '--p-delay': p.delay,
              '--p-drift': p.drift,
              '--p-opacity': p.opacity,
            } as React.CSSProperties
          }
        >
          {p.glyph}
        </span>
      ))}
    </div>
  );
};
