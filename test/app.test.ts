import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { readSheet } from 'read-excel-file/node'
import { DEMO_PASSWORD, createApp } from '../server/app.ts'
import { openDb, type DB } from '../server/db.ts'
import { toCsv } from '../server/export.ts'
import { parseCsv } from '../server/import.ts'
import { seed } from '../server/seed.ts'

let db: DB, base: string, server: ReturnType<ReturnType<typeof createApp>['listen']>
const cookies: Record<string, string> = {}
const H = { 'X-Requested-With': 'edudash' }
type Res = { status: number; body: any; headers: Headers }
async function call(who: string | null, path: string, init: { method?: string; json?: unknown; raw?: string | Buffer; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...H, ...(who ? { cookie: cookies[who] } : {}), ...init.headers }
  let body: BodyInit | undefined
  if (init.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(init.json) }
  if (init.raw !== undefined) { headers['Content-Type'] = 'application/octet-stream'; body = init.raw as BodyInit }
  const r = await fetch(base + path, { method: init.method ?? (body !== undefined ? 'POST' : 'GET'), headers, body })
  const type = r.headers.get('content-type') ?? ''
  return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }
}
async function signIn(username: string, password: string) {
  const r = await call(null, '/login', { json: { username, password } })
  if (r.status === 200) cookies[username] = r.headers.get('set-cookie')!.split(';')[0]
  return r
}
const one = <T>(sql: string, ...a: unknown[]) => db.prepare(sql).get(...a) as T
const upload = (who: string, kind: string, text: string | Buffer) => call(who, `/uploads/${kind}?name=t.csv`, { raw: text })

before(async () => {
  db = openDb(':memory:')
  await seed(db, 0.3)
  server = createApp(db).listen(0)
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  for (const u of ['ministry', 'county', 'district', 'school', 'admin']) assert.equal((await signIn('demo.' + u, DEMO_PASSWORD)).status, 200)
})
after(() => server.close())

test('nothing is served without signing in', async () => {
  for (const p of ['/me', '/view/overview', '/schools', '/report/summary.pdf', '/template/enrollment.csv', '/admin/users', '/uploads']) assert.equal((await call(null, p)).status, 401, p)
})
test('requests from other sites are blocked', async () => {
  assert.equal((await call('demo.admin', '/admin/terms', { json: { year: 2030, semester: 1 }, headers: { 'X-Requested-With': '' } })).status, 403)
})
test('session cookies are not readable by scripts and are stored hashed', async () => {
  const r = await signIn('demo.ministry', DEMO_PASSWORD)
  assert.match(r.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/)
  const token = cookies['demo.ministry'].split('=')[1]
  assert.equal(one('SELECT 1 FROM sessions WHERE token_hash = ?', token), undefined)
})
test('five wrong passwords lock the account for a while', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await signIn('nobody', 'wrong-password')).status, 401)
  assert.equal((await signIn('nobody', 'wrong-password')).status, 429)
})

test('each role sees only its own area', async () => {
  const u = one<any>("SELECT * FROM users WHERE username = 'demo.county'"), d = one<any>("SELECT * FROM users WHERE username = 'demo.district'"), s = one<any>("SELECT * FROM users WHERE username = 'demo.school'")
  const other = one<any>('SELECT id, district_id, county_id FROM school_v WHERE county_id <> ? LIMIT 1', u.county_id)
  for (const [who, q] of [['demo.county', `county=${other.county_id}`], ['demo.county', `district=${other.district_id}`], ['demo.county', `school=${other.id}`], ['demo.district', `county=${other.county_id}`], ['demo.district', `district=${other.district_id}`], ['demo.district', `school=${other.id}`], ['demo.school', `school=${other.id}`], ['demo.school', `county=${other.county_id}`]])
    for (const p of ['/view/overview', '/schools', '/report/schools.csv', '/template/teachers.csv', '/school-options'])
      if (p !== '/school-options' || !q.startsWith('school=')) assert.equal((await call(who, `${p}?${q}`)).status, 403, `${who} ${p}?${q}`)
  const n = async (who: string) => (await call(who, '/schools')).body.total
  assert.equal(await n('demo.county'), one<any>('SELECT COUNT(*) n FROM school_v WHERE county_id = ?', u.county_id).n)
  assert.equal(await n('demo.district'), one<any>('SELECT COUNT(*) n FROM schools WHERE district_id = ?', d.district_id).n)
  assert.equal(await n('demo.school'), 1)
  assert.equal((await call('demo.school', '/view/school')).body.profile.id, s.school_id)
  for (const who of ['demo.ministry', 'demo.county', 'demo.district', 'demo.school']) assert.equal((await call(who, '/admin/users')).status, 403)
})

