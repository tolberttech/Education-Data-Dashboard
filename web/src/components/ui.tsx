import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { FLAG_LABEL, TARGETS, type FlagKey, type ReportKey } from '../../../shared/config.ts'
import { filtersOf, fmt, href, when, type Fmt, type Load, type Params } from '../lib.ts'
import { STATUS, Shape, Spark } from './charts.tsx'

export type M = Record<string, any> & { enrolled: number | null; attendance: number | null; passRate: number | null; dropoutRate: number | null; ptr: number | null }
export type Area = M & { id: number; name: string; level: 'county' | 'district' | 'school'; code?: string; flags: FlagKey[] }
export type Base = { place: string; gradeLabel: string; term: { code: string; label: string }; previousLabel: string | null; now: M; prev: M | null; national: M | null; registered: number; trend: (M & { term: string; label: string })[]; areas: Area[] }

export function Export({ report, params }: { report: ReportKey; params: Params }) {
  const f = filtersOf(params)
  return (
    <details class="menu" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.open = false }}>
      <summary class="button">Export</summary>
      <div>
        <a download href={href(`/api/report/${report}.pdf`, f)}><b>PDF</b> to print or share</a>
        <a download href={href(`/api/report/${report}.xlsx`, f)}><b>Excel</b> with every table</a>
        <a download href={href(`/api/report/${report}.csv`, f)}><b>CSV</b> of the main table</a>
      </div>
    </details>
  )
}

export function Page<T extends { place: string; term: { label: string }; gradeLabel: string }>({ title, load, report, params, children }: { title: (d: T) => string; load: Load<T>; report: ReportKey; params: Params; children: (d: T) => ComponentChildren }) {
  const { data, busy, error, savedAt, retry } = load
  if (error) return <div class="problem" role="alert"><h1>These figures did not load</h1><p>{error}</p><button class="button" onClick={retry}>Try again</button></div>
  if (!data) return <p class="loading" role="status">Loading figures…</p>
  return (
    <div class={busy ? 'busy' : ''} aria-busy={busy}>
      <header class="page-head">
        <div><h1>{title(data)}</h1><p class="lede">{title(data) === data.place ? '' : `${data.place}. `}{data.term.label}. {data.gradeLabel}.</p></div>
        <Export report={report} params={params} />
      </header>
      {savedAt && <p class="saved" role="status">Saved copy from {when(savedAt)}. <button class="link" onClick={retry}>Check for new figures</button></p>}
      {children(data)}
    </div>
  )
}

type Kpi = { label: string; key: string; f: Fmt; up: 'good' | 'bad' | 'none'; to?: string; unit?: string }
export const KPI: Record<string, Kpi> = {
  enrolled: { label: 'Pupils enrolled', key: 'enrolled', f: 'int', up: 'good', to: '/enrollment' },
  attendance: { label: 'Attendance', key: 'attendance', f: 'pct', up: 'good', to: '/attendance' },
  passRate: { label: 'Exam pass rate', key: 'passRate', f: 'pct', up: 'good', to: '/exams' },
  dropoutRate: { label: 'Dropout rate', key: 'dropoutRate', f: 'pct', up: 'bad', to: '/dropout' },
  ptr: { label: 'Pupils per teacher', key: 'ptr', f: 'dec', up: 'bad', to: '/teachers' },
  girls: { label: 'Girls', key: 'girls', f: 'int', up: 'good' }, boys: { label: 'Boys', key: 'boys', f: 'int', up: 'good' },
  parity: { label: 'Girls for every boy', key: 'parity', f: 'dec', up: 'none' }, repeatRate: { label: 'Repeating a grade', key: 'repeatRate', f: 'pct', up: 'bad' },
  teacherAttendance: { label: 'Teacher attendance', key: 'teacherAttendance', f: 'pct', up: 'good' },
  passGirls: { label: 'Girls pass rate', key: 'passGirls', f: 'pct', up: 'good' }, passBoys: { label: 'Boys pass rate', key: 'passBoys', f: 'pct', up: 'good' },
  average: { label: 'Average mark', key: 'average', f: 'dec', up: 'good' },
  dropouts: { label: 'Pupils who dropped out', key: 'dropouts', f: 'int', up: 'bad' },
  transfersIn: { label: 'Transfers in', key: 'transfersIn', f: 'int', up: 'none' }, transfersOut: { label: 'Transfers out', key: 'transfersOut', f: 'int', up: 'none' },
  teachers: { label: 'Teachers', key: 'teachers', f: 'int', up: 'good' }, women: { label: 'Women teachers', key: 'women', f: 'int', up: 'good' }, qualifiedShare: { label: 'Qualified teachers', key: 'qualifiedShare', f: 'pct', up: 'good' },
}
export function Kpis({ data, keys, params }: { data: Base; keys: string[]; params?: Params }) {
  return (
    <ul class={`kpis n${keys.length}`}>
      {keys.map((k) => {
        const s = KPI[k], v = data.now[s.key] as number | null, p = data.prev?.[s.key] as number | null | undefined
        let d: number | null = null, text = 'No figure for last year'
        if (v != null && p != null) {
          if (s.f === 'int') { d = p ? Math.round(((v - p) / p) * 1000) / 10 : null; text = `${Math.abs(d ?? 0)}% on last year` }
          else { const m = s.key === 'parity' ? 100 : 10; d = Math.round((v - p) * m) / m; text = `${Math.abs(d)}${s.f === 'pct' ? ' points' : ''} on last year` }
          if (!d) text = 'Same as last year'
        }
        const tone = !d || s.up === 'none' ? '' : d > 0 === (s.up === 'good') ? 'good' : 'bad'
        const body = <><span class="kpi-label">{s.label}</span><span class="kpi-value">{s.key === 'parity' && v != null ? v.toFixed(2) : fmt(v, s.f)}</span>
          <span class={`delta ${tone}`}>{d ? <><i aria-hidden="true">{d > 0 ? '▲' : '▼'}</i><span class="sr">{d > 0 ? 'Up' : 'Down'} </span></> : null}{text}</span>
          <Spark values={data.trend.map((t) => t[s.key])} /></>
        return <li>{s.to && params ? <a href={href(s.to, filtersOf(params))}>{body}</a> : <div>{body}</div>}</li>
      })}
    </ul>
  )
}

