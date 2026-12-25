import { FLAG_LABEL, GRADE_GROUPS, NATIONAL_EXAMS, TARGETS, gradeName, type FlagKey } from '../shared/config.ts'
import { HttpError, type User } from './auth.ts'
import { termLabel, yearLabel, type DB, type Term } from './db.ts'

// ---------- Filters and access scope ----------

export type Filter = { county?: number; district?: number; school?: number; grades: number[] | null; term: Term; place: string; gradeLabel: string }
type Query = Record<string, unknown>
export type SchoolRow = {
  id: number; emis_code: string; name: string; district_id: number; county_id: number; district: string; county: string; county_code: string
  ownership: string; setting: string; lowest_grade: number; highest_grade: number; latitude: number | null; longitude: number | null
  classrooms: number | null; water: number | null; toilets: number | null; electricity: number | null
}

export const terms = (db: DB) => db.prepare('SELECT * FROM terms ORDER BY seq').all() as Term[]
export function defaultTerm(db: DB): Term {
  const t = db.prepare('SELECT * FROM terms WHERE id IN (SELECT DISTINCT term_id FROM enrollment) ORDER BY seq DESC LIMIT 1').get() ?? db.prepare('SELECT * FROM terms ORDER BY seq DESC LIMIT 1').get()
  if (!t) throw new HttpError(409, 'No terms have been set up yet. An administrator can add one under Settings.')
  return t as Term
}
const num = (v: unknown, what: string) => {
  if (v === undefined || v === '') return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `The ${what} filter is not valid.`)
  return n
}

/** True if the user may see (and send data for) this school. */
export const inScope = (u: User, s: Pick<SchoolRow, 'id' | 'district_id' | 'county_id'>) =>
  u.role === 'admin' || u.role === 'ministry' ||
  (u.role === 'county' && s.county_id === u.county_id) ||
  (u.role === 'district' && s.district_id === u.district_id) ||
  (u.role === 'school' && s.id === u.school_id)

/** Reads filters from a request and narrows them to what the user may see. Every data route goes through here. */
export function readFilter(db: DB, user: User, q: Query): Filter {
  let county = num(q.county, 'county'), district = num(q.district, 'district'), school = num(q.school, 'school')
  const denied = () => new HttpError(403, 'Your account does not have access to that area.')
  if (user.role === 'county') { if (county && county !== user.county_id) throw denied(); county = user.county_id! }
  if (user.role === 'district') { if (district && district !== user.district_id) throw denied(); district = user.district_id! }
  if (user.role === 'school') { if (school && school !== user.school_id) throw denied(); school = user.school_id! }

  let place = 'Liberia'
  if (school) {
    const s = db.prepare('SELECT * FROM school_v WHERE id = ?').get(school) as SchoolRow | undefined
    if (!s) throw new HttpError(404, 'That school was not found.')
    if (!inScope(user, s) || (district && s.district_id !== district) || (county && s.county_id !== county)) throw denied()
    county = s.county_id; district = s.district_id; place = s.name
  } else if (district) {
    const d = db.prepare('SELECT d.*, c.name county FROM districts d JOIN counties c ON c.id = d.county_id WHERE d.id = ?').get(district) as { name: string; county: string; county_id: number } | undefined
    if (!d) throw new HttpError(404, 'That district was not found.')
    if (county && d.county_id !== county) throw denied()
    county = d.county_id; place = `${d.name} district, ${d.county}`
  } else if (county) {
    const c = db.prepare('SELECT name FROM counties WHERE id = ?').get(county) as { name: string } | undefined
    if (!c) throw new HttpError(404, 'That county was not found.')
    place = `${c.name} County`
  }

  let grades: number[] | null = null, gradeLabel = 'All grades'
  if (typeof q.grade === 'string' && q.grade) {
    const group = Object.hasOwn(GRADE_GROUPS, q.grade) ? GRADE_GROUPS[q.grade] : undefined
    if (group) { grades = group.grades; gradeLabel = group.label }
    else {
      const g = num(q.grade, 'grade')!
      if (g > 12) throw new HttpError(400, 'The grade filter is not valid.')
      grades = [g]; gradeLabel = gradeName(g)
    }
  }
  const term = q.term ? (db.prepare('SELECT * FROM terms WHERE code = ?').get(String(q.term)) as Term | undefined) : defaultTerm(db)
  if (!term) throw new HttpError(404, 'That term was not found.')
  return { county, district, school, grades, term, place, gradeLabel }
}

