import { NATIONAL_EXAMS, REASONS, REPORTS, SCHOOL_MONTHS, MONTHS, SUBJECTS, TARGETS, gradeName, type ReportKey } from '../shared/config.ts'
import { HttpError, type User } from './auth.ts'
import { isDemo, termLabel, type DB } from './db.ts'
import { areaRows, flagText, nationalExams, priority, schoolRows, viewData, type Filter, type Metrics } from './metrics.ts'

export type Fmt = 'text' | 'int' | 'pct' | 'dec' | 'gap'
export type Column = { key: string; label: string; fmt: Fmt; wide?: boolean }
export type Section = { title: string; columns: Column[]; rows: Record<string, string | number | null>[]; note?: string; chart?: { key: string; target?: number } }
/** One neutral shape for a report. The screen preview, PDF, Excel and CSV all read it. */
export type Report = { key: ReportKey; title: string; place: string; term: string; grade: string; demo: boolean; created: string; figures: { label: string; value: string; note: string }[]; sections: Section[] }

const c = (key: string, label: string, fmt: Fmt = 'int', wide = false): Column => ({ key, label, fmt, wide })
export function show(v: string | number | null | undefined, fmt: Fmt): string {
  if (v == null || v === '') return fmt === 'text' ? '' : 'No data'
  if (typeof v === 'string') return v
  if (fmt === 'pct') return `${v.toFixed(1)}%`
  if (fmt === 'dec') return v.toFixed(1)
  if (fmt === 'gap') return `${v > 0 ? '+' : ''}${v.toFixed(1)}`
  return v.toLocaleString('en-US')
}
const pick = (rows: object[], cols: Column[]) => rows.map((r) => Object.fromEntries(cols.map((k) => [k.key, ((r as Record<string, unknown>)[k.key] ?? null) as string | number | null])))
const section = (title: string, columns: Column[], rows: object[], extra: Partial<Section> = {}): Section => ({ title, columns, rows: pick(rows, columns), ...extra })

