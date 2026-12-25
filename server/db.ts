import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type DB = Database.Database

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counties (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS districts (
  id INTEGER PRIMARY KEY, county_id INTEGER NOT NULL REFERENCES counties(id), name TEXT NOT NULL, UNIQUE (county_id, name));
CREATE TABLE IF NOT EXISTS schools (
  id INTEGER PRIMARY KEY, emis_code TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL,
  district_id INTEGER NOT NULL REFERENCES districts(id),
  ownership TEXT NOT NULL, setting TEXT NOT NULL,
  lowest_grade INTEGER NOT NULL, highest_grade INTEGER NOT NULL,
  latitude REAL, longitude REAL, classrooms INTEGER, water INTEGER, toilets INTEGER, electricity INTEGER);
CREATE INDEX IF NOT EXISTS schools_district ON schools(district_id);
-- seq orders terms in time: start year * 2 + (semester - 1)
CREATE TABLE IF NOT EXISTS terms (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, year_start INTEGER NOT NULL, semester INTEGER NOT NULL CHECK (semester IN (1,2)),
  seq INTEGER UNIQUE NOT NULL);

-- Statistics are totals per school. No pupil or teacher is named anywhere.
CREATE TABLE IF NOT EXISTS enrollment (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id), grade INTEGER NOT NULL,
  enrolled_girls INTEGER NOT NULL, enrolled_boys INTEGER NOT NULL, repeaters INTEGER NOT NULL DEFAULT 0,
  dropouts_girls INTEGER NOT NULL DEFAULT 0, dropouts_boys INTEGER NOT NULL DEFAULT 0,
  transfers_in INTEGER NOT NULL DEFAULT 0, transfers_out INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (term_id, school_id, grade)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS attendance (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id), month INTEGER NOT NULL, grade INTEGER NOT NULL,
  days_expected INTEGER NOT NULL, days_present INTEGER NOT NULL,
  PRIMARY KEY (term_id, school_id, month, grade)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS exams (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id), grade INTEGER NOT NULL, subject TEXT NOT NULL,
  girls_sat INTEGER NOT NULL, boys_sat INTEGER NOT NULL, girls_passed INTEGER NOT NULL, boys_passed INTEGER NOT NULL,
  girls_average REAL, boys_average REAL,
  PRIMARY KEY (term_id, school_id, grade, subject)) WITHOUT ROWID;
-- WAEC exams, held once a year and stored under Semester 2. Credits apply to WASSCE only; NULL means not reported.
CREATE TABLE IF NOT EXISTS national_exams (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id), exam TEXT NOT NULL,
  girls_sat INTEGER NOT NULL, boys_sat INTEGER NOT NULL, girls_passed INTEGER NOT NULL, boys_passed INTEGER NOT NULL,
  girls_credit INTEGER, boys_credit INTEGER,
  PRIMARY KEY (term_id, school_id, exam)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS teachers (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id),
  teachers_female INTEGER NOT NULL, teachers_male INTEGER NOT NULL, qualified INTEGER NOT NULL,
  days_expected INTEGER NOT NULL DEFAULT 0, days_present INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (term_id, school_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS dropout_reasons (
  school_id INTEGER NOT NULL REFERENCES schools(id), term_id INTEGER NOT NULL REFERENCES terms(id), reason TEXT NOT NULL, pupils INTEGER NOT NULL,
  PRIMARY KEY (term_id, school_id, reason)) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','ministry','county','district','school')),
  county_id INTEGER REFERENCES counties(id), district_id INTEGER REFERENCES districts(id), school_id INTEGER REFERENCES schools(id),
  password_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, last_login INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_failures (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures(key, at);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, filename TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','imported')),
  rows_ok INTEGER NOT NULL, rows_bad INTEGER NOT NULL, payload TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');

CREATE VIEW IF NOT EXISTS school_v AS
  SELECT s.*, d.name AS district, d.county_id, c.name AS county, c.code AS county_code
  FROM schools s JOIN districts d ON d.id = s.district_id JOIN counties c ON c.id = d.county_id;
`

export function openDb(path = process.env.DATABASE_PATH ?? 'data/education.db'): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  db.exec(SCHEMA)
  return db
}

export const COUNTIES: [string, string][] = [
  ['BM', 'Bomi'], ['BG', 'Bong'], ['GP', 'Gbarpolu'], ['GB', 'Grand Bassa'], ['CM', 'Grand Cape Mount'], ['GG', 'Grand Gedeh'],
  ['GK', 'Grand Kru'], ['LO', 'Lofa'], ['MG', 'Margibi'], ['MY', 'Maryland'], ['MO', 'Montserrado'], ['NI', 'Nimba'],
  ['RI', 'River Cess'], ['RG', 'River Gee'], ['SI', 'Sinoe'],
]
export function ensureCounties(db: DB) {
  const ins = db.prepare('INSERT OR IGNORE INTO counties (code, name) VALUES (?, ?)')
  for (const c of COUNTIES) ins.run(...c)
}

export function addTerm(db: DB, yearStart: number, semester: number) {
  const code = `${yearStart}-S${semester}`
  db.prepare('INSERT OR IGNORE INTO terms (code, year_start, semester, seq) VALUES (?, ?, ?, ?)').run(code, yearStart, semester, yearStart * 2 + semester - 1)
  return code
}
export type Term = { id: number; code: string; year_start: number; semester: number; seq: number }
export const yearLabel = (y: number) => `${y}/${String((y + 1) % 100).padStart(2, '0')}`
export const termLabel = (t: Pick<Term, 'year_start' | 'semester'>) => `${yearLabel(t.year_start)}, Semester ${t.semester}`

export const isDemo = (db: DB) => !!db.prepare("SELECT 1 FROM meta WHERE key = 'demo'").get()
export function audit(db: DB, userId: number | null, action: string, detail = '') {
  db.prepare('INSERT INTO audit (at, user_id, action, detail) VALUES (?, ?, ?, ?)').run(Date.now(), userId, action, detail)
}
