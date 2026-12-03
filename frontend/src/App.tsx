import { useState, useRef, useEffect } from 'react'
import { BrowserRouter, NavLink, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { useI18n } from './i18n/useTranslation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Search from './pages/Search'
import Duplicates from './pages/Duplicates'
import Indexing from './pages/Indexing'
import Settings from './pages/Settings'
import Stats from './pages/Stats'
import MapPage from './pages/Map'
import { UIProvider } from './components/Toast'

const VERSION_CHECK_URL = 'https://raw.githubusercontent.com/trotor/fotoxi/main/version.json'

/** Running version comes from the backend (single source: pyproject.toml);
 *  `latest` is set only when the published version.json differs from it. */
function useVersion() {
  const [current, setCurrent] = useState<string | null>(null)
  const [latest, setLatest] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch('/api/version')
      .then(r => r.json())
      .then(d => { if (alive) setCurrent(d.version ?? null) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (!current) return
    fetch(VERSION_CHECK_URL)
      .then(r => r.json())
      .then(d => { if (d.version && d.version !== current) setLatest(d.version) })
      .catch(() => {})
  }, [current])
  return { current, latest }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
})

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `px-4 py-2 rounded text-sm font-medium transition-colors ${
    isActive
      ? 'bg-gray-700 text-white'
      : 'text-gray-400 hover:text-white hover:bg-gray-800'
  }`

function LangToggle() {
  const { lang, setLang } = useI18n()
  return (
    <button
      onClick={() => setLang(lang === 'fi' ? 'en' : 'fi')}
      className="ml-auto text-xs px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300 transition-colors"
      title={lang === 'fi' ? 'Switch to English' : 'Vaihda suomeksi'}
    >
      {lang === 'fi' ? '🇫🇮 FI' : '🇬🇧 EN'}
    </button>
  )
}

function HelpButton({ current, latest }: { current: string | null; latest: string | null }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="w-7 h-7 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white text-sm font-bold transition-colors flex items-center justify-center"
        title={t('help.title')}
      >
        ?
      </button>
      {open && (
        <div className="absolute right-0 top-10 w-72 bg-gray-800 border border-gray-600 rounded-lg shadow-xl z-50 p-4">
          <h3 className="text-white font-semibold text-sm mb-3">{t('help.title')}</h3>

          <div className="space-y-2 mb-4">
            <a href="https://trotor.github.io/fotoxi/" target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 text-sm text-blue-400 hover:text-blue-300">
              <span>📖</span> {t('help.docs')}
            </a>
            <a href="https://github.com/trotor/fotoxi" target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 text-sm text-blue-400 hover:text-blue-300">
              <span>💻</span> {t('help.github')}
            </a>
          </div>

          <h4 className="text-gray-400 text-xs font-semibold uppercase mb-2">{t('help.shortcuts_title')}</h4>
          <div className="space-y-1 text-xs text-gray-300">
            <div className="flex justify-between"><span>{t('help.shortcut_keep')}</span><kbd className="bg-gray-700 px-1.5 py-0.5 rounded text-gray-400">Enter</kbd></div>
            <div className="flex justify-between"><span>{t('help.shortcut_reject')}</span><kbd className="bg-gray-700 px-1.5 py-0.5 rounded text-gray-400">Backspace</kbd></div>
            <div className="flex justify-between"><span>{t('help.shortcut_nav')}</span><kbd className="bg-gray-700 px-1.5 py-0.5 rounded text-gray-400">← →</kbd></div>
            <div className="flex justify-between"><span>{t('help.shortcut_close')}</span><kbd className="bg-gray-700 px-1.5 py-0.5 rounded text-gray-400">Esc</kbd></div>
          </div>

          <div className="mt-3 pt-3 border-t border-gray-700 text-xs text-gray-500">
            {t('help.version')} {current ?? '…'}
            {latest && (
              <a href="https://github.com/trotor/fotoxi" target="_blank" rel="noopener noreferrer"
                className="block mt-1.5 text-green-400 hover:text-green-300 font-medium">
                {t('help.update_available')} {latest}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const navItems: { to: string; key: string }[] = [
  { to: '/search', key: 'nav.search' },
  { to: '/map', key: 'nav.map' },
  { to: '/duplicates', key: 'nav.duplicates' },
  { to: '/indexing', key: 'nav.indexing' },
  { to: '/stats', key: 'nav.stats' },
  { to: '/settings', key: 'nav.settings' },
]

/** Hamburger nav for narrow screens; hidden on md+ where the links sit inline. */
function MobileMenu() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div className="relative md:hidden" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="w-7 h-7 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white text-base transition-colors flex items-center justify-center"
        aria-label={t('nav.menu')}
        aria-expanded={open}
      >
        ☰
      </button>
      {open && (
        <div className="absolute right-0 top-10 w-52 bg-gray-800 border border-gray-600 rounded-lg shadow-xl z-50 py-2">
          {navItems.map(({ to, key }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-gray-700 text-white'
                    : 'text-gray-300 hover:text-white hover:bg-gray-700'
                }`
              }
            >
              {t(key)}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

function PaddedPage() {
  return (
    <main className="max-w-7xl mx-auto px-4 py-6 pwa-safe-bottom">
      <Outlet />
    </main>
  )
}

/** Publish the nav bar height as --nav-h, so full-screen pages (the map) can size themselves. */
function useNavHeightVar() {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => document.documentElement.style.setProperty('--nav-h', `${el.offsetHeight}px`)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return ref
}

export default function App() {
  const { t } = useI18n()
  const { current, latest } = useVersion()
  const navRef = useNavHeightVar()
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <UIProvider>
        <div className="min-h-screen bg-gray-950 text-gray-100">
          <nav ref={navRef} className="bg-gray-900 border-b border-gray-700 pwa-safe-top pb-3">
            <div className="max-w-7xl mx-auto px-4 flex items-center gap-2">
              <img src="/favicon.svg" alt="Fotoxi" className="w-7 h-7" />
              <div className="mr-4">
                <span className="text-white font-bold text-lg">Fotoxi</span>
                {current && <span className="text-gray-600 text-xs ml-1">v{current}</span>}
              </div>
              <div className="hidden md:flex items-center gap-2">
                {navItems.map(({ to, key }) => (
                  <NavLink key={to} to={to} className={navLinkClass}>{t(key)}</NavLink>
                ))}
              </div>
              <LangToggle />
              <HelpButton current={current} latest={latest} />
              <MobileMenu />
            </div>
          </nav>
          {/* One <Routes> block: two separate ones each warned about the other's paths. */}
          <Routes>
            <Route element={<PaddedPage />}>
              <Route path="/" element={<Navigate to="/search" replace />} />
              <Route path="/search" element={<Search />} />
              <Route path="/duplicates" element={<Duplicates />} />
              <Route path="/indexing" element={<Indexing />} />
              <Route path="/stats" element={<Stats />} />
              <Route path="/settings" element={<Settings />} />
            </Route>
            {/* The map fills the rest of the screen, without the page padding. */}
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </div>
        </UIProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
