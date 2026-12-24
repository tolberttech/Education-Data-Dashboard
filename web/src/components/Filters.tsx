import { useEffect, useState } from 'preact/hooks'
import { GRADE_GROUPS, gradeName } from '../../../shared/config.ts'
import { filtersOf, go, href, useData, type Params, type SchoolOption, type Session } from '../lib.ts'

export function useSchools(session: Session, county?: string, district?: string) {
  const { role } = session.user
  const ready = role === 'district' || role === 'school' || role === 'county' || county || district
  return useData<SchoolOption[]>(ready ? href('/school-options', { county, district }) : null, 'schools').data ?? []
}

export function Filters({ session, path, params }: { session: Session; path: string; params: Params }) {
  const { user, counties, districts, terms } = session
  const [open, setOpen] = useState(false)
  const f = filtersOf(params)
  const county = f.county ?? (user.county_id ? String(user.county_id) : undefined)
  const schools = useSchools(session, county, f.district)
  useEffect(() => { if (!matchMedia('(min-width: 900px)').matches) setOpen(false) }, [path])

  const set = (k: string, v: string) => {
    const next: Params = { ...params, [k]: v }
    delete next.page
    if (k === 'county') { delete next.district; delete next.school }
    if (k === 'district') delete next.school
    // The school page needs a school, so clearing it goes back to the list.
    go(href(path === '/school' && !next.school && user.role !== 'school' ? '/schools' : path, next))
  }
  const own = districts.filter((d) => String(d.county_id) === county)
  const term = terms.find((t) => t.code === (f.term ?? session.term))
  const gradeText = f.grade ? (GRADE_GROUPS[f.grade]?.label ?? gradeName(Number(f.grade))) : 'All grades'
  const place = schools.find((s) => String(s.id) === f.school)?.name ?? districts.find((d) => String(d.id) === f.district)?.name ?? counties.find((c) => String(c.id) === county)?.name ?? (user.role === 'district' ? 'Your district' : user.role === 'school' ? 'Your school' : 'All counties')
  const any = ['county', 'district', 'school', 'grade', 'term'].some((k) => f[k])
  const showCounty = user.role === 'admin' || user.role === 'ministry', showDistrict = showCounty || user.role === 'county'
  return (
    <div class={open ? 'filters open' : 'filters'}>
      <button class="filters-toggle" aria-expanded={open} aria-controls="filters" onClick={() => setOpen(!open)}>
        <span><b>{place}</b><small>{term?.label ?? 'No term'}. {gradeText}</small></span><span class="link">{open ? 'Close' : 'Change'}</span>
      </button>
      <form id="filters" onSubmit={(e) => e.preventDefault()} aria-label="Filters">
        <label>Term
          <select value={term?.code} onChange={(e) => set('term', e.currentTarget.value === session.term ? '' : e.currentTarget.value)}>{terms.map((t) => <option value={t.code}>{t.label}</option>)}</select>
        </label>
        {showCounty && <label>County
          <select value={county ?? ''} onChange={(e) => set('county', e.currentTarget.value)}><option value="">All counties</option>{counties.map((c) => <option value={String(c.id)}>{c.name}</option>)}</select>
        </label>}
        {showDistrict && <label>District
          <select value={f.district ?? ''} disabled={!county} onChange={(e) => set('district', e.currentTarget.value)}><option value="">{county ? 'All districts' : 'Choose a county first'}</option>{own.map((d) => <option value={String(d.id)}>{d.name}</option>)}</select>
        </label>}
        {user.role !== 'school' && <label>School
          <select value={f.school ?? ''} disabled={showCounty && !county} onChange={(e) => set('school', e.currentTarget.value)}><option value="">{showCounty && !county ? 'Choose a county first' : 'All schools'}</option>{schools.map((s) => <option value={String(s.id)}>{s.name}</option>)}</select>
        </label>}
        <label>Grade
          <select value={f.grade ?? ''} onChange={(e) => set('grade', e.currentTarget.value)}>
            <option value="">All grades</option>
            {Object.entries(GRADE_GROUPS).map(([k, g]) => <option value={k}>{g.label}</option>)}
            <optgroup label="One grade">{Array.from({ length: 12 }, (_, i) => <option value={String(i + 1)}>Grade {i + 1}</option>)}</optgroup>
          </select>
        </label>
        {any && <button type="button" class="link" onClick={() => go(path === '/school' && user.role !== 'school' ? '/schools' : path)}>Clear</button>}
      </form>
    </div>
  )
}