export const statusOf = (r: { flags: FlagKey[]; enrolled: number | null }): keyof typeof STATUS => (r.enrolled == null ? 'missing' : r.flags.length >= 2 ? 'support' : r.flags.length ? 'watch' : 'ok')
export const Status = ({ s }: { s: keyof typeof STATUS }) => <span class="status"><svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true"><Shape s={s} x={0} y={0} r={5} w={1.5} /></svg>{STATUS[s]}</span>
export const Flags = ({ flags }: { flags: FlagKey[] }) => <>{flags.map((f) => FLAG_LABEL[f]).join(', ')}</>

/** Clicking an area opens the next level down. */
export const drill = (a: { level: string; id: number }, path: string, params: Params) => {
  const f = filtersOf(params)
  return a.level === 'school' ? href('/school', { ...f, school: a.id }) : href(path, { ...f, [a.level]: a.id })
}
export type AreaCol = { key: string; label: string; f: Fmt; flag?: FlagKey }
export function AreaTable({ rows, cols, path, params, first }: { rows: Area[]; cols: AreaCol[]; path: string; params: Params; first?: string }) {
  const [sort, set] = useState<{ key: string; desc: boolean }>({ key: 'name', desc: false })
  const [all, setAll] = useState(false)
  const sorted = [...rows].sort((a, b) => {
    const x = (a as any)[sort.key], y = (b as any)[sort.key]
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
    return (typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true }) : x - y) * (sort.desc ? -1 : 1)
  })
  const head = (key: string, label: string, num: boolean) => (
    <th scope="col" class={num ? 'num' : ''} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button onClick={() => set({ key, desc: sort.key === key ? !sort.desc : num })}>{label}<i aria-hidden="true">{sort.key === key ? (sort.desc ? '▼' : '▲') : ''}</i></button>
    </th>
  )
  const name = first ?? { county: 'County', district: 'District', school: 'School' }[rows[0]?.level ?? 'county']
  return (
    <>
      <div class="scroll" tabIndex={0}>
        <table class="areas">
          <thead><tr>{head('name', name, false)}{cols.map((c) => head(c.key, c.label, true))}</tr></thead>
          <tbody>{(all ? sorted : sorted.slice(0, 20)).map((r) => (
            <tr><th scope="row"><a href={drill(r, path, params)}>{r.name}</a></th>
              {cols.map((c) => <td class="num">{c.flag && r.flags.includes(c.flag) ? <span class="miss" title={`${FLAG_LABEL[c.flag]}. Target ${TARGETS[c.flag]}`}>{fmt((r as any)[c.key], c.f)}</span> : (r as any)[c.key] == null ? <span class="nil">No data</span> : fmt((r as any)[c.key], c.f)}</td>)}
            </tr>))}</tbody>
        </table>
      </div>
      {rows.length > 20 && !all && <button class="link more" onClick={() => setAll(true)}>Show all {rows.length}</button>}
      {cols.some((c) => c.flag) && <p class="note"><span class="miss">Marked</span> figures miss the target.</p>}
    </>
  )
}
