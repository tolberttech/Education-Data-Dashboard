import { useState } from 'preact/hooks'
import { MONTHS, NATIONAL_EXAMS, SCHOOL_MONTHS, SUBJECTS, TARGETS, gradeName, type FlagKey } from '../../../shared/config.ts'
import type { ViewProps } from '../App.tsx'
import { Bars, Card, Columns, CountyMap, GapChart, Heat, LineChart, type MapPoint, type TableSpec } from '../components/charts.tsx'
import { AreaTable, Flags, KPI, Kpis, Page, Status, drill, statusOf, type Area, type AreaCol, type Base, type M } from '../components/ui.tsx'
import { filtersOf, fmt, go, href, useData, type Fmt, type Params } from '../lib.ts'

const GIRLS = 'var(--c2)', BOYS = 'var(--c1)', NOW = 'var(--c1)', BEFORE = 'var(--ghost)'
const useView = <T,>(name: string, params: Params) => useData<T>(href('/view/' + name, filtersOf(params)), name)
const levelWord = (rows: Area[]) => ({ county: 'county', district: 'district', school: 'school' })[rows[0]?.level ?? 'county']
const trendCard = (d: Base, key: string, title: string, f: Fmt, target?: number) => (
  <Card title={title} table={{ cols: [{ key: 'label', label: 'Term' }, { key, label: KPI[key]?.label ?? title, fmt: f }], rows: d.trend }}>
    <LineChart label={title} labels={d.trend.map((t) => t.label)} series={[{ name: KPI[key]?.label ?? title, color: NOW, values: d.trend.map((t) => t[key]) }]} f={f} target={target} />
  </Card>
)
type Named = M & { name: string; schools: number }
const compare = (title: string, sets: [string, Named[]][], key: string, f: Fmt, target?: number) => (
  <Card title={title}><div class="subs">{sets.map(([h, rows]) => <div class="sub"><h3>{h}</h3><Bars rows={[...rows].sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0)).map((r) => ({ name: r.name, value: r[key], sub: r.schools ? `${fmt(r.schools)} schools` : undefined }))} f={f} target={target} /></div>)}</div></Card>
)

