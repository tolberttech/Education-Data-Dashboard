import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { COUNTY_SHAPES, MAP_SIZE, project } from '../../../shared/map.ts'
import { fmt, short, useWidth, type Fmt } from '../lib.ts'

export type TableSpec = { cols: { key: string; label: string; fmt?: Fmt }[]; rows: Record<string, any>[] }

/** Every chart sits in one of these. The table button gives the same numbers as text. */
export function Card({ title, note, table, children, wide, actions }: { title: string; note?: ComponentChildren; table?: TableSpec; children: ComponentChildren; wide?: boolean; actions?: ComponentChildren }) {
  const [asTable, set] = useState(false)
  return (
    <section class={wide ? 'card wide' : 'card'}>
      <header class="card-head">
        <div><h2>{title}</h2>{note && <p class="note">{note}</p>}</div>
        {actions}
        {table && table.rows.length > 0 && <button class="link" aria-pressed={asTable} onClick={() => set(!asTable)}>{asTable ? 'Show chart' : 'Show table'}</button>}
      </header>
      {asTable && table ? <SimpleTable {...table} /> : children}
    </section>
  )
}
export function SimpleTable({ cols, rows }: TableSpec) {
  return (
    <div class="scroll" tabIndex={0}>
      <table>
        <thead><tr>{cols.map((c) => <th class={c.fmt ? 'num' : ''} scope="col">{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr>{cols.map((c, i) => (i ? <td class={c.fmt ? 'num' : ''}>{c.fmt ? fmt(r[c.key], c.fmt) : r[c.key]}</td> : <th scope="row">{r[c.key]}</th>))}</tr>)}</tbody>
      </table>
    </div>
  )
}
export const Empty = ({ children = 'No data for this selection. Try another term or grade.' }: { children?: ComponentChildren }) => <p class="empty">{children}</p>

export type Series = { name: string; color: string; values: (number | null)[] }
const Legend = ({ series, line }: { series: { name: string; color: string }[]; line?: boolean }) =>
  <ul class="legend">{series.map((s) => <li><i class={line ? 'key-line' : 'key-box'} style={{ background: s.color }} />{s.name}</li>)}</ul>

function ticks(min: number, max: number, n = 4) {
  const span = max - min || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!
  const lo = Math.floor(min / step) * step, out: number[] = []
  for (let v = lo; v < max + step * 0.999; v += step) out.push(+v.toFixed(6))
  return out
}
const axis = (v: number, f: Fmt) => (f === 'pct' ? `${+v.toFixed(1)}%` : f === 'int' ? short(v) : String(+v.toFixed(1)))

function Tip({ x, width, title, rows }: { x: number; width: number; title: string; rows: { name: string; value: string; color?: string }[] }) {
  const right = x > width / 2
  return (
    <div class="tip" style={right ? { right: `${width - x + 10}px` } : { left: `${x + 10}px` }}>
      <p>{title}</p>
      {rows.map((r) => <div>{r.color && <i class="key-line" style={{ background: r.color }} />}<b>{r.value}</b> {r.name}</div>)}
    </div>
  )
}

export function LineChart({ labels, series, f, target, height = 220, label }: { labels: string[]; series: Series[]; f: Fmt; target?: number; height?: number; label: string }) {
  const [ref, W] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null)
  if (!all.length) return <Empty />
  const lo = Math.min(...all, target ?? Infinity), hi = Math.max(...all, target ?? -Infinity), pad = (hi - lo || hi || 1) * 0.12
  const ys = ticks(Math.max(0, lo - pad), f === 'pct' ? Math.min(100, hi + pad) : hi + pad), y0 = ys[0], y1 = ys[ys.length - 1]
  const L = 44, R = 16, T = 12, B = 26, iw = Math.max(10, W - L - R), ih = height - T - B
  const x = (i: number) => L + (labels.length > 1 ? (i / (labels.length - 1)) * iw : iw / 2), y = (v: number) => T + ih - ((v - y0) / (y1 - y0 || 1)) * ih
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(iw / (Math.max(...labels.map((l) => l.length)) * 7.2 + 20))))
  const near = (clientX: number, box: DOMRect) => setAt(Math.max(0, Math.min(labels.length - 1, Math.round(((clientX - box.left - L) / iw) * (labels.length - 1 || 1)))))
  const path = (vals: (number | null)[]) => { let d = '', pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true }); return d }
  return (
    <div class="chart" ref={ref}>
      {series.length > 1 && <Legend series={series} line />}
      <div class="plot">
        {W > 0 && <svg width={W} height={height} role="img" aria-label={label} tabIndex={0}
          onPointerMove={(e) => near(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerDown={(e) => near(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
          onFocus={() => setAt((a) => a ?? labels.length - 1)}
          onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); setAt((a) => Math.max(0, Math.min(labels.length - 1, (a ?? 0) + d))) } }}>
          {ys.map((v) => <g><line class="gl" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text class="tick" x={L - 8} y={y(v) + 4} text-anchor="end">{axis(v, f)}</text></g>)}
          {labels.map((l, i) => (labels.length - 1 - i) % every === 0 && <text class="tick" x={x(i)} y={height - 6} text-anchor={labels.length === 1 || l.length < 5 ? 'middle' : i === labels.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}>{l}</text>)}
          {target != null && <g><line class="target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} /><text class="target-label" x={L + 4} y={y(target) - 5}>Target {axis(target, f)}</text></g>}
          {at != null && <line class="cross" x1={x(at)} x2={x(at)} y1={T} y2={T + ih} />}
          {series.map((s) => { const last = s.values.reduce<number>((a, v, i) => (v != null ? i : a), -1); return <g><path d={path(s.values)} fill="none" style={{ stroke: s.color }} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />{last >= 0 && <circle class="dot" cx={x(last)} cy={y(s.values[last]!)} r="4.5" style={{ fill: s.color }} />}{at != null && s.values[at] != null && <circle class="dot" cx={x(at)} cy={y(s.values[at]!)} r="4.5" style={{ fill: s.color }} />}</g> })}
        </svg>}
        {at != null && <Tip x={x(at)} width={W} title={labels[at]} rows={[...series.map((s) => ({ name: series.length > 1 ? s.name : '', value: fmt(s.values[at], f), color: s.color })), ...(target != null ? [{ name: 'target', value: axis(target, f) }] : [])]} />}
      </div>
    </div>
  )
}