const areaSql = (f: Pick<Filter, 'county' | 'district' | 'school'>) =>
  f.school ? `s.id = ${f.school}` : f.district ? `s.district_id = ${f.district}` : f.county ? `s.county_id = ${f.county}` : '1=1'
const gradeSql = (f: Pick<Filter, 'grades'>, col = 't.grade') => (f.grades ? `${col} IN (${f.grades.join(',')})` : '1=1')

// ---------- One aggregation used by every chart, table and report ----------

const GROUPS = {
  all: '0', county: 's.county_id', district: 's.district_id', school: 's.id', term: 't.term_id', grade: 't.grade',
  ownership: 's.ownership', setting: 's.setting', subject: 't.subject', gradeSubject: "t.grade || ':' || t.subject", month: 't.month',
} as const
export type Group = keyof typeof GROUPS

type Raw = Record<string, number | null>
export type Metrics = {
  schools: number; enrolled: number | null; girls: number | null; boys: number | null; repeaters: number | null
  dropouts: number | null; dropoutsGirls: number | null; dropoutsBoys: number | null; transfersIn: number | null; transfersOut: number | null
  dropoutRate: number | null; dropoutRateGirls: number | null; dropoutRateBoys: number | null; repeatRate: number | null
  attendance: number | null
  passRate: number | null; passGirls: number | null; passBoys: number | null; genderGap: number | null; average: number | null
  teachers: number | null; women: number | null; men: number | null; qualified: number | null; qualifiedShare: number | null; teacherAttendance: number | null
  ptr: number | null; parity: number | null
}
const pct = (a: number | null | undefined, b: number | null | undefined) => (b ? Math.round(((a ?? 0) / b) * 1000) / 10 : null)

function derive(r: Raw): Metrics {
  const enrolled = r.girls == null ? null : r.girls + r.boys!
  const teachers = r.women == null ? null : r.women + r.men!
  const passGirls = pct(r.gp, r.gs), passBoys = pct(r.bp, r.bs)
  return {
    schools: r.schools ?? 0, enrolled, girls: r.girls ?? null, boys: r.boys ?? null, repeaters: r.repeaters ?? null,
    dropouts: r.dg == null ? null : r.dg + r.db!, dropoutsGirls: r.dg ?? null, dropoutsBoys: r.db ?? null,
    transfersIn: r.tin ?? null, transfersOut: r.tout ?? null,
    dropoutRate: r.dg == null ? null : pct(r.dg + r.db!, enrolled), dropoutRateGirls: pct(r.dg, r.girls), dropoutRateBoys: pct(r.db, r.boys),
    repeatRate: pct(r.repeaters, enrolled),
    attendance: pct(r.present, r.expected),
    passRate: r.gs == null ? null : pct(r.gp! + r.bp!, r.gs + r.bs!), passGirls, passBoys,
    genderGap: passGirls == null || passBoys == null ? null : Math.round((passGirls - passBoys) * 10) / 10,
    average: r.marks_n ? Math.round((r.marks! / r.marks_n) * 10) / 10 : null,
    teachers, women: r.women ?? null, men: r.men ?? null, qualified: r.qualified ?? null, qualifiedShare: pct(r.qualified, teachers),
    teacherAttendance: pct(r.tpresent, r.texpected),
    // Teachers are not recorded by grade, so this always uses the whole school's enrollment.
    ptr: teachers && r.staffed_enrolled != null ? Math.round((r.staffed_enrolled / teachers) * 10) / 10 : null,
    parity: r.boys ? Math.round((r.girls! / r.boys) * 100) / 100 : null,
  }
}

type AggOpts = { termIds?: number[] }

// Figures only change when data is imported, so results are kept until then.
const caches = new WeakMap<DB, { version: string; imports: number; map: Map<string, Map<string, Metrics>> }>()
const cacheOf = (db: DB) => { let c = caches.get(db); if (!c) caches.set(db, (c = { version: '', imports: 0, map: new Map() })); return c }
export const dataChanged = (db: DB) => { cacheOf(db).imports++ }

