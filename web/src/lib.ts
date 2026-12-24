import { useEffect, useRef, useState } from 'preact/hooks'
import type { Role } from '../../shared/config.ts'

export type Session = {
  user: { id: number; username: string; name: string; role: Role; county_id: number | null; district_id: number | null; school_id: number | null; must_change: boolean }
  demo: boolean
  counties: { id: number; code: string; name: string }[]
  districts: { id: number; county_id: number; name: string }[]
  terms: { code: string; label: string; year: number; semester: number }[]
  term: string | null
}
export type SchoolOption = { id: number; name: string; emis_code: string; lo: number; hi: number }

// ---------- Saved copies, for slow or missing connections ----------
const PREFIX = 'edu:data:'
type Saved = { at: number; body: unknown }
function readSaved(key: string): Saved | null {
  try { return JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null') } catch { return null }
}
function save(key: string, body: unknown) {
  const text = JSON.stringify({ at: Date.now(), body })
  if (text.length > 400_000) return
  for (let i = 0; i < 30; i++) {
    try { localStorage.setItem(PREFIX + key, text); return } catch {
      const old = savedKeys().map((k) => [k, Number(/"at":(\d+)/.exec(localStorage.getItem(k) ?? '')?.[1] ?? 0)] as const).sort((a, b) => a[1] - b[1])[0]
      if (!old) return
      localStorage.removeItem(old[0])
    }
  }
}
const savedKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX))
export const forgetSaved = () => { try { savedKeys().forEach((k) => localStorage.removeItem(k)) } catch { /* storage is off */ } }

// ---------- Requests ----------
export class ApiError extends Error {
  status: number; body: any
  constructor(status: number, message: string, body?: unknown) { super(message); this.status = status; this.body = body }
}
export const OFFLINE = 'You are offline, or the connection is too weak. Try again when you have a signal.'
let onSignedOut = () => {}
export const whenSignedOut = (f: () => void) => { onSignedOut = f }

export async function api<T>(path: string, init: { method?: string; json?: unknown; raw?: Blob; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'edudash' }
  let body: BodyInit | undefined
  if (init.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(init.json) }
  if (init.raw) { headers['Content-Type'] = 'application/octet-stream'; body = init.raw }
  let res: Response
  try { res = await fetch('/api' + path, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body, signal: init.signal, credentials: 'same-origin' }) } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, OFFLINE)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') onSignedOut()
    // Gateways answer 502 to 504 when the server cannot be reached.
    throw new ApiError(res.status >= 502 && res.status <= 504 ? 0 : res.status, data?.error ?? 'The server could not answer. Try again.', data)
  }
  return data as T
}
/** Shows the saved copy at once, then replaces it with fresh data when it arrives. */
export async function loadSession(): Promise<{ session: Session | null; offline: boolean }> {
  try { const s = await api<Session>('/me'); save('/me', s); return { session: s, offline: false } } catch (e) {
    if ((e as ApiError).status === 0) return { session: (readSaved('/me')?.body as Session) ?? null, offline: true }
    return { session: null, offline: false }
  }
}
export const rememberSession = (s: Session) => save('/me', s)

export type Load<T> = { data: T | null; busy: boolean; error: string | null; savedAt: number | null; retry: () => void }
export function useData<T>(path: string | null, slot = ''): Load<T> {
  const [state, set] = useState<{ slot: string; path: string | null; data: T | null; busy: boolean; error: string | null; savedAt: number | null }>({ slot, path: null, data: null, busy: true, error: null, savedAt: null })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!path) return
    const stop = new AbortController()
    const saved = readSaved(path)
    // Keep the last view on screen while new figures load, so the page does not jump.
    set((s) => ({ slot, path, data: (saved?.body as T) ?? (s.slot === slot ? s.data : null), busy: true, error: null, savedAt: null }))
    api<T>(path, { signal: stop.signal }).then(
      (data) => { save(path, data); set({ slot, path, data, busy: false, error: null, savedAt: null }) },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.status === 0 && saved) set({ slot, path, data: saved.body as T, busy: false, error: null, savedAt: saved.at })
        else set({ slot, path, data: null, busy: false, error: e.message, savedAt: null })
      },
    )
    return () => stop.abort()
  }, [path, tick])
  useEffect(() => { const again = () => setTick((t) => t + 1); addEventListener('online', again); return () => removeEventListener('online', again) }, [])
  const mine = state.slot === slot
  return { data: mine ? state.data : null, busy: mine ? state.busy : true, error: mine ? state.error : null, savedAt: mine ? state.savedAt : null, retry: () => setTick((t) => t + 1) }
}