// ---------- Overview ----------
type Insight = { tone: 'bad' | 'watch' | 'good'; title: string; detail: string; view: string; go?: Record<string, number> }
type SchoolRow = Area & { sub: string; lat: number; lng: number }
type OverviewData = Base & { insights: Insight[]; status: Record<'support' | 'watch' | 'ok' | 'missing', number>; priority: SchoolRow[]; points: SchoolRow[] }
const MEASURES: { key: string; label: string; f: Fmt; flag?: FlagKey }[] = [
  { key: 'attendance', label: 'Attendance', f: 'pct', flag: 'attendance' }, { key: 'passRate', label: 'Exam pass rate', f: 'pct', flag: 'passRate' },
  { key: 'dropoutRate', label: 'Dropout rate', f: 'pct', flag: 'dropoutRate' }, { key: 'ptr', label: 'Pupils per teacher', f: 'dec', flag: 'ptr' }, { key: 'enrolled', label: 'Pupils enrolled', f: 'int' },
]
export function Overview({ params, session }: ViewProps) {
  const load = useView<OverviewData>('overview', params)
  const [m, setM] = useState(MEASURES[0])
  const f = filtersOf(params)
  return (
    <Page title={(d) => d.place} load={load} report={f.school || session.user.role === 'school' ? 'school' : 'summary'} params={params}>
      {(d) => {
        const countyId = Number(f.county ?? session.user.county_id ?? session.districts.find((x) => x.id === Number(f.district ?? session.user.district_id))?.county_id ?? 0)
        const focus = d.areas[0]?.level === 'county' ? undefined : session.counties.find((c) => c.id === countyId)?.code ?? session.counties.find((c) => d.points[0]?.sub.endsWith(', ' + c.name))?.code
        const dropHigh = m.key === 'dropoutRate' || m.key === 'ptr'
        const ranked = [...d.areas].sort((a, b) => ((b as any)[m.key] ?? -1) - ((a as any)[m.key] ?? -1))
        const points: MapPoint[] = d.points.map((p) => ({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, status: statusOf(p), value: `${m.label}: ${fmt((p as any)[m.key], m.f)}` }))
        return <>
          <Kpis data={d} keys={['enrolled', 'attendance', 'passRate', 'dropoutRate', 'ptr']} params={params} />
          <div class="lead">
            <div class="stack">
            <Card title={focus ? 'Schools on the map' : 'Counties on the map'} note={focus ? 'Shapes show how many targets each school misses. Choose one to open it.' : 'Choose a county to see its schools.'}>
              <div class="map-pick" role="radiogroup" aria-label="Measure">{MEASURES.map((x) => <button role="radio" aria-checked={x === m} onClick={() => setM(x)}>{x.label}</button>)}</div>
              <CountyMap f={m.f} focus={focus} points={points} values={Object.fromEntries(d.areas.filter((a) => a.code).map((a) => [a.code!, (a as any)[m.key]]))}
                onPick={(code) => go(href('/', { ...f, county: session.counties.find((c) => c.code === code)!.id }))} hrefSchool={(id) => href('/school', { ...f, school: id })} />
            </Card>
            {trendCard(d, 'attendance', 'Attendance over time', 'pct', TARGETS.attendance)}
            </div>
            <div class="stack">
              <section class="card">
                <header class="card-head"><h2>What needs attention</h2></header>
                {d.insights.length ? <ul class="insights">{d.insights.map((i) => <li class={i.tone}><a href={href('/' + i.view, { ...f, ...i.go, ...(i.view === 'schools' ? { status: i.tone === 'bad' ? 'support' : 'missing' } : {}) })}><b>{i.title}</b><span>{i.detail}</span></a></li>)}</ul> : <p class="empty">Nothing is off target for this selection.</p>}
              </section>
              {d.areas.length > 1 && <Card title={`${m.label} by ${levelWord(d.areas)}`} note={dropHigh ? 'Lower is better.' : undefined}>
                <Bars rows={ranked.slice(0, 15).map((a) => ({ name: a.name, value: (a as any)[m.key], href: drill(a, '/', params) }))} f={m.f} target={m.flag && TARGETS[m.flag]} />
              </Card>}
            </div>
          </div>
          {d.priority.length > 0 && d.areas.length > 1 && <Card wide title="Schools to visit first" note={`Schools missing the most targets. ${fmt(d.status.support)} need support, ${fmt(d.status.watch)} to watch, ${fmt(d.status.ok)} on track.`} actions={<a class="link" href={href('/schools', f)}>All schools</a>}>
            <ul class="priority">{d.priority.map((s) => <li><a href={href('/school', { ...f, school: s.id })}><b>{s.name}</b><span>{s.sub}</span><Status s={statusOf(s)} /><small><Flags flags={s.flags} /></small></a></li>)}</ul>
          </Card>}
          <div class="grid">
            {trendCard(d, 'passRate', 'Exam pass rate over time', 'pct', TARGETS.passRate)}
            {trendCard(d, 'dropoutRate', 'Dropout rate over time', 'pct', TARGETS.dropoutRate)}
          </div>
        </>
      }}
    </Page>
  )
}