export function agg(db: DB, f: Filter, group: Group, opts: AggOpts = {}): Map<string, Metrics> {
  const cache = cacheOf(db)
  // data_version also notices changes made by another process, such as a restore.
  const version = `${cache.imports}:${db.pragma('data_version', { simple: true })}`
  if (cache.version !== version) { cache.version = version; cache.map.clear() }
  const key = [group, areaSql(f), f.grades ?? '', opts.termIds ?? f.term.id].join('|')
  let hit = cache.map.get(key)
  if (!hit) {
    hit = compute(db, f, group, opts)
    if (cache.map.size >= 400) cache.map.delete(cache.map.keys().next().value!)
    cache.map.set(key, hit)
  }
  return hit
}
function compute(db: DB, f: Filter, group: Group, opts: AggOpts): Map<string, Metrics> {
  const out = new Map<string, Raw>()
  const g = GROUPS[group]
  const inTerm = opts.termIds ? `t.term_id IN (${opts.termIds.join(',') || '-1'})` : `t.term_id = ${f.term.id}`
  const run = (table: string, cols: string, withGrade: boolean) => {
    const rows = db.prepare(`SELECT ${g} AS k, ${cols} FROM ${table} t JOIN school_v s ON s.id = t.school_id
      WHERE ${inTerm} AND ${areaSql(f)} AND ${withGrade ? gradeSql(f) : '1=1'} GROUP BY 1`).all() as (Raw & { k: string | number })[]
    for (const { k, ...r } of rows) out.set(String(k), { ...out.get(String(k)), ...r })
  }
  const byGrade = group === 'grade' || group === 'gradeSubject', bySubject = group === 'subject' || group === 'gradeSubject', byMonth = group === 'month'
  if (!bySubject && !byMonth) run('enrollment', `COUNT(DISTINCT t.school_id) schools, SUM(enrolled_girls) girls, SUM(enrolled_boys) boys, SUM(repeaters) repeaters,
      SUM(dropouts_girls) dg, SUM(dropouts_boys) db, SUM(transfers_in) tin, SUM(transfers_out) tout`, true)
  if (!bySubject) run('attendance', 'SUM(days_expected) expected, SUM(days_present) present', true)
  if (!byMonth) run('exams', `SUM(girls_sat) gs, SUM(boys_sat) bs, SUM(girls_passed) gp, SUM(boys_passed) bp,
      SUM(COALESCE(girls_average * girls_sat, 0) + COALESCE(boys_average * boys_sat, 0)) marks,
      SUM(CASE WHEN girls_average IS NULL THEN 0 ELSE girls_sat END + CASE WHEN boys_average IS NULL THEN 0 ELSE boys_sat END) marks_n`, true)
  if (!byGrade && !bySubject && !byMonth) {
    // Only count pupils in schools that also reported teachers, so the ratio compares like with like.
    run(`(SELECT te.*, (SELECT SUM(enrolled_girls + enrolled_boys) FROM enrollment e WHERE e.term_id = te.term_id AND e.school_id = te.school_id) AS pupils FROM teachers te)`,
      `SUM(teachers_female) women, SUM(teachers_male) men, SUM(qualified) qualified, SUM(t.days_expected) texpected, SUM(t.days_present) tpresent, SUM(pupils) staffed_enrolled`, false)
  }
  return new Map([...out].map(([k, r]) => [k, derive(r)]))
}
export const EMPTY: Metrics = derive({})
export const total = (db: DB, f: Filter, opts?: AggOpts) => agg(db, f, 'all', opts).get('0') ?? EMPTY

export function flagsFor(m: Metrics): FlagKey[] {
  const f: FlagKey[] = []
  if (m.attendance != null && m.attendance < TARGETS.attendance) f.push('attendance')
  if (m.passRate != null && m.passRate < TARGETS.passRate) f.push('passRate')
  if (m.dropoutRate != null && m.dropoutRate > TARGETS.dropoutRate) f.push('dropoutRate')
  if (m.ptr != null && m.ptr > TARGETS.ptr) f.push('ptr')
  return f
}

// ---------- Building blocks for views ----------

export type AreaRow = Metrics & { id: number; name: string; level: 'county' | 'district' | 'school'; code?: string; sub?: string; flags: FlagKey[] }

