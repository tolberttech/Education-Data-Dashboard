import PDFDocument from 'pdfkit'
import writeXlsx from 'write-excel-file/node'
import { show, type Column, type Report, type Section } from './reports.ts'

type V = string | number | null
/** Stops spreadsheet programs from running text that starts like a formula. */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v)
const csvCell = (v: V) => {
  if (v == null) return ''
  const s = typeof v === 'string' ? safe(v) : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}
export const toCsv = (rows: V[][]) => '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
const round = (v: V) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)

/** CSV holds one clean table (the report's main one), so other software can read it directly. */
export const reportCsv = (r: Report) => {
  const s = r.sections[0]
  return toCsv([['Term', ...s.columns.map((c) => c.label)], ...s.rows.map((x) => [r.term, ...s.columns.map((c) => round(x[c.key]))])])
}

const HEAD = { fontWeight: 'bold' as const, backgroundColor: '#1d3f7a', textColor: '#ffffff', wrap: true, alignVertical: 'center' as const }
const FORMAT: Record<Column['fmt'], string | undefined> = { text: undefined, int: '#,##0', pct: '0.0"%"', dec: '0.0', gap: '+0.0;-0.0;0.0' }
const cell = (v: V, format?: string) => (v == null ? null : typeof v === 'number' ? { value: v, type: Number, format } : { value: v, type: String })

export function reportXlsx(r: Report): Promise<Buffer> {
  const used = new Set<string>()
  const sheetName = (t: string) => { let n = t.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28), i = 2; while (used.has(n)) n = `${n.slice(0, 25)} ${i++}`; used.add(n); return n }
  const cover = {
    sheet: sheetName('Key figures'),
    columns: [{ width: 28 }, { width: 22 }, { width: 30 }],
    data: [
      [{ value: r.title, fontWeight: 'bold' as const, fontSize: 16 }], [cell(r.place)], [cell(`${r.term}. ${r.grade}.`)], [cell(`Made on ${r.created.slice(0, 10)}`)],
      ...(r.demo ? [[{ value: 'SAMPLE DATA. These are not real figures.', fontWeight: 'bold' as const, textColor: '#b3261e' }]] : []), [],
      ['Measure', 'Value', 'Change'].map((value) => ({ value, ...HEAD })), ...r.figures.map((f) => [cell(f.label), cell(f.value), cell(f.note)]),
    ],
  }
  const sheets = r.sections.map((s) => ({
    sheet: sheetName(s.title), stickyRowsCount: 1,
    columns: s.columns.map((c) => ({ width: c.wide ? 32 : c.fmt === 'text' ? 18 : 13 })),
    data: [s.columns.map((c) => ({ value: c.label, ...HEAD })), ...s.rows.map((x) => s.columns.map((c) => cell(round(x[c.key]), FORMAT[c.fmt])))],
  }))
  return writeXlsx([cover, ...sheets] as never).toBuffer() as Promise<Buffer>
}
export const tableXlsx = (rows: V[][], sheet: string): Promise<Buffer> =>
  writeXlsx([{ sheet: sheet.slice(0, 28), stickyRowsCount: 1, columns: rows[0].map((h) => ({ width: h === 'school_name' || h === 'name' ? 36 : 17 })), data: rows.map((r, i) => r.map((v) => (i ? cell(v) : { value: v, ...HEAD }))) }] as never).toBuffer() as Promise<Buffer>

// ---------- PDF ----------

const INK = '#16233b', SOFT = '#5b667a', RULE = '#d6dce6', BLUE = '#2a63b8', BAND = '#f3f6fa'
/** The built-in PDF fonts only cover Western European characters. */
const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x20-\x7e\xa0-\xff\u2013]/g, '?')