test('totals match the stored rows, for every filter', async () => {
  const t = one<any>("SELECT id FROM terms WHERE code = '2025-S1'").id
  const v = (await call('demo.ministry', '/view/overview?term=2025-S1&grade=jhs')).body
  const e = one<any>('SELECT SUM(enrolled_girls + enrolled_boys) n, SUM(dropouts_girls + dropouts_boys) d FROM enrollment WHERE term_id = ? AND grade IN (7,8,9)', t)
  const a = one<any>('SELECT SUM(days_present) * 100.0 / SUM(days_expected) p FROM attendance WHERE term_id = ? AND grade IN (7,8,9)', t)
  const x = one<any>('SELECT SUM(girls_passed + boys_passed) * 100.0 / SUM(girls_sat + boys_sat) p FROM exams WHERE term_id = ? AND grade IN (7,8,9)', t)
  assert.equal(v.now.enrolled, e.n)
  assert.ok(Math.abs(v.now.dropoutRate - (e.d / e.n) * 100) < 0.051)
  assert.ok(Math.abs(v.now.attendance - a.p) < 0.051)
  assert.ok(Math.abs(v.now.passRate - x.p) < 0.051)
  assert.equal(v.areas.reduce((s: number, r: any) => s + (r.enrolled ?? 0), 0), v.now.enrolled)
  assert.equal(v.areas.length, 15)
  const all = one<any>('SELECT (SELECT SUM(enrolled_girls + enrolled_boys) FROM enrollment WHERE term_id = @t) * 1.0 / (SELECT SUM(teachers_female + teachers_male) FROM teachers WHERE term_id = @t) r', { t })
  assert.ok(Math.abs(v.now.ptr - all.r) < 0.051, 'pupils per teacher ignores the grade filter')
})
test('bad filters give a clear error', async () => {
  for (const [q, s] of [['county=abc', 400], ['grade=99', 400], ['grade=constructor', 400], ['term=nope', 404], ['county=1;DROP TABLE users', 400], ['school=999999', 404]] as const) assert.equal((await call('demo.ministry', '/view/overview?' + q)).status, s, q)
})
test('every view and report opens for every role', async () => {
  for (const who of ['ministry', 'county', 'district', 'school']) {
    for (const v of ['overview', 'enrollment', 'attendance', 'exams', 'dropout', 'teachers']) assert.equal((await call('demo.' + who, '/view/' + v)).status, 200, `${who} ${v}`)
    for (const r of ['summary', 'enrollment', 'attendance', 'exams', 'dropout', 'teachers', 'schools']) assert.equal((await call('demo.' + who, '/report/' + r)).status, 200, `${who} ${r}`)
  }
})

