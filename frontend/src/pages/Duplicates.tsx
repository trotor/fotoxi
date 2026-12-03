import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type { DuplicateGroup, DuplicateMember, BulkResolveSummary } from '../api'
import { getDuplicates, findDuplicates, bulkResolveDuplicates, thumbUrl,
         unresolveDuplicateGroup, getSettings } from '../api'
import { useI18n } from '../i18n/useTranslation'
import { useToast } from '../components/Toast'
import { useFormatCount } from '../format'

/** Human-readable byte size */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

/** Hamming distance between two hex hash strings */
function hammingDistance(a: string | null, b: string | null): number | null {
  if (!a || !b || a.length !== b.length) return null
  let dist = 0
  for (let i = 0; i < a.length; i++) {
    const xor = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    // Count bits in nibble
    dist += ((xor >> 3) & 1) + ((xor >> 2) & 1) + ((xor >> 1) & 1) + (xor & 1)
  }
  return dist
}

function useMatchLabels() {
  const { t } = useI18n()
  return {
    exact: t('dup.exact_copy'),
    phash: t('dup.visual_copy'),
    burst: t('dup.burst'),
    'exact+phash': t('dup.exact_visual'),
    'phash+burst': t('dup.burst_visual'),
    'exact+phash+burst': t('dup.exact_burst_visual'),
  } as Record<string, string>
}

function folderOf(path: string | null | undefined): string {
  if (!path) return ''
  const parts = path.split('/')
  return parts.slice(0, -1).join('/')
}

function shortFolder(path: string | null | undefined): string {
  if (!path) return ''
  const parts = path.split('/').filter(Boolean)
  return parts.slice(-2).join('/')
}

/** Score path quality - prefer cloud originals over downloads/temp */
function pathScore(path: string | null): number {
  if (!path) return 0
  const p = path.toLowerCase()
  if (p.includes('/originals/')) return 30
  if (p.includes('onedrive') || p.includes('googledrive') || p.includes('icloud')) return 20
  if (p.includes('/pictures/') || p.includes('/valokuvat/')) return 15
  if (p.includes('/documents/')) return 10
  if (p.includes('/downloads/')) return 5
  return 10
}

/** Determine why this image is recommended */
function bestReason(m: DuplicateMember, members: DuplicateMember[], t: (k: string) => string): string {
  const img = m.image
  if (!img) return ''
  const reasons: string[] = []
  const maxSize = Math.max(...members.map(m2 => m2.image?.file_size ?? 0))
  const maxPixels = Math.max(...members.map(m2 => (m2.image?.width ?? 0) * (m2.image?.height ?? 0)))
  if (img.file_size === maxSize && members.length > 1) reasons.push(t('dup.reason_largest'))
  if ((img.width ?? 0) * (img.height ?? 0) === maxPixels && maxPixels > 0) reasons.push(t('dup.reason_resolution'))
  if (pathScore(img.file_path) >= 20) reasons.push(t('dup.reason_original'))
  return reasons.join(', ') || t('dup.reason_recommended')
}

function findBest(members: DuplicateMember[]): number {
  if (!members.length) return 0
  let bestId = members[0].image_id
  let bestScore = 0
  for (const m of members) {
    const img = m.image
    if (!img) continue
    const pixels = (img.width ?? 0) * (img.height ?? 0)
    const size = img.file_size ?? 0
    // Weighted: resolution > size > path quality
    const score = pixels * 1000 + size + pathScore(img.file_path) * 100000
    if (score > bestScore) {
      bestScore = score
      bestId = m.image_id
    }
  }
  return bestId
}