export function buildReport(db: DB, user: User, key: ReportKey, f: Filter): Report {
  if (!Object.hasOwn(REPORTS, key)) throw new HttpError(404, 'That report does not exist.')
  if (key === 'school' && !f.school) throw new HttpError(400, 'Choose a school to make a report card.')
  const level = f.district || f.school ? 'School' : f.county ? 'District' : 'County'
  const name = c('name', level, 'text', true)
  const base = viewData(db, user, 'overview', f) as { now: Metrics; prev: Metrics | null; registered: number }
  const { now, prev } = base
  const change = (k: keyof Metrics, unit: string) => {
    const a = now[k], b = prev?.[k]
    if (a == null || b == null) return 'No figure for last year'
    if (k === 'enrolled' && b) { const d = Math.round(((a - b) / b) * 1000) / 10; return `${d > 0 ? '+' : ''}${d}% on last year` }
    const d = Math.round((a - b) * 10) / 10
    return `${d > 0 ? '+' : ''}${d}${unit} on last year`
  }
  const figures = [
    { label: 'Pupils enrolled', value: show(now.enrolled, 'int'), note: change('enrolled', '') },
    { label: 'Attendance', value: show(now.attendance, 'pct'), note: change('attendance', ' pts') },
    { label: 'Exam pass rate', value: show(now.passRate, 'pct'), note: change('passRate', ' pts') },
    { label: 'Dropout rate', value: show(now.dropoutRate, 'pct'), note: change('dropoutRate', ' pts') },
    { label: 'Pupils per teacher', value: show(now.ptr, 'dec'), note: change('ptr', '') },
    { label: 'Schools reporting', value: `${show(now.schools, 'int')} of ${show(base.registered, 'int')}`, note: 'Sent enrollment data' },
  ]
  const areas = areaRows(db, f)
  const schools = () => schoolRows(db, f).map((s) => ({ ...s, status: s.enrolled == null ? 'No data' : s.flags.length >= 2 ? 'Needs support' : s.flags.length ? 'Watch' : 'On track', issues: flagText(s.flags) }))
  const rate = [c('attendance', 'Attendance', 'pct'), c('passRate', 'Pass rate', 'pct'), c('dropoutRate', 'Dropout rate', 'pct'), c('ptr', 'Pupils per teacher', 'dec')]
  const people = [c('enrolled', 'Pupils'), c('girls', 'Girls'), c('boys', 'Boys')]
  const national = () => {
    const w = nationalExams(db, f)
    const main = section(`National exams (WAEC), ${w.year ?? 'no sitting yet'}`, [c('name', 'Exam', 'text', true), c('sat', 'Sat'), c('passed', 'Passed'), c('passRate', 'Pass rate', 'pct'), c('passGirls', 'Girls', 'pct'), c('passBoys', 'Boys', 'pct'), c('creditRate', '5 credits', 'pct')], w.rows.map((r) => ({ ...r, creditRate: r.exam === 'WASSCE' ? r.creditRate : 'WASSCE only' })), { note: 'Results of the latest yearly sitting. "5 credits" is five or more WASSCE credits, including English and Mathematics.' })
    const exams = NATIONAL_EXAMS.filter((e) => !f.grades || f.grades.includes(e.grade))
    return w.areas.length && w.rows.length ? [main, section(`National exam pass rate by ${level.toLowerCase()}`, [name, ...exams.map((e) => c(e.code, e.name, 'pct'))], w.areas)] : [main]
  }
  let sections: Section[] = []

  if (key === 'summary') {
    const need = priority(schools())
    sections = [
      section(`Results by ${level.toLowerCase()}`, [name, c('enrolled', 'Pupils'), c('teachers', 'Teachers'), ...rate], areas, { chart: { key: 'passRate', target: TARGETS.passRate } }),
      section('Schools to support first', [c('name', 'School', 'text', true), c('district', 'District', 'text'), ...rate, c('issues', 'Targets missed', 'text', true)], need.slice(0, 25), { note: need.length > 25 ? `The 25 schools missing the most targets, out of ${need.length} that miss at least one.` : 'Schools that miss at least one target.' }),
    ]
  } else if (key === 'enrollment') {
    const v = viewData(db, user, 'enrollment', f) as unknown as { grades: object[]; ownership: object[] }
    sections = [
      section(`Enrollment by ${level.toLowerCase()}`, [name, ...people, c('parity', 'Girls per boy', 'dec'), c('repeaters', 'Repeaters')], areas, { chart: { key: 'enrolled' } }),
      section('Enrollment by grade', [c('label', 'Grade', 'text'), ...people, c('repeaters', 'Repeaters'), c('repeatRate', 'Repeat rate', 'pct')], v.grades),
      section('Enrollment by ownership', [c('name', 'Ownership', 'text'), c('schools', 'Schools'), ...people], v.ownership),
    ]
  } else if (key === 'attendance') {
    const v = viewData(db, user, 'attendance', f) as unknown as { grades: object[]; months: { current: Record<string, number>; previous: Record<string, number>; currentLabel: string; previousLabel: string }; lowest: object[] }
    sections = [
      section(`Attendance by ${level.toLowerCase()}`, [name, c('enrolled', 'Pupils'), c('attendance', 'Attendance', 'pct'), c('teacherAttendance', 'Teacher attendance', 'pct')], areas, { chart: { key: 'attendance', target: TARGETS.attendance } }),
      section('Attendance by month', [c('month', 'Month', 'text'), c('current', v.months.currentLabel, 'pct'), c('previous', v.months.previousLabel, 'pct')], SCHOOL_MONTHS.filter((m) => v.months.current[m] != null || v.months.previous[m] != null).map((m) => ({ month: MONTHS[m - 1], current: v.months.current[m] ?? null, previous: v.months.previous[m] ?? null }))),
      section('Attendance by grade', [c('label', 'Grade', 'text'), c('enrolled', 'Pupils'), c('attendance', 'Attendance', 'pct')], v.grades),
      section('Schools with the lowest attendance', [c('name', 'School', 'text', true), c('sub', 'Area', 'text', true), c('attendance', 'Attendance', 'pct')], v.lowest),
    ]
  } else if (key === 'exams') {
    const v = viewData(db, user, 'exams', f) as unknown as { subjects: object[]; grid: { grade: number; subject: string; passRate: number | null }[]; setting: object[]; ownership: object[] }
    const gap = [c('passRate', 'Pass rate', 'pct'), c('passGirls', 'Girls', 'pct'), c('passBoys', 'Boys', 'pct'), c('genderGap', 'Girls minus boys', 'gap'), c('average', 'Average mark', 'dec')]
    sections = [
      section(`Pass rate by ${level.toLowerCase()}`, [name, ...gap], areas, { chart: { key: 'passRate', target: TARGETS.passRate } }),
      section('Pass rate by subject', [c('subject', 'Subject', 'text', true), ...gap], v.subjects),
      section('Pass rate by grade and subject', [c('grade', 'Grade', 'text'), ...SUBJECTS.map((s) => c(s, s, 'pct'))], [...new Set(v.grid.map((g) => g.grade))].sort((a, b) => a - b).map((g) => ({ grade: gradeName(g), ...Object.fromEntries(v.grid.filter((x) => x.grade === g).map((x) => [x.subject, x.passRate])) }))),
      ...national(),
      section('Urban and rural schools', [c('name', 'Setting', 'text', true), c('schools', 'Schools'), ...gap], v.setting),
      section('Ownership', [c('name', 'Ownership', 'text', true), c('schools', 'Schools'), ...gap], v.ownership),
    ]
  } else if (key === 'dropout') {
    const v = viewData(db, user, 'dropout', f) as unknown as { grades: object[]; reasons: { name: string; pupils: number }[]; highest: object[] }
    const out = [c('enrolled', 'Pupils'), c('dropoutsGirls', 'Girls out'), c('dropoutsBoys', 'Boys out'), c('dropoutRate', 'Dropout rate', 'pct'), c('transfersIn', 'Transfers in'), c('transfersOut', 'Transfers out')]
    const sum = v.reasons.reduce((a, r) => a + r.pupils, 0)
    sections = [
      section(`Dropouts and transfers by ${level.toLowerCase()}`, [name, ...out], areas, { chart: { key: 'dropoutRate', target: TARGETS.dropoutRate } }),
      section('Reasons for dropping out', [c('name', 'Reason', 'text', true), c('pupils', 'Pupils'), c('share', 'Share', 'pct')], v.reasons.map((r) => ({ ...r, share: (r.pupils / sum) * 100 })), { note: f.grades ? 'Reasons are recorded for the whole school, not by grade.' : undefined }),
      section('Dropouts by grade', [c('label', 'Grade', 'text'), ...out], v.grades),
      section('Schools with the highest dropout rate', [c('name', 'School', 'text', true), c('sub', 'Area', 'text', true), c('dropouts', 'Dropped out'), c('dropoutRate', 'Dropout rate', 'pct')], v.highest),
    ]
  } else if (key === 'teachers') {
    const v = viewData(db, user, 'teachers', f) as unknown as { setting: object[]; ownership: object[] }
    const cols = [c('teachers', 'Teachers'), c('women', 'Women'), c('men', 'Men'), c('qualifiedShare', 'Qualified', 'pct'), c('ptr', 'Pupils per teacher', 'dec'), c('teacherAttendance', 'Attendance', 'pct')]
    sections = [
      section(`Teachers by ${level.toLowerCase()}`, [name, ...cols], areas, { chart: { key: 'ptr', target: TARGETS.ptr }, note: f.grades ? 'Teachers are recorded for the whole school, not by grade.' : undefined }),
      section('Teachers in urban and rural schools', [c('name', 'Setting', 'text', true), ...cols], v.setting),
      section('Teachers by ownership', [c('name', 'Ownership', 'text', true), ...cols], v.ownership),
    ]
  } else if (key === 'schools') {
    sections = [section('Schools', [c('emis', 'EMIS code', 'text'), c('name', 'School', 'text', true), c('county', 'County', 'text'), c('district', 'District', 'text'), c('ownership', 'Ownership', 'text'), c('setting', 'Setting', 'text'), c('enrolled', 'Pupils'), c('teachers', 'Teachers'), ...rate, c('status', 'Status', 'text')], schools())]
  } else {
    const v = viewData(db, user, 'school', f) as unknown as { county: Metrics; national: Metrics; profile: { county: string; name: string }; grades: object[]; subjects: object[]; reasons: { name: string; pupils: number }[] }
    const cmp: [string, keyof Metrics, Fmt][] = [['Attendance', 'attendance', 'pct'], ['Exam pass rate', 'passRate', 'pct'], ['Dropout rate', 'dropoutRate', 'pct'], ['Pupils per teacher', 'ptr', 'dec'], ['Qualified teachers', 'qualifiedShare', 'pct'], ['Teacher attendance', 'teacherAttendance', 'pct']]
    sections = [
      { title: 'Compared with the county and the country', columns: [c('measure', 'Measure', 'text', true), c('school', 'This school', 'text'), c('county', `${v.profile.county} County`, 'text'), c('national', 'Liberia', 'text')], rows: cmp.map(([label, k, fmt]) => ({ measure: label, school: show(now[k], fmt), county: show(v.county[k], fmt), national: show(v.national[k], fmt) })) },
      section('Results by grade', [c('label', 'Grade', 'text'), ...people, c('attendance', 'Attendance', 'pct'), c('passRate', 'Pass rate', 'pct'), c('dropoutRate', 'Dropout rate', 'pct')], v.grades),
      section('Results by subject', [c('subject', 'Subject', 'text', true), c('passRate', 'Pass rate', 'pct'), c('passGirls', 'Girls', 'pct'), c('passBoys', 'Boys', 'pct'), c('average', 'Average mark', 'dec')], v.subjects, { chart: { key: 'passRate', target: TARGETS.passRate } }),
      ...national(),
      section('Reasons for dropping out', [c('name', 'Reason', 'text', true), c('pupils', 'Pupils')], REASONS.map((r) => v.reasons.find((x) => x.name === r)).filter((r) => r != null)),
    ]
  }
  return { key, title: REPORTS[key].label, place: f.place, term: termLabel(f.term), grade: f.gradeLabel, demo: isDemo(db), created: new Date().toISOString(), figures, sections }
}
