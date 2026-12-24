import { useEffect, useState } from 'preact/hooks'
import { TARGETS, type FlagKey } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { STATUS } from '../components/charts.tsx'
import { Page, Status, statusOf } from '../components/ui.tsx'
import { filtersOf, fmt, go, href, useData } from '../lib.ts'

type Row = { id: number; name: string; emis: string; sub: string; enrolled: number | null; attendance: number | null; passRate: number | null; dropoutRate: number | null; ptr: number | null; flags: FlagKey[] }
type List = { place: string; term: { code: string; label: string }; gradeLabel: string; total: number; page: number; pages: number; rows: Row[] }
const COLS = [['enrolled', 'Pupils', 'int'], ['attendance', 'Attendance', 'pct'], ['passRate', 'Pass rate', 'pct'], ['dropoutRate', 'Dropout rate', 'pct'], ['ptr', 'Pupils per teacher', 'dec']] as const

export function Schools({ params }: ViewProps) {
  const f = filtersOf(params), extra = { q: params.q, status: params.status, sort: params.sort, dir: params.dir, page: params.page }
  const load = useData<List>(href('/schools', { ...f, ...extra }), 'schools-page')
  const [q, setQ] = useState(params.q ?? '')
  const to = (change: Record<string, string>) => href('/schools', { ...f, ...extra, page: '', ...change })
  useEffect(() => {
    if (q.trim() === (params.q ?? '')) return
    const t = setTimeout(() => go(to({ q: q.trim() }), true), 400)
    return () => clearTimeout(t)
  }, [q])
  const sort = params.sort ?? 'flags', desc = params.dir ? params.dir === 'desc' : sort === 'flags'
  const head = (key: string, label: string, num: boolean) => (
    <th scope="col" class={num ? 'num' : ''} aria-sort={sort === key ? (desc ? 'descending' : 'ascending') : 'none'}>
      <a href={to({ sort: key, dir: (sort === key ? !desc : num) ? 'desc' : 'asc' })}>{label}<i aria-hidden="true">{sort === key ? (desc ? '▼' : '▲') : ''}</i></a>
    </th>
  )
  return (
    <Page title={() => 'Schools'} load={load} report="schools" params={params}>
      {(d) => (
        <section class="card wide">
          <div class="tools-row">
            <label>Search <input type="search" value={q} placeholder="School name or EMIS code" onInput={(e) => setQ(e.currentTarget.value)} /></label>
            <label>Status <select value={params.status ?? ''} onChange={(e) => go(to({ status: e.currentTarget.value }))}><option value="">All</option>{Object.entries(STATUS).map(([k, v]) => <option value={k}>{v}</option>)}</select></label>
            <p role="status">{fmt(d.total)} school{d.total === 1 ? '' : 's'}</p>
          </div>
          {d.rows.length ? <div class="scroll" tabIndex={0}><table class="areas">
            <thead><tr>{head('name', 'School', false)}{head('flags', 'Status', false)}{COLS.map(([k, l]) => head(k, l, true))}</tr></thead>
            <tbody>{d.rows.map((s) => <tr><th scope="row"><a href={href('/school', { ...f, school: s.id })}>{s.name}</a><small>{s.sub}. {s.emis}</small></th><td><Status s={statusOf(s)} /></td>
              {COLS.map(([k, , fm]) => <td class="num"><span class={s.flags.includes(k as FlagKey) ? 'miss' : s[k] == null ? 'nil' : ''}>{fmt(s[k], fm)}</span></td>)}</tr>)}</tbody>
          </table></div> : <p class="empty">No schools match. Change the search or the status.</p>}
          {d.pages > 1 && <nav class="pager" aria-label="Pages">{d.page > 1 ? <a class="button" href={href('/schools', { ...f, ...extra, page: d.page - 1 })}>Previous</a> : <span />}<span>Page {d.page} of {d.pages}</span>{d.page < d.pages ? <a class="button" href={href('/schools', { ...f, ...extra, page: d.page + 1 })}>Next</a> : <span />}</nav>}
          <p class="note">Targets: attendance {TARGETS.attendance}% or more, pass rate {TARGETS.passRate}% or more, dropout {TARGETS.dropoutRate}% or less in a term, and {TARGETS.ptr} or fewer pupils per teacher. Missing one means “watch”. Missing two or more means “needs support”.</p>
        </section>
      )}
    </Page>
  )
}
