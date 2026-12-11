# Referência da API

Tudo é exportado por `sigaa-client`. Para a referência gerada do código:
`pnpm docs:api` (saída em `docs/api/`).

## Exportações

| Nome                  | Tipo                                                            |
| --------------------- | --------------------------------------------------------------- |
| `SigaaClient`         | classe                                                          |
| `CampusVirtualClient` | classe (Campus Virtual/Moodle)                                  |
| `Course`              | classe (criada por `getCourses`)                                |
| `CourseFile`          | classe (criada por `getFiles`)                                  |
| `NewsItem`            | classe (criada por `getNews`)                                   |
| `DEFAULT_BASE_URL`    | `'https://sig.ufsj.edu.br'`                                     |
| `CAMPUS_VIRTUAL_URL`  | `'https://campusvirtual.ufsj.edu.br/site/'`                     |
| `sortActivities`      | `(list: Activity[]) => Activity[]` (ordena no lugar, por prazo) |
| `VERSION`             | `string`                                                        |
| Erros                 | veja [Erros](erros.md)                                          |

## `SigaaClient`

```ts
new SigaaClient(options?: SigaaClientOptions)
```

| `SigaaClientOptions` | Tipo              | Padrão                        |
| -------------------- | ----------------- | ----------------------------- |
| `baseUrl`            | `string \| URL`   | `https://sig.ufsj.edu.br`     |
| `timeoutMs`          | `number`          | `30000`                       |
| `retries`            | `number` (só GET) | `2`                           |
| `retryDelayMs`       | `number`          | `300`                         |
| `userAgent`          | `string`          | `sigaa-client/<versão> (...)` |
| `fetch`              | `typeof fetch`    | `fetch` global                |

| Membro                    | Retorno                   | Descrição                                                                                                                            |
| ------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `isAuthenticated`         | `boolean`                 | Há sessão autenticada                                                                                                                |
| `login(credentials)`      | `Promise<void>`           | `Credentials = { username, password }`                                                                                               |
| `logout()`                | `Promise<void>`           | Encerra a sessão e limpa cookies                                                                                                     |
| `getProfile()`            | `Promise<Profile>`        | Perfil do discente                                                                                                                   |
| `getCourses(options?)`    | `Promise<Course[]>`       | `GetCoursesOptions = { period?: string; withDetails?: boolean }` (com `withDetails: true` devolve `{ courses, failures }`)           |
| `getEnrollment()`         | `Promise<Enrollment>`     | Atestado de matrícula: turmas com `status`, `type`, `room`, `professors`, `slots`, e `declaredTotal`                                 |
| `getActivities(options?)` | `Promise<ActivityResult>` | Provas, tarefas, questionários e enquetes das turmas; `GetActivitiesOptions = { period?: string }`. Veja [Atividades](atividades.md) |
| `teachers`                | `TeacherDirectory`        | `listUnits()` e `search(options?)`                                                                                                   |

`period`: omitido = período mais recente; `'2025.1'` = esse período; `'all'` = todos.

## `Course`

Propriedades: `code`, `name`, `section`, `period`, `schedule` (`string`),
`workloadHours` (`number \| undefined`).

| Método            | Retorno                                                            |
| ----------------- | ------------------------------------------------------------------ |
| `getLessons()`    | `Promise<Lesson[]>`                                                |
| `getNews()`       | `Promise<NewsItem[]>`                                              |
| `getFiles()`      | `Promise<CourseFile[]>`                                            |
| `getAttendance()` | `Promise<AttendanceReport>`                                        |
| `getGrades()`     | `Promise<GradeReport>`                                             |
| `getMembers()`    | `Promise<MemberList>`                                              |
| `getSyllabus()`   | `Promise<Syllabus>`                                                |
| `getActivities()` | `Promise<Activity[]>` (ordenado por prazo; lança no primeiro erro) |

## `CampusVirtualClient`

```ts
new CampusVirtualClient(options?: CampusVirtualClientOptions)
```

Aceita as opções de `SigaaClient` (`timeoutMs`, `retries`, `retryDelayMs`, `userAgent`), mais:

| `CampusVirtualClientOptions` | Tipo            | Padrão                                                    |
| ---------------------------- | --------------- | --------------------------------------------------------- |
| `baseUrl`                    | `string \| URL` | Moodle do semestre, descoberto em `CAMPUS_VIRTUAL_URL`    |
| `period`                     | `string`        | Semestre atual (o selecionado no portal); ex.: `'2026.1'` |
| `fetch`                      | `typeof fetch`  | `fetch` que completa a cadeia TLS do servidor             |

