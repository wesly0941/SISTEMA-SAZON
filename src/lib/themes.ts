export type EffectiveTheme =
  | 'normal'
  | 'dark'
  | 'navidad'
  | 'halloween'
  | 'san_valentin'
  | 'carnaval';

export type ThemeMode = 'auto' | EffectiveTheme;

export const ALLOWED_THEME_MODES: readonly ThemeMode[] = [
  'auto',
  'normal',
  'dark',
  'navidad',
  'halloween',
  'san_valentin',
  'carnaval',
] as const;

export interface ThemeDefinition {
  id: EffectiveTheme;
  name: string;
  shortLabel: string;
  emoji: string;
  description: string;
  autoRange?: string;
  isDark: boolean;
  swatches: {
    bg: string;
    surface: string;
    primary: string;
    accent: string;
  };
}

export const THEME_DEFINITIONS: Record<EffectiveTheme, ThemeDefinition> = {
  normal: {
    id: 'normal',
    name: 'Clásico Corporativo',
    shortLabel: 'Clásico',
    emoji: '✨',
    description:
      'Diseño institucional original en vino tinto y dorado. Ideal para el resto del año sin festividades.',
    autoRange: 'Resto del año',
    isDark: false,
    swatches: {
      bg: '#F8FAFC',
      surface: '#FFFFFF',
      primary: '#8B1E3F',
      accent: '#D4AF37',
    },
  },
  dark: {
    id: 'dark',
    name: 'Modo Oscuro Elegante',
    shortLabel: 'Modo Oscuro',
    emoji: '🌙',
    description:
      'Interfaz nocturna de alto contraste en tonos pizarra profundos con detalles vino y oro para descanso visual.',
    isDark: true,
    swatches: {
      bg: '#0B1120',
      surface: '#131C31',
      primary: '#C02657',
      accent: '#E5C158',
    },
  },
  navidad: {
    id: 'navidad',
    name: 'Navidad Festiva',
    shortLabel: 'Navidad',
    emoji: '🎄',
    description:
      'Rojo navideño, verde pino, dorado brillante y copos de nieve suaves animados en todo el sistema.',
    autoRange: '1 dic – 6 ene',
    isDark: false,
    swatches: {
      bg: '#FBF8F3',
      surface: '#FFFFFF',
      primary: '#B91C1C',
      accent: '#15803D',
    },
  },
  halloween: {
    id: 'halloween',
    name: 'Noche de Halloween',
    shortLabel: 'Halloween',
    emoji: '🎃',
    description:
      'Estilo nocturno en morado profundo y naranja calabaza con destellos otoñales sutiles.',
    autoRange: '20 oct – 2 nov',
    isDark: true,
    swatches: {
      bg: '#110C1D',
      surface: '#1B142E',
      primary: '#EA580C',
      accent: '#A855F7',
    },
  },
  san_valentin: {
    id: 'san_valentin',
    name: 'Día de los Enamorados',
    shortLabel: 'San Valentín',
    emoji: '💝',
    description:
      'Paleta romántica en rosa frambuesa, fondo rosado suave y corazones flotantes delicados.',
    autoRange: '7 feb – 16 feb',
    isDark: false,
    swatches: {
      bg: '#FFF5F7',
      surface: '#FFFFFF',
      primary: '#E11D48',
      accent: '#FB7185',
    },
  },
  carnaval: {
    id: 'carnaval',
    name: 'Carnaval & Fiesta',
    shortLabel: 'Carnaval',
    emoji: '🎭',
    description:
      'Colores festivos en verde esmeralda, turquesa fresco, dorado alegre y confeti sutil.',
    isDark: false,
    swatches: {
      bg: '#F0FDFA',
      surface: '#FFFFFF',
      primary: '#0F766E',
      accent: '#EAB308',
    },
  },
};

export const THEME_LIST: ThemeDefinition[] = [
  THEME_DEFINITIONS.normal,
  THEME_DEFINITIONS.dark,
  THEME_DEFINITIONS.navidad,
  THEME_DEFINITIONS.halloween,
  THEME_DEFINITIONS.san_valentin,
  THEME_DEFINITIONS.carnaval,
];

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return (
    typeof value === 'string' &&
    (ALLOWED_THEME_MODES as readonly string[]).includes(value)
  );
}

/**
 * Determines which seasonal theme applies automatically for a given date.
 * - Feb 7 – Feb 16: San Valentín
 * - Oct 20 – Nov 2: Halloween
 * - Dec 1 – Jan 6: Navidad
 * - All other dates: Normal (Clásico Corporativo)
 */
export function getAutoThemeForDate(date: Date = new Date()): EffectiveTheme {
  const month = date.getMonth() + 1; // 1..12
  const day = date.getDate(); // 1..31

  if (month === 2 && day >= 7 && day <= 16) {
    return 'san_valentin';
  }
  if ((month === 10 && day >= 20) || (month === 11 && day <= 2)) {
    return 'halloween';
  }
  if (month === 12 || (month === 1 && day <= 6)) {
    return 'navidad';
  }
  return 'normal';
}

export function resolveEffectiveTheme(
  mode: ThemeMode,
  date: Date = new Date()
): EffectiveTheme {
  if (mode === 'auto') {
    return getAutoThemeForDate(date);
  }
  return mode;
}
