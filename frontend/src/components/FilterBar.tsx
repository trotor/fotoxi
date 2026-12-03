import { useI18n } from '../i18n/useTranslation'
import { useFormatCount } from '../format'

interface FilterBarProps {
  dateFrom: string
  dateTo: string
  camera: string
  minQuality: string
  total: number
  onDateFrom: (v: string) => void
  onDateTo: (v: string) => void
  onCamera: (v: string) => void
  onMinQuality: (v: string) => void
  /** Apply the camera text (Enter or leaving the field). Other fields apply on change. */
  onCameraCommit: () => void
}

const inputClass =
  'bg-gray-800 border border-gray-600 rounded px-3 py-1.5 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500'

export default function FilterBar({
  dateFrom,
  dateTo,
  camera,
  minQuality,
  total,
  onDateFrom,
  onDateTo,
  onCamera,
  onMinQuality,
  onCameraCommit,
}: FilterBarProps) {
  const { t } = useI18n()
  const fmt = useFormatCount()
  return (
    <div className="flex flex-wrap items-center gap-2 sm:gap-3 py-3 border-b border-gray-800">
      <input
        type="date"
        value={dateFrom}
        onChange={e => onDateFrom(e.target.value)}
        className={inputClass}
      />
      <span className="text-gray-500 text-sm">–</span>
      <input
        type="date"
        value={dateTo}
        onChange={e => onDateTo(e.target.value)}
        className={inputClass}
      />
      <input
        type="text"
        value={camera}
        onChange={e => onCamera(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && onCameraCommit()}
        onBlur={onCameraCommit}
        className={`${inputClass} w-40`}
        placeholder={t('stats.cameras')}
      />
      <select
        value={minQuality}
        onChange={e => onMinQuality(e.target.value)}
        className={inputClass}
        title={t('search.min_quality')}
      >
        <option value="">{t('search.quality_any')}</option>
        <option value="0.3">{t('search.min_quality')} ≥ 0.3</option>
        <option value="0.5">{t('search.min_quality')} ≥ 0.5</option>
        <option value="0.7">{t('search.min_quality')} ≥ 0.7</option>
        <option value="0.9">{t('search.min_quality')} ≥ 0.9</option>
      </select>
      <span className="hidden md:inline text-gray-400 text-sm ml-auto">{fmt(total)} {t('search.images')}</span>
    </div>
  )
}
