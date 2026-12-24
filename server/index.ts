import { createApp } from './app.ts'
import { ensureCounties, isDemo, openDb } from './db.ts'

const db = openDb()
ensureCounties(db)
const port = Number(process.env.PORT ?? 3000)
const server = createApp(db).listen(port, () => {
  console.log(`Education dashboard: http://localhost:${port}`)
  if (isDemo(db)) console.warn('This database holds SAMPLE DATA and public demo passwords. Do not use it for real work.')
  else if (!db.prepare('SELECT 1 FROM users').get()) console.warn('No users yet. Run: npm run create-admin -- <username> "<full name>"')
})
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => server.close(() => { db.close(); process.exit(0) }))
