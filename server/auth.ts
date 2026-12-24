import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { DB } from './db.ts'
import type { Role } from '../shared/config.ts'

export type User = {
  id: number; username: string; name: string; role: Role
  county_id: number | null; district_id: number | null; school_id: number | null
  must_change: number; active: number
}
export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const scrypt = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scryptCb(pw.normalize('NFKC'), salt, 32, COST, (e, k) => (e ? no(e) : ok(k))))

export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64')}$${(await scrypt(pw, salt)).toString('base64')}`
}
export async function verifyPassword(pw: string, stored: string) {
  const [, salt, key] = stored.split('$')
  return timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'base64')), Buffer.from(key, 'base64'))
}
export function checkPasswordRules(pw: unknown, username = ''): string {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Use a password of at least 10 characters.')
  if (pw.length > 200) throw new HttpError(400, 'Use a password of 200 characters or fewer.')
  if (username && pw.toLowerCase().includes(username.toLowerCase())) throw new HttpError(400, 'Do not use your username in your password.')
  return pw
}
/** A temporary password that is easy to read out over the phone. */
export const temporaryPassword = () => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
  const part = () => Array.from(randomBytes(4), (b) => abc[b % abc.length]).join('')
  return [part(), part(), part()].join('-')
}

const SESSION_MS = 12 * 60 * 60 * 1000
const WINDOW_MS = 15 * 60 * 1000
const COOKIE = 'edu_session'
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
const DUMMY = hashPassword('not-a-real-password')

export function setCookie(res: Response, token: string, ms: number) {
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1', maxAge: ms, path: '/' })
}
const readCookie = (req: Request) =>
  req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1)

export function startSession(db: DB, res: Response, userId: number) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now())
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + SESSION_MS)
  setCookie(res, token, SESSION_MS)
}
export function endSession(db: DB, req: Request, res: Response) {
  const token = readCookie(req)
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token))
  setCookie(res, '', 0)
}

export async function login(db: DB, username: unknown, password: unknown, ip: string): Promise<User> {
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password || username.length > 200 || password.length > 200)
    throw new HttpError(400, 'Enter your username and password.')
  const since = Date.now() - WINDOW_MS
  const name = username.trim().toLowerCase()
  const count = (key: string) => (db.prepare('SELECT COUNT(*) n FROM login_failures WHERE key = ? AND at > ?').get(key, since) as { n: number }).n
  if (count('u:' + name) >= 5 || count('ip:' + ip) >= 50)
    throw new HttpError(429, 'Too many failed attempts. Wait 15 minutes, then try again.')
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(name) as (User & { password_hash: string }) | undefined
  // Always do the same work so response time does not reveal which usernames exist.
  const ok = await verifyPassword(password, row?.password_hash ?? (await DUMMY))
  if (!row || !row.active || !ok) {
    db.prepare('DELETE FROM login_failures WHERE at < ?').run(since)
    const ins = db.prepare('INSERT INTO login_failures VALUES (?, ?)')
    ins.run('u:' + name, Date.now()); ins.run('ip:' + ip, Date.now())
    throw new HttpError(401, 'The username or password is not correct.')
  }
  db.prepare('DELETE FROM login_failures WHERE key = ?').run('u:' + name)
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(Date.now(), row.id)
  return row
}

declare module 'express-serve-static-core' {
  interface Request { user: User }
}
export const authenticate = (db: DB) => (req: Request, _res: Response, next: NextFunction) => {
  const token = readCookie(req)
  const user = token && (db.prepare(
    `SELECT u.id, u.username, u.name, u.role, u.county_id, u.district_id, u.school_id, u.must_change, u.active
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha(token), Date.now()) as User | undefined)
  if (!user) throw new HttpError(401, 'Your session has ended. Sign in again.')
  req.user = user
  if (user.must_change && !['/me', '/password', '/logout'].includes(req.path)) throw new HttpError(403, 'Choose a new password before you continue.')
  next()
}
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, 'Your account cannot do this.')
  next()
}