export function schoolRows(db: DB, f: Filter): (AreaRow & { emis: string; district: string; county: string; ownership: string; setting: string; lat: number | null; lng: number | null })[] {
  const m = agg(db, f, 'school')
  const list = db.prepare(`SELECT * FROM school_v s WHERE ${areaSql(f)} ORDER BY name`).all() as SchoolRow[]
  return list.filter((s) => !f.grades || f.grades.some((g) => g >= s.lowest_grade && g <= s.highest_grade)).map((s) => {
    const x = m.get(String(s.id)) ?? EMPTY
    return { ...x, id: s.id, name: s.name, level: 'school', sub: `${s.district}, ${s.county}`, flags: flagsFor(x), emis: s.emis_code, district: s.district, county: s.county, ownership: s.ownership, setting: s.setting, lat: s.latitude, lng: s.longitude }
  })
}
/** The next level down: counties, then districts, then schools. */
export function areaRows(db: DB, f: Filter): AreaRow[] {
  if (f.district || f.school) return schoolRows(db, f).map(({ emis: _e, district: _d, county: _c, ownership: _o, setting: _s, lat: _a, lng: _b, ...r }) => r)
  const level = f.county ? 'district' : 'county'
  const m = agg(db, f, level)
  const list = (f.county ? db.prepare('SELECT id, name FROM districts WHERE county_id = ? ORDER BY name').all(f.county) : db.prepare('SELECT id, name, code FROM counties ORDER BY name').all()) as { id: number; name: string; code?: string }[]
  return list.map((a) => { const x = m.get(String(a.id)) ?? EMPTY; return { ...x, ...a, level, flags: flagsFor(x) } })
}
const isEmpty = (m: Metrics) => m.enrolled == null && m.attendance == null && m.passRate == null && m.teachers == null

export function trend(db: DB, f: Filter) {
  const list = terms(db).filter((t) => t.seq <= f.term.seq).slice(-8)
  const m = agg(db, f, 'term', { termIds: list.map((t) => t.id) })
  return list.map((t) => ({ term: t.code, label: `${yearLabel(t.year_start)} S${t.semester}`, ...(m.get(String(t.id)) ?? EMPTY) })).filter((r) => !isEmpty(r))
}
const byGrade = (db: DB, f: Filter) => {
  const m = agg(db, f, 'grade')
  return [...m].map(([g, x]) => ({ grade: Number(g), label: gradeName(Number(g)), ...x })).sort((a, b) => a.grade - b.grade)
}
const byKind = (db: DB, f: Filter, g: 'ownership' | 'setting') => [...agg(db, f, g)].map(([name, x]) => ({ name, ...x }))
function months(db: DB, f: Filter) {
  const ids = (y: number) => terms(db).filter((t) => t.year_start === y && t.seq <= f.term.seq).map((t) => t.id)
  const get = (y: number) => { const m = agg(db, f, 'month', { termIds: ids(y) }); return Object.fromEntries([...m].map(([k, v]) => [k, v.attendance])) }
  const y = f.term.year_start
  return { current: get(y), previous: get(y - 1), currentLabel: yearLabel(y), previousLabel: yearLabel(y - 1) }
}
function subjectGrid(db: DB, f: Filter) {
  return [...agg(db, f, 'gradeSubject')].map(([k, m]) => { const [g, subject] = k.split(':'); return { grade: Number(g), subject, passRate: m.passRate, passGirls: m.passGirls, passBoys: m.passBoys, average: m.average } })
}
const subjects = (db: DB, f: Filter) => [...agg(db, f, 'subject')].map(([subject, m]) => ({ subject, passRate: m.passRate, passGirls: m.passGirls, passBoys: m.passBoys, genderGap: m.genderGap, average: m.average }))
const reasons = (db: DB, f: Filter) =>
  db.prepare(`SELECT reason AS name, SUM(pupils) AS pupils FROM dropout_reasons t JOIN school_v s ON s.id = t.school_id WHERE t.term_id = ${f.term.id} AND ${areaSql(f)} GROUP BY 1 HAVING pupils > 0 ORDER BY 2 DESC`).all() as { name: string; pupils: number }[]