export function reportPdf(r: Report): Promise<Buffer> {
  const wideTable = r.sections.some((s) => s.columns.length > 9)
  const doc = new PDFDocument({ size: 'A4', layout: wideTable ? 'landscape' : 'portrait', margins: { top: 48, bottom: 54, left: 44, right: 44 }, bufferPages: true, info: { Title: `${r.title}, ${plain(r.place)}` } })
  const chunks: Buffer[] = []
  doc.on('data', (b: Buffer) => chunks.push(b))
  const done = new Promise<Buffer>((ok, no) => { doc.on('end', () => ok(Buffer.concat(chunks))); doc.on('error', no) })
  const L = 44, W = doc.page.width - 88, bottom = () => doc.page.height - 58
  const text = (s: string, x: number, y: number, o: PDFKit.Mixins.TextOptions = {}) => doc.text(plain(s), x, y, { lineBreak: false, ...o })
  const room = (h: number) => { if (doc.y + h > bottom()) { doc.addPage(); doc.y = 48 } }

  doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(plain(r.title), L, 48, { width: W })
  doc.font('Helvetica').fontSize(11).fillColor(SOFT).text(plain(`${r.place}. ${r.term}. ${r.grade}.`), { width: W })
  if (r.demo) doc.moveDown(0.3).font('Helvetica-Bold').fontSize(9.5).fillColor('#b3261e').text('SAMPLE DATA. These are not real figures.', { width: W })
  doc.moveDown(0.9)

  const top = doc.y, cw = W / 3
  r.figures.forEach((f, i) => {
    const x = L + (i % 3) * cw, y = top + Math.floor(i / 3) * 56
    doc.moveTo(x, y).lineTo(x + cw - 12, y).lineWidth(1).strokeColor(RULE).stroke()
    doc.font('Helvetica').fontSize(8.5).fillColor(SOFT); text(f.label, x, y + 7)
    doc.font('Helvetica-Bold').fontSize(16).fillColor(INK); text(f.value, x, y + 18)
    doc.font('Helvetica').fontSize(8).fillColor(SOFT); text(f.note, x, y + 37)
  })
  doc.y = top + Math.ceil(r.figures.length / 3) * 56 + 8

  const chart = (s: Section) => {
    const col = s.columns.find((c) => c.key === s.chart!.key)!
    const rows = s.rows.filter((x) => typeof x[col.key] === 'number').sort((a, b) => (b[col.key] as number) - (a[col.key] as number)).slice(0, 20)
    if (rows.length < 2) return
    const max = Math.max(...rows.map((x) => x[col.key] as number), s.chart!.target ?? 0) * 1.02 || 1
    const labelW = 130, barW = W - labelW - 60, h = 14
    room(rows.length * h + 40)
    doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(plain(col.label + (s.rows.length > 20 ? ' (20 highest)' : '')), L, doc.y)
    const y0 = doc.y + 6
    rows.forEach((x, i) => {
      const y = y0 + i * h, v = x[col.key] as number
      doc.font('Helvetica').fontSize(8).fillColor(INK); text(String(x[s.columns[0].key]), L, y + 1.5, { width: labelW - 8, height: 10, ellipsis: true })
      doc.rect(L + labelW, y, Math.max(1, (v / max) * barW), h - 4).fill(BLUE)
      doc.fillColor(INK); text(show(v, col.fmt), L + labelW + (v / max) * barW + 5, y + 1.5)
    })
    let y = y0 + rows.length * h
    if (s.chart!.target != null) {
      const x = L + labelW + (s.chart!.target / max) * barW
      doc.moveTo(x, y0 - 3).lineTo(x, y).lineWidth(1.2).dash(4, { space: 3 }).strokeColor(INK).stroke().undash()
      doc.fontSize(7.5).fillColor(SOFT); text(`Target ${s.chart!.target}${col.fmt === 'pct' ? '%' : ''}`, x - 40, y + 2, { width: 80, align: 'center' })
      y += 10
    }
    doc.y = y + 10
  }

  const table = (s: Section) => {
    const weights = s.columns.map((c) => (c.wide ? 2.6 : c.fmt === 'text' ? 1.5 : c.label.length > 9 ? 1.25 : 1)), sum = weights.reduce((a, b) => a + b, 0)
    const widths = weights.map((w) => (w / sum) * W)
    const xs = widths.map((_, i) => L + widths.slice(0, i).reduce((a, b) => a + b, 0))
    const opts = (i: number) => ({ width: widths[i] - 8, align: s.columns[i].fmt === 'text' ? ('left' as const) : ('right' as const) })
    const header = () => {
      doc.font('Helvetica-Bold').fontSize(7.5)
      const h = Math.max(...s.columns.map((c, i) => doc.heightOfString(plain(c.label), opts(i)))) + 7
      const y = doc.y
      doc.fillColor(INK); s.columns.forEach((c, i) => doc.text(plain(c.label), xs[i] + 4, y + 3, opts(i)))
      doc.moveTo(L, y + h).lineTo(L + W, y + h).lineWidth(1).strokeColor(INK).stroke()
      doc.y = y + h + 1
    }
    room(60); header()
    s.rows.forEach((row, n) => {
      const vals = s.columns.map((c) => plain(show(row[c.key], c.fmt)))
      doc.font('Helvetica').fontSize(8)
      const h = Math.max(...vals.map((v, i) => doc.heightOfString(v || ' ', opts(i)))) + 6
      if (doc.y + h > bottom()) { doc.addPage(); doc.y = 48; header(); doc.font('Helvetica').fontSize(8) }
      const y = doc.y
      if (n % 2) doc.rect(L, y, W, h).fill(BAND)
      doc.fillColor(INK); vals.forEach((v, i) => doc.text(v, xs[i] + 4, y + 3, opts(i)))
      doc.y = y + h
    })
  }
  for (const s of r.sections) {
    room(90)
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(13).fillColor(INK).text(plain(s.title), L, doc.y, { width: W })
    if (s.note) doc.font('Helvetica').fontSize(8.5).fillColor(SOFT).text(plain(s.note), { width: W })
    doc.moveDown(0.5)
    if (!s.rows.length) { doc.font('Helvetica').fontSize(9).fillColor(SOFT).text('No data for this selection.', L); continue }
    if (s.chart) chart(s)
    table(s)
    doc.moveDown(0.8)
  }
  const { count } = doc.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    doc.page.margins.bottom = 0
    doc.font('Helvetica').fontSize(7.5).fillColor(SOFT)
    text(`${r.demo ? 'Sample data. ' : ''}${r.title}, ${r.place}, ${r.term}. Made ${r.created.slice(0, 10)}.`, L, doc.page.height - 36)
    text(`Page ${i + 1} of ${count}`, L + W - 80, doc.page.height - 36, { width: 80, align: 'right' })
  }
  doc.end()
  return done
}
