import { readSheet } from 'read-excel-file/node'
import { KINDS, MONTHS, NATIONAL_EXAMS, OWNERSHIP, REASONS, SETTINGS, SUBJECTS, canUpload, gradeName, termMonths, type Kind } from '../shared/config.ts'
import { HttpError, type User } from './auth.ts'
import { audit, type DB, type Term } from './db.ts'
import { dataChanged, inScope, readFilter, schoolRows, terms, type SchoolRow } from './metrics.ts'

type Cell = string | number | boolean | Date | null
export type RowError = { row: number; column?: string; message: string }
type Value = string | number | null
export type Prepared = { rows: Value[][]; errors: RowError[]; notes: string[]; blank: number; updates: number }
export const MAX_ROWS = 50_000

// ---------- Reading files ----------

export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const first = text.slice(0, text.search(/[\r\n]|$/))
  const count = (c: string) => first.split(c).length
  const sep = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a))
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/** Adds up the unpacked sizes a zip declares, so a tiny file cannot expand to fill memory. */
function unpackedSize(buf: Buffer) {
  let sum = 0
  for (let i = buf.indexOf('PK\x01\x02', 0, 'latin1'); i !== -1 && i + 28 <= buf.length; i = buf.indexOf('PK\x01\x02', i + 4, 'latin1')) sum += buf.readUInt32LE(i + 24)
  return sum
}

export async function readTable(buf: Buffer): Promise<Cell[][]> {
  if (!buf.length) throw new HttpError(400, 'The file is empty.')
  if (buf.subarray(0, 2).toString('latin1') === 'PK') {
    if (unpackedSize(buf) > 100 * 1024 * 1024) throw new HttpError(413, 'That workbook is too large once opened. Split it into smaller files.')
    try { return (await readSheet(buf)) as Cell[][] } catch { throw new HttpError(400, 'That workbook could not be read. Save it again as .xlsx or CSV.') }
  }
  if (buf.subarray(0, 4).toString('hex') === 'd0cf11e0') throw new HttpError(400, 'This is an older Excel file (.xls). Save it as .xlsx or CSV, then try again.')
  if (buf.includes(0)) throw new HttpError(400, 'Use an Excel (.xlsx) or CSV file.')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { text = new TextDecoder('windows-1252').decode(buf) }
  return parseCsv(text)
}

// ---------- Checking rows ----------

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
const blankCell = (v: unknown) => v == null || String(v).trim() === ''
const matchList = (list: string[], v: Cell) => list.find((x) => norm(x) === norm(v))

function parseGrade(v: Cell): number | null {
  const s = norm(v).replace(/^grade_?/, '')
  if (['ece', 'kg', 'k', '0', 'early_childhood'].includes(s)) return 0
  const n = Number(s)
  return s !== '' && Number.isInteger(n) && n >= 1 && n <= 12 ? n : null
}
function parseMonth(v: Cell): number | null {
  const n = Number(v)
  if (!blankCell(v) && Number.isInteger(n) && n >= 1 && n <= 12) return n
  const i = MONTHS.findIndex((m) => norm(v).slice(0, 3) === m.toLowerCase())
  return i < 0 ? null : i + 1
}
const findTerm = (list: Term[], v: Cell) => list.find((t) => t.code.toLowerCase() === String(v ?? '').trim().toLowerCase())

const TABLE: Record<Kind, { table: string; cols: string[]; keys: number }> = {
  enrollment: { table: 'enrollment', cols: ['school_id', 'term_id', 'grade', 'enrolled_girls', 'enrolled_boys', 'repeaters', 'dropouts_girls', 'dropouts_boys', 'transfers_in', 'transfers_out'], keys: 3 },
  attendance: { table: 'attendance', cols: ['school_id', 'term_id', 'month', 'grade', 'days_expected', 'days_present'], keys: 4 },
  exams: { table: 'exams', cols: ['school_id', 'term_id', 'grade', 'subject', 'girls_sat', 'boys_sat', 'girls_passed', 'boys_passed', 'girls_average', 'boys_average'], keys: 4 },
  national_exams: { table: 'national_exams', cols: ['school_id', 'term_id', 'exam', 'girls_sat', 'boys_sat', 'girls_passed', 'boys_passed', 'girls_credit', 'boys_credit'], keys: 3 },
  teachers: { table: 'teachers', cols: ['school_id', 'term_id', 'teachers_female', 'teachers_male', 'qualified', 'days_expected', 'days_present'], keys: 2 },
  dropout_reasons: { table: 'dropout_reasons', cols: ['school_id', 'term_id', 'reason', 'pupils'], keys: 3 },
  schools: { table: 'schools', cols: ['emis_code', 'name', 'district_id', 'ownership', 'setting', 'lowest_grade', 'highest_grade', 'latitude', 'longitude', 'classrooms', 'water', 'toilets', 'electricity'], keys: 1 },
}

