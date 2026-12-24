import compression from 'compression'
import express, { type NextFunction, type Request, type Response } from 'express'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { KINDS, REPORTS, ROLES, canUpload, type Kind, type ReportKey, type Role } from '../shared/config.ts'
import { HttpError, authenticate, checkPasswordRules, endSession, hashPassword, login, requireRole, startSession, temporaryPassword, verifyPassword, type User } from './auth.ts'
import { addTerm, audit, isDemo, termLabel, type DB } from './db.ts'
import { reportCsv, reportPdf, reportXlsx, tableXlsx, toCsv } from './export.ts'
import { commit, prepare, readTable, stage, templateRows } from './import.ts'
import { VIEWS, defaultTerm, readFilter, schoolList, terms, viewData, type ViewName } from './metrics.ts'
import { buildReport } from './reports.ts'

export const DEMO_PASSWORD = 'palm-river-2026'
const MIME = { pdf: 'application/pdf', csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
const kindOf = (v: unknown): Kind => { if (typeof v === 'string' && Object.hasOwn(KINDS, v)) return v as Kind; throw new HttpError(400, 'Choose a type of data.') }

export function createApp(db: DB, dist = join(import.meta.dirname, '../dist')) {
  const app = express()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY)
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    })
    if (process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1') res.set('Strict-Transport-Security', 'max-age=31536000')
    next()
  })
  app.use(compression({ threshold: 600 }))

  const api = express.Router()
  // Data is private and changes. ETags let a phone re-check it without downloading it again.
  api.use((_req, res, next) => { res.set('Cache-Control', 'private, no-cache'); next() })
  // Browsers cannot add this header from another site without permission, which blocks cross-site requests.
  api.use((req, _res, next) => { if (req.method !== 'GET' && req.get('X-Requested-With') !== 'edudash') throw new HttpError(403, 'This request was blocked.'); next() })
  api.use(express.json({ limit: '512kb' }))

  const publicInfo = () => ({ demo: isDemo(db) ? { password: DEMO_PASSWORD, users: db.prepare("SELECT username, role FROM users WHERE username LIKE 'demo.%' AND active = 1 ORDER BY id").all() } : null })
  const session = (user: User) => ({
    user: { id: user.id, username: user.username, name: user.name, role: user.role, county_id: user.county_id, district_id: user.district_id, school_id: user.school_id, must_change: !!user.must_change },
    demo: isDemo(db),
    counties: db.prepare('SELECT id, code, name FROM counties ORDER BY name').all(),
    districts: db.prepare('SELECT id, county_id, name FROM districts ORDER BY name').all(),
    terms: terms(db).reverse().map((t) => ({ code: t.code, label: termLabel(t), year: t.year_start, semester: t.semester })),
    term: terms(db).length ? defaultTerm(db).code : null,
  })

  api.get('/public', (_req, res) => { res.json(publicInfo()) })
  api.post('/login', async (req, res) => {
    const user = await login(db, req.body?.username, req.body?.password, req.ip ?? '')
    startSession(db, res, user.id)
    audit(db, user.id, 'Signed in')
    res.json(session(user))
  })
  api.post('/logout', (req, res) => { endSession(db, req, res); res.set('Clear-Site-Data', '"cache"').json({ ok: true }) })

  api.use(authenticate(db))
  api.get('/me', (req, res) => { res.json(session(req.user)) })
  api.post('/password', async (req, res) => {
    const { current, next } = req.body ?? {}
    if (isDemo(db) && req.user.username.startsWith('demo.')) throw new HttpError(403, 'Shared demo accounts keep the same password.')
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id) as { password_hash: string }
    if (typeof current !== 'string' || current.length > 200 || !(await verifyPassword(current, row.password_hash))) throw new HttpError(400, 'Your current password is not correct.')
    checkPasswordRules(next, req.user.username)
    if (next === current) throw new HttpError(400, 'Choose a password that is different from the current one.')
    db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?').run(await hashPassword(next), req.user.id)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id)
    startSession(db, res, req.user.id)
    audit(db, req.user.id, 'Changed password')
    res.json(session({ ...req.user, must_change: 0 }))
  })

  // ---------- Reading ----------
  api.get('/view/:name', (req, res) => {
    const name = VIEWS.find((v) => v === req.params.name) as ViewName | undefined
    if (!name) throw new HttpError(404, 'That page does not exist.')
    res.json(viewData(db, req.user, name, readFilter(db, req.user, req.query)))
  })
  api.get('/schools', (req, res) => { res.json(schoolList(db, readFilter(db, req.user, req.query), req.query)) })
  api.get('/school-options', (req, res) => {
    const f = readFilter(db, req.user, { ...req.query, school: undefined })
    if (!f.county && req.user.role !== 'school') { res.json([]); return }
    const where = f.school ? ['id', f.school] : f.district ? ['district_id', f.district] : ['county_id', f.county]
    res.json(db.prepare(`SELECT id, name, emis_code, lowest_grade lo, highest_grade hi FROM school_v WHERE ${where[0]} = ? ORDER BY name`).all(where[1]))
  })

  // ---------- Reports ----------
  api.get('/report/:key', async (req, res) => {
    const [key, ext] = req.params.key.split('.')
    if (ext && !Object.hasOwn(MIME, ext)) throw new HttpError(404, 'That file type is not available.')
    const f = readFilter(db, req.user, req.query)
    const r = buildReport(db, req.user, key as ReportKey, f)
    if (!ext) { res.json(r); return }
    const body = ext === 'pdf' ? await reportPdf(r) : ext === 'xlsx' ? await reportXlsx(r) : reportCsv(r)
    audit(db, req.user.id, 'Downloaded report', `${REPORTS[r.key].label} (${ext}), ${f.place}, ${r.term}`)
    res.attachment(`${r.demo ? 'SAMPLE-' : ''}${r.title}-${f.place}-${f.term.code}`.replace(/[^A-Za-z0-9]+/g, '-') + '.' + ext).type(MIME[ext as keyof typeof MIME]).send(body)
  })

  // ---------- Sending data ----------
  api.get('/template/:file', async (req, res) => {
    const [k, ext] = req.params.file.split('.'), kind = kindOf(k)
    const rows = templateRows(db, req.user, kind, req.query)
    const name = `${kind}-template`
    if (ext === 'csv') res.attachment(name + '.csv').type(MIME.csv).send(toCsv(rows))
    else res.attachment(name + '.xlsx').type(MIME.xlsx).send(await tableXlsx(rows, kind))
  })
  const preview = (user: User, kind: Kind, filename: string, source: 'file' | 'form', table: Parameters<typeof prepare>[3]) => {
    const p = prepare(db, user, kind, table)
    const bad = new Set(p.errors.map((e) => e.row)).size
    return { p, result: { id: stage(db, user, kind, filename, source, p), kind, ok: p.rows.length, bad, blank: p.blank, updates: p.updates, notes: p.notes, errors: p.errors.slice(0, 100), moreErrors: Math.max(0, p.errors.length - 100) } }
  }
  api.post('/uploads/:kind', express.raw({ type: 'application/octet-stream', limit: '8mb' }), async (req, res) => {
    const kind = kindOf(req.params.kind)
    if (!canUpload(req.user.role, kind)) throw new HttpError(403, 'Only the Ministry can change the school register.')
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'Choose a file to upload.')
    res.json(preview(req.user, kind, String(req.query.name ?? 'file'), 'file', await readTable(req.body)).result)
  })
  api.post('/uploads/:id/import', (req, res) => { res.json(commit(db, req.user, Number(req.params.id))) })
  api.get('/uploads', (req, res) => {
    const all = req.user.role === 'admin' || req.user.role === 'ministry'
    res.json(db.prepare(`SELECT u.id, u.kind, u.filename, u.source, u.rows_ok, u.rows_bad, u.created_at, x.name AS user FROM uploads u JOIN users x ON x.id = u.user_id WHERE u.status = 'imported' ${all ? '' : 'AND u.user_id = ?'} ORDER BY u.id DESC LIMIT 30`).all(...(all ? [] : [req.user.id])))
  })
  // The on-screen form uses the same checks as a file, and only saves when every row is right.
  api.post('/entry/:kind', (req, res) => {
    const kind = kindOf(req.params.kind), rows = req.body?.rows
    if (kind === 'schools' || !Array.isArray(rows) || rows.length > 500 || !rows.every((r) => r && typeof r === 'object')) throw new HttpError(400, 'The form could not be read.')
    const keys = KINDS[kind].cols.map((c) => c.key)
    const scalar = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? v : null)
    const { p, result } = preview(req.user, kind, 'On-screen form', 'form', [keys, ...rows.map((r: Record<string, unknown>) => keys.map((k) => scalar(r[k])))])
    if (p.errors.length) { res.status(422).json({ error: 'Some rows need to be corrected.', errors: result.errors }); return }
    res.json(commit(db, req.user, result.id))
  })
  api.get('/entry/:kind', (req, res) => {
    const kind = kindOf(req.params.kind)
    if (kind === 'schools') throw new HttpError(400, 'Use a file for the school register.')
    const f = readFilter(db, req.user, req.query)
    if (!f.school) throw new HttpError(400, 'Choose a school first.')
    res.json(db.prepare(`SELECT * FROM ${kind} WHERE school_id = ? AND term_id = ?`).all(f.school, f.term.id))
  })

  // ---------- Administration ----------
  const admin = express.Router()
  admin.use(requireRole('admin'))
  admin.get('/users', (_req, res) => {
    res.json(db.prepare(`SELECT u.id, u.username, u.name, u.role, u.active, u.last_login, u.county_id, u.district_id, u.school_id, COALESCE(s.name, d.name || ', ' || dc.name, c.name) AS area
      FROM users u LEFT JOIN counties c ON c.id = u.county_id LEFT JOIN districts d ON d.id = u.district_id LEFT JOIN counties dc ON dc.id = d.county_id LEFT JOIN schools s ON s.id = u.school_id ORDER BY u.active DESC, u.name`).all())
  })
  admin.post('/users', async (req, res) => {
    const b = req.body ?? {}, username = String(b.username ?? '').trim().toLowerCase(), name = String(b.name ?? '').trim().slice(0, 100), role = b.role as Role
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) throw new HttpError(400, 'Use 3 to 40 letters, numbers, dots or hyphens for the username.')
    if (!name) throw new HttpError(400, 'Enter the person\'s name.')
    if (!Object.hasOwn(ROLES, role)) throw new HttpError(400, 'Choose a role.')
    const area = { county: null, district: null, school: null } as Record<string, number | null>
    if (role in area) {
      const id = Number(b.area)
      const table = { county: 'counties', district: 'districts', school: 'schools' }[role as 'county' | 'district' | 'school']
      if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new HttpError(400, `Choose a ${role} for this person.`)
      area[role] = id
    }
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'That username is already in use.')
    const password = temporaryPassword()
    db.prepare('INSERT INTO users (username, name, role, county_id, district_id, school_id, password_hash, must_change, created_at) VALUES (?,?,?,?,?,?,?,1,?)')
      .run(username, name, role, area.county, area.district, area.school, await hashPassword(password), Date.now())
    audit(db, req.user.id, 'Added user', `${username} (${ROLES[role].label})`)
    res.status(201).json({ username, password })
  })
  const target = (req: Request) => {
    const u = db.prepare('SELECT id, username, active FROM users WHERE id = ?').get(Number(req.params.id)) as { id: number; username: string; active: number } | undefined
    if (!u) throw new HttpError(404, 'That user was not found.')
    if (u.id === req.user.id) throw new HttpError(400, 'You cannot do this to your own account.')
    return u
  }
  admin.post('/users/:id/active', (req, res) => {
    const u = target(req), active = req.body?.active ? 1 : 0
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active, u.id)
    if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id)
    audit(db, req.user.id, active ? 'Turned on user' : 'Turned off user', u.username)
    res.json({ ok: true })
  })
  admin.post('/users/:id/reset', async (req, res) => {
    const u = target(req), password = temporaryPassword()
    db.prepare('UPDATE users SET password_hash = ?, must_change = 1 WHERE id = ?').run(await hashPassword(password), u.id)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id)
    audit(db, req.user.id, 'Reset password', u.username)
    res.json({ username: u.username, password })
  })
  admin.post('/terms', (req, res) => {
    const year = Number(req.body?.year), semester = Number(req.body?.semester)
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || ![1, 2].includes(semester)) throw new HttpError(400, 'Enter a start year and a semester.')
    const code = `${year}-S${semester}`
    if (db.prepare('SELECT 1 FROM terms WHERE code = ?').get(code)) throw new HttpError(409, 'That term already exists.')
    addTerm(db, year, semester)
    audit(db, req.user.id, 'Added term', code)
    res.status(201).json({ code })
  })
  admin.get('/audit', (_req, res) => { res.json(db.prepare('SELECT a.id, a.at, a.action, a.detail, u.name AS user FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100').all()) })
  api.use('/admin', admin)
  api.use(() => { throw new HttpError(404, 'Not found.') })

  app.use('/api', api)
  app.get('/healthz', (_req, res) => { db.prepare('SELECT 1').get(); res.send('ok') })
  if (existsSync(dist)) {
    app.use('/assets', express.static(join(dist, 'assets'), { immutable: true, maxAge: '1y' }))
    app.use(express.static(dist, { setHeaders: (res) => { res.set('Cache-Control', 'no-cache') } }))
    app.get('/{*path}', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(join(dist, 'index.html')) })
  }
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) { res.end(); return }
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return }
    if (err.type === 'entity.too.large') { res.status(413).json({ error: 'That file is larger than 8 MB. Split it into smaller files.' }); return }
    if (err.status && err.status < 500) { res.status(err.status).json({ error: 'The request could not be read.' }); return }
    console.error(err)
    res.status(500).json({ error: 'Something went wrong on the server. Try again.' })
  })
  return app
}