| Membro               | Retorno                   | Descrição                                                       |
| -------------------- | ------------------------- | --------------------------------------------------------------- |
| `isAuthenticated`    | `boolean`                 | Há token                                                        |
| `login(credentials)` | `Promise<void>`           | Mesmas credenciais do SIGAA; `AuthenticationError` se recusadas |
| `logout()`           | `Promise<void>`           | Descarta o token e os cookies locais                            |
| `getActivities()`    | `Promise<ActivityResult>` | Atividades de todos os cursos do semestre                       |

## `NewsItem` e `CourseFile`

| Membro                                       | Descrição                                       |
| -------------------------------------------- | ----------------------------------------------- |
| `NewsItem.title`, `NewsItem.date`            | `string`, `string` (ISO)                        |
| `NewsItem.read()`                            | `Promise<NewsContent>`                          |
| `CourseFile.title/description/lessonTopic`   | `string`                                        |
| `CourseFile.download(destination, options?)` | `Promise<DownloadResult>`                       |
| `CourseFile.open()`                          | resposta com `status`, `url`, `headers`, `body` |

```ts
interface DownloadOptions {
  onProgress?: (bytesWritten: number, totalBytes?: number) => void;
  overwrite?: boolean; // padrão false
}
interface DownloadResult {
  path: string;
  filename: string;
  bytes: number;
}
```

## Tipos de dados

```ts
interface Activity {
  source: 'sigaa' | 'campus-virtual';
  id: string; // estável e único entre as fontes
  kind: 'exam' | 'assignment' | 'quiz' | 'poll' | 'other';
  sourceType: string; // avaliacao, tarefa, questionario, enquete; ou o módulo do Moodle
  title: string;
  description: string; // texto simples
  course: ActivityCourse; // { id; code; name }
  opensAt?: string; // ISO com deslocamento: 2026-12-12T23:59:00-03:00
  dueAt?: string;
  closesAt?: string;
  allDay?: boolean;
  submitted?: boolean;
  url?: string;
}
interface ActivityResult {
  activities: Activity[];
  failures: ActivityFailure[]; // { source; courseId; section; code; message; parser?; structure? }
}

interface Profile {
  name: string;
  registration: string;
  program: string;
  shift?: string;
  level?: string;
  status?: string;
  institutionalEmail?: string;
  entryPeriod?: string;
  currentPeriod?: string;
  photoUrl?: URL;
  academicIndices: AcademicIndex[]; // { code: string; name?: string; value: number }
  curriculum: CurriculumProgress; // requiredPendingHours?, optionalPendingHours?,
  //   complementaryPendingHours?, totalHours?, completionPercent?
}

interface CourseInfo {
  code: string;
  name: string;
  section: string;
  period: string;
  workloadHours?: number;
  schedule: string;
}

interface AttendanceReport {
  days: AbsenceDay[]; // { date: string; // AAAA-MM-DD absences: number }
  totalAbsences: number;
  presencesRecorded?: number;
  classesWithRecord?: number;
  workloadClasses?: number;
  attendancePercent?: number;
  workloadAttendancePercent?: number;
}

interface GradeReport {
  units: GradeUnit[];
  makeUp?: number;
  finalGrade?: number;
  absences?: number;
  situation?: string;
}
interface GradeUnit {
  name: string;
  method: UnitMethod; // 'sum' | 'weighted-average' | 'arithmetic-average' | 'unknown'
  assessments: Assessment[]; // { code; name?; maxValue?; weight?; value? }
  value?: number;
}

interface Lesson {
  title: string;
  startDate?: Date;
  endDate?: Date;
  content: string;
  items: LessonItem[]; // { title; description }
}

interface NewsSummary {
  title: string;
  date: string; // ISO
}
interface NewsContent {
  title: string;
  publishedAt?: Date;
  text: string;
  html: string;
}
interface FileSummary {
  title: string;
  description: string;
  lessonTopic: string;
}

interface MemberList {
  teachers: TeacherMember[];
  students: StudentMember[];
}
interface TeacherMember {
  name: string;
  department?: string;
  formation?: string;
  email?: string;
  sections: string[];
  photoUrl?: URL;
}
interface StudentMember {
  name: string;
  registration?: string;
  program?: string;
  email?: string;
  section?: string;
  photoUrl?: URL;
}

interface Syllabus {
  methodology?: string;
  assessmentProcedures?: string;
  attendanceSchedule?: string;
  schedule: SyllabusScheduleEntry[]; // { startDate?; endDate?; description }
  evaluations: SyllabusEvaluation[]; // { date?; description }
  basicReferences: SyllabusReference[]; // { type; description }
  complementaryReferences: SyllabusReference[];
}

interface TeacherUnit {
  id: string;
  name: string;
}
interface TeacherResult {
  name: string;
  department: string;
  photoUrl?: URL;
  profileUrl?: URL;
}
interface TeacherSearchOptions {
  name?: string;
  unitId?: string;
}
```