export type NationalRow = { exam: string; name: string; sat: number; passed: number; passRate: number | null; passGirls: number | null; passBoys: number | null; genderGap: number | null; credit: number | null; creditRate: number | null }
/** WAEC results for the latest sitting up to the chosen term. They are yearly, so Semester 1 shows the year before. */
export function nationalExams(db: DB, f: Filter) {
  const sittings = terms(db).filter((t) => t.semester === 2 && t.seq <= f.term.seq).slice(-4)
  const latest = sittings.at(-1)
  const exams = NATIONAL_EXAMS.filter((e) => !f.grades || f.grades.includes(e.grade))
  if (!latest || !exams.length) return { year: latest ? yearLabel(latest.year_start) : null, rows: [] as NationalRow[], years: [], areas: [] }
  const query = (group: string, ids: number[]) => db.prepare(`SELECT ${group} AS k, t.term_id AS term, t.exam, SUM(girls_sat) gs, SUM(boys_sat) bs, SUM(girls_passed) gp, SUM(boys_passed) bp,
      SUM(girls_credit + boys_credit) credit, SUM(CASE WHEN girls_credit IS NOT NULL AND boys_credit IS NOT NULL THEN girls_sat + boys_sat END) credit_sat
    FROM national_exams t JOIN school_v s ON s.id = t.school_id WHERE t.term_id IN (${ids.join(',')}) AND ${areaSql(f)} GROUP BY 1, 2, 3`).all() as
    { k: number; term: number; exam: string; gs: number; bs: number; gp: number; bp: number; credit: number | null; credit_sat: number | null }[]
  const totals = query('0', sittings.map((t) => t.id))
  const rows = exams.flatMap((e): NationalRow[] => {
    const r = totals.find((x) => x.term === latest.id && x.exam === e.code)
    if (!r) return []
    const passGirls = pct(r.gp, r.gs), passBoys = pct(r.bp, r.bs)
    return [{ exam: e.code, name: e.name, sat: r.gs + r.bs, passed: r.gp + r.bp, passRate: pct(r.gp + r.bp, r.gs + r.bs), passGirls, passBoys,
      genderGap: passGirls == null || passBoys == null ? null : Math.round((passGirls - passBoys) * 10) / 10, credit: r.credit, creditRate: r.credit_sat ? pct(r.credit, r.credit_sat) : null }]
  })
  const rate = (r?: { gs: number; bs: number; gp: number; bp: number }) => (r ? pct(r.gp + r.bp, r.gs + r.bs) : null)
  const years = sittings.map((t) => ({ label: yearLabel(t.year_start), ...Object.fromEntries(exams.map((e) => [e.code, rate(totals.find((x) => x.term === t.id && x.exam === e.code))])) }))
  const level = f.school ? null : f.district ? 'school' : f.county ? 'district' : 'county'
  let areas: { id: number; name: string; level: string; [exam: string]: string | number | null }[] = []
  if (level) {
    const found = query(GROUPS[level], [latest.id])
    const names = db.prepare(`SELECT DISTINCT ${level === 'school' ? 'id, name' : `${level}_id AS id, ${level} AS name`} FROM school_v s WHERE ${areaSql(f)} ORDER BY 2`).all() as { id: number; name: string }[]
    areas = names.map((a) => ({ ...a, level, ...Object.fromEntries(exams.map((e) => [e.code, rate(found.find((x) => x.k === a.id && x.exam === e.code))])) })).filter((a) => level !== 'school' || exams.some((e) => (a as Record<string, unknown>)[e.code] != null))
  }
  return { year: yearLabel(latest.year_start), rows, years, areas }
}
const sameTermLastYear = (db: DB, f: Filter) => terms(db).find((t) => t.seq === f.term.seq - 2)

type Insight = { tone: 'bad' | 'watch' | 'good'; title: string; detail: string; view: string; go?: Record<string, number> }
const n0 = (n: number) => n.toLocaleString('en-US')
const count = (n: number, one: string, many = one + 's') => `${n0(n)} ${n === 1 ? one : many}`

