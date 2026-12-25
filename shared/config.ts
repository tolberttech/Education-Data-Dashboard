// Rules and vocabulary shared by the API and the web app.

export type Role = 'admin' | 'ministry' | 'county' | 'district' | 'school'
export const ROLES: Record<Role, { label: string; scope: string }> = {
  admin: { label: 'System administrator', scope: 'All data, user accounts and terms' },
  ministry: { label: 'Ministry of Education', scope: 'All counties' },
  county: { label: 'County Education Officer', scope: 'One county' },
  district: { label: 'District Education Officer', scope: 'One district' },
  school: { label: 'School leader', scope: 'One school' },
}

// Alert levels. These are working defaults, not official policy:
// confirm them with the Ministry before using the flags for decisions.
export const TARGETS = {
  attendance: 80, // % of pupil-days attended, at least
  passRate: 50, // % of exam papers passed, at least
  dropoutRate: 5, // % of pupils who left in the term, at most
  ptr: 45, // pupils per teacher, at most
}
export type FlagKey = keyof typeof TARGETS
export const FLAG_LABEL: Record<FlagKey, string> = {
  attendance: 'Low attendance',
  passRate: 'Low pass rate',
  dropoutRate: 'High dropout',
  ptr: 'Too few teachers',
}

export const SUBJECTS = ['English', 'Mathematics', 'Science', 'Social Studies']
/** National exams set by WAEC, once a year at the end of Semester 2. */
export const NATIONAL_EXAMS = [
  { code: 'LPSCE', grade: 6, name: 'LPSCE (Grade 6)' },
  { code: 'LJHSCE', grade: 9, name: 'LJHSCE (Grade 9)' },
  { code: 'WASSCE', grade: 12, name: 'WASSCE (Grade 12)' },
]
export const REASONS = ['Cost of schooling', 'Work or farming', 'Distance to school', 'Pregnancy or marriage', 'Illness', 'Family moved', 'Other']
export const OWNERSHIP = ['Public', 'Private', 'Faith-based', 'Community']
export const SETTINGS = ['Urban', 'Rural']
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const SCHOOL_MONTHS = [9, 10, 11, 12, 1, 2, 3, 4, 5, 6]
export const termMonths = (semester: number) => (semester === 1 ? SCHOOL_MONTHS.slice(0, 5) : SCHOOL_MONTHS.slice(5))

export const gradeName = (g: number) => (g === 0 ? 'ECE' : `Grade ${g}`)
export const GRADE_GROUPS: Record<string, { label: string; grades: number[] }> = {
  ece: { label: 'Early childhood (ECE)', grades: [0] },
  primary: { label: 'Primary (1–6)', grades: [1, 2, 3, 4, 5, 6] },
  jhs: { label: 'Junior high (7–9)', grades: [7, 8, 9] },
  shs: { label: 'Senior high (10–12)', grades: [10, 11, 12] },
}