// ---------- Enrollment ----------
type Grades = { grades: (M & { grade: number; label: string })[] }
type Kinds = { ownership: Named[]; setting: Named[] }
const people: AreaCol[] = [{ key: 'enrolled', label: 'Pupils', f: 'int' }, { key: 'girls', label: 'Girls', f: 'int' }, { key: 'boys', label: 'Boys', f: 'int' }]
export function Enrollment({ params }: ViewProps) {
  return (
    <Page title={() => 'Enrollment'} load={useView<Base & Grades & Kinds>('enrollment', params)} report="enrollment" params={params}>
      {(d) => <>
        <Kpis data={d} keys={['enrolled', 'girls', 'boys', 'repeatRate']} />
        <Reporting d={d} />
        <div class="grid">
          <Card title="Girls and boys by grade" table={{ cols: [{ key: 'label', label: 'Grade' }, { key: 'girls', label: 'Girls', fmt: 'int' }, { key: 'boys', label: 'Boys', fmt: 'int' }], rows: d.grades }}>
            <Columns label="Girls and boys by grade" labels={d.grades.map((g) => g.label)} series={[{ name: 'Girls', color: GIRLS, values: d.grades.map((g) => g.girls) }, { name: 'Boys', color: BOYS, values: d.grades.map((g) => g.boys) }]} f="int" />
          </Card>
          {trendCard(d, 'enrolled', 'Enrollment over time', 'int')}
        </div>
        {d.areas.length > 0 && <Card wide title={`Enrollment by ${levelWord(d.areas)}`}><AreaTable rows={d.areas} path="/enrollment" params={params} cols={[...people, { key: 'repeaters', label: 'Repeaters', f: 'int' }, { key: 'repeatRate', label: 'Repeat rate', f: 'pct' }]} /></Card>}
        {compare('Who runs the schools, and where', [['Ownership', d.ownership], ['Setting', d.setting]], 'enrolled', 'int')}
      </>}
    </Page>
  )
}
const Reporting = ({ d }: { d: Base }) => d.registered > d.now.schools && d.registered > 1 ? <p class="saved">{fmt(d.now.schools)} of {fmt(d.registered)} schools have sent data for this term. Totals do not include the others.</p> : null

// ---------- Attendance ----------
type Months = { months: { current: Record<string, number>; previous: Record<string, number>; currentLabel: string; previousLabel: string } }
export function monthCard({ months }: Months) {
  const use = SCHOOL_MONTHS, name = (m: number) => MONTHS[m - 1]
  const table: TableSpec = { cols: [{ key: 'm', label: 'Month' }, { key: 'a', label: months.currentLabel, fmt: 'pct' }, { key: 'b', label: months.previousLabel, fmt: 'pct' }], rows: use.map((m) => ({ m: name(m), a: months.current[m], b: months.previous[m] })) }
  const series = [{ name: months.currentLabel, color: NOW, values: use.map((m) => months.current[m] ?? null) }, { name: months.previousLabel, color: BEFORE, values: use.map((m) => months.previous[m] ?? null) }].filter((s) => s.values.some((v) => v != null))
  return <Card title="Attendance by month" note="This school year and the one before." table={table}><LineChart label="Attendance by month" labels={use.map(name)} series={series} f="pct" target={TARGETS.attendance} /></Card>
}
export function Attendance({ params }: ViewProps) {
  return (
    <Page title={() => 'Attendance'} load={useView<Base & Grades & Months & { lowest: SchoolRow[] }>('attendance', params)} report="attendance" params={params}>
      {(d) => <>
        <Kpis data={d} keys={['attendance', 'teacherAttendance', 'enrolled']} />
        <div class="grid">
          {monthCard(d)}
          <Card title="Attendance by grade" table={{ cols: [{ key: 'label', label: 'Grade' }, { key: 'attendance', label: 'Attendance', fmt: 'pct' }], rows: d.grades }}>
            <Columns label="Attendance by grade" labels={d.grades.map((g) => g.label)} series={[{ name: 'Attendance', color: NOW, values: d.grades.map((g) => g.attendance) }]} f="pct" target={TARGETS.attendance} />
          </Card>
          {d.areas.length > 0 && <Card title={`Attendance by ${levelWord(d.areas)}`}><AreaTable rows={d.areas} path="/attendance" params={params} cols={[{ key: 'attendance', label: 'Pupils', f: 'pct', flag: 'attendance' }, { key: 'teacherAttendance', label: 'Teachers', f: 'pct' }]} /></Card>}
          {d.lowest.length > 0 && <Card title="Lowest attendance" note="Schools to follow up first."><Bars rows={d.lowest.slice(0, 6).map((s) => ({ name: s.name, sub: s.sub, value: s.attendance, href: drill(s, '', params) }))} f="pct" target={TARGETS.attendance} max={100} /></Card>}
        </div>
      </>}
    </Page>
  )
}

