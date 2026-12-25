import { useEffect, useMemo, useState } from 'preact/hooks'
import { KINDS, MONTHS, NATIONAL_EXAMS, REASONS, SUBJECTS, canUpload, gradeName, termMonths, type Kind } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { useSchools } from '../components/Filters.tsx'
import { ApiError, OFFLINE, api, fmt, go, href, outbox, sendOutbox, useData, when, type SchoolOption } from '../lib.ts'

type RowError = { row: number; column?: string; message: string }
type Preview = { id: number; kind: Kind; ok: number; bad: number; blank: number; updates: number; notes: string[]; errors: RowError[]; moreErrors: number }
type Sent = { id: number; kind: Kind; filename: string; source: string; rows_ok: number; created_at: number; user: string }

export function Send({ session, params }: ViewProps) {
  const mode = params.mode ?? (session.user.role === 'school' ? 'form' : 'file')
  const waiting = outbox.read(session.user.id)
  const history = useData<Sent[]>('/uploads', 'uploads')
  const drop = (id: string) => outbox.write(session.user.id, outbox.read(session.user.id).filter((i) => i.id !== id))
  return (
    <>
      <header class="page-head"><div><h1>Send data</h1><p class="lede">Every row is checked before it is saved.</p></div></header>
      <div class="switch" role="tablist" aria-label="How to send">
        {[['file', 'Upload a file'], ['form', 'Fill in a form']].map(([k, l]) => <a role="tab" aria-selected={mode === k} href={href('/send', { ...params, mode: k })}>{l}</a>)}
      </div>
      {waiting.length > 0 && <section class="card wide waiting"><h2>Waiting on this device</h2>
        <ul>{waiting.map((i) => <li><span><b>{i.title}</b><small>{i.error ? `Not accepted. ${i.error}` : 'Will be sent when you have a connection.'}</small></span><button class="link" onClick={() => { if (confirm('Delete this form? What you typed will be lost.')) drop(i.id) }}>Delete</button></li>)}</ul>
        {waiting.some((i) => !i.error) && <button class="button" onClick={() => sendOutbox(session.user.id).then(history.retry)}>Send now</button>}
      </section>}
      {mode === 'form' ? <Form session={session} params={params} onSent={history.retry} /> : <FileUpload session={session} onSent={history.retry} />}
      <section class="card wide"><header class="card-head"><h2>Recently sent</h2></header>
        {history.data?.length ? <div class="scroll" tabIndex={0}><table><thead><tr><th scope="col">Data</th><th scope="col">From</th><th scope="col">Sent by</th><th scope="col">When</th><th scope="col" class="num">Rows</th></tr></thead>
          <tbody>{history.data.map((u) => <tr><th scope="row">{KINDS[u.kind].label}</th><td>{u.filename}</td><td>{u.user}</td><td>{when(u.created_at)}</td><td class="num">{fmt(u.rows_ok)}</td></tr>)}</tbody></table></div>
          : <p class="empty">{history.busy ? 'Loading…' : history.error ?? 'Nothing has been sent yet.'}</p>}
      </section>
    </>
  )
}

const KindSelect = ({ session, value, onChange, form }: { session: ViewProps['session']; value: Kind; onChange: (k: Kind) => void; form?: boolean }) => (
  <label>Type of data<select value={value} onChange={(e) => onChange(e.currentTarget.value as Kind)}>{(Object.keys(KINDS) as Kind[]).filter((k) => canUpload(session.user.role, k) && !(form && k === 'schools')).map((k) => <option value={k}>{KINDS[k].label}</option>)}</select></label>
)
const TermSelect = ({ session, value, onChange }: { session: ViewProps['session']; value: string; onChange: (t: string) => void }) => (
  <label>Term<select value={value} onChange={(e) => onChange(e.currentTarget.value)}>{session.terms.map((t) => <option value={t.code}>{t.label}</option>)}</select></label>
)