/** Checks every row and reports all problems at once, so a person fixes the file in one pass. */
export function prepare(db: DB, user: User, kind: Kind, table: Cell[][]): Prepared {
  if (!canUpload(user.role, kind)) throw new HttpError(403, 'Only the Ministry can change the school register.')
  const spec = KINDS[kind]
  const headAt = table.findIndex((r) => r.some((c) => norm(c) === 'emis_code'))
  if (headAt < 0) throw new HttpError(400, 'No "emis_code" column was found. Use the column names in the template.')
  if (table.length - headAt - 1 > MAX_ROWS) throw new HttpError(413, `This file has more than ${MAX_ROWS.toLocaleString('en-US')} rows. Split it into smaller files.`)
  const head = table[headAt].map(norm)
  const at = Object.fromEntries(spec.cols.map((c) => [c.key, head.findIndex((h) => h === c.key || h === norm(c.label))]))
  const missing = spec.cols.filter((c) => !c.optional && at[c.key] < 0)
  if (missing.length) throw new HttpError(400, `Missing column${missing.length > 1 ? 's' : ''}: ${missing.map((c) => c.key).join(', ')}.`)

  const termList = terms(db)
  const findSchool = db.prepare('SELECT * FROM school_v WHERE emis_code = ?')
  const cache = new Map<string, SchoolRow | undefined>()
  const getSchool = (code: string) => { const k = code.toUpperCase(); if (!cache.has(k)) cache.set(k, findSchool.get(k) as SchoolRow | undefined); return cache.get(k) }
  const counties = db.prepare('SELECT * FROM counties').all() as { id: number; name: string }[]
  const districts = db.prepare('SELECT * FROM districts').all() as { id: number; county_id: number; name: string }[]
  const newDistricts = new Set<string>()
  const t = TABLE[kind]
  const exists = db.prepare(`SELECT 1 FROM ${t.table} WHERE ${t.cols.slice(0, t.keys).map((c) => `${c} = ?`).join(' AND ')}`)
  const out: Prepared = { rows: [], errors: [], notes: [], blank: 0, updates: 0 }
  const seen = new Map<string, number>()

  for (let i = headAt + 1; i < table.length; i++) {
    const cells = table[i], row = i + 1
    const get = (k: string): Cell => (at[k] < 0 ? null : (cells[at[k]] ?? null))
    if (cells.every(blankCell)) continue
    // Rows left empty in a pre-filled template are skipped, not treated as zeros.
    if (spec.cols.filter((c) => c.type !== 'id').every((c) => blankCell(get(c.key)))) { out.blank++; continue }
    const before = out.errors.length
    const fail = (message: string, column?: string) => { out.errors.push({ row, column, message }) }
    const numeric = (key: string): number | null => {
      const col = spec.cols.find((c) => c.key === key)!, v = get(key)
      if (blankCell(v)) { if (!col.optional) fail('Enter a number.', key); return col.type === 'int' ? 0 : null }
      const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim())
      if (!Number.isFinite(n)) { fail(`"${String(v).slice(0, 40)}" is not a number.`, key); return null }
      if (col.type === 'int' && (!Number.isInteger(n) || n < 0 || n > 10_000_000)) { fail('Enter a whole number, 0 or more.', key); return null }
      return n
    }
    const code = String(get('emis_code') ?? '').trim()
    if (!code) { fail('Enter the EMIS code.', 'emis_code'); continue }
    let values: Value[]

    if (kind === 'schools') {
      const text = (k: string) => String(get(k) ?? '').trim().slice(0, 120)
      const bool = (k: string) => {
        const v = norm(get(k))
        if (!v) return null
        if (['yes', 'y', 'true', '1'].includes(v)) return 1
        if (['no', 'n', 'false', '0'].includes(v)) return 0
        fail('Enter yes or no.', k); return null
      }
      if (!/^[A-Za-z0-9-]{2,24}$/.test(code)) fail('Use 2 to 24 letters, numbers or hyphens.', 'emis_code')
      if (!text('name')) fail('Enter the school name.', 'name')
      const county = counties.find((c) => norm(c.name) === norm(text('county')).replace(/_county$/, ''))
      if (!county) fail(`"${text('county')}" is not one of the 15 counties.`, 'county')
      const dName = text('district')
      if (!dName) fail('Enter the district.', 'district')
      let district: Value = null
      if (county && dName) {
        const d = districts.find((x) => x.county_id === county.id && norm(x.name) === norm(dName))
        district = d ? d.id : `new:${county.id}:${dName}`
        if (!d) newDistricts.add(`${dName} (${county.name})`)
      }
      const ownership = matchList(OWNERSHIP, get('ownership')), setting = matchList(SETTINGS, get('setting'))
      if (!ownership) fail(`Use one of: ${OWNERSHIP.join(', ')}.`, 'ownership')
      if (!setting) fail('Use Urban or Rural.', 'setting')
      const lo = parseGrade(get('lowest_grade')), hi = parseGrade(get('highest_grade'))
      if (lo == null) fail('Enter ECE or a grade from 1 to 12.', 'lowest_grade')
      if (hi == null) fail('Enter ECE or a grade from 1 to 12.', 'highest_grade')
      if (lo != null && hi != null && lo > hi) fail('The lowest grade is above the highest grade.', 'lowest_grade')
      const lat = numeric('latitude'), lng = numeric('longitude')
      if (lat != null && (lat < 4 || lat > 9)) fail('This is outside Liberia.', 'latitude')
      if (lng != null && (lng < -12 || lng > -7)) fail('This is outside Liberia.', 'longitude')
      values = [code.toUpperCase(), text('name'), district, ownership ?? '', setting ?? '', lo, hi, lat, lng, blankCell(get('classrooms')) ? null : numeric('classrooms'), bool('water'), bool('toilets'), bool('electricity')]
    } else {
      const school = getSchool(code)
      // Same message either way, so the check does not reveal schools outside the user's area.
      if (!school || !inScope(user, school)) { fail(`No school with code "${code.slice(0, 30)}" in your area.`, 'emis_code'); continue }
      const term = findTerm(termList, get('term'))
      if (!term) fail(`"${String(get('term') ?? '').slice(0, 30)}" is not a known term. Use a code such as ${termList.at(-1)?.code ?? '2025-S1'}.`, 'term')
      let grade: number | null = null
      if ('grade' in at) {
        grade = parseGrade(get('grade'))
        if (grade == null) fail('Enter ECE or a grade from 1 to 12.', 'grade')
        else if (grade < school.lowest_grade || grade > school.highest_grade) fail(`${school.name} does not teach ${gradeName(grade)}.`, 'grade')
      }
      const key: Value[] = [school.id, term?.id ?? null]
      const n = (k: string) => numeric(k)
      if (kind === 'enrollment') {
        const [g, b, rep, dg, db_, tin, tout] = ['enrolled_girls', 'enrolled_boys', 'repeaters', 'dropouts_girls', 'dropouts_boys', 'transfers_in', 'transfers_out'].map(n)
        if (g != null && dg != null && dg > g) fail('More girls dropped out than were enrolled.', 'dropouts_girls')
        if (b != null && db_ != null && db_ > b) fail('More boys dropped out than were enrolled.', 'dropouts_boys')
        if (g != null && b != null && rep != null && rep > g + b) fail('There are more repeaters than pupils.', 'repeaters')
        values = [...key, grade, g, b, rep, dg, db_, tin, tout]
      } else if (kind === 'attendance') {
        const month = parseMonth(get('month'))
        if (month == null) fail('Enter a month, such as Oct or 10.', 'month')
        else if (term && !termMonths(term.semester).includes(month)) fail(`${MONTHS[month - 1]} is not in Semester ${term.semester}.`, 'month')
        const exp = n('days_expected'), pres = n('days_present')
        if (exp != null && pres != null && pres > exp) fail('More days present than expected.', 'days_present')
        values = [...key, month, grade, exp, pres]
      } else if (kind === 'exams') {
        const subject = matchList(SUBJECTS, get('subject'))
        if (!subject) fail(`Use one of: ${SUBJECTS.join(', ')}.`, 'subject')
        const [gs, bs, gp, bp, ga, ba] = ['girls_sat', 'boys_sat', 'girls_passed', 'boys_passed', 'girls_average', 'boys_average'].map(n)
        if (gs != null && gp != null && gp > gs) fail('More girls passed than sat.', 'girls_passed')
        if (bs != null && bp != null && bp > bs) fail('More boys passed than sat.', 'boys_passed')
        if (ga != null && (ga < 0 || ga > 100)) fail('Enter a mark from 0 to 100.', 'girls_average')
        if (ba != null && (ba < 0 || ba > 100)) fail('Enter a mark from 0 to 100.', 'boys_average')
        values = [...key, grade, subject ?? '', gs, bs, gp, bp, ga, ba]
      } else if (kind === 'national_exams') {
        const exam = NATIONAL_EXAMS.find((e) => norm(e.code) === norm(get('exam')))
        if (!exam) fail(`Use one of: ${NATIONAL_EXAMS.map((e) => e.code).join(', ')}.`, 'exam')
        else if (exam.grade < school.lowest_grade || exam.grade > school.highest_grade) fail(`${school.name} does not teach ${gradeName(exam.grade)}.`, 'exam')
        if (term && term.semester !== 2) fail(`National exams go under Semester 2. Use ${term.year_start}-S2.`, 'term')
        const [gs, bs, gp, bp] = ['girls_sat', 'boys_sat', 'girls_passed', 'boys_passed'].map(n)
        // An empty credit cell means "not reported", which is different from none.
        const [gc, bc] = ['girls_credit', 'boys_credit'].map((k) => (blankCell(get(k)) ? null : n(k)))
        if (gs != null && gp != null && gp > gs) fail('More girls passed than sat.', 'girls_passed')
        if (bs != null && bp != null && bp > bs) fail('More boys passed than sat.', 'boys_passed')
        if (exam && exam.code !== 'WASSCE' && (gc != null || bc != null)) fail('Credits are only for WASSCE. Leave this empty.', gc != null ? 'girls_credit' : 'boys_credit')
        else if ((gc == null) !== (bc == null)) fail('Enter credits for both girls and boys, or for neither.', gc == null ? 'girls_credit' : 'boys_credit')
        if (gc != null && gp != null && gc > gp) fail('More girls earned credits than passed.', 'girls_credit')
        if (bc != null && bp != null && bc > bp) fail('More boys earned credits than passed.', 'boys_credit')
        values = [...key, exam?.code ?? '', gs, bs, gp, bp, gc, bc]
      } else if (kind === 'teachers') {
        const [w, m, q, e, p] = ['teachers_female', 'teachers_male', 'qualified', 'days_expected', 'days_present'].map(n)
        if (w != null && m != null && q != null && q > w + m) fail('There are more qualified teachers than teachers.', 'qualified')
        if (e != null && p != null && p > e) fail('More days present than expected.', 'days_present')
        values = [...key, w, m, q, e, p]
      } else {
        const reason = matchList(REASONS, get('reason'))
        if (!reason) fail(`Use one of: ${REASONS.join(', ')}.`, 'reason')
        values = [...key, reason ?? '', n('pupils')]
      }
    }
    if (out.errors.length > before) continue
    const key = values.slice(0, t.keys)
    const k = key.join('|')
    if (seen.has(k)) { fail(`This repeats row ${seen.get(k)}.`); continue }
    seen.set(k, row)
    if (exists.get(...key)) out.updates++
    out.rows.push(values)
  }
  if (newDistricts.size) out.notes.push(`New districts will be added: ${[...newDistricts].slice(0, 12).join(', ')}${newDistricts.size > 12 ? ` and ${newDistricts.size - 12} more` : ''}.`)
  if (!out.rows.length && !out.errors.length) throw new HttpError(400, 'There are no filled-in rows in this file.')
  return out
}