// ---------- Exams and learning gaps ----------
type Subject = { subject: string; passRate: number | null; passGirls: number | null; passBoys: number | null; average: number | null }
type Cell = { grade: number; subject: string; passRate: number | null }
type Waec = { year: string | null; rows: { exam: string; name: string; sat: number; passed: number; passRate: number | null; passGirls: number | null; passBoys: number | null; creditRate: number | null }[]; years: ({ label: string } & Record<string, any>)[]; areas: Area[] }
// Each exam keeps its color whichever exams are shown.
const EXAM_COLOR: Record<string, string> = { LPSCE: 'var(--c1)', LJHSCE: 'var(--c2)', WASSCE: 'var(--c3)' }
function waecCards(w: Waec) {
  const shown = NATIONAL_EXAMS.filter((e) => w.years.some((y) => y[e.code] != null)), credit = w.rows.find((r) => r.creditRate != null)
  return <div class="grid">
    <Card title={w.year ? `National exams (WAEC), ${w.year}` : 'National exams (WAEC)'} note="Held once a year. This is the latest sitting up to the chosen term.">
      {w.rows.length ? <><div class="scroll" tabIndex={0}><table><thead><tr><th scope="col">Exam</th>{['Sat', 'Pass rate', 'Girls', 'Boys'].map((h) => <th scope="col" class="num">{h}</th>)}</tr></thead>
        <tbody>{w.rows.map((r) => <tr><th scope="row">{r.exam}<small>Grade {NATIONAL_EXAMS.find((e) => e.code === r.exam)!.grade}</small></th><td class="num">{fmt(r.sat)}</td><td class="num"><b>{fmt(r.passRate, 'pct')}</b></td><td class="num">{fmt(r.passGirls, 'pct')}</td><td class="num">{fmt(r.passBoys, 'pct')}</td></tr>)}</tbody></table></div>
        {credit && <p class="saved credit"><b>{fmt(credit.creditRate, 'pct')}</b> of WASSCE candidates earned five or more credits, including English and Mathematics.</p>}</>
        : <p class="empty">No national exam results for this selection. They cover grades 6, 9 and 12.</p>}
    </Card>
    {shown.length > 0 && <Card title="National exam pass rate by year" table={{ cols: [{ key: 'label', label: 'School year' }, ...shown.map((e) => ({ key: e.code, label: e.name, fmt: 'pct' as Fmt }))], rows: w.years }}>
      <LineChart label="National exam pass rate by year" labels={w.years.map((y) => y.label)} f="pct" series={shown.map((e) => ({ name: e.name, color: EXAM_COLOR[e.code], values: w.years.map((y) => y[e.code]) }))} />
    </Card>}
  </div>
}
export function Exams({ params }: ViewProps) {
  return (
    <Page title={() => 'Exams and learning gaps'} load={useView<Base & Kinds & { subjects: Subject[]; grid: Cell[]; waec: Waec }>('exams', params)} report="exams" params={params}>
      {(d) => {
        const grades = [...new Set(d.grid.map((g) => g.grade))].sort((a, b) => a - b)
        const spread = (rows: Named[], hi: string, lo: string) => { const a = rows.find((r) => r.name === hi)?.passRate, b = rows.find((r) => r.name === lo)?.passRate; return a != null && b != null ? Math.round((a - b) * 10) / 10 : null }
        const gap = spread(d.setting, 'Urban', 'Rural')
        return <>
          <Kpis data={d} keys={['passRate', 'passGirls', 'passBoys', 'average']} />
          <div class="grid">
            <Card title="Pass rate by grade and subject" note="Darker cells mean more papers passed. Pale cells show where pupils fall behind."><Heat rows={grades.map(gradeName)} cols={SUBJECTS} get={(r, c) => d.grid.find((g) => g.grade === grades[r] && g.subject === SUBJECTS[c])?.passRate ?? null} /></Card>
            <div class="stack">
              <Card title="Girls and boys" note="Pass rate in each subject." table={{ cols: [{ key: 'subject', label: 'Subject' }, { key: 'passGirls', label: 'Girls', fmt: 'pct' }, { key: 'passBoys', label: 'Boys', fmt: 'pct' }], rows: d.subjects }}>
                <GapChart rows={SUBJECTS.map((s) => d.subjects.find((x) => x.subject === s)).filter((x) => x != null).map((s) => ({ name: s.subject, girls: s.passGirls, boys: s.passBoys }))} />
              </Card>
              {trendCard(d, 'passRate', 'Pass rate over time', 'pct', TARGETS.passRate)}
            </div>
          </div>
          {d.areas.length > 0 && <Card wide title={`Semester results by ${levelWord(d.areas)}`} note="The gap is the girls' pass rate minus the boys' pass rate, in points."><AreaTable rows={d.areas} path="/exams" params={params} cols={[{ key: 'passRate', label: 'Pass rate', f: 'pct', flag: 'passRate' }, { key: 'passGirls', label: 'Girls', f: 'pct' }, { key: 'passBoys', label: 'Boys', f: 'pct' }, { key: 'genderGap', label: 'Gap', f: 'gap' }, { key: 'average', label: 'Average mark', f: 'dec' }]} /></Card>}
          {waecCards(d.waec)}
          {d.waec.areas.length > 0 && d.waec.rows.length > 0 && <Card wide title={`National exam pass rate by ${levelWord(d.waec.areas)}`}><AreaTable rows={d.waec.areas} path="/exams" params={params} cols={NATIONAL_EXAMS.filter((e) => d.waec.rows.some((r) => r.exam === e.code)).map((e) => ({ key: e.code, label: e.code, f: 'pct' }))} /></Card>}
          {compare(gap && gap > 0 ? `Rural schools are ${gap} points behind urban schools in semester exams` : 'Semester results by type of school', [['Setting', d.setting], ['Ownership', d.ownership]], 'passRate', 'pct', TARGETS.passRate)}
        </>
      }}
    </Page>
  )
}

