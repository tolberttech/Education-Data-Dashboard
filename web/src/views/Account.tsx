import { useEffect, useState } from 'preact/hooks'
import { ROLES, type Role } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { api, go, type Session } from '../lib.ts'

type Demo = { demo: { password: string; users: { username: string; role: Role }[] } | null }
export function Login({ onDone }: { onDone: (s: Session) => void }) {
  const [demo, setDemo] = useState<Demo['demo']>(null)
  const [state, set] = useState<{ busy: boolean; error?: string }>({ busy: false })
  const [show, setShow] = useState(false)
  useEffect(() => { api<Demo>('/public').then((r) => setDemo(r.demo)).catch(() => {}) }, [])
  const signIn = async (username: string, password: string) => {
    set({ busy: true })
    try { const s = await api<Session>('/login', { json: { username, password } }); if (location.pathname === '/account') go('/', true); onDone(s) } catch (e) { set({ busy: false, error: (e as Error).message }) }
  }
  return (
    <div class="login">
      <div class="login-intro"><img src="/icon.svg" width="48" height="48" alt="" /><p>Liberia Education Dashboard</p><span>Enrollment, attendance, exams, dropouts and teachers, from every county to every school.</span></div>
      <main>
        <h1>Sign in</h1>
        <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); signIn(String(f.get('username')), String(f.get('password'))) }}>
          <label>Username<input name="username" autoComplete="username" autoCapitalize="none" spellcheck={false} required /></label>
          <label>Password<input name="password" type={(show ? 'text' : 'password') as 'password'} autoComplete="current-password" required /></label>
          <label class="tick-box"><input type="checkbox" checked={show} onChange={() => setShow(!show)} />Show password</label>
          {state.error && <p class="error" role="alert">{state.error}</p>}
          <button class="button primary" disabled={state.busy}>{state.busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p class="note">Forgot your password? Ask your administrator to reset it.</p>
        {demo && <section class="demo-users"><h2>Try it with sample data</h2><p class="note">Each role sees a different part of the country.</p><ul>{demo.users.map((u) => <li><button disabled={state.busy} onClick={() => signIn(u.username, demo.password)}><b>{ROLES[u.role].label}</b><span>{ROLES[u.role].scope}</span></button></li>)}</ul></section>}
      </main>
    </div>
  )
}
function PasswordForm({ onDone, button }: { onDone: (s: Session) => void; button: string }) {
  const [state, set] = useState<{ busy?: boolean; error?: string }>({})
  return (
    <form class="narrow" onSubmit={async (e) => {
      e.preventDefault(); const form = e.currentTarget, f = new FormData(form)
      if (f.get('next') !== f.get('again')) { set({ error: 'The two new passwords are not the same.' }); return }
      set({ busy: true })
      try { const s = await api<Session>('/password', { json: { current: f.get('current'), next: f.get('next') } }); form.reset(); set({}); onDone(s) } catch (x) { set({ error: (x as Error).message }) }
    }}>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label>
      <label>New password<input name="next" type="password" autoComplete="new-password" minLength={10} required /><small>At least 10 characters. Three or four unrelated words work well.</small></label>
      <label>New password again<input name="again" type="password" autoComplete="new-password" required /></label>
      {state.error && <p class="error" role="alert">{state.error}</p>}
      <button class="button primary" disabled={state.busy}>{state.busy ? 'Saving…' : button}</button>
    </form>
  )
}
export const NewPassword = ({ onDone }: { onDone: (s: Session) => void }) => (
  <div class="login"><div class="login-intro"><img src="/icon.svg" width="48" height="48" alt="" /><p>Liberia Education Dashboard</p></div><main><h1>Choose a new password</h1><p class="note">Your current password is temporary.</p><PasswordForm button="Save and continue" onDone={onDone} /></main></div>
)
export function Account({ session, setSession }: ViewProps) {
  const [done, setDone] = useState(false)
  const { user } = session
  const area = session.counties.find((c) => c.id === user.county_id)?.name ?? session.districts.find((d) => d.id === user.district_id)?.name
  return (
    <>
      <header class="page-head"><div><h1>Your account</h1><p class="lede">{user.name}. {ROLES[user.role].label}{area ? `, ${area}` : ''}.</p></div></header>
      <section class="card"><header class="card-head"><div><h2>Change your password</h2><p class="note">This signs you out on your other devices.</p></div></header>
        {done && <p class="ok" role="status">Your password was changed.</p>}
        <PasswordForm button="Change password" onDone={(s) => { setDone(true); setSession(s) }} />
      </section>
    </>
  )
}
