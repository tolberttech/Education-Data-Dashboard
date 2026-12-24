import type { ComponentType } from 'preact'
import { useCallback, useEffect, useState } from 'preact/hooks'
import { ROLES } from '../../shared/config.ts'
import { Filters } from './components/Filters.tsx'
import { api, filtersOf, forgetSaved, href, loadSession, outbox, rememberSession, sendOutbox, useRoute, whenSignedOut, type Params, type Session } from './lib.ts'
import { Account, Login, NewPassword } from './views/Account.tsx'
import { Admin } from './views/Admin.tsx'
import { Attendance, Dropout, Enrollment, Exams, Overview, School, Teachers } from './views/Data.tsx'
import { Reports } from './views/Reports.tsx'
import { Schools } from './views/Schools.tsx'
import { Send } from './views/Send.tsx'

export type ViewProps = { session: Session; params: Params; setSession: (s: Session) => void }
type Page = { label: string; icon: string; view: ComponentType<ViewProps>; filters?: boolean; group?: 'Tools'; admin?: boolean; hidden?: boolean }
const PAGES: Record<string, Page> = {
  '/': { label: 'Overview', icon: 'M3 11l9-7 9 7v9h-6v-6H9v6H3z', view: Overview, filters: true },
  '/enrollment': { label: 'Enrollment', icon: 'M8 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2 20c0-4 2.500-6 6-6s6 2 6 6M16 4.500a3 3 0 0 1 0 6M17 14c3 .5 5 2.500 5 6', view: Enrollment, filters: true },
  '/attendance': { label: 'Attendance', icon: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4', view: Attendance, filters: true },
  '/exams': { label: 'Exams and gaps', icon: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3', view: Exams, filters: true },
  '/dropout': { label: 'Dropouts', icon: 'M10 4H4v16h6M9 12h12M17 8l4 4-4 4', view: Dropout, filters: true },
  '/teachers': { label: 'Teachers', icon: 'M3 4h18v11H3zM8 20l4-5 4 5M7 8h7M7 11h4', view: Teachers, filters: true },
  '/schools': { label: 'Schools', icon: 'M4 20V10l8-5 8 5v10zM10 20v-5h4v5M12 5V2h4', view: Schools, filters: true },
  '/school': { label: 'School', icon: '', view: School, filters: true, hidden: true },
  '/reports': { label: 'Reports', icon: 'M12 3v12M7 10l5 5 5-5M4 20h16', view: Reports, filters: true, group: 'Tools' },
  '/send': { label: 'Send data', icon: 'M12 16V4M7 9l5-5 5 5M4 20h16', view: Send, group: 'Tools' },
  '/admin': { label: 'Settings', icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z', view: Admin, group: 'Tools', admin: true },
  '/account': { label: 'Your account', icon: '', view: Account, hidden: true },
}
const TABS = ['/', '/attendance', '/schools', '/send']
const Icon = ({ d }: { d: string }) => <svg class="icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

export function App() {
  const [state, set] = useState<{ session: Session | null; ready: boolean }>({ session: null, ready: false })
  const [online, setOnline] = useState(navigator.onLine)
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState('')
  const { path, params } = useRoute()
  const { session } = state
  const setSession = useCallback((s: Session) => { rememberSession(s); set({ session: s, ready: true }) }, [])

  useEffect(() => {
    whenSignedOut(() => { forgetSaved(); set({ session: null, ready: true }) })
    loadSession().then((r) => set({ session: r.session, ready: true }))
    const f = () => setOnline(navigator.onLine)
    addEventListener('online', f); addEventListener('offline', f)
    return () => { removeEventListener('online', f); removeEventListener('offline', f) }
  }, [])
  const uid = session?.user.id
  useEffect(() => {
    if (!uid) return
    const f = () => { sendOutbox(uid).then((n) => { if (n) { setToast(`${n} saved form${n > 1 ? 's' : ''} sent.`); setTimeout(() => setToast(''), 6000) } }) }
    f(); addEventListener('online', f)
    const every = setInterval(f, 60_000)
    return () => { removeEventListener('online', f); clearInterval(every) }
  }, [uid])
  useEffect(() => setMenu(false), [path])
  const page = PAGES[path] && !(PAGES[path].admin && session?.user.role !== 'admin') ? PAGES[path] : null
  useEffect(() => { document.title = `${session ? (page?.label ?? 'Page not found') : 'Sign in'} | Liberia Education Dashboard` }, [path, session, page])

  if (!state.ready) return <p class="boot">Loading the dashboard…</p>
  if (!session) return <Login onDone={setSession} />
  if (session.user.must_change) return <NewPassword onDone={setSession} />

  const waiting = outbox.read(session.user.id)
  const signOut = async () => {
    if (waiting.length && !confirm(`${waiting.length} form${waiting.length > 1 ? 's have' : ' has'} not been sent. They stay on this device until you sign in here again. Sign out?`)) return
    try { await api('/logout', { method: 'POST' }) } catch { alert('You are offline, so you cannot sign out yet. Connect, then try again.'); return }
    forgetSaved(); set({ session: null, ready: true })
  }
  const keep = filtersOf(params)
  const link = (p: string) => <a href={href(p, p === '/account' || p === '/admin' ? {} : keep)} aria-current={p === path || (p === '/schools' && path === '/school') ? 'page' : undefined}><Icon d={PAGES[p].icon} /><span>{PAGES[p].label}</span></a>
  const shown = Object.keys(PAGES).filter((p) => !PAGES[p].hidden && (!PAGES[p].admin || session.user.role === 'admin'))
  const View = page?.view
  return (
    <div class="shell">
      <a class="skip" href="#main">Skip to content</a>
      <aside class={menu ? 'side open' : 'side'} id="menu">
        <a class="brand" href="/"><img src="/icon.svg" width="34" height="34" alt="" /><span>Liberia<b>Education Dashboard</b></span></a>
        <nav aria-label="Main">
          <ul>{shown.filter((p) => !PAGES[p].group).map((p) => <li>{link(p)}</li>)}</ul>
          <ul class="tools">{shown.filter((p) => PAGES[p].group).map((p) => <li>{link(p)}</li>)}</ul>
        </nav>
        <div class="who">
          <a href="/account" aria-current={path === '/account' ? 'page' : undefined}><b>{session.user.name}</b><span>{ROLES[session.user.role].label}</span></a>
          <button onClick={signOut}>Sign out</button>
        </div>
      </aside>
      {menu && <button class="scrim" aria-label="Close menu" onClick={() => setMenu(false)} />}
      <div class="body">
        {session.demo && <p class="strip demo">Sample data. These schools and figures are invented to show how the dashboard works.</p>}
        {!online && <p class="strip offline" role="status">You are offline. Pages you opened before still work, and forms you fill in are sent later.</p>}
        {page?.filters && <Filters session={session} path={path} params={params} />}
        <main id="main" tabIndex={-1}>
          {View ? <View session={session} params={params} setSession={setSession} /> : <><h1>Page not found</h1><p class="lede">Check the address, or go back to the <a href="/">overview</a>.</p></>}
        </main>
      </div>
      <nav class="tabs" aria-label="Shortcuts">
        {TABS.map(link)}
        <button aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}><Icon d="M4 7h16M4 12h16M4 17h16" /><span>Menu</span></button>
      </nav>
      <div role="status" class="toast-area">{toast && <p class="toast">{toast}</p>}</div>
    </div>
  )
}