export function stage(db: DB, user: User, kind: Kind, filename: string, source: 'file' | 'form', p: Prepared) {
  db.prepare("DELETE FROM uploads WHERE status = 'pending' AND (user_id = ? OR created_at < ?)").run(user.id, Date.now() - 86_400_000)
  return Number(db.prepare("INSERT INTO uploads (user_id, kind, filename, source, status, rows_ok, rows_bad, payload, created_at) VALUES (?,?,?,?,'pending',?,?,?,?)")
    .run(user.id, kind, filename.slice(0, 120), source, p.rows.length, new Set(p.errors.map((e) => e.row)).size, JSON.stringify(p.rows), Date.now()).lastInsertRowid)
}

export function commit(db: DB, user: User, id: number) {
  const result = db.transaction(() => {
    const u = db.prepare("SELECT * FROM uploads WHERE id = ? AND user_id = ? AND status = 'pending'").get(id, user.id) as { kind: Kind; payload: string; filename: string } | undefined
    if (!u) throw new HttpError(404, 'This upload is no longer waiting. Check the file again.')
    const rows = JSON.parse(u.payload) as Value[][]
    if (!rows.length) throw new HttpError(400, 'There are no valid rows to import.')
    const t = TABLE[u.kind], keys = t.cols.slice(0, t.keys), rest = t.cols.slice(t.keys)
    const up = db.prepare(`INSERT INTO ${t.table} (${t.cols.join(',')}) VALUES (${t.cols.map(() => '?').join(',')}) ON CONFLICT (${keys.join(',')}) DO UPDATE SET ${rest.map((c) => `${c} = excluded.${c}`).join(',')}`)
    const addDistrict = db.prepare('INSERT INTO districts (county_id, name) VALUES (?, ?) ON CONFLICT DO UPDATE SET name = excluded.name RETURNING id')
    for (const r of rows) {
      if (u.kind === 'schools' && typeof r[2] === 'string') {
        const [, county, ...name] = r[2].split(':')
        r[2] = (addDistrict.get(Number(county), name.join(':')) as { id: number }).id
      }
      up.run(...r)
    }
    db.prepare("UPDATE uploads SET status = 'imported', payload = NULL WHERE id = ?").run(id)
    audit(db, user.id, 'Imported data', `${KINDS[u.kind].label}: ${rows.length} rows from ${u.filename}`)
    return { imported: rows.length }
  })()
  dataChanged(db)
  return result
}