// ---------- Address bar: page and filters ----------
export const FILTERS = ['term', 'county', 'district', 'school', 'grade'] as const
export type FilterKey = (typeof FILTERS)[number]
export type Params = Record<string, string>
const read = () => ({ path: location.pathname, params: Object.fromEntries(new URLSearchParams(location.search)) as Params })
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((f) => f())
addEventListener('popstate', tell)
export function href(path: string, params: Record<string, string | number | null | undefined>) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString()
  return path + (q ? '?' + q : '')
}
export function go(url: string, replace = false) {
  const samePath = new URL(url, location.href).pathname === location.pathname
  history[replace ? 'replaceState' : 'pushState'](null, '', url)
  tell()
  if (!samePath) { scrollTo(0, 0); document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true }) }
}
export function useRoute() {
  const [r, set] = useState(read)
  useEffect(() => { const f = () => set(read()); listeners.add(f); return () => { listeners.delete(f) } }, [])
  return r
}
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('a') // may be an SVG link on the map
  const to = a?.getAttribute('href')
  if (!a || !to || to[0] === '#' || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download') || a.hasAttribute('target')) return
  const url = new URL(to, location.href)
  if (url.origin !== location.origin || url.pathname.startsWith('/api')) return
  e.preventDefault(); go(url.href)
})
export const filtersOf = (p: Params): Params => Object.fromEntries(FILTERS.filter((k) => p[k]).map((k) => [k, p[k]]))

// ---------- Unsent forms ----------
export type Outgoing = { id: string; kind: string; title: string; rows: Record<string, unknown>[]; error?: string }
const boxKey = (user: number) => `edu:outbox:${user}`
export const outbox = {
  read: (user: number): Outgoing[] => { try { return JSON.parse(localStorage.getItem(boxKey(user)) ?? '[]') } catch { return [] } },
  /** Returns false when the device has no room, so the caller can say so. */
  write: (user: number, items: Outgoing[]) => { try { localStorage.setItem(boxKey(user), JSON.stringify(items)); tell(); return true } catch { return false } },
}
let sending = false
export async function sendOutbox(user: number): Promise<number> {
  if (sending) return 0
  sending = true
  let sent = 0
  try {
    for (const item of outbox.read(user).filter((i) => !i.error)) {
      try {
        await api('/entry/' + item.kind, { json: { rows: item.rows } })
        outbox.write(user, outbox.read(user).filter((i) => i.id !== item.id)); sent++
      } catch (e) {
        const { status, message, body } = e as ApiError
        if (status === 0 || status === 401 || status >= 500 || status === 429) break // keep it and try later
        const first = body?.errors?.[0]
        outbox.write(user, outbox.read(user).map((i) => (i.id === item.id ? { ...i, error: first ? `Row ${first.row - 1}: ${first.message}` : message } : i)))
      }
    }
  } finally { sending = false }
  return sent
}

// ---------- Numbers ----------
export type Fmt = 'int' | 'pct' | 'dec' | 'gap'
export function fmt(v: number | null | undefined, f: Fmt = 'int') {
  if (v == null) return 'No data'
  if (f === 'pct') return `${v.toFixed(1)}%`
  if (f === 'dec') return v.toFixed(1)
  if (f === 'gap') return `${v > 0 ? '+' : ''}${v.toFixed(1)}`
  return v.toLocaleString('en-US')
}
export const short = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 10_000 ? `${+(v / 1e3).toFixed(v < 100_000 ? 1 : 0)}K` : v.toLocaleString('en-US'))
export const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, set] = useState(0)
  useEffect(() => {
    const el = ref.current!
    set(el.clientWidth)
    const o = new ResizeObserver(() => set(el.clientWidth))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  return [ref, w] as const
}