export default function Duplicates() {
  const queryClient = useQueryClient()
  const { toast, confirm } = useToast()
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: getSettings })
  const [dupPage, setDupPage] = useState(1)
  const [rejected, setRejected] = useState<Record<number, Set<number>>>({})
  const [groupIndex, setGroupIndex] = useState(0)
  const [matchTypeFilter, setMatchTypeFilter] = useState<string>('')
  const [cleanupPreview, setCleanupPreview] = useState<BulkResolveSummary | null>(null)
  const [cleanupBusy, setCleanupBusy] = useState(false)
  const [cleanupDone, setCleanupDone] = useState<string | null>(null)
  const { data: dupData, isLoading, isError } = useQuery({
    queryKey: ['duplicates', dupPage, matchTypeFilter],
    queryFn: () => getDuplicates({ page: dupPage, limit: 20, match_type: matchTypeFilter || undefined }),
  })

  const groups = dupData?.groups ?? []
  const totalGroups = dupData?.total ?? 0
  const matchTypeCounts: Record<string, number> = dupData?.match_type_counts ?? {}

  const resolveMutation = useMutation({
    mutationFn: async ({ groupId, keepIds, rejectIds }: { groupId: number; keepIds: number[]; rejectIds: number[] }) => {
      const res = await fetch(`/api/duplicates/${groupId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keep: keepIds, reject: rejectIds }),
      })
      if (!res.ok) throw new Error('Resolve failed')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['duplicates'] })
    },
    onError: () => {
      toast(t('dup.resolve_failed'), { variant: 'error' })
    },
  })

  const group: DuplicateGroup | null = groups[groupIndex] ?? null
  const isBurst = !!group && group.match_type.includes('burst')
  const members = useMemo(() => group?.members ?? [], [group])
  const groupRejected = group ? (rejected[group.id] ?? new Set<number>()) : new Set<number>()
  const keptCount = members.length - groupRejected.size

  const suggestedBestId = useMemo(() => findBest(members), [members])

  // Byte-identical copies inside the group: per file hash, keep the best copy
  // and mark the others. A burst group can contain copies of one of its frames.
  const copyRejectIds = useMemo(() => {
    const byHash = new Map<string, DuplicateMember[]>()
    for (const m of members) {
      const h = m.image?.file_hash
      if (h) byHash.set(h, [...(byHash.get(h) ?? []), m])
    }
    const ids: number[] = []
    for (const same of byHash.values()) {
      if (same.length < 2) continue
      const keep = findBest(same)
      ids.push(...same.filter(m => m.image_id !== keep).map(m => m.image_id))
    }
    return ids
  }, [members])

  const folders = useMemo(() => {
    const set = new Set(members.map(m => m.image ? folderOf(m.image.file_path) : '').filter(Boolean))
    return Array.from(set)
  }, [members])

  const { t } = useI18n()
  const fmt = useFormatCount()
  const MATCH_TYPE_LABELS = useMatchLabels()

  const [scanning, setScanning] = useState(false)

  const handleFindDuplicates = async () => {
    setScanning(true)
    try {
      await findDuplicates()
      // Poll until complete
      const poll = setInterval(async () => {
        const res = await fetch('/api/indexer/status')
        const status = await res.json()
        if (!status.running) {
          clearInterval(poll)
          setScanning(false)
          queryClient.invalidateQueries({ queryKey: ['duplicates'] })
        }
      }, 2000)
    } catch {
      setScanning(false)
    }
  }

  async function handleCleanupPreview() {
    setCleanupBusy(true)
    setCleanupDone(null)
    try {
      const summary = await bulkResolveDuplicates({ dry_run: true })
      setCleanupPreview(summary)
    } catch {
      /* ignore */
    } finally {
      setCleanupBusy(false)
    }
  }

  async function handleCleanupApply() {
    setCleanupBusy(true)
    try {
      const summary = await bulkResolveDuplicates({ dry_run: false })
      setCleanupPreview(null)
      setCleanupDone(
        `${t('dup.cleanup_done')}: ${fmt(summary.rejected)} ${t('dup.images')} · ${formatBytes(summary.reclaimable_bytes)}`
      )
      setGroupIndex(0)
      setDupPage(1)
      queryClient.invalidateQueries({ queryKey: ['duplicates'] })
    } catch {
      /* ignore */
    } finally {
      setCleanupBusy(false)
    }
  }

  function handleCleanupCancel() {
    setCleanupPreview(null)
  }

  const findButton = (
    <button
      onClick={handleFindDuplicates}
      disabled={scanning}
      className="px-4 py-2 rounded bg-blue-700 hover:bg-blue-600 text-white text-sm disabled:opacity-50 disabled:cursor-wait"
    >
      {scanning ? t('dup.scanning') : t('dup.find_duplicates')}
    </button>
  )

  if (isLoading) return <div className="text-center py-12 text-gray-400">{t('search.loading')}</div>
  if (isError) return <div className="text-center py-12 text-red-400">{t('common.error')}</div>
  if (groups.length === 0 || !group) return <div className="text-center py-12 text-gray-500">{findButton}<div className="mt-4">{t('dup.no_duplicates')}</div></div>

  function toggleReject(imageId: number) {
    if (!group) return
    setRejected(prev => {
      const current = new Set(prev[group.id] ?? [])
      if (current.has(imageId)) {
        current.delete(imageId)
      } else {
        if (members.length - current.size <= 1) return prev
        current.add(imageId)
      }
      return { ...prev, [group.id]: current }
    })
  }

  /** Shared post-resolve cleanup: clear this group's local rejection state, advance
   *  past it if it was the last on the page, and refresh the duplicates list. Called
   *  only from resolveAndNext, the single path all resolve actions (including the
   *  burst quick action) now go through. */
  function afterResolve(resolvedGroupId: number) {
    setRejected(prev => {
      const next = { ...prev }
      delete next[resolvedGroupId]
      return next
    })
    // If we're at the end of current page, reset index
    if (groupIndex >= groups.length - 1) {
      setGroupIndex(0)
    }
    queryClient.invalidateQueries({ queryKey: ['duplicates'] })
  }

  /** Resolve with given keep/reject and move to next.
   *
   *  Uses mutateAsync rather than mutate's onSuccess callback: TanStack Query v5
   *  skips mutate-scoped callbacks if the component unmounts before the mutation
   *  settles, but the mutation still lands — which would silently drop the toast
   *  and the undo affordance.
   *
   *  Any resolution that rejects at least one image offers an undo. The database
   *  does not keep the pre-resolution status, so it is captured here beforehand. */
  async function resolveAndNext(keepIds: number[], rejectIds: number[]) {
    if (!group) return
    const groupId = group.id

    const previous: Record<number, string> = {}
    members.forEach(m => {
      if (m.image?.status) previous[m.image_id] = m.image.status
    })

    try {
      await resolveMutation.mutateAsync({ groupId, keepIds, rejectIds })
    } catch {
      return // the mutation-level onError already surfaced the failure
    }
    afterResolve(groupId)

    if (rejectIds.length === 0) return // nothing rejected, nothing to undo

    const runUndo = async () => {
      try {
        await unresolveDuplicateGroup(groupId, previous)
        queryClient.invalidateQueries({ queryKey: ['duplicates'] })
      } catch {
        toast(t('dup.undo_failed'), {
          variant: 'error',
          duration: 12000,
          action: { label: t('common.undo'), onClick: runUndo },
        })
      }
    }
    toast(`${rejectIds.length} ${t('dup.images_rejected')}`, {
      duration: 12000,
      action: { label: t('common.undo'), onClick: runUndo },
    })
  }

  /** One-click: keep largest, reject rest, confirm, next */
  async function handleAutoConfirm() {
    if (!group) return
    const rejectIds = members.filter(m => m.image_id !== suggestedBestId).map(m => m.image_id)
    const keepIds = [suggestedBestId]
    await resolveAndNext(keepIds, rejectIds)
  }

  /** Burst quick action: keep the recommended frame, reject the rest. */
  async function handleBurstReduce() {
    if (!group) return
    const rejectIds = members
      .filter(m => m.image_id !== suggestedBestId)
      .map(m => m.image_id)
    if (rejectIds.length === 0) return

    if (settings?.dup_confirm_quick_actions) {
      const ok = await confirm(t('dup.confirm_reduce'), {
        confirmLabel: t('dup.reject'),
        danger: true,
      })
      if (!ok) return
    }

    await resolveAndNext([suggestedBestId], rejectIds)
  }

  /** One-click: keep images from this folder, reject rest, confirm, next */
  async function handleKeepFolderConfirm(folder: string) {
    if (!group) return
    const keepIds = members.filter(m => m.image && folderOf(m.image.file_path) === folder).map(m => m.image_id)
    const rejectIds = members.filter(m => m.image && folderOf(m.image.file_path) !== folder).map(m => m.image_id)
    if (keepIds.length === 0 || rejectIds.length === 0) return
    await resolveAndNext(keepIds, rejectIds)
  }

  /** Burst with copies: reject only the extra copies, keep every distinct frame. */
  async function handleRejectCopies() {
    if (!group || copyRejectIds.length === 0) return
    const rejectSet = new Set(copyRejectIds)
    const keepIds = members.map(m => m.image_id).filter(id => !rejectSet.has(id))
    await resolveAndNext(keepIds, copyRejectIds)
  }

  function clearSelection() {
    if (!group) return
    setRejected(prev => {
      const next = { ...prev }
      delete next[group.id]
      return next
    })
  }

  async function handleConfirm() {
    if (!group) return
    const rejectIds = Array.from(groupRejected)
    const keepIds = members.map(m => m.image_id).filter(id => !groupRejected.has(id))
    await resolveAndNext(keepIds, rejectIds)
  }

  /** Reject ALL images in this group */
  async function handleRejectAll() {
    if (!group) return
    const rejectIds = members.map(m => m.image_id)
    await resolveAndNext([], rejectIds)
  }

  /** Keep ALL images in this group and mark as resolved */
  async function handleKeepAll() {
    if (!group) return
    const keepIds = members.map(m => m.image_id)
    await resolveAndNext(keepIds, [])
  }

  function handleSkip() {
    if (!group) return
    setRejected(prev => {
      const next = { ...prev }
      delete next[group.id]
      return next
    })
    if (groupIndex < groups.length - 1) {
      setGroupIndex(i => i + 1)
    } else if ((dupPage) * 20 < totalGroups) {
      setDupPage(p => p + 1)
      setGroupIndex(0)
    }
  }

  // Find the best member for preview
  const bestMember = members.find(m => m.image_id === suggestedBestId)
  const bestImg = bestMember?.image

  const selectionActive = groupRejected.size > 0
  const otherCount = members.length - 1
  const phashRange = (() => {
    const bestPhash = bestImg?.phash
    if (!bestPhash) return null
    const dists = members
      .filter(m2 => m2.image_id !== suggestedBestId && m2.image?.phash)
      .map(m2 => hammingDistance(m2.image!.phash, bestPhash))
      .filter((d): d is number => d !== null)
    if (!dists.length) return null
    const min = Math.min(...dists)
    const max = Math.max(...dists)
    return min === max ? `${min}` : `${min}–${max}`
  })()

  // One primary action, picked from the data (#70):
  //   manual selection → confirm it; copies → keep best; burst with copies →
  //   drop only the copies; pure burst → keep all frames.
  type Action = { label: string; onClick: () => void; tone: 'primary' | 'secondary' }
  let primary: Action
  let secondary: Action | null = null
  if (selectionActive) {
    primary = {
      label: t('dup.confirm_selection').replace('{keep}', fmt(keptCount)).replace('{reject}', fmt(groupRejected.size)),
      onClick: handleConfirm, tone: 'primary',
    }
  } else if (!isBurst) {
    primary = { label: t('dup.keep_best_reject').replace('{n}', fmt(otherCount)), onClick: handleAutoConfirm, tone: 'primary' }
  } else if (copyRejectIds.length > 0) {
    primary = { label: t('dup.reject_copies').replace('{n}', fmt(copyRejectIds.length)), onClick: handleRejectCopies, tone: 'primary' }
    secondary = { label: `${t('dup.keep_all')} (${members.length})`, onClick: handleKeepAll, tone: 'secondary' }
  } else {
    primary = { label: `${t('dup.keep_all')} (${members.length})`, onClick: handleKeepAll, tone: 'primary' }
    secondary = { label: t('dup.keep_best_reject').replace('{n}', fmt(otherCount)), onClick: handleBurstReduce, tone: 'secondary' }
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Actions + filter */}
      <div className="flex items-center gap-2 overflow-x-auto sm:flex-wrap -mx-4 px-4 sm:mx-0 sm:px-0 pb-1 [&>*]:shrink-0">
        <span className="text-xs text-gray-500">{t('search.show')}</span>
        <button
          onClick={() => { setMatchTypeFilter(''); setDupPage(1); setGroupIndex(0) }}
          className={`text-xs px-2 py-1 rounded transition-colors ${
            !matchTypeFilter ? 'bg-blue-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
          }`}
        >
          {t('search.all')} ({fmt(Object.values(matchTypeCounts).reduce((a, b) => a + b, 0) || totalGroups)})
        </button>
        {Object.entries(matchTypeCounts).sort(([,a], [,b]) => b - a).map(([type, count]) => (
          <button
            key={type}
            onClick={() => { setMatchTypeFilter(type === matchTypeFilter ? '' : type); setDupPage(1); setGroupIndex(0) }}
            className={`text-xs px-2 py-1 rounded transition-colors ${
              matchTypeFilter === type ? 'bg-blue-700 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
            }`}
          >
            {MATCH_TYPE_LABELS[type] ?? type} ({fmt(count)})
          </button>
        ))}
      </div>

      {/* Bulk cleanup of copy-type duplicates (keep best, reject rest) */}
      <div className="bg-gray-900/60 border border-gray-800 rounded-lg p-3">
        {cleanupDone ? (
          <div className="flex items-center gap-3">
            <span className="text-sm text-green-400">✓ {cleanupDone}</span>
            <button onClick={() => setCleanupDone(null)} className="text-xs text-gray-500 hover:text-gray-300">✕</button>
          </div>
        ) : cleanupPreview ? (
          cleanupPreview.groups === 0 ? (
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-400">{t('dup.cleanup_none')}</span>
              <button onClick={handleCleanupCancel} className="text-xs text-gray-500 hover:text-gray-300">{t('dup.cleanup_cancel')}</button>
            </div>
          ) : (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm text-gray-200">
                {t('dup.cleanup_reject')} <span className="text-red-400 font-medium">{fmt(cleanupPreview.rejected)}</span> {t('dup.images')}
                {' · '}<span className="text-gray-300">{fmt(cleanupPreview.groups)}</span> {t('dup.cleanup_groups')}
                {' · '}{t('dup.cleanup_frees')} <span className="text-green-400 font-medium">{formatBytes(cleanupPreview.reclaimable_bytes)}</span>
              </span>
              <button
                onClick={handleCleanupApply}
                disabled={cleanupBusy}
                className="bg-green-700 hover:bg-green-600 disabled:opacity-40 text-white text-xs px-3 py-1.5 rounded transition-colors font-medium"
              >
                {cleanupBusy ? t('common.saving') : t('dup.cleanup_apply')}
              </button>
              <button onClick={handleCleanupCancel} disabled={cleanupBusy} className="text-xs text-gray-500 hover:text-gray-300">{t('dup.cleanup_cancel')}</button>
            </div>
          )
        ) : (
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={handleCleanupPreview}
              disabled={cleanupBusy}
              className="bg-blue-800 hover:bg-blue-700 disabled:opacity-40 text-white text-xs px-3 py-1.5 rounded transition-colors font-medium"
            >
              🧹 {cleanupBusy ? t('dup.cleanup_checking') : t('dup.cleanup_copies')}
            </button>
            <span className="hidden sm:inline text-xs text-gray-500">{t('dup.cleanup_hint')}</span>
            <button
              onClick={handleFindDuplicates}
              disabled={scanning}
              className="ml-auto text-xs px-3 py-1.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 disabled:opacity-50 disabled:cursor-wait"
            >
              {scanning ? t('dup.scanning') : t('dup.find_duplicates')}
            </button>
          </div>
        )}
      </div>

      {/* Group position, type and distance in one muted line */}
      <p className="text-xs text-gray-500 flex flex-wrap gap-x-2 gap-y-1">
        <span className="text-gray-300">{t('dup.group')} {fmt((dupPage - 1) * 20 + groupIndex + 1)} / {fmt(totalGroups)}</span>
        <span>·</span>
        <span>{MATCH_TYPE_LABELS[group.match_type] ?? group.match_type}</span>
        <span>·</span>
        <span>{members.length} {t('dup.images')}</span>
        {phashRange !== null && (<><span>·</span><span>{t('dup.phash_distance')} {phashRange}</span></>)}
      </p>

      {/* Image grid: tap marks a photo for rejection, tap again to undo */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {members.map((m: DuplicateMember) => {
          const img = m.image
          if (!img) return null
          const isRejected = groupRejected.has(m.image_id)
          const isSuggested = m.image_id === suggestedBestId
          const isKept = groupRejected.size > 0 && !isRejected
          const folder = shortFolder(folderOf(img.file_path))
          const isDerivative = (img.file_path || '').includes('/derivatives/') || (img.file_path || '').includes('/resources/')
          return (
            <div
              key={m.image_id}
              onClick={() => toggleReject(m.image_id)}
              role="button"
              aria-pressed={isRejected}
              className={`relative rounded-lg overflow-hidden cursor-pointer transition-all border-2 ${
                isRejected
                  ? 'border-red-600 opacity-40 scale-95'
                  : isKept
                  ? 'border-green-500 ring-1 ring-green-500'
                  : isSuggested
                  ? 'border-green-500 hover:border-green-400'
                  : 'border-gray-700 hover:border-blue-500'
              }`}
            >
              <img
                src={thumbUrl(m.image_id)}
                alt={img.file_name}
                className="w-full aspect-square object-cover bg-gray-800"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
              {isRejected && (
                <div className="absolute inset-0 bg-red-900/40 flex items-center justify-center">
                  <span className="text-red-300 text-2xl font-bold">X</span>
                </div>
              )}
              {isSuggested && !isRejected && (
                <div className="absolute top-1 right-1 bg-green-600 text-white text-xs px-1.5 py-0.5 rounded">
                  {bestReason(m, members, t)}
                </div>
              )}
              {isKept && !isSuggested && (
                <div className="absolute top-1 right-1 bg-green-600 text-white text-xs px-1.5 py-0.5 rounded">
                  ✓ {t('dup.kept_badge')}
                </div>
              )}
              {isDerivative && !isRejected && (
                <div className="absolute top-1 left-1 bg-yellow-700 text-yellow-200 text-xs px-1.5 py-0.5 rounded">
                  {t('dup.copy_badge')}
                </div>
              )}
              <div className="p-2 bg-gray-900 space-y-0.5">
                <p className="text-xs text-gray-300 truncate">{img.file_name}</p>
                <div className="text-xs text-gray-500">
                  {img.exif_date?.slice(0, 10) || ''}
                  {img.width && img.height ? ` · ${img.width}x${img.height}` : ''}
                </div>
                <p className="text-xs text-gray-500">
                  {img.file_size ? `${(img.file_size / 1024 / 1024).toFixed(1)} MB` : ''}
                  {img.exif_iso ? ` · ISO ${img.exif_iso}` : ''}
                </p>
                <p className={`text-xs truncate ${isDerivative ? 'text-yellow-600' : 'text-gray-600'}`} title={folderOf(img.file_path)}>
                  {folder}
                </p>
                {img.phash && (() => {
                  const bestPhash = members.find(m2 => m2.image_id === suggestedBestId)?.image?.phash
                  const dist = m.image_id !== suggestedBestId ? hammingDistance(img.phash, bestPhash ?? null) : null
                  return (
                    <p className="text-xs text-gray-700 font-mono truncate" title={`pHash: ${img.phash}`}>
                      {img.phash.slice(0, 8)}...
                      {dist !== null && (
                        <span className={`ml-1 ${dist === 0 ? 'text-red-400' : dist < 5 ? 'text-orange-400' : 'text-yellow-500'}`}>
                          d={dist}
                        </span>
                      )}
                    </p>
                  )
                })()}
              </div>
            </div>
          )
        })}
      </div>
      <p className="text-xs text-gray-600">
        {isBurst && !selectionActive && copyRejectIds.length === 0 ? `${t('dup.burst_note')} ` : ''}
        {t('dup.tap_hint')}
        {selectionActive && (
          <button onClick={clearSelection} className="ml-2 text-gray-400 underline hover:text-gray-200">{t('dup.clear_selection')}</button>
        )}
      </p>

      {/* Primary action, then the alternatives */}
      <div className="space-y-2">
        <button
          onClick={primary.onClick}
          disabled={resolveMutation.isPending}
          className="w-full bg-green-700 hover:bg-green-600 disabled:opacity-40 text-white text-sm px-4 py-3 rounded-lg transition-colors font-medium"
        >
          {resolveMutation.isPending ? t('common.saving') : primary.label}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setGroupIndex(i => Math.max(0, i - 1))}
            disabled={groupIndex === 0}
            className="px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded text-sm"
          >
            {t('dup.prev')}
          </button>
          <button onClick={handleSkip} className="px-4 py-2 bg-gray-800 hover:bg-gray-700 rounded text-sm">
            {t('dup.skip')}
          </button>
          {secondary && !selectionActive && (
            <button
              onClick={secondary.onClick}
              disabled={resolveMutation.isPending}
              className="px-4 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded text-sm text-gray-200 border border-gray-600"
            >
              {secondary.label}
            </button>
          )}
          <details className="relative ml-auto">
            <summary className="list-none cursor-pointer px-3 py-2 rounded text-sm text-gray-400 hover:text-gray-200 hover:bg-gray-800 select-none">
              ⋯ {t('dup.more_actions')}
            </summary>
            <div className="absolute right-0 bottom-full mb-1 z-20 w-64 bg-gray-800 border border-gray-600 rounded-lg shadow-xl py-1">
              {primary.onClick !== handleKeepAll && (selectionActive || secondary?.onClick !== handleKeepAll) && (
                <button onClick={handleKeepAll} disabled={resolveMutation.isPending}
                  className="block w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-gray-700">
                  {t('dup.keep_all')} ({members.length})
                </button>
              )}
              {folders.length > 1 && folders.map(folder => {
                const folderCount = members.filter(m => m.image && folderOf(m.image.file_path) === folder).length
                const rejectCount = members.length - folderCount
                return (
                  <button
                    key={folder}
                    onClick={() => handleKeepFolderConfirm(folder)}
                    disabled={resolveMutation.isPending || rejectCount === 0}
                    className="block w-full text-left px-3 py-2 text-sm text-blue-300 hover:bg-gray-700 truncate"
                    title={folder}
                  >
                    {t('dup.keep_folder')} …/{shortFolder(folder).split('/').pop()} ({t('dup.reject_count')} {rejectCount})
                  </button>
                )
              })}
              <button onClick={handleRejectAll} disabled={resolveMutation.isPending}
                className="block w-full text-left px-3 py-2 text-sm text-red-400 hover:bg-gray-700 border-t border-gray-700 mt-1">
                {t('dup.reject_all')} ({members.length})
              </button>
            </div>
          </details>
        </div>
      </div>
    </div>
  )
}
