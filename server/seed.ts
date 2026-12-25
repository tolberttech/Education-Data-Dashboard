// Fills a database with SAMPLE DATA. Every school and every number here is invented.
// Usage: npm run seed            (stops if the database already has schools)
//        npm run seed -- --reset (deletes the sample database first; refuses on a real one)
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { NATIONAL_EXAMS, REASONS, SUBJECTS, termMonths } from '../shared/config.ts'
import { COUNTY_SHAPES, unproject } from '../shared/map.ts'
import { DEMO_PASSWORD } from './app.ts'
import { hashPassword } from './auth.ts'
import { addTerm, ensureCounties, isDemo, openDb, type DB, type Term } from './db.ts'

// District names are common administrative names, for illustration only.
// weight: relative number of schools. level: how well the invented schools do (0 to 1).
const PLACES: Record<string, { weight: number; level: number; districts: string[] }> = {
  Bomi: { weight: 16, level: 0.5, districts: ['Dowein', 'Klay', 'Senjeh', 'Suehn Mecca'] },
  Bong: { weight: 34, level: 0.52, districts: ['Fuamah', 'Jorquelleh', 'Kokoyah', 'Salala', 'Sanoyea', 'Suakoko', 'Zota'] },
  Gbarpolu: { weight: 13, level: 0.3, districts: ['Belleh', 'Bokomu', 'Bopolu', 'Gbarma', 'Kongba'] },
  'Grand Bassa': { weight: 24, level: 0.42, districts: ['District 1', 'District 2', 'District 3', 'District 4', 'Owensgrove', 'St. John River'] },
  'Grand Cape Mount': { weight: 17, level: 0.45, districts: ['Commonwealth', 'Garwula', 'Gola Konneh', 'Porkpa', 'Tewor'] },
  'Grand Gedeh': { weight: 16, level: 0.48, districts: ['Cavalla', 'Gbarzon', 'Konobo', 'Putu', 'Tchien'] },
  'Grand Kru': { weight: 13, level: 0.35, districts: ['Barclayville', 'Buah', 'Dorbor', 'Trenbo'] },
  Lofa: { weight: 30, level: 0.6, districts: ['Foya', 'Kolahun', 'Quardu Gboni', 'Salayea', 'Vahun', 'Voinjama', 'Zorzor'] },
  Margibi: { weight: 24, level: 0.6, districts: ['Firestone', 'Gibi', 'Kakata', 'Mambah Kaba'] },
  Maryland: { weight: 17, level: 0.55, districts: ['Harper', 'Karluway', 'Pleebo/Sodoken', 'Whojah'] },
  Montserrado: { weight: 70, level: 0.75, districts: ['Careysburg', 'Greater Monrovia', 'St. Paul River', 'Todee'] },
  Nimba: { weight: 42, level: 0.58, districts: ['Gbehlay-Geh', 'Saclepea-Mah', 'Sanniquellie-Mahn', 'Tappita', 'Yarwein-Mehnsohnneh', 'Zoe-Geh'] },
  'River Cess': { weight: 12, level: 0.25, districts: ['Central River Cess', 'Jo River', 'Morweh', 'Timbo'] },
  'River Gee': { weight: 12, level: 0.33, districts: ['Chedepo', 'Gbeapo', 'Glaro', 'Potupo', 'Webbo'] },
  Sinoe: { weight: 15, level: 0.4, districts: ['Butaw', 'Dugbe River', 'Greenville', 'Jaedae', 'Kpanyan'] },
}
const NAMES = ['Cotton Tree', 'Palm Grove', 'New Hope', 'Riverside', 'Hilltop', 'Bright Morning', 'Unity', 'Sunrise', 'Lone Star', 'Pepperbird', 'Mango Hill', 'Rubber Bend', 'Cassava Creek', 'Ironwood', 'Blue Lake', 'Old Bridge', 'Harmony', 'Progress', 'Good Shepherd', 'Kola Tree', 'Rice Field', 'Two Rivers', 'Market Road', 'Peace Corner', 'Granite Rock']