function insights(f: Filter, now: Metrics, prev: Metrics | null, areas: AreaRow[], schools: { flags: FlagKey[]; enrolled: number | null }[], subj: ReturnType<typeof subjects>, why: ReturnType<typeof reasons>): Insight[] {
  const out: Insight[] = []
  const worst = (k: 'attendance' | 'passRate' | 'dropoutRate' | 'ptr', high: boolean) =>
    areas.filter((a) => a[k] != null).sort((a, b) => (high ? b[k]! - a[k]! : a[k]! - b[k]!))[0]
  const go = (a: AreaRow) => ({ [a.level]: a.id })
  if (!f.school) {
    const need = schools.filter((s) => s.flags.length >= 2).length
    const missing = schools.filter((s) => s.enrolled == null).length
    if (need) out.push({ tone: 'bad', title: `${count(need, 'school')} need${need === 1 ? 's' : ''} support`, detail: `They miss two or more targets, out of ${count(schools.length, 'school')}.`, view: 'schools' })
    if (missing) out.push({ tone: 'watch', title: `${count(missing, 'school')} ${missing === 1 ? 'has' : 'have'} not sent data`, detail: 'Figures for this term do not include them.', view: 'schools' })
  }
  if (now.dropouts && now.dropoutRate != null) {
    const d = prev?.dropoutRate != null ? Math.round((now.dropoutRate - prev.dropoutRate) * 10) / 10 : null
    const top = why[0]
    out.push({
      tone: now.dropoutRate > TARGETS.dropoutRate ? 'bad' : d != null && d > 0 ? 'watch' : 'good',
      title: `${count(now.dropouts, 'pupil')} dropped out${d ? `, ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} points on last year` : ''}`,
      detail: top ? `Most common reason: ${top.name.toLowerCase()} (${pct(top.pupils, why.reduce((a, r) => a + r.pupils, 0))}% of recorded reasons).` : `That is ${now.dropoutRate}% of enrollment.`, view: 'dropout',
    })
  }
  const low = [...subj].filter((s) => s.passRate != null).sort((a, b) => a.passRate! - b.passRate!)[0]
  if (low) out.push({ tone: low.passRate! < TARGETS.passRate ? 'bad' : 'watch', title: `${low.subject} is the weakest subject`, detail: `${low.passRate}% of papers passed. The all-subject rate is ${now.passRate}%.`, view: 'exams' })
  if (areas.length > 1) {
    const a = worst('attendance', false)
    if (a && now.attendance != null && now.attendance - a.attendance! >= 2) out.push({ tone: a.attendance! < TARGETS.attendance ? 'bad' : 'watch', title: `Attendance is lowest in ${a.name}`, detail: `${a.attendance}% compared with ${now.attendance}% overall.`, view: 'attendance', go: go(a) })
    const p = worst('ptr', true)
    if (p && p.ptr! > TARGETS.ptr) out.push({ tone: 'bad', title: `${p.name} has ${Math.round(p.ptr!)} pupils per teacher`, detail: `The target is ${TARGETS.ptr} or fewer.`, view: 'teachers', go: go(p) })
  }
  if (now.genderGap != null && Math.abs(now.genderGap) >= 3) out.push({ tone: 'watch', title: `${now.genderGap < 0 ? 'Girls' : 'Boys'} pass fewer exams`, detail: `Girls ${now.passGirls}%, boys ${now.passBoys}%.`, view: 'exams' })
  const rank = { bad: 0, watch: 1, good: 2 }
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]).slice(0, 6)
}

export const priority = <T extends { flags: FlagKey[]; attendance: number | null; passRate: number | null }>(rows: T[]) =>
  rows.filter((s) => s.flags.length).sort((a, b) => b.flags.length - a.flags.length || (a.passRate ?? 100) + (a.attendance ?? 100) - (b.passRate ?? 100) - (b.attendance ?? 100))

export const VIEWS = ['overview', 'enrollment', 'attendance', 'exams', 'dropout', 'teachers', 'school'] as const
export type ViewName = (typeof VIEWS)[number]

