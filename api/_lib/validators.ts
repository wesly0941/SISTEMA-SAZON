export const RUBROS_FIJOS = [
  'Proteínas',
  'Condimentos y Especias',
  'Víveres',
  'Verduras y Vegetales',
  'Lácteos',
  'Bebidas',
] as const;

export const ALLOWED_UNITS = [
  'Kg',
  'Gramos',
  'Lts',
  'Unid',
  'Paquetes',
  'Latas',
] as const;

export const ALLOWED_ASSET_STATES = [
  'Operativo / Óptimo',
  'En Uso (Buen Estado)',
  'Requiere Mantenimiento',
] as const;

export const DEFAULT_DISH_IMAGE_PATH =
  '/src/assets/images/default_dish_plate_1795642040850.jpg';

const MAX_IMAGE_BASE64_BYTES = 600 * 1024; // 600 KB decoded max

export function cleanText(
  value: unknown,
  minLen: number,
  maxLen: number
): string | null {
  if (typeof value !== 'string') return null;
  // Strip ASCII control characters except standard space
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (cleaned.length < minLen || cleaned.length > maxLen) {
    return null;
  }
  return cleaned;
}

export function parsePositiveInt(value: unknown, max = 1_000_000): number | null {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(num) || num < 1 || num > max) return null;
  return num;
}

export function parseNumberInRange(
  value: unknown,
  min: number,
  max: number
): number | null {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return Number(num.toFixed(3));
}

export function isValidISODate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(value);
}

export function isValidISOMonth(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false;
  return true;
}

export function isValidRubro(value: unknown): value is (typeof RUBROS_FIJOS)[number] {
  return (
    typeof value === 'string' &&
    (RUBROS_FIJOS as readonly string[]).includes(value)
  );
}

export function validateDishImage(value: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_DISH_IMAGE_PATH;
  }
  if (typeof value !== 'string') return null;
  if (value === DEFAULT_DISH_IMAGE_PATH) return value;

  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
    value
  );
  if (!match) return null;

  const [, format, base64Data] = match;
  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64Data, 'base64');
  } catch {
    return null;
  }

  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BASE64_BYTES) {
    return null;
  }

  // Verify real image magic bytes (prevents spoofed HTML/SVG/JS files)
  if (format === 'jpeg' || format === 'jpg') {
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    return isJpeg ? value : null;
  }

  if (format === 'png') {
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a;
    return isPng ? value : null;
  }

  if (format === 'webp') {
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return isWebp ? value : null;
  }

  return null;
}