function FileUpload({ session, onSent }: { session: ViewProps['session']; onSent: () => void }) {
  const wide = session.user.role === 'admin' || session.user.role === 'ministry'
  const [kind, setKind] = useState<Kind>('enrollment')
  const [term, setTerm] = useState(session.term ?? '')
  const [county, setCounty] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [state, set] = useState<{ step: 'pick' | 'busy' | 'check' | 'done'; preview?: Preview; error?: string; imported?: number }>({ step: 'pick' })
  const reset = () => { setFile(null); set({ step: 'pick' }) }
  const check = async () => {
    if (!file) return
    if (file.size > 8 * 1024 * 1024) { set({ step: 'pick', error: 'That file is larger than 8 MB. Split it into smaller files.' }); return }
    set({ step: 'busy' })
    try { set({ step: 'check', preview: await api<Preview>(href('/uploads/' + kind, { name: file.name }), { raw: file }) }) } catch (e) { set({ step: 'pick', error: (e as Error).message }) }
  }
  const save = async () => {
    const preview = state.preview!
    set({ step: 'busy', preview })
    try { const r = await api<{ imported: number }>(`/uploads/${preview.id}/import`, { method: 'POST' }); set({ step: 'done', imported: r.imported }); setFile(null); onSent() } catch (e) { set({ step: 'check', preview, error: (e as Error).message }) }
  }
  const p = state.preview
  const template = (ext: string) => href(`/api/template/${kind}.${ext}`, kind === 'schools' ? {} : { term, county })
  const wrongTerm = kind === 'national_exams' && session.terms.find((t) => t.code === term)?.semester !== 2
  const needCounty = wide && kind !== 'schools' && !county
  return (
    <section class="card wide">
      {state.step === 'done' ? <div class="done" role="status"><h2>{rowWord(state.imported ?? 0)} saved</h2><p>The dashboard now shows these figures.</p><button class="button" onClick={reset}>Send another file</button></div>
        : p && state.step !== 'pick' ? <div class="check">
          <h2>{p.ok ? `${rowWord(p.ok)} ready to save` : 'No rows can be saved yet'}</h2>
          <ul class="tally">
            {p.updates > 0 && <li><b>{fmt(p.updates)}</b> will replace figures already saved</li>}
            {p.ok - p.updates > 0 && <li><b>{fmt(p.ok - p.updates)}</b> are new</li>}
            {p.blank > 0 && <li><b>{fmt(p.blank)}</b> empty, will be skipped</li>}
            {p.bad > 0 && <li class="bad"><b>{fmt(p.bad)}</b> with mistakes</li>}
          </ul>
          {p.notes.map((n) => <p class="saved">{n}</p>)}
          {p.errors.length > 0 && <div class="scroll" tabIndex={0}><table><thead><tr><th scope="col" class="num">Row</th><th scope="col">Column</th><th scope="col">What to fix</th></tr></thead><tbody>{p.errors.map((e) => <tr><td class="num">{e.row}</td><td>{e.column ?? 'Whole row'}</td><td>{e.message}</td></tr>)}</tbody></table>{p.moreErrors > 0 && <p class="note">And {fmt(p.moreErrors)} more.</p>}</div>}
          {state.error && <p class="error" role="alert">{state.error}</p>}
          <div class="row"><button class="button primary" disabled={!p.ok || state.step === 'busy'} onClick={save}>{state.step === 'busy' ? 'Saving…' : p.bad ? `Save ${rowWord(p.ok)}, skip ${fmt(p.bad)}` : `Save ${rowWord(p.ok)}`}</button><button class="button" disabled={state.step === 'busy'} onClick={reset}>Use a different file</button></div>
        </div> : <ol class="steps">
          <li><h2>Choose what you are sending</h2><p class="note">{KINDS[kind].hint}</p>
            <div class="row"><KindSelect session={session} value={kind} onChange={(k) => { setKind(k); set({ step: 'pick' }) }} />{kind !== 'schools' && <TermSelect session={session} value={term} onChange={setTerm} />}
              {wide && kind !== 'schools' && <label>County<select value={county} onChange={(e) => setCounty(e.currentTarget.value)}><option value="">Choose a county</option>{session.counties.map((c) => <option value={String(c.id)}>{c.name}</option>)}</select></label>}</div></li>
          <li><h2>Fill in the template</h2><p class="note">{kind === 'schools' ? 'The template has the right column names.' : 'The template already lists your schools and grades. Leave a row empty to skip it.'}</p>
            {wrongTerm ? <p class="note">National exams are held once a year. Choose a Semester 2 term.</p> : needCounty ? <p class="note">Choose a county to get its template.</p> : <div class="row"><a class="button" download href={template('xlsx')}>Excel template</a><a class="button" download href={template('csv')}>CSV template</a></div>}</li>
          <li><h2>Upload it</h2>
            <div class="row"><label>Excel (.xlsx) or CSV file, up to 8 MB<input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { setFile(e.currentTarget.files?.[0] ?? null); set({ step: 'pick' }) }} /></label></div>
            {state.error && <p class="error" role="alert">{state.error}</p>}
            <button class="button primary" disabled={!file || state.step === 'busy'} onClick={check}>{state.step === 'busy' ? 'Checking…' : 'Check the file'}</button></li>
        </ol>}
    </section>
  )
}