export function viewData(db: DB, user: User, view: ViewName, f: Filter) {
  if (view === 'school' && !f.school) throw new HttpError(400, 'Choose a school first.')
  const now = total(db, f)
  const last = sameTermLastYear(db, f)
  const prevRaw = last ? total(db, f, { termIds: [last.id] }) : null
  const prev = prevRaw && !isEmpty(prevRaw) ? prevRaw : null
  const national = f.county ? total(db, { ...f, county: undefined, district: undefined, school: undefined }) : null
  const registered = (db.prepare(`SELECT COUNT(*) n FROM school_v s WHERE ${areaSql(f)}${f.grades ? ` AND (${f.grades.map((g) => `${g} BETWEEN lowest_grade AND highest_grade`).join(' OR ')})` : ''}`).get() as { n: number }).n
  const base = { place: f.place, gradeLabel: f.gradeLabel, term: { code: f.term.code, label: termLabel(f.term) }, previousLabel: last ? termLabel(last) : null, now, prev, national, registered, trend: trend(db, f) }

  if (view === 'overview') {
    const areas = areaRows(db, f), schools = schoolRows(db, f)
    return {
      ...base, areas, insights: insights(f, now, prev, areas, schools, subjects(db, f), reasons(db, f)),
      status: { support: schools.filter((s) => s.flags.length >= 2).length, watch: schools.filter((s) => s.flags.length === 1).length, ok: schools.filter((s) => !s.flags.length && s.enrolled != null).length, missing: schools.filter((s) => s.enrolled == null).length },
      priority: priority(schools).slice(0, 6),
      points: f.county ? schools.filter((s) => s.lat != null && s.lng != null) : [],
    }
  }
  if (view === 'enrollment') return { ...base, areas: areaRows(db, f), grades: byGrade(db, f), ownership: byKind(db, f, 'ownership'), setting: byKind(db, f, 'setting') }
  if (view === 'attendance') return { ...base, areas: areaRows(db, f), grades: byGrade(db, f), months: months(db, f), lowest: f.school ? [] : schoolRows(db, f).filter((s) => s.attendance != null).sort((a, b) => a.attendance! - b.attendance!).slice(0, 10) }
  if (view === 'exams') return { ...base, areas: areaRows(db, f), subjects: subjects(db, f), grid: subjectGrid(db, f), waec: nationalExams(db, f), ownership: byKind(db, f, 'ownership'), setting: byKind(db, f, 'setting') }
  if (view === 'dropout') return { ...base, areas: areaRows(db, f), grades: byGrade(db, f), reasons: reasons(db, f), highest: f.school ? [] : schoolRows(db, f).filter((s) => s.dropoutRate).sort((a, b) => b.dropoutRate! - a.dropoutRate!).slice(0, 10) }
  if (view === 'teachers') return { ...base, areas: areaRows(db, f), setting: byKind(db, f, 'setting'), ownership: byKind(db, f, 'ownership') }
  const s = db.prepare('SELECT * FROM school_v WHERE id = ?').get(f.school) as SchoolRow
  return {
    ...base, profile: s, flags: flagsFor(now), county: total(db, { ...f, school: undefined, district: undefined }), canEdit: inScope(user, s),
    waec: nationalExams(db, f), grades: byGrade(db, f), subjects: subjects(db, f), months: months(db, f), reasons: reasons(db, f),
  }
}

export const SORTS = ['name', 'enrolled', 'attendance', 'passRate', 'dropoutRate', 'ptr', 'flags'] as const
export function schoolList(db: DB, f: Filter, q: Query) {
  const search = typeof q.q === 'string' ? q.q.trim().toLowerCase().slice(0, 100) : ''
  const status = String(q.status ?? '')
  const sort = SORTS.find((s) => s === q.sort) ?? 'flags'
  const desc = q.dir ? q.dir === 'desc' : sort === 'flags'
  let rows = schoolRows(db, f)
  if (search) rows = rows.filter((r) => `${r.name} ${r.emis} ${r.district} ${r.county}`.toLowerCase().includes(search))
  if (status === 'support') rows = rows.filter((r) => r.flags.length >= 2)
  if (status === 'watch') rows = rows.filter((r) => r.flags.length === 1)
  if (status === 'ok') rows = rows.filter((r) => !r.flags.length && r.enrolled != null)
  if (status === 'missing') rows = rows.filter((r) => r.enrolled == null)
  const val = (r: (typeof rows)[number]) => (sort === 'flags' ? r.flags.length : sort === 'name' ? r.name : r[sort])
  rows.sort((a, b) => {
    const x = val(a), y = val(b)
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1 // no data always goes last
    return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * (desc ? -1 : 1) || a.name.localeCompare(b.name)
  })
  const size = 25, pages = Math.max(1, Math.ceil(rows.length / size)), page = Math.min(pages, Math.max(1, Number(q.page) || 1))
  return { place: f.place, term: { code: f.term.code, label: termLabel(f.term) }, gradeLabel: f.gradeLabel, total: rows.length, page, pages, rows: rows.slice((page - 1) * size, page * size) }
}
export const flagText = (f: FlagKey[]) => f.map((k) => FLAG_LABEL[k]).join(', ')
export type { Term }