// ---------- Dropouts and transfers ----------
type Reasons = { reasons: { name: string; pupils: number }[] }
const reasonCard = (r: Reasons['reasons'], byGrade: boolean) => {
  const sum = r.reduce((a, x) => a + x.pupils, 0)
  return <Card title="Why pupils leave" note={byGrade ? 'Share of recorded reasons. Reasons cover the whole school, not one grade.' : 'Share of recorded reasons.'} table={{ cols: [{ key: 'name', label: 'Reason' }, { key: 'pupils', label: 'Pupils', fmt: 'int' }], rows: r }}><Bars rows={r.map((x) => ({ name: x.name, value: (x.pupils / sum) * 100 }))} f="pct" /></Card>
}
export function Dropout({ params }: ViewProps) {
  return (
    <Page title={() => 'Dropouts and transfers'} load={useView<Base & Grades & Reasons & { highest: SchoolRow[] }>('dropout', params)} report="dropout" params={params}>
      {(d) => <>
        <Kpis data={d} keys={['dropoutRate', 'dropouts', 'transfersIn', 'transfersOut']} />
        <div class="grid">
          <Card title="Dropout rate by grade" table={{ cols: [{ key: 'label', label: 'Grade' }, { key: 'dropoutRateGirls', label: 'Girls', fmt: 'pct' }, { key: 'dropoutRateBoys', label: 'Boys', fmt: 'pct' }, { key: 'dropouts', label: 'Pupils', fmt: 'int' }], rows: d.grades }}>
            <Columns label="Dropout rate by grade" labels={d.grades.map((g) => g.label)} series={[{ name: 'Girls', color: GIRLS, values: d.grades.map((g) => g.dropoutRateGirls) }, { name: 'Boys', color: BOYS, values: d.grades.map((g) => g.dropoutRateBoys) }]} f="pct" target={TARGETS.dropoutRate} />
          </Card>
          {reasonCard(d.reasons, d.gradeLabel !== 'All grades')}
          {trendCard(d, 'dropoutRate', 'Dropout rate over time', 'pct', TARGETS.dropoutRate)}
          {d.highest.length > 0 && <Card title="Highest dropout rate" note="Schools to follow up first."><Bars rows={d.highest.slice(0, 6).map((s) => ({ name: s.name, sub: s.sub, value: s.dropoutRate, href: drill(s, '', params) }))} f="pct" target={TARGETS.dropoutRate} /></Card>}
        </div>
        {d.areas.length > 0 && <Card wide title={`Dropouts and transfers by ${levelWord(d.areas)}`}><AreaTable rows={d.areas} path="/dropout" params={params} cols={[{ key: 'dropoutsGirls', label: 'Girls out', f: 'int' }, { key: 'dropoutsBoys', label: 'Boys out', f: 'int' }, { key: 'dropoutRate', label: 'Dropout rate', f: 'pct', flag: 'dropoutRate' }, { key: 'transfersIn', label: 'Transfers in', f: 'int' }, { key: 'transfersOut', label: 'Transfers out', f: 'int' }]} /></Card>}
      </>}
    </Page>
  )
}