export async function seed(db: DB, scale = 1) {
  if (db.prepare('SELECT 1 FROM schools').get()) throw new Error('This database already has schools. Use --reset to replace a sample database.')
  let state = 20260203
  const rnd = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const bell = () => (rnd() + rnd() + rnd() - 1.5) / 1.5 // about -1 to 1, mostly near 0
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
  const int = (v: number) => Math.max(0, Math.round(v))
  const hash = await hashPassword(DEMO_PASSWORD)

  db.transaction(() => {
    db.prepare("INSERT OR REPLACE INTO meta VALUES ('demo', '1')").run()
    ensureCounties(db)
    for (const y of [2023, 2024, 2025]) for (const s of [1, 2]) addTerm(db, y, s)
    const termList = db.prepare('SELECT * FROM terms ORDER BY seq').all() as Term[]
    const counties = db.prepare('SELECT * FROM counties').all() as { id: number; code: string; name: string }[]
    const ins = (t: string, n: number) => db.prepare(`INSERT INTO ${t} VALUES (${Array(n).fill('?').join(',')})`)
    const iSchool = ins('schools', 14), iEnroll = ins('enrollment', 10), iAtt = ins('attendance', 6), iExam = ins('exams', 10), iTeach = ins('teachers', 7), iWhy = ins('dropout_reasons', 4), iWaec = ins('national_exams', 9)
    let sid = 0

    for (const c of counties) {
      const p = PLACES[c.name], shape = COUNTY_SHAPES.find((x) => x.code === c.code)!
      const ring = shape.d.split('M')[1].replace('Z', '').split('L').map((q) => q.split(' ').map(Number))
      const inside = ([x, y]: number[]) => ring.reduce((a, [x1, y1], i) => { const [x2, y2] = ring[(i || ring.length) - 1]; return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !a : a }, false)
      const point = () => { for (;;) { const q = [shape.box[0] + rnd() * (shape.box[2] - shape.box[0]), shape.box[1] + rnd() * (shape.box[3] - shape.box[1])]; if (inside(q)) return q } }
      const districts = p.districts.map((name) => ({ name, id: Number(db.prepare('INSERT INTO districts (county_id, name) VALUES (?, ?)').run(c.id, name).lastInsertRowid), at: point(), shift: bell() * 0.12 }))
      const names = new Set<string>()
      for (let i = 0; i < Math.max(districts.length, Math.round(p.weight * scale)); i++) {
        const d = districts[i % districts.length]
        const urban = rnd() < (c.name === 'Montserrado' ? 0.85 : c.name === 'Margibi' ? 0.5 : 0.25)
        const ownership = rnd() < (urban ? 0.4 : 0.75) ? 'Public' : pick(['Private', 'Faith-based', 'Community'])
        const top = pick([6, 6, 9, 9, 12]), low = rnd() < 0.7 ? 0 : 1
        let name = ''
        do name = `${pick(NAMES)} ${top === 6 ? 'Elementary' : top === 9 ? 'Junior High' : 'High'} School`; while (names.has(d.name + name) && rnd() < 0.98)
        names.add(d.name + name)
        let at: number[]
        do at = [d.at[0] + bell() * 40, d.at[1] + bell() * 40]; while (!inside(at))
        const [lng, lat] = unproject(at[0], at[1])
        const level = clamp(p.level + d.shift + (urban ? 0.08 : -0.05) + (ownership === 'Public' ? -0.05 : 0.08) + bell() * 0.22, 0.05, 0.98)
        const has = (x: number) => (rnd() < x ? 1 : 0)
        const size = (urban ? 44 : 29) * (1 + bell() * 0.45)
        iSchool.run(++sid, `${c.code}-${String(i + 1).padStart(4, '0')}`, name, d.id, ownership, urban ? 'Urban' : 'Rural', low, top, Math.round(lat * 1e4) / 1e4, Math.round(lng * 1e4) / 1e4, int((top - low + 1) * (0.7 + rnd() * 0.5)), has(0.3 + level * 0.6), has(0.35 + level * 0.6), has(urban ? 0.6 : 0.12))

        termList.forEach((t, ti) => {
          if (ti === termList.length - 1 && rnd() < 0.035) return // a few schools have not reported yet
          const drift = ti * 0.012 + bell() * 0.04
          const lv = clamp(level + drift, 0.03, 0.99)
          let pupils = 0, out = 0
          for (let g = low; g <= top; g++) {
            const shape_ = g === 0 ? 1.15 : 1.2 - g * 0.055
            const all = size * shape_ * (1 + Math.floor(ti / 2) * 0.03) * (t.semester === 2 ? 0.965 : 1) * (1 + bell() * 0.08)
            const girlShare = clamp(0.505 - Math.max(0, g - 5) * 0.011 * (1.3 - lv) + bell() * 0.03, 0.3, 0.6)
            const girls = int(all * girlShare), boys = int(all * (1 - girlShare))
            const drop = clamp(0.047 * (1.35 - lv) * (1 + Math.max(0, g - 5) * 0.09) * (t.semester === 2 ? 1.15 : 0.95) * (1 + bell() * 0.5), 0, 0.3)
            const dg = Math.min(girls, int(girls * drop * (g >= 7 ? 1.25 : 0.95) + rnd() - 0.5)), dbo = Math.min(boys, int(boys * drop + rnd() - 0.5))
            pupils += girls + boys; out += dg + dbo
            iEnroll.run(sid, t.id, g, girls, boys, int(all * 0.07 * (1.4 - lv) * (1 + bell() * 0.4)), dg, dbo, int(all * 0.018 * rnd() * 2), int(all * 0.02 * rnd() * 2))
            for (const m of termMonths(t.semester)) {
              // Harvest and the peak of the rains keep more pupils at home.
              const season = ({ 9: -2.5, 10: 0.5, 11: -1, 12: -4, 1: 0, 2: 1, 3: 1.5, 4: 0.5, 5: -2, 6: -4.5 } as Record<number, number>)[m]
              const rate = clamp(68 + lv * 26 + season * (urban ? 0.7 : 1.4) + bell() * 4, 35, 99) / 100
              const exp = (girls + boys) * (m === 12 || m === 1 ? 14 : 20)
              iAtt.run(sid, t.id, m, g, exp, Math.min(exp, int(exp * rate)))
            }
            if (g > 0) for (const sub of SUBJECTS) {
              const hard = { English: 0.03, Mathematics: -0.15, Science: -0.05, 'Social Studies': 0.1 }[sub]!
              const pass = (gap: number) => clamp(0.28 + lv * 0.62 + hard - (g >= 7 ? 0.05 : 0) - (g >= 10 ? 0.04 : 0) + gap + bell() * 0.07, 0.03, 0.98)
              const gap = (sub === 'English' ? 0.02 : -0.03) - (g >= 7 ? 0.045 * (1.4 - lv) : 0)
              const gs = int((girls - dg) * 0.97), bs = int((boys - dbo) * 0.97), pg = pass(gap), pb = pass(0)
              iExam.run(sid, t.id, g, sub, gs, bs, Math.min(gs, int(gs * pg)), Math.min(bs, int(bs * pb)), Math.round((42 + pg * 40) * 10) / 10, Math.round((42 + pb * 40) * 10) / 10)
            }
          }
          if (t.semester === 2) for (const e of NATIONAL_EXAMS.filter((x) => x.grade >= low && x.grade <= top)) {
            const all = size * (1.2 - e.grade * 0.055) * 0.9, gs = int(all * 0.48), bs = int(all * 0.52), hard = { LPSCE: 0.32, LJHSCE: 0.26, WASSCE: 0.02 }[e.code]!
            const passed = (sat: number, gap: number) => Math.min(sat, int(sat * clamp(0.3 + lv * 0.45 + hard + gap + bell() * 0.08, 0.05, 1)))
            const gp = passed(gs, -0.03), bp = passed(bs, 0), credit = (p: number) => (e.code === 'WASSCE' ? int(p * 0.16 * lv * (1 + bell())) : null)
            iWaec.run(sid, t.id, e.code, gs, bs, gp, bp, credit(gp), credit(bp))
          }
          const n = Math.max(2, int(pupils / (27 + (1 - lv) * 32 + bell() * 5)))
          const women = int(n * clamp((urban ? 0.32 : 0.18) + bell() * 0.1, 0, 0.8))
          iTeach.run(sid, t.id, women, n - women, Math.min(n, int(n * clamp(0.38 + lv * 0.45 + bell() * 0.12, 0.05, 1))), n * 88, int(n * 88 * clamp(0.74 + lv * 0.2 + bell() * 0.05, 0.4, 1)))
          const weights = [0.32, urban ? 0.12 : 0.24, urban ? 0.06 : 0.14, 0.14, 0.06, 0.12, 0.07].map((w) => w * (0.5 + rnd())), sum = weights.reduce((a, b) => a + b, 0)
          let left = out
          REASONS.forEach((r, k) => { const x = k === REASONS.length - 1 ? left : Math.min(left, int((out * weights[k]) / sum)); left -= x; if (x) iWhy.run(sid, t.id, r, x) })
        })
      }
    }
    const bong = counties.find((c) => c.name === 'Bong')!.id
    const district = (db.prepare("SELECT id FROM districts WHERE name = 'Suakoko'").get() as { id: number }).id
    const school = (db.prepare('SELECT s.id FROM schools s JOIN enrollment e ON e.school_id = s.id AND e.term_id = ? WHERE district_id = ? ORDER BY highest_grade DESC, s.id LIMIT 1').get(termList.at(-1)!.id, district) as { id: number }).id
    const iUser = db.prepare('INSERT INTO users (username, name, role, county_id, district_id, school_id, password_hash, created_at) VALUES (?,?,?,?,?,?,?,?)')
    const users: [string, string, string, number | null, number | null, number | null][] = [
      ['demo.ministry', 'Demo Ministry user', 'ministry', null, null, null], ['demo.county', 'Demo County officer', 'county', bong, null, null],
      ['demo.district', 'Demo District officer', 'district', null, district, null], ['demo.school', 'Demo School leader', 'school', null, null, school],
      ['demo.admin', 'Demo Administrator', 'admin', null, null, null],
    ]
    for (const u of users) iUser.run(...u, hash, Date.now())
  })()
  db.exec('ANALYZE')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.env.DATABASE_PATH ?? 'data/education.db'
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) { console.error('Sample data has public passwords. To load it in production anyway, add --force.'); process.exit(1) }
  if (process.argv.includes('--reset') && existsSync(path)) {
    const old = openDb(path), demo = isDemo(old); old.close()
    if (!demo) { console.error('This is not a sample database, so it was not deleted.'); process.exit(1) }
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true })
  }
  const db = openDb(path)
  try { await seed(db) } catch (e) { console.error((e as Error).message); process.exit(1) }
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n
  console.log(`Sample data ready: ${n('schools')} schools, ${n('enrollment')} enrollment rows, ${n('attendance')} attendance rows, ${n('exams')} exam rows.\nSign in as demo.ministry, demo.county, demo.district, demo.school or demo.admin. Password: ${DEMO_PASSWORD}`)
  db.close()
}
