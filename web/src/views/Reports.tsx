import { REPORTS, type ReportKey } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { SimpleTable } from '../components/charts.tsx'
import { filtersOf, fmt, go, href, useData, type Fmt } from '../lib.ts'

type Section = { title: string; note?: string; columns: { key: string; label: string; fmt: 'text' | Fmt }[]; rows: Record<string, string | number | null>[] }
type Report = { title: string; place: string; term: string; grade: string; figures: { label: string; value: string; note: string }[]; sections: Section[] }

export function Reports({ session, params }: ViewProps) {
  const f = filtersOf(params), hasSchool = !!f.school || session.user.role === 'school'
  const wanted = params.report as ReportKey
  const key: ReportKey = wanted && Object.hasOwn(REPORTS, wanted) ? wanted : session.user.role === 'school' ? 'school' : 'summary'
  const blocked = key === 'school' && !hasSchool
  const { data, error, busy, retry } = useData<Report>(blocked ? null : href('/report/' + key, f), 'report-' + key)
  const file = (ext: string) => href(`/api/report/${key}.${ext}`, f)
  return (
    <>
      <header class="page-head"><div><h1>Reports</h1><p class="lede">Choose a report. The filters above decide the place, grade and term.</p></div></header>
      <fieldset class="report-pick"><legend class="sr">Report</legend>
        {(Object.keys(REPORTS) as ReportKey[]).map((k) => <label class={k === key ? 'on' : ''}><input type="radio" name="report" checked={k === key} onChange={() => go(href('/reports', { ...f, report: k }), true)} /><b>{REPORTS[k].label}</b><span>{REPORTS[k].about}</span></label>)}
      </fieldset>
      {blocked ? <p class="saved">Choose a county and then a school in the filters above to make a report card.</p>
        : error ? <div class="problem" role="alert"><p>{error}</p><button class="button" onClick={retry}>Try again</button></div>
          : !data ? <p class="loading" role="status">Making the preview…</p>
            : <article class={busy ? 'card wide busy' : 'card wide'}>
              <header class="card-head"><div><h2>{data.title}</h2><p class="note">{data.place}. {data.term}. {data.grade}.</p></div>
                <div class="downloads"><a class="button primary" download href={file('pdf')}>Download PDF</a><a class="button" download href={file('xlsx')}>Excel</a><a class="button" download href={file('csv')}>CSV</a></div></header>
              <dl class="figures">{data.figures.map((x) => <div><dt>{x.label}</dt><dd>{x.value}</dd><dd class="note">{x.note}</dd></div>)}</dl>
              {data.sections.map((s) => <section class="report-part"><h3>{s.title}</h3>{s.note && <p class="note">{s.note}</p>}
                {s.rows.length ? <><SimpleTable cols={s.columns.map((c) => ({ key: c.key, label: c.label, fmt: c.fmt === 'text' ? undefined : c.fmt }))} rows={s.rows.slice(0, 15)} />{s.rows.length > 15 && <p class="note">The first 15 of {fmt(s.rows.length)} rows. The files have all of them.</p>}</> : <p class="empty">No data for this selection.</p>}
              </section>)}
            </article>}
      <p class="note">CSV holds the first table only, so other software can read it. PDF and Excel hold every table.</p>
    </>
  )
}