// ---------- Teachers ----------
export function Teachers({ params }: ViewProps) {
  return (
    <Page title={() => 'Teachers'} load={useView<Base & Kinds>('teachers', params)} report="teachers" params={params}>
      {(d) => <>
        {d.gradeLabel !== 'All grades' && <p class="saved">Teachers are recorded for the whole school, so the grade filter does not change these figures.</p>}
        <Kpis data={d} keys={['teachers', 'women', 'qualifiedShare', 'ptr', 'teacherAttendance']} />
        <div class="grid">
          {trendCard(d, 'ptr', 'Pupils per teacher over time', 'dec', TARGETS.ptr)}
          {trendCard(d, 'qualifiedShare', 'Qualified teachers over time', 'pct')}
        </div>
        {d.areas.length > 0 && <Card wide title={`Teachers by ${levelWord(d.areas)}`}><AreaTable rows={d.areas} path="/teachers" params={params} cols={[{ key: 'teachers', label: 'Teachers', f: 'int' }, { key: 'women', label: 'Women', f: 'int' }, { key: 'men', label: 'Men', f: 'int' }, { key: 'qualifiedShare', label: 'Qualified', f: 'pct' }, { key: 'ptr', label: 'Pupils per teacher', f: 'dec', flag: 'ptr' }, { key: 'teacherAttendance', label: 'Attendance', f: 'pct' }]} /></Card>}
        <div class="grid">
          {compare('Pupils per teacher', [['Setting', d.setting], ['Ownership', d.ownership]], 'ptr', 'dec', TARGETS.ptr)}
          {compare('Qualified teachers', [['Setting', d.setting], ['Ownership', d.ownership]], 'qualifiedShare', 'pct')}
        </div>
      </>}
    </Page>
  )
}