/** A template with one row ready for every school, grade, month or subject the user is responsible for. */
export function templateRows(db: DB, user: User, kind: Kind, q: Record<string, unknown>): Value[][] {
  if (!canUpload(user.role, kind)) throw new HttpError(403, 'Only the Ministry can change the school register.')
  const cols = KINDS[kind].cols
  if (kind === 'schools') return [cols.map((c) => c.key)]
  const f = readFilter(db, user, q)
  if (kind === 'national_exams' && f.term.semester !== 2) throw new HttpError(400, 'National exams go under Semester 2. Choose a Semester 2 term.')
  const range = db.prepare('SELECT lowest_grade lo, highest_grade hi FROM schools WHERE id = ?')
  const blanks = cols.filter((c) => c.type !== 'id').map(() => null)
  const rows: Value[][] = [['school_name', ...cols.map((c) => c.key)]]
  for (const s of schoolRows(db, f)) {
    const { lo, hi } = range.get(s.id) as { lo: number; hi: number }
    const grades = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((g) => !f.grades || f.grades.includes(g))
    const start = [s.name, s.emis, f.term.code]
    if (kind === 'teachers') rows.push([...start, ...blanks])
    else if (kind === 'dropout_reasons') for (const r of REASONS) rows.push([...start, r, ...blanks])
    else if (kind === 'national_exams') for (const e of NATIONAL_EXAMS.filter((e) => grades.includes(e.grade))) rows.push([...start, e.code, ...blanks])
    else if (kind === 'enrollment') for (const g of grades) rows.push([...start, g || 'ECE', ...blanks])
    else if (kind === 'attendance') for (const m of termMonths(f.term.semester)) for (const g of grades) rows.push([...start, MONTHS[m - 1], g || 'ECE', ...blanks])
    else for (const g of grades.filter(Boolean)) for (const sub of SUBJECTS) rows.push([...start, g, sub, ...blanks])
    if (rows.length > MAX_ROWS) throw new HttpError(413, 'This template would be too long. Choose a county or district first.')
  }
  return rows
}
