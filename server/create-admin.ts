// Creates the first administrator: npm run create-admin -- <username> "<full name>"
import { hashPassword, temporaryPassword } from './auth.ts'
import { audit, ensureCounties, openDb } from './db.ts'

const [username, name] = process.argv.slice(2)
if (!username || !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) || !name) {
  console.error('Usage: npm run create-admin -- <username> "<full name>"')
  process.exit(1)
}
const db = openDb()
ensureCounties(db)
if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) { console.error('That username is already in use.'); process.exit(1) }
const password = temporaryPassword()
db.prepare("INSERT INTO users (username, name, role, password_hash, must_change, created_at) VALUES (?, ?, 'admin', ?, 1, ?)").run(username, name, await hashPassword(password), Date.now())
audit(db, null, 'Added user', `${username} (from the command line)`)
console.log(`Username: ${username}\nTemporary password: ${password}\nYou will choose a new password when you sign in.`)
