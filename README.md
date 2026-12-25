# Liberia Education Dashboard

Helps the Ministry of Education, county and district officers and school leaders follow enrollment, attendance, exam results, dropouts, transfers, teachers and learning gaps.

**The included data is invented.** School names and all figures come from `server/seed.ts`. District names are illustrative. The app shows a "Sample data" notice whenever this data is loaded, and marks every exported PDF and Excel file.

## Run it

You need Node.js 22.18 or newer.

```sh
npm install
npm run seed      # sample data
npm run build
npm start         # http://localhost:3000
```

The sign-in page has a button for each demo role. For development, `npm run dev` runs the API and a live-reloading web app at http://localhost:5173.

`npm run check` runs the type check, the tests and the build.

## Who sees what

| Role | Sees | Can send data for | Also |
|---|---|---|---|
| System administrator | All counties | All schools | Users, terms, activity log |
| Ministry of Education | All counties | All schools, and the school register | |
| County Education Officer | Their county | Schools in the county | |
| District Education Officer | Their district | Schools in the district | |
| School leader | Their school | Their school | |

The server applies these limits to every page, export, template and upload (`readFilter` in `server/metrics.ts`). Everyone can also see national averages, for comparison.

## How figures are worked out

- **Attendance**: pupil-days present ÷ pupil-days expected.
- **Pass rate**: exam papers passed ÷ papers sat, across subjects.
- **National exams (WAEC)**: LPSCE, LJHSCE and WASSCE, held yearly and stored under Semester 2. They are kept apart from the semester pass rate and do not affect a school's status. For WASSCE, the share with five or more credits, including English and Mathematics, is shown separately from the pass rate.
- **Dropout rate**: pupils who left in the term ÷ pupils enrolled in the term.
- **Pupils per teacher**: pupils ÷ teachers, only for schools that reported both. Teachers are not recorded by grade, so the grade filter does not change it.
- **Change on last year**: compared with the same semester one year earlier.
- **Status**: a school that misses one target is "Watch". Two or more is "Needs support".

The targets are in `shared/config.ts`. **They are working defaults, not Ministry policy. Confirm them before using the status to make decisions.**

Only school totals are stored. No pupil or teacher is named.

## Weak connections and basic phones

- The first visit downloads about 80 KB. Later visits use about 1 KB when nothing has changed.
- The map is drawn from built-in shapes, with no map service.
- Pages already opened still work offline, and show when the copy was saved.
- Forms are kept on the phone as they are typed. If there is no connection they are sent later, while the app is open.
- PDF and Excel files are made on the server.
- Saved figures are removed from the device on sign-out.

## Use it for real

1. Start with an empty database. Do not use the sample one, because its passwords are public.
2. Create the first administrator: `npm run create-admin -- <username> "<full name>"`
3. Start with `NODE_ENV=production npm start`, behind a web server that provides HTTPS. Sign-in needs HTTPS in production.
4. Sign in, add terms under Settings, then upload the school register under Send data. New districts are created from it.
5. Add users. Each gets a temporary password that they must change.

| Setting | Default | Use |
|---|---|---|
| `PORT` | `3000` | |
| `DATABASE_PATH` | `data/education.db` | Keep it on a disk that is backed up |
| `TRUST_PROXY` | off | Set to `1` behind one proxy, so failed sign-ins are counted per visitor |
| `INSECURE_COOKIES` | off | Set to `1` only to test production mode without HTTPS |

Back up while it runs: `sqlite3 data/education.db ".backup backup.db"`

Run one server process. The database is a single SQLite file.

## Where things are

- `server/` API, access rules, calculations, uploads and exports
- `shared/` targets, data formats and map shapes used by both sides
- `web/` the web app (Preact, no chart library)
- `test/` tests that run against the real API

County boundaries: Natural Earth (public domain). To rebuild them, see `scripts/build-map.mjs`.