// ---------- One school ----------
type Profile = { id: number; emis_code: string; ownership: string; setting: string; district: string; county: string; lowest_grade: number; highest_grade: number; classrooms: number | null; water: number | null; toilets: number | null; electricity: number | null }
type SchoolData = Omit<Base, 'areas'> & Grades & Months & Reasons & { profile: Profile; flags: FlagKey[]; county: M; subjects: Subject[]; waec: Waec; canEdit: boolean }
export function School({ params }: ViewProps) {
  const load = useView<SchoolData>('school', params)
  const yes = (v: number | null) => (v == null ? 'Not recorded' : v ? 'Yes' : 'No')
  return (
    <Page title={(d) => d.place} load={load} report="school" params={params}>
      {(d) => {
        const p = d.profile, s = statusOf({ flags: d.flags, enrolled: d.now.enrolled })
        const rows: [string, Fmt, FlagKey?][] = [['attendance', 'pct', 'attendance'], ['passRate', 'pct', 'passRate'], ['dropoutRate', 'pct', 'dropoutRate'], ['ptr', 'dec', 'ptr'], ['qualifiedShare', 'pct'], ['teacherAttendance', 'pct']]
        return <>
          <p class="school-line"><Status s={s} />{d.flags.length > 0 && <span><Flags flags={d.flags} /></span>}{d.canEdit && <a class="link" href={href('/send', { mode: 'form', school: p.id, ...(params.term ? { term: params.term } : {}) })}>Send data for this school</a>}</p>
          <Kpis data={d as unknown as Base} keys={['enrolled', 'attendance', 'passRate', 'dropoutRate', 'ptr']} />
          <div class="grid">
            <Card title="Compared with others">
              <div class="scroll" tabIndex={0}><table><thead><tr><th scope="col">Measure</th><th scope="col" class="num">This school</th><th scope="col" class="num">{p.county}</th><th scope="col" class="num">Liberia</th></tr></thead>
                <tbody>{rows.map(([k, f, flag]) => <tr><th scope="row">{KPI[k].label}</th><td class="num"><b class={flag && d.flags.includes(flag) ? 'miss' : ''}>{fmt(d.now[k], f)}</b></td><td class="num">{fmt(d.county[k], f)}</td><td class="num">{fmt(d.national?.[k], f)}</td></tr>)}</tbody></table></div>
            </Card>
            <Card title="About the school"><dl class="facts">
              {([['EMIS code', p.emis_code], ['Area', `${p.district}, ${p.county}`], ['Grades', `${gradeName(p.lowest_grade)} to ${gradeName(p.highest_grade)}`], ['Type', `${p.ownership}, ${p.setting.toLowerCase()}`], ['Classrooms', p.classrooms ?? 'Not recorded'], ['Pupils per classroom', p.classrooms && d.now.enrolled != null && d.gradeLabel === 'All grades' ? Math.round(d.now.enrolled / p.classrooms) : 'Not available'], ['Safe water', yes(p.water)], ['Toilets', yes(p.toilets)], ['Electricity', yes(p.electricity)]] as [string, string | number][]).map(([k, v]) => <div><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl></Card>
            {monthCard(d)}
            {trendCard(d as unknown as Base, 'passRate', 'Exam pass rate over time', 'pct', TARGETS.passRate)}
            <Card title="Girls and boys" note="Pass rate in each subject." table={{ cols: [{ key: 'subject', label: 'Subject' }, { key: 'passGirls', label: 'Girls', fmt: 'pct' }, { key: 'passBoys', label: 'Boys', fmt: 'pct' }], rows: d.subjects }}><GapChart rows={d.subjects.map((x) => ({ name: x.subject, girls: x.passGirls, boys: x.passBoys }))} /></Card>
            {reasonCard(d.reasons, d.gradeLabel !== 'All grades')}
          </div>
          {d.profile.highest_grade >= 6 && waecCards(d.waec)}
          <Card wide title="Results by grade"><div class="scroll" tabIndex={0}><table><thead><tr><th scope="col">Grade</th>{['Girls', 'Boys', 'Attendance', 'Pass rate', 'Dropout rate'].map((h) => <th scope="col" class="num">{h}</th>)}</tr></thead>
            <tbody>{d.grades.map((g) => <tr><th scope="row">{g.label}</th><td class="num">{fmt(g.girls)}</td><td class="num">{fmt(g.boys)}</td><td class="num">{fmt(g.attendance, 'pct')}</td><td class="num">{g.grade === 0 ? 'No exams' : fmt(g.passRate, 'pct')}</td><td class="num">{fmt(g.dropoutRate, 'pct')}</td></tr>)}</tbody></table></div></Card>
        </>
      }}
    </Page>
  )
}
