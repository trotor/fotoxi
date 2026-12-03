import { useI18n } from './i18n/useTranslation'

const LOCALES = { en: 'en-US', fi: 'fi-FI' } as const

/** Format a count for the current UI language: 64 811 (fi), 64,811 (en). */
export function formatCount(n: number, lang: keyof typeof LOCALES): string {
  return n.toLocaleString(LOCALES[lang])
}

/** Hook returning a count formatter bound to the current UI language. */
export function useFormatCount(): (n: number) => string {
  const lang = useI18n(s => s.lang)
  return (n: number) => formatCount(n, lang)
}

/** Exposure time in seconds → "1/98 s" below one second, otherwise "2.5 s". */
export function formatExposure(value: string | number | null | undefined): string | null {
  const s = typeof value === 'string' ? parseFloat(value) : value
  if (s == null || !Number.isFinite(s) || s <= 0) return null
  if (s < 1) return `1/${Math.round(1 / s)} s`
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`
}

/** Focal length → at most one decimal: "2.7 mm", "50 mm". */
export function formatFocalLength(mm: number | null | undefined): string | null {
  if (mm == null || !Number.isFinite(mm) || mm <= 0) return null
  return `${Math.round(mm * 10) / 10} mm`
}

/** Aperture → "f/1.6", "f/10"; implausible values (0, corrupt EXIF) are hidden. */
export function formatAperture(f: number | null | undefined): string | null {
  if (f == null || !Number.isFinite(f) || f < 0.5) return null
  return `f/${Math.round(f * 10) / 10}`
}