test('reports download as PDF, Excel and CSV', async () => {
  for (const key of ['summary', 'enrollment', 'attendance', 'exams', 'dropout', 'teachers', 'schools']) {
    const pdf = await call('demo.county', `/report/${key}.pdf`)
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-', key)
    assert.match(pdf.headers.get('content-disposition')!, /attachment; filename="?SAMPLE-.*\.pdf/)
    const sheet = await readSheet((await call('demo.county', `/report/${key}.xlsx`)).body, 2)
    assert.ok(sheet.length > 1, key)
  }
  const rows = parseCsv((await call('demo.county', '/report/schools.csv')).body.toString())
  assert.equal(rows.length - 1, (await call('demo.county', '/schools')).body.total)
  assert.equal((await call('demo.school', '/report/school.pdf')).status, 200)
  assert.equal((await call('demo.county', '/report/school.pdf')).status, 400)
})
test('CSV text cannot run as a spreadsheet formula, and round-trips', () => {
  assert.match(toCsv([['=HYPERLINK("x")', -5]]), /"'=HYPERLINK\(""x""\)",-5/)
  assert.deepEqual(parseCsv('a;b\r\n"x;1";"say ""hi"""\n'), [['a', 'b'], ['x;1', 'say "hi"']])
})

test('an upload is checked, previewed, then saved', async () => {
  const id = one<any>("SELECT school_id FROM users WHERE username = 'demo.school'").school_id, s = one<any>('SELECT * FROM schools WHERE id = ?', id)
  const other = one<any>('SELECT emis_code FROM schools WHERE id <> ? LIMIT 1', id).emis_code
  const head = 'emis_code,term,grade,enrolled_girls,enrolled_boys,repeaters,dropouts_girls,dropouts_boys,transfers_in,transfers_out\n'
  const r = await upload('demo.school', 'enrollment', head + [
    `${s.emis_code},2025-S2,1,"1,111",20,1,1,0,0,0`, `${s.emis_code},2025-S2,1,5,5,0,0,0,0,0`, `${s.emis_code},2025-S2,2,10,10,0,11,0,0,0`,
    `${s.emis_code},2025-S2,2,-4,abc,0,0,0,0,0`, `${s.emis_code},1999-S1,2,1,1,0,0,0,0,0`, `${other},2025-S2,1,5,5,0,0,0,0,0`, `${s.emis_code},2025-S2,3,,,,,,,`].join('\n'))
  assert.equal(r.status, 200)
  assert.deepEqual([r.body.ok, r.body.bad, r.body.blank, r.body.updates], [1, 5, 1, 1])
  const at = (row: number) => r.body.errors.filter((e: any) => e.row === row).map((e: any) => e.message).join(' ')
  assert.match(at(3), /repeats row 2/); assert.match(at(4), /More girls dropped out/); assert.match(at(5), /whole number.*not a number/); assert.match(at(6), /not a known term/); assert.match(at(7), /in your area/)
  const get = () => one<any>('SELECT enrolled_girls g FROM enrollment e JOIN terms t ON t.id = e.term_id WHERE school_id = ? AND grade = 1 AND t.code = ?', id, '2025-S2').g
  assert.notEqual(get(), 1111, 'nothing is saved before it is confirmed')
  assert.equal((await call('demo.county', `/uploads/${r.body.id}/import`, { method: 'POST' })).status, 404, 'another user cannot confirm it')
  assert.equal((await call('demo.school', `/uploads/${r.body.id}/import`, { method: 'POST' })).body.imported, 1)
  assert.equal(get(), 1111)
  assert.equal((await call('demo.school', `/uploads/${r.body.id}/import`, { method: 'POST' })).status, 404, 'it cannot be saved twice')
  const fresh = (await call('demo.school', '/view/enrollment')).body
  assert.equal(fresh.grades.find((g: any) => g.grade === 1).girls, 1111, 'the dashboard shows the new figure at once')
})
test('a filled-in Excel template can be uploaded as it is', async () => {
  const t = await call('demo.district', '/template/teachers.xlsx')
  const rows = (await readSheet(t.body)) as any[][]
  assert.equal(rows[0][0], 'school_name')
  const text = toCsv(rows.map((r, i) => (i ? [...r.slice(0, 3), 4, 6, 7, 100, 90] : r)))
  const r = await upload('demo.district', 'teachers', text)
  assert.deepEqual([r.body.ok, r.body.bad], [rows.length - 1, 0])
  for (const k of ['enrollment', 'attendance', 'exams', 'dropout_reasons']) assert.ok((await readSheet((await call('demo.district', `/template/${k}.xlsx`)).body)).length > 1, k)
})
test('only the Ministry can change the school register, and it can add districts', async () => {
  const text = 'emis_code,name,county,district,ownership,setting,lowest_grade,highest_grade\nNEW-1,New Test School,Bong,Brand New District,Public,Rural,ECE,6\nNEW-2,Bad,Atlantis,X,Public,Rural,6,1\n'
  assert.equal((await upload('demo.county', 'schools', text)).status, 403)
  const r = await upload('demo.ministry', 'schools', text)
  assert.deepEqual([r.body.ok, r.body.bad], [1, 1]); assert.match(r.body.notes[0], /Brand New District \(Bong\)/)
  await call('demo.ministry', `/uploads/${r.body.id}/import`, { method: 'POST' })
  assert.equal(one<any>("SELECT district FROM school_v WHERE emis_code = 'NEW-1'").district, 'Brand New District')
})
test('national exams are kept apart, yearly, and credits are never confused with passes', async () => {
  const s = one<any>('SELECT id, emis_code c FROM schools WHERE highest_grade = 12 LIMIT 1')
  const row = (t: string, e: string, rest: string) => `${s.c},${t},${e},${rest}`
  const head = 'emis_code,term,exam,girls_sat,boys_sat,girls_passed,boys_passed,girls_credit,boys_credit\n'
  const before = (await call('demo.ministry', `/view/exams?school=${s.id}`)).body
  const bad = await upload('demo.ministry', 'national_exams', head + [row('2025-S1', 'WASSCE', '10,10,5,5,,'), row('2025-S2', 'LJHSCE', '10,10,5,5,1,1'), row('2025-S2', 'WASSCE', '10,10,5,5,6,1'), row('2025-S2', 'WASSCE', '10,10,5,5,1,'), row('2025-S2', 'SAT', '1,1,1,1,,')].join('\n'))
  assert.deepEqual([bad.body.ok, bad.body.bad], [0, 5])
  const good = await upload('demo.ministry', 'national_exams', head + [row('2025-S2', 'WASSCE', '10,30,5,15,1,1'), row('2025-S2', 'LJHSCE', '10,10,9,9,,')].join('\n'))
  assert.equal(good.body.ok, 2)
  await call('demo.ministry', `/uploads/${good.body.id}/import`, { method: 'POST' })
  const v = (await call('demo.ministry', `/view/exams?school=${s.id}`)).body
  const w = v.waec.rows.find((r: any) => r.exam === 'WASSCE')
  assert.deepEqual([w.sat, w.passRate, w.creditRate], [40, 50, 5])
  assert.equal(v.waec.rows.find((r: any) => r.exam === 'LJHSCE').creditRate, null, 'not reported is not zero')
  assert.equal(v.now.passRate, before.now.passRate, 'the semester pass rate does not change')
  assert.equal((await call('demo.ministry', '/view/exams?term=2025-S1')).body.waec.year, '2024/25')
  assert.deepEqual((await call('demo.ministry', '/view/exams?grade=9')).body.waec.rows.map((r: any) => r.exam), ['LJHSCE'])
  const all = (await call('demo.ministry', '/view/exams')).body.waec
  const sum = one<any>("SELECT SUM(girls_sat + boys_sat) n FROM national_exams n JOIN terms t ON t.id = n.term_id WHERE t.code = '2025-S2' AND exam = 'WASSCE'").n
  assert.equal(all.rows.find((r: any) => r.exam === 'WASSCE').sat, sum); assert.equal(all.areas.length, 15)
  assert.equal((await call('demo.ministry', '/template/national_exams.xlsx?term=2025-S1')).status, 400)
  assert.ok((await readSheet((await call('demo.county', '/template/national_exams.xlsx')).body)).length > 1)
})
test('damaged and wrong files are refused politely', async () => {
  for (const [body, status] of [['', 400], ['hello', 400], [Buffer.from('PK\x03\x04garbage'), 400], [Buffer.from('d0cf11e0a1b11ae1', 'hex'), 400], ['emis_code,term\n1,2', 400]] as const) {
    const r = await upload('demo.ministry', 'enrollment', body as string); assert.equal(r.status, status); assert.ok(r.body.error)
  }
  const bomb = Buffer.alloc(200); bomb.write('PK\x03\x04', 0, 'latin1'); bomb.write('PK\x01\x02', 50, 'latin1'); bomb.writeUInt32LE(0xf0000000, 74)
  assert.equal((await upload('demo.ministry', 'enrollment', bomb)).status, 413)
})
test('the on-screen form saves all rows or none', async () => {
  const s = one<any>('SELECT s.emis_code c, s.id FROM schools s JOIN users u ON u.school_id = s.id')
  const row = (o: object) => ({ emis_code: s.c, term: '2025-S2', teachers_female: 3, teachers_male: 4, qualified: 5, ...o })
  const bad = await call('demo.school', '/entry/teachers', { json: { rows: [row({ qualified: 50 })] } })
  assert.equal(bad.status, 422); assert.equal(bad.body.errors[0].column, 'qualified')
  assert.equal((await call('demo.school', '/entry/teachers', { json: { rows: [row({})] } })).body.imported, 1)
  assert.equal((await call('demo.school', '/entry/teachers?term=2025-S2')).body[0].teachers_male, 4)
})

test('administrators manage users; new users must choose a password', async () => {
  const bad = await call('demo.admin', '/admin/users', { json: { name: 'A', username: 'new.user', role: 'county', area: 9999 } })
  assert.equal(bad.status, 400)
  const made = await call('demo.admin', '/admin/users', { json: { name: 'New User', username: 'New.User', role: 'county', area: 1 } })
  assert.equal(made.status, 201)
  assert.equal((await signIn('new.user', made.body.password)).status, 200)
  assert.equal((await call('new.user', '/view/overview')).status, 403)
  assert.equal((await call('new.user', '/password', { json: { current: made.body.password, next: 'short' } })).status, 400)
  const old = cookies['new.user']
  const r = await call('new.user', '/password', { json: { current: made.body.password, next: 'four quiet green boats' } })
  assert.equal(r.status, 200); cookies['new.user'] = r.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await call(null, '/me', { headers: { cookie: old } })).status, 401, 'old sessions end')
  assert.equal((await call('new.user', '/view/overview')).status, 200)
  const id = one<any>("SELECT id FROM users WHERE username = 'new.user'").id
  await call('demo.admin', `/admin/users/${id}/active`, { json: { active: false } })
  assert.equal((await call('new.user', '/me')).status, 401, 'turning off an account signs the person out')
  assert.equal((await signIn('new.user', 'four quiet green boats')).status, 401)
  const self = one<any>("SELECT id FROM users WHERE username = 'demo.admin'").id
  assert.equal((await call('demo.admin', `/admin/users/${self}/active`, { json: { active: false } })).status, 400)
})
test('unchanged data is not sent again', async () => {
  const a = await call('demo.ministry', '/view/overview')
  const b = await fetch(base + '/view/overview', { headers: { ...H, cookie: cookies['demo.ministry'], 'If-None-Match': a.headers.get('etag')!, 'Cache-Control': 'max-age=0' } })
  assert.equal(b.status, 304)
})
test('a brand new database explains what to do', async () => {
  const empty = openDb(':memory:'), app = createApp(empty).listen(0)
  await new Promise((r) => app.once('listening', r))
  const r = await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/api/public`)
  assert.deepEqual(await r.json(), { demo: null }); app.close()
})
