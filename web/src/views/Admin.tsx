import { useState } from 'preact/hooks'
import { ROLES, type Role } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { useSchools } from '../components/Filters.tsx'
import { api, loadSession, useData, when } from '../lib.ts'

type U = { id: number; username: string; name: string; role: Role; active: number; last_login: number | null; area: string | null }
export function Admin({ session, setSession }: ViewProps) {
  const users = useData<U[]>('/admin/users', 'users'), log = useData<{ id: number; at: number; action: string; detail: string; user: string | null }[]>('/admin/audit', 'audit')
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null)
  const [error, setError] = useState('')
  const again = () => { users.retry(); log.retry() }
  const act = async (u: U, what: 'reset' | 'active') => {
    if (!confirm(what === 'reset' ? `Reset the password for ${u.name}? They will be signed out.` : u.active ? `Turn off ${u.name}'s account? They will be signed out and cannot sign in.` : `Turn ${u.name}'s account back on?`)) return
    setError('')
    try { const r = await api<{ username: string; password: string }>(`/admin/users/${u.id}/${what}`, { json: what === 'active' ? { active: !u.active } : {} }); if (what === 'reset') setSecret(r); again() } catch (e) { setError((e as Error).message) }
  }
  return (
    <>
      <header class="page-head"><div><h1>Settings</h1><p class="lede">User accounts, terms and the activity log.</p></div></header>
      {secret && <div class="card wide secret" role="status"><h2>Temporary password for {secret.username}</h2><p><code>{secret.password}</code></p><p class="note">Give it to them privately. It is shown only once, and they choose a new one when they sign in.</p><button class="button" onClick={() => setSecret(null)}>Done</button></div>}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="grid">
        <NewUser session={session} onDone={(s) => { setSecret(s); again(); scrollTo(0, 0) }} />
        <NewTerm session={session} onDone={async () => { const r = await loadSession(); if (r.session) setSession(r.session); log.retry() }} />
      </div>
      <section class="card wide"><header class="card-head"><h2>Users</h2></header>
        {users.data ? <div class="scroll" tabIndex={0}><table><thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Area</th><th scope="col">Last signed in</th><th scope="col">Actions</th></tr></thead>
          <tbody>{users.data.map((u) => <tr class={u.active ? '' : 'off'}><th scope="row">{u.name}<small>{u.username}{u.active ? '' : ' (off)'}</small></th><td>{ROLES[u.role].label}</td><td>{u.area ?? 'All counties'}</td><td>{u.last_login ? when(u.last_login) : 'Never'}</td>
            <td>{u.id === session.user.id ? 'You' : <span class="row tight"><button class="link" onClick={() => act(u, 'reset')}>Reset password</button><button class="link" onClick={() => act(u, 'active')}>{u.active ? 'Turn off' : 'Turn on'}</button></span>}</td></tr>)}</tbody></table></div> : <p class="empty">{users.error ?? 'Loading…'}</p>}
      </section>
      <section class="card wide"><header class="card-head"><div><h2>Activity</h2><p class="note">The latest 100 events.</p></div></header>
        {log.data ? <div class="scroll tall" tabIndex={0}><table><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead><tbody>{log.data.map((a) => <tr><td class="nowrap">{when(a.at)}</td><td>{a.user ?? 'System'}</td><td>{a.action}{a.detail && <small>{a.detail}</small>}</td></tr>)}</tbody></table></div> : <p class="empty">{log.error ?? 'Loading…'}</p>}
      </section>
    </>
  )
}
function NewUser({ session, onDone }: { session: ViewProps['session']; onDone: (s: { username: string; password: string }) => void }) {
  const [role, setRole] = useState<Role>('school'), [county, setCounty] = useState(''), [area, setArea] = useState('')
  const [state, set] = useState<{ busy?: boolean; error?: string }>({})
  const schools = useSchools(session, county)
  const submit = async (e: SubmitEvent) => {
    e.preventDefault(); const form = e.currentTarget as HTMLFormElement, f = new FormData(form)
    set({ busy: true })
    try { const r = await api<{ username: string; password: string }>('/admin/users', { json: { name: f.get('name'), username: f.get('username'), role, area: role === 'county' ? county : area } }); form.reset(); setCounty(''); setArea(''); set({}); onDone(r) } catch (x) { set({ error: (x as Error).message }) }
  }
  return (
    <section class="card"><header class="card-head"><h2>Add a user</h2></header>
      <form class="narrow" onSubmit={submit}>
        <label>Full name<input name="name" autoComplete="off" required maxLength={100} /></label>
        <label>Username<input name="username" autoComplete="off" autoCapitalize="none" spellcheck={false} required /></label>
        <label>Role<select value={role} onChange={(e) => { setRole(e.currentTarget.value as Role); setArea('') }}>{(Object.keys(ROLES) as Role[]).map((r) => <option value={r}>{ROLES[r].label}</option>)}</select></label>
        {['county', 'district', 'school'].includes(role) && <label>County<select value={county} required onChange={(e) => { setCounty(e.currentTarget.value); setArea('') }}><option value="">Choose a county</option>{session.counties.map((c) => <option value={String(c.id)}>{c.name}</option>)}</select></label>}
        {role === 'district' && <label>District<select value={area} required onChange={(e) => setArea(e.currentTarget.value)}><option value="">Choose a district</option>{session.districts.filter((d) => String(d.county_id) === county).map((d) => <option value={String(d.id)}>{d.name}</option>)}</select></label>}
        {role === 'school' && <label>School<select value={area} required onChange={(e) => setArea(e.currentTarget.value)}><option value="">Choose a school</option>{schools.map((s) => <option value={String(s.id)}>{s.name}</option>)}</select></label>}
        {state.error && <p class="error" role="alert">{state.error}</p>}
        <button class="button primary" disabled={state.busy}>{state.busy ? 'Adding…' : 'Add user'}</button>
      </form>
    </section>
  )
}
function NewTerm({ session, onDone }: { session: ViewProps['session']; onDone: () => void }) {
  const last = session.terms[0], next = !last ? { year: new Date().getFullYear(), semester: 1 } : last.semester === 1 ? { year: last.year, semester: 2 } : { year: last.year + 1, semester: 1 }
  const [state, set] = useState<{ busy?: boolean; error?: string; ok?: string }>({})
  return (
    <section class="card"><header class="card-head"><div><h2>Terms</h2><p class="note">Add a term before schools send data for it. The dashboard opens on the latest term that has data.</p></div></header>
      <ul class="plain">{session.terms.slice(0, 6).map((t) => <li>{t.label} <code>{t.code}</code></li>)}</ul>
      <form class="narrow" key={`${next.year}${next.semester}`} onSubmit={async (e) => {
        e.preventDefault(); const f = new FormData(e.currentTarget); set({ busy: true })
        try { const r = await api<{ code: string }>('/admin/terms', { json: { year: Number(f.get('year')), semester: Number(f.get('semester')) } }); set({ ok: `Added ${r.code}.` }); onDone() } catch (x) { set({ error: (x as Error).message }) }
      }}>
        <div class="row"><label>School year starts in<input name="year" type="number" min="2000" max="2100" defaultValue={String(next.year)} required /></label><label>Semester<select name="semester">{[1, 2].map((s) => <option value={String(s)} selected={s === next.semester}>Semester {s}</option>)}</select></label></div>
        {state.error && <p class="error" role="alert">{state.error}</p>}{state.ok && <p class="ok" role="status">{state.ok}</p>}
        <button class="button" disabled={state.busy}>Add term</button>
      </form>
    </section>
  )
}