const rowWord = (n: number) => `${fmt(n)} row${n === 1 ? '' : 's'}`
type Values = Record<string, string>
/** The rows a school needs to fill in for one kind of data. */
function rowsFor(kind: Kind, s: SchoolOption, semester: number, month: number, subject: string): { key: string; title: string; ids: Record<string, string | number> }[] {
  const grades = Array.from({ length: s.hi - s.lo + 1 }, (_, i) => s.lo + i)
  if (kind === 'teachers') return [{ key: 'all', title: 'Whole school', ids: {} }]
  if (kind === 'dropout_reasons') return REASONS.map((r) => ({ key: r, title: r, ids: { reason: r } }))
  if (kind === 'national_exams') return NATIONAL_EXAMS.filter((e) => grades.includes(e.grade)).map((e) => ({ key: e.code, title: e.name, ids: { exam: e.code } }))
  const m = termMonths(semester).includes(month) ? month : termMonths(semester)[0]
  return grades.filter((g) => kind !== 'exams' || g > 0).map((g) => ({ key: String(g), title: gradeName(g), ids: { grade: g || 'ECE', ...(kind === 'attendance' ? { month: m } : {}), ...(kind === 'exams' ? { subject } : {}) } }))
}
function Form({ session, params, onSent }: { session: ViewProps['session']; params: ViewProps['params']; onSent: () => void }) {
  const { user } = session, national = user.role === 'admin' || user.role === 'ministry'
  const [kind, setKind] = useState<Kind>('enrollment')
  const [term, setTerm] = useState(params.term ?? session.term ?? '')
  const [county, setCounty] = useState('')
  const [picked, setPicked] = useState(params.school ?? (user.school_id ? String(user.school_id) : ''))
  // A link from a school page gives only the school, so ask the server for its county.
  const about = useData<{ profile: { id: number; name: string; emis_code: string; county_id: number; lowest_grade: number; highest_grade: number } }>(picked ? href('/view/school', { school: picked }) : null, 'form-school-' + picked)
  const listed = useSchools(session, county || (national && about.data ? String(about.data.profile.county_id) : undefined))
  const p = about.data?.profile
  const school: SchoolOption | undefined = listed.find((s) => String(s.id) === picked) ?? (p && String(p.id) === picked ? { id: p.id, name: p.name, emis_code: p.emis_code, lo: p.lowest_grade, hi: p.highest_grade } : undefined)
  const semester = session.terms.find((t) => t.code === term)?.semester ?? 1
  const [month, setMonth] = useState(0)
  const [subject, setSubject] = useState(SUBJECTS[0])
  const useMonth = termMonths(semester).includes(month) ? month : termMonths(semester)[0]
  const rows = useMemo(() => (school ? rowsFor(kind, school, semester, useMonth, subject) : []), [kind, school?.id, school?.hi, semester, useMonth, subject])
  const cols = KINDS[kind].cols.filter((c) => c.type !== 'id')
  const formKey = [kind, picked, term, kind === 'attendance' ? useMonth : '', kind === 'exams' ? subject : ''].join('|')
  const draftKey = `edu:draft:${user.id}:${formKey}`

  const saved = useData<Record<string, any>[]>(picked && term ? href('/entry/' + kind, { school: picked, term }) : null, `entry-${kind}-${picked}-${term}`)
  const [values, setValues] = useState<Record<string, Values>>({})
  const [touched, setTouched] = useState(false)
  const [state, set] = useState<{ busy?: boolean; message?: string; tone?: 'good' | 'bad'; errors?: RowError[] }>({})
  useEffect(() => {
    let draft: Record<string, Values> | null = null
    try { draft = JSON.parse(localStorage.getItem(draftKey) ?? 'null') } catch { /* ignore a damaged draft */ }
    setValues(draft ?? {}); setTouched(!!draft); set({})
  }, [draftKey])
  useEffect(() => {
    if (touched || !saved.data) return
    const v: Record<string, Values> = {}
    for (const r of rows) {
      const hit = saved.data.find((x) => (kind === 'teachers' ? true : kind === 'dropout_reasons' ? x.reason === r.key : kind === 'national_exams' ? x.exam === r.key : String(x.grade) === r.key && (kind !== 'attendance' || x.month === useMonth) && (kind !== 'exams' || x.subject === subject)))
      if (hit) v[r.key] = Object.fromEntries(cols.map((c) => [c.key, hit[c.key] == null ? '' : String(hit[c.key])]))
    }
    setValues(v)
  }, [saved.data, formKey, touched, rows])
  const type = (row: string, col: string, v: string) => {
    const next = { ...values, [row]: { ...values[row], [col]: v } }
    setValues(next); setTouched(true); set((s) => ({ ...s, message: undefined }))
    try { localStorage.setItem(draftKey, JSON.stringify(next)) } catch { /* no room for a draft */ }
  }
  const clear = () => { localStorage.removeItem(draftKey); setTouched(false) }
  const filled = rows.filter((r) => Object.values(values[r.key] ?? {}).some((v) => v.trim() !== ''))
  const send = async (e: Event) => {
    e.preventDefault()
    if (!school || !filled.length) { set({ message: 'Fill in at least one row.', tone: 'bad' }); return }
    const body = filled.map((r) => ({ emis_code: school.emis_code, term, ...r.ids, ...values[r.key] }))
    set({ busy: true })
    try {
      const r = await api<{ imported: number }>('/entry/' + kind, { json: { rows: body } })
      clear(); saved.retry(); onSent(); set({ message: `${rowWord(r.imported)} saved.`, tone: 'good' })
    } catch (err) {
      const x = err as ApiError
      if (x.status === 0) {
        const title = `${KINDS[kind].label}, ${school.name}, ${term}${kind === 'attendance' ? `, ${MONTHS[useMonth - 1]}` : kind === 'exams' ? `, ${subject}` : ''}`
        const kept = outbox.write(user.id, [...outbox.read(user.id).filter((i) => i.id !== formKey), { id: formKey, kind, title, rows: body }])
        if (kept) { clear(); set({ message: 'No connection. The form is saved on this device and will be sent automatically.', tone: 'good' }) } else set({ message: OFFLINE + ' This device has no room to save the form.', tone: 'bad' })
      } else set({ message: x.message, tone: 'bad', errors: x.body?.errors })
    }
  }
  const errorFor = (i: number, col: string) => state.errors?.find((e) => e.row === i + 2 && e.column === col)?.message
  return (
    <form class="card wide entry" onSubmit={send} noValidate>
      <div class="row">
        <KindSelect session={session} form value={kind} onChange={setKind} />
        {national && <label>County<select value={county || (p ? String(p.county_id) : '')} onChange={(e) => { setCounty(e.currentTarget.value); setPicked(''); go(href('/send', { mode: 'form' }), true) }}><option value="">Choose a county</option>{session.counties.map((c) => <option value={String(c.id)}>{c.name}</option>)}</select></label>}
        {user.role !== 'school' && <label>School<select value={picked} onChange={(e) => setPicked(e.currentTarget.value)}><option value="">Choose a school</option>{listed.map((s) => <option value={String(s.id)}>{s.name}</option>)}</select></label>}
        <TermSelect session={session} value={term} onChange={setTerm} />
        {kind === 'attendance' && <label>Month<select value={String(useMonth)} onChange={(e) => setMonth(Number(e.currentTarget.value))}>{termMonths(semester).map((m) => <option value={String(m)}>{MONTHS[m - 1]}</option>)}</select></label>}
        {kind === 'exams' && <label>Subject<select value={subject} onChange={(e) => setSubject(e.currentTarget.value)}>{SUBJECTS.map((s) => <option value={s}>{s}</option>)}</select></label>}
      </div>
      {!school ? <p class="empty">{picked && about.busy ? 'Loading the school…' : picked ? about.error : 'Choose a school to start.'}</p> : kind === 'national_exams' && semester !== 2 ? <p class="empty">National exams are held once a year. Choose a Semester 2 term.</p> : !rows.length ? <p class="empty">This school does not teach grades 6, 9 or 12, so it has no national exams.</p> : <>
        <p class="note">{kind === 'attendance' ? 'Pupil-days are pupils multiplied by school days. 30 pupils over 20 days is 600. ' : ''}{touched ? 'Your changes are kept on this device until you send them.' : saved.data?.length ? 'These are the figures already saved. Change any that are wrong.' : 'Leave a row empty to skip it.'}</p>
        <div class="entry-rows">{rows.map((r) => { const i = filled.indexOf(r); return (
          <fieldset><legend>{r.title}</legend>
            {cols.filter((c) => r.key === 'WASSCE' || !c.key.endsWith('_credit')).map((c) => { const err = i >= 0 ? errorFor(i, c.key) : undefined, id = `${r.key}-${c.key}`; return <label class={err ? 'bad' : ''}>{c.label}<input id={id} inputMode={c.type === 'num' ? 'decimal' : 'numeric'} autoComplete="off" value={values[r.key]?.[c.key] ?? ''} aria-invalid={!!err} aria-describedby={err ? id + '-e' : undefined} onInput={(e) => type(r.key, c.key, e.currentTarget.value)} />{err && <small id={id + '-e'}>{err}</small>}</label> })}
          </fieldset>) })}</div>
        <div class="send-bar"><button class="button primary" disabled={state.busy}>{state.busy ? 'Sending…' : 'Send figures'}</button>{touched && <button type="button" class="button" onClick={() => { if (confirm('Go back to the saved figures? Your changes will be lost.')) { clear(); set({}) } }}>Undo changes</button>}
          <p role="status" class={state.tone === 'bad' ? 'error' : 'ok'}>{state.message}</p></div>
      </>}
    </form>
  )
}