export function Columns({ labels, series, f, target, height = 230, label }: { labels: string[]; series: Series[]; f: Fmt; target?: number; height?: number; label: string }) {
  const [ref, W] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null)
  if (!all.length) return <Empty />
  const ys = ticks(0, Math.max(...all, target ?? 0)), top = ys[ys.length - 1] || 1
  const L = 44, R = 8, T = 12, B = 26, iw = Math.max(10, W - L - R), ih = height - T - B
  const slot = iw / labels.length, bw = Math.min(24, Math.max(3, (slot * 0.76 - 2 * (series.length - 1)) / series.length)), group = bw * series.length + 2 * (series.length - 1)
  const y = (v: number) => T + ih - (v / top) * ih
  const bar = (bx: number, v: number) => { const h = T + ih - y(v), r = Math.min(4, h, bw / 2); return `M${bx} ${T + ih}V${T + ih - h + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${T + ih}Z` }
  return (
    <div class="chart" ref={ref}>
      {series.length > 1 && <Legend series={series} />}
      <div class="plot">
        {W > 0 && <svg width={W} height={height} role="group" aria-label={label} onPointerLeave={() => setAt(null)}>
          {ys.map((v) => <g><line class="gl" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text class="tick" x={L - 8} y={y(v) + 4} text-anchor="end">{axis(v, f)}</text></g>)}
          {labels.map((l, i) => {
            const cx = L + slot * (i + 0.5)
            return (
              <g class={at != null && at !== i ? 'dim' : ''} tabIndex={0} role="img" aria-label={`${l}: ${series.map((s) => `${s.name} ${fmt(s.values[i], f)}`).join(', ')}`} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
                <rect x={L + slot * i} y={T} width={slot} height={ih + B} fill="transparent" />
                {series.map((s, j) => s.values[i] != null && s.values[i]! > 0 && <path d={bar(cx - group / 2 + j * (bw + 2), s.values[i]!)} style={{ fill: s.color }} />)}
                <text class="tick" x={cx} y={height - 6} text-anchor="middle">{slot < 44 ? l.replace('Grade ', '') : l}</text>
              </g>
            )
          })}
          {target != null && <g pointer-events="none"><line class="target" x1={L} x2={W - R} y1={y(target)} y2={y(target)} /><text class="target-label" x={W - R} y={y(target) - 5} text-anchor="end">Target {axis(target, f)}</text></g>}
        </svg>}
        {at != null && <Tip x={L + slot * (at + 0.5)} width={W} title={labels[at]} rows={series.map((s) => ({ name: series.length > 1 ? s.name : '', value: fmt(s.values[at], f), color: s.color }))} />}
      </div>
    </div>
  )
}