/** What a user may upload, and the columns each file needs. */
export type Col = { key: string; label: string; type: 'id' | 'text' | 'int' | 'num' | 'bool'; optional?: boolean }
const id = (key: string, label: string): Col => ({ key, label, type: 'id' })
const int = (key: string, label: string, optional = false): Col => ({ key, label, type: 'int', optional })
export type Kind = 'enrollment' | 'attendance' | 'exams' | 'national_exams' | 'teachers' | 'dropout_reasons' | 'schools'
export const KINDS: Record<Kind, { label: string; hint: string; cols: Col[] }> = {
  enrollment: {
    label: 'Enrollment, dropouts and transfers',
    hint: 'One row for each school, term and grade.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), id('grade', 'Grade'), int('enrolled_girls', 'Girls enrolled'), int('enrolled_boys', 'Boys enrolled'), int('repeaters', 'Repeaters', true), int('dropouts_girls', 'Girls dropped out', true), int('dropouts_boys', 'Boys dropped out', true), int('transfers_in', 'Transfers in', true), int('transfers_out', 'Transfers out', true)],
  },
  attendance: {
    label: 'Pupil attendance',
    hint: 'One row for each school, month and grade. Pupil-days are pupils multiplied by school days.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), id('month', 'Month'), id('grade', 'Grade'), int('days_expected', 'Pupil-days expected'), int('days_present', 'Pupil-days present')],
  },
  exams: {
    label: 'Semester exam results',
    hint: 'One row for each school, term, grade and subject.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), id('grade', 'Grade'), id('subject', 'Subject'), int('girls_sat', 'Girls sat'), int('boys_sat', 'Boys sat'), int('girls_passed', 'Girls passed'), int('boys_passed', 'Boys passed'), { key: 'girls_average', label: 'Girls average mark', type: 'num', optional: true }, { key: 'boys_average', label: 'Boys average mark', type: 'num', optional: true }],
  },
  national_exams: {
    label: 'National exams (WAEC)',
    hint: 'One row for each school and exam. Use the Semester 2 term of the school year. Credit means five or more WASSCE credits, including English and Mathematics.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), id('exam', 'Exam'), int('girls_sat', 'Girls sat'), int('boys_sat', 'Boys sat'), int('girls_passed', 'Girls passed'), int('boys_passed', 'Boys passed'), int('girls_credit', 'Girls with 5 credits (WASSCE)', true), int('boys_credit', 'Boys with 5 credits (WASSCE)', true)],
  },
  teachers: {
    label: 'Teachers',
    hint: 'One row for each school and term.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), int('teachers_female', 'Women teachers'), int('teachers_male', 'Men teachers'), int('qualified', 'Qualified teachers'), int('days_expected', 'Teacher-days expected', true), int('days_present', 'Teacher-days present', true)],
  },
  dropout_reasons: {
    label: 'Reasons for dropping out',
    hint: 'One row for each school, term and reason.',
    cols: [id('emis_code', 'EMIS code'), id('term', 'Term'), id('reason', 'Reason'), int('pupils', 'Pupils')],
  },
  schools: {
    label: 'School register',
    hint: 'One row for each school. Adds new schools and updates existing ones.',
    cols: [id('emis_code', 'EMIS code'), { key: 'name', label: 'School name', type: 'text' }, { key: 'county', label: 'County', type: 'text' }, { key: 'district', label: 'District', type: 'text' }, { key: 'ownership', label: 'Ownership', type: 'text' }, { key: 'setting', label: 'Urban or rural', type: 'text' }, int('lowest_grade', 'Lowest grade'), int('highest_grade', 'Highest grade'), { key: 'latitude', label: 'Latitude', type: 'num', optional: true }, { key: 'longitude', label: 'Longitude', type: 'num', optional: true }, int('classrooms', 'Classrooms', true), { key: 'water', label: 'Safe water', type: 'bool', optional: true }, { key: 'toilets', label: 'Toilets', type: 'bool', optional: true }, { key: 'electricity', label: 'Electricity', type: 'bool', optional: true }],
  },
}
export const canUpload = (role: Role, kind: Kind) => kind !== 'schools' || role === 'admin' || role === 'ministry'

export type ReportKey = 'summary' | 'enrollment' | 'attendance' | 'exams' | 'dropout' | 'teachers' | 'schools' | 'school'
export const REPORTS: Record<ReportKey, { label: string; about: string }> = {
  summary: { label: 'Education summary', about: 'Key figures, results by area and schools to support first.' },
  enrollment: { label: 'Enrollment', about: 'Girls and boys by area, grade and ownership.' },
  attendance: { label: 'Attendance', about: 'Attendance by area, month and grade, with the lowest schools.' },
  exams: { label: 'Exams and learning gaps', about: 'Pass rates by area, subject and grade, and the gap between girls and boys.' },
  dropout: { label: 'Dropouts and transfers', about: 'Who is leaving, where and why.' },
  teachers: { label: 'Teachers', about: 'Teacher numbers, qualifications and pupils per teacher.' },
  schools: { label: 'School list', about: 'Every school in the selection with all measures.' },
  school: { label: 'School report card', about: 'One school compared with its county and the country. Choose a school first.' },
}