/** Ranked bars in plain HTML: light, readable and easy to tap. */
export function Bars({ rows, f, target, max: top }: { rows: { name: string; value: number | null; href?: string; sub?: string }[]; f: Fmt; target?: number; max?: number }) {
  if (!rows.some((r) => r.value != null)) return <Empty />
  const max = top ?? (Math.max(...rows.map((r) => r.value ?? 0), target ?? 0) * 1.02 || 1)
  return (
    <div class="bars">
      {target != null && <p class="bars-key"><i class="key-target" />Target {axis(target, f)}</p>}
      <ul>
        {rows.map((r) => {
          const body = <>
            <span class="bar-name">{r.name}{r.sub && <small>{r.sub}</small>}</span>
            <span class="bar-track"><i class="bar-fill" style={{ width: `${((r.value ?? 0) / max) * 100}%` }} />{target != null && <i class="bar-target" style={{ left: `${(target / max) * 100}%` }} />}</span>
            <span class="bar-value">{fmt(r.value, f)}</span>
          </>
          return <li>{r.href ? <a href={r.href}>{body}</a> : <div>{body}</div>}</li>
        })}
      </ul>
    </div>
  )
}

/** Girls and boys on one scale per row. The space between the dots is the gap. */
export function GapChart({ rows }: { rows: { name: string; girls: number | null; boys: number | null }[] }) {
  const all = rows.flatMap((r) => [r.girls, r.boys]).filter((v): v is number => v != null)
  if (!all.length) return <Empty />
  const lo = Math.max(0, Math.floor((Math.min(...all) - 4) / 10) * 10), hi = Math.min(100, Math.ceil((Math.max(...all) + 4) / 10) * 10)
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`
  return (
    <div class="gap">
      <Legend series={[{ name: 'Girls', color: 'var(--c2)' }, { name: 'Boys', color: 'var(--c1)' }]} />
      <ul>
        {rows.map((r) => {
          const d = r.girls != null && r.boys != null ? Math.round((r.girls - r.boys) * 10) / 10 : null
          return (
            <li tabIndex={0} title={`Girls ${fmt(r.girls, 'pct')}, boys ${fmt(r.boys, 'pct')}`} aria-label={`${r.name}: girls ${fmt(r.girls, 'pct')}, boys ${fmt(r.boys, 'pct')}`}>
              <span class="gap-name">{r.name}</span>
              <span class="gap-track">
                {d != null && <i class="gap-link" style={{ left: pos(Math.min(r.girls!, r.boys!)), width: `${(Math.abs(d) / (hi - lo)) * 100}%` }} />}
                {r.boys != null && <i class="gap-dot" style={{ left: pos(r.boys), background: 'var(--c1)' }} />}
                {r.girls != null && <i class="gap-dot" style={{ left: pos(r.girls), background: 'var(--c2)' }} />}
              </span>
              <span class="gap-value">{d == null ? 'No data' : d === 0 ? 'No gap' : `${d < 0 ? 'Girls' : 'Boys'} ${Math.abs(d)} pts lower`}</span>
            </li>
          )
        })}
      </ul>
      <p class="gap-axis" aria-hidden="true"><span /><span><b>{lo}%</b><b>{hi}%</b></span><span /></p>
    </div>
  )
}

export function Heat({ rows, cols, get }: { rows: string[]; cols: string[]; get: (r: number, c: number) => number | null }) {
  if (!rows.length) return <Empty>Exam results are recorded for grades 1 to 12. Choose another grade or term.</Empty>
  return (
    <div class="scroll" tabIndex={0}>
      <table class="heat">
        <thead><tr><th scope="col">Grade</th>{cols.map((c) => <th scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr><th scope="row">{r.replace('Grade ', '')}</th>{cols.map((c, j) => { const v = get(i, j); return <td class={v == null ? 'none' : `s${step(v, [40, 50, 60, 70])}`} title={`${r}, ${c}: ${fmt(v, 'pct')}`}>{v == null ? 'No data' : Math.round(v) + '%'}</td> })}</tr>)}</tbody>
      </table>
      <ul class="ramp">{['Under 40%', '40–49%', '50–59%', '60–69%', '70% or more'].map((l, i) => <li><i class={`s${i}`} />{l}</li>)}</ul>
    </div>
  )
}
export const step = (v: number, cuts: number[]) => cuts.filter((c) => v >= c).length

export function Spark({ values }: { values: (number | null)[] }) {
  const v = values.filter((x): x is number => x != null)
  if (v.length < 2) return null
  const lo = Math.min(...v), span = Math.max(...v) - lo || 1
  const p = v.map((x, i) => [4 + (i / (v.length - 1)) * 72, 20 - ((x - lo) / span) * 16])
  return <svg class="spark" width="80" height="24" aria-hidden="true"><path d={'M' + p.map((q) => q.map((n) => n.toFixed(1)).join(' ')).join('L')} /><circle cx={p[p.length - 1][0]} cy={p[p.length - 1][1]} r="3" /></svg>
}

// ---------- Map ----------
export type MapPoint = { id: number; name: string; lat: number; lng: number; status: 'support' | 'watch' | 'ok' | 'missing'; value: string }
/** Splits real values into five even steps with round edges. */
export function cutsFor(values: number[], whole: boolean): number[] {
  if (values.length < 2) return []
  const lo = Math.min(...values), hi = Math.max(...values), raw = (hi - lo) / 5
  if (!raw) return []
  const unit = whole || raw >= 1 ? 10 ** Math.floor(Math.log10(Math.max(raw, 1))) / (raw >= 10 ? 2 : 1) : 0.1
  return [...new Set([1, 2, 3, 4].map((i) => +(Math.round((lo + raw * i) / unit) * unit).toFixed(1)))]
}
export function CountyMap({ values, f, focus, points, onPick, hrefSchool }: {
  values: Record<string, number | null>; f: Fmt; focus?: string; points: MapPoint[]; onPick?: (code: string) => void; hrefSchool: (id: number) => string
}) {
  const [ref, W] = useWidth()
  const [tip, setTip] = useState<{ x: number; y: number; title: string; value: string } | null>(null)
  const home = COUNTY_SHAPES.find((c) => c.code === focus)
  const pad = 14
  const box = home ? [home.box[0] - pad, home.box[1] - pad, home.box[2] - home.box[0] + pad * 2, home.box[3] - home.box[1] + pad * 2] : [-4, -4, MAP_SIZE[0] + 8, MAP_SIZE[1] + 8]
  const H = Math.min(W * (box[3] / box[2]), 520), k = Math.min(W / box[2], H / box[3]) || 1 // screen pixels per map unit
  const cuts = cutsFor(Object.values(values).filter((v): v is number => v != null), f === 'int')
  const place = (e: { clientX: number; clientY: number }) => { const b = ref.current!.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top } }
  const edge = (i: number) => axis(cuts[i], f)
  return (
    <div class="map" ref={ref}>
      {W > 0 && <svg width={W} height={H} viewBox={box.join(' ')} role="group" aria-label={home ? `Map of schools in ${home.name}` : 'Map of counties'} onPointerLeave={() => setTip(null)}>
        {COUNTY_SHAPES.map((c) => {
          const v = values[c.code], off = !!home
          const cls = off ? (c.code === focus ? 'county here' : 'county away') : `county ${v == null ? 'none' : `s${step(v, cuts)}`}`
          const text = `${c.name}: ${fmt(v, f)}`
          return off || !onPick
            ? <path d={c.d} class={cls} stroke-width={1 / k} />
            : <path d={c.d} class={cls + ' pick'} stroke-width={1.2 / k} tabIndex={0} role="link" aria-label={text} onClick={() => onPick(c.code)}
                onKeyDown={(e) => { if (e.key === 'Enter') onPick(c.code) }} onPointerMove={(e) => setTip({ ...place(e), title: c.name, value: fmt(v, f) })}
                onFocus={() => setTip({ x: (c.at[0] - box[0]) * k, y: (c.at[1] - box[1]) * k, title: c.name, value: fmt(v, f) })} onBlur={() => setTip(null)} />
        })}
        {!home && W > 440 && COUNTY_SHAPES.map((c) => {
          const v = values[c.code]
          // Three coastal counties are too small for their names, so those go in the sea beside them.
          const sea = ({ MO: [c.box[0] - 6, c.box[3] - 12], MG: [c.box[0] + 26, c.box[3] + 14], MY: [c.box[0] + 16, c.box[3] - 2] } as Record<string, number[]>)[c.code]
          if (sea) return <text class="map-name sea" x={sea[0]} y={sea[1]} font-size={11.5 / k} text-anchor="end">{c.name}</text>
          return <text class={`map-name ${v != null && step(v, cuts) >= 3 ? 'on-dark' : ''}`} x={c.at[0]} y={c.at[1]} font-size={11.5 / k} text-anchor="middle">{c.name.split(' ').map((w, i, a) => <tspan x={c.at[0]} dy={i ? '1em' : `${(1 - a.length) / 2 + 0.35}em`}>{w}</tspan>)}</text>
        })}
        {points.map((p) => {
          const [x, y] = project(p.lng, p.lat), r = 6 / k
          const show = () => setTip({ x: (x - box[0]) * k, y: (y - box[1]) * k, title: p.name, value: p.value })
          return <a href={hrefSchool(p.id)} aria-label={`${p.name}: ${p.value}`} onPointerEnter={show} onFocus={show} onBlur={() => setTip(null)}>
            <circle cx={x} cy={y} r={12 / k} fill="transparent" />
            <Shape s={p.status} x={x} y={y} r={r} w={1.5 / k} />
          </a>
        })}
      </svg>}
      {tip && <div class="tip" style={{ top: `${Math.max(0, tip.y - 56)}px`, ...(tip.x > W / 2 ? { right: `${W - tip.x + 12}px` } : { left: `${tip.x + 12}px` }) }}><p>{tip.title}</p><b>{tip.value}</b></div>}
      {home
        ? <ul class="ramp">{(['support', 'watch', 'ok', 'missing'] as const).map((s) => <li><svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden="true"><Shape s={s} x={0} y={0} r={5} w={1.5} /></svg>{STATUS[s]}</li>)}</ul>
        : <ul class="ramp">{cuts.length ? [`Under ${edge(0)}`, ...cuts.slice(1).map((_, i) => `${edge(i)} to ${edge(i + 1)}`), `${edge(cuts.length - 1)} or more`].map((l, i) => <li><i class={`s${i}`} />{l}</li>) : null}{COUNTY_SHAPES.some((c) => values[c.code] == null) && <li><i class="none" />No data</li>}</ul>}
    </div>
  )
}
export const STATUS = { support: 'Needs support', watch: 'Watch', ok: 'On track', missing: 'No data sent' }
export function Shape({ s, x, y, r, w }: { s: keyof typeof STATUS; x: number; y: number; r: number; w: number }) {
  if (s === 'support') return <path class="mark support" stroke-width={w} d={`M${x} ${y - r * 1.15}L${x + r * 1.15} ${y + r * 0.9}H${x - r * 1.15}Z`} />
  if (s === 'watch') return <path class="mark watch" stroke-width={w} d={`M${x} ${y - r * 1.1}L${x + r * 1.1} ${y}L${x} ${y + r * 1.1}L${x - r * 1.1} ${y}Z`} />
  return <circle class={`mark ${s}`} stroke-width={w} cx={x} cy={y} r={r * 0.85} />
}
