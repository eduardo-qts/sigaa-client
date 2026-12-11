import { load } from 'cheerio';
import {
  compact,
  failureOf,
  sortActivities,
  type Activity,
  type ActivityCourse,
  type ActivityFailure,
  type ActivityKind,
  type ActivityResult
} from '../activities.js';
import type { Credentials, SigaaClientOptions } from '../client.js';
import {
  AccessDeniedError,
  AuthenticationError,
  NetworkError,
  NotAuthenticatedError,
  NotFoundError,
  SessionExpiredError,
  UnexpectedPageError,
  type SigaaError
} from '../errors.js';
import { CookieJar } from '../http/cookie-jar.js';
import { defaultUserAgent, HttpClient, type HttpResponse } from '../http/http-client.js';
import { htmlToText, toZonedIso } from '../util/text.js';
import { campusFetch } from './tls.js';

/** Portal do Campus Virtual da UFSJ, com a lista de semestres (cada semestre é um Moodle à parte). */
export const CAMPUS_VIRTUAL_URL = 'https://campusvirtual.ufsj.edu.br/site/';

export interface CampusVirtualClientOptions extends Omit<SigaaClientOptions, 'baseUrl' | 'fetch'> {
  /**
   * Moodle do semestre, ex.: `https://campusvirtual.ufsj.edu.br/portal/2026_2/`. Padrão: o
   * semestre `period` (ou o atual) da lista em {@link CAMPUS_VIRTUAL_URL}, descoberto no login.
   */
  baseUrl?: string | URL;
  /** Semestre a usar quando `baseUrl` é omitido, no formato do SIGAA (`'2026.2'`). Padrão: o atual. */
  period?: string;
  /** Implementação de `fetch`. Padrão: uma que completa a cadeia TLS do servidor (veja `docs/ufsj.md`). */
  fetch?: typeof globalThis.fetch;
}

type Args = Record<string, string | number | readonly (string | number)[]>;

interface MoodleCourse {
  id: number;
  shortname: string;
  fullname: string;
  visible?: number;
}

interface MoodleModule {
  id: number;
  name: string;
  instance: number;
  modname: string;
  url?: string;
  uservisible?: boolean;
  description?: string;
  /** JSON em texto; no `assign` traz a data de corte, que não vem em `dates`. */
  customdata?: string;
  /** Datas já com as exceções do aluno aplicadas. `label` vem traduzido: use `dataid`. */
  dates?: { dataid?: string | null; timestamp: number }[];
}

interface Intro {
  cmid?: number;
  coursemodule?: number;
  intro?: string;
}

interface AssignStatus {
  lastattempt?: {
    submissionsenabled?: boolean;
    extensionduedate?: number | null;
    submission?: { status?: string };
    teamsubmission?: { status?: string };
  };
}

const KINDS: Partial<Record<string, ActivityKind>> = {
  assign: 'assignment',
  workshop: 'assignment',
  quiz: 'quiz',
  choice: 'poll',
  feedback: 'poll'
};

// `dataid` das datas de cada módulo do Moodle 4 (mod/*/classes/dates.php).
const OPENS = new Set([
  'allowsubmissionsfromdate',
  'timeopen',
  'available',
  'submissionstart',
  'timeavailablefrom',
  'openingtime'
]);
const DUES = new Set([
  'duedate',
  'timeclose',
  'deadline',
  'submissionend',
  'timeavailableto',
  'closingtime'
]);
const CUTOFFS = new Set(['cutoffdate']);

/** Função que traz a descrição (`intro`) de cada tipo; os demais usam a exibida no curso. */
const INTROS: Partial<Record<string, readonly [string, (data: unknown) => Intro[]]>> = {
  assign: [
    'mod_assign_get_assignments',
    (data) =>
      (data as { courses?: { assignments?: Intro[] }[] }).courses?.flatMap(
        (course) => course.assignments ?? []
      ) ?? []
  ],
  quiz: [
    'mod_quiz_get_quizzes_by_courses',
    (data) => (data as { quizzes?: Intro[] }).quizzes ?? []
  ],
  forum: [
    'mod_forum_get_forums_by_courses',
    (data) => (Array.isArray(data) ? (data as Intro[]) : [])
  ],
  choice: [
    'mod_choice_get_choices_by_courses',
    (data) => (data as { choices?: Intro[] }).choices ?? []
  ]
};

const isException = (data: unknown): data is { exception: string; errorcode?: string } =>
  typeof data === 'object' && data !== null && 'exception' in data;

/** Base do Moodle sempre com `/` no fim, para `new URL('login/token.php', base)`. */
function asBase(url: string | URL, relativeTo?: URL): URL {
  const base = new URL(url, relativeTo);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return base;
}

const iso = (seconds: number | undefined): string | undefined =>
  seconds ? toZonedIso(seconds * 1000) : undefined;

function cutoffOf(customdata: string | undefined): number | undefined {
  try {
    const data = JSON.parse(customdata ?? 'null') as { cutoffdate?: unknown } | null;
    return Number(data?.cutoffdate) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Cliente do Campus Virtual (Moodle) da UFSJ, com as mesmas credenciais do SIGAA. Usa a API
 * oficial do aplicativo Moodle (token), não o HTML. Cada instância acessa um semestre.
 */
export class CampusVirtualClient {
  private readonly http: HttpClient;
  private readonly period: string | undefined;
  private base: URL | undefined;
  private token: string | undefined;
  private userId = 0;

  constructor(options: CampusVirtualClientOptions = {}) {
    this.period = options.period;
    if (options.baseUrl !== undefined) this.base = asBase(options.baseUrl);
    this.http = new HttpClient({
      baseUrl: this.base ?? new URL(CAMPUS_VIRTUAL_URL),
      fetch: options.fetch ?? campusFetch,
      jar: new CookieJar(),
      timeoutMs: options.timeoutMs ?? 30_000,
      retries: options.retries ?? 2,
      retryDelayMs: options.retryDelayMs ?? 300,
      userAgent: options.userAgent ?? defaultUserAgent,
      formCharset: 'utf-8'
    });
  }

  get isAuthenticated(): boolean {
    return this.token !== undefined;
  }

  /** Obtém o token do app Moodle. Lança `AuthenticationError` se as credenciais forem recusadas. */
  async login({ username, password }: Credentials): Promise<void> {
    if (!username || !password) throw new AuthenticationError('Informe usuário e senha.');
    this.token = undefined;
    const base = (this.base ??= await this.discover());
    const response = await this.http.post(new URL('login/token.php', base), [
      ['username', username],
      ['password', password],
      ['service', 'moodle_mobile_app']
    ]);
    const data = this.json(response, 'login') as { token?: string; errorcode?: string };
    if (!data.token) {
      // A mensagem do Moodle pode repetir o usuário: só o código entra no erro.
      const path = response.url.pathname;
      if (data.errorcode === 'invalidlogin') throw new AuthenticationError(undefined, { path });
      if (data.errorcode === 'sitemaintenance') {
        throw new NetworkError('O Campus Virtual está em manutenção.', { path });
      }
      throw new AccessDeniedError(
        `O Campus Virtual recusou o login (${data.errorcode ?? 'sem código'}).`,
        { path }
      );
    }
    this.token = data.token;
    try {
      const { userid } = await this.call<{ userid?: number }>('core_webservice_get_site_info');
      if (!userid) throw new UnexpectedPageError('O Campus Virtual não informou o usuário.');
      this.userId = userid;
    } catch (error) {
      this.token = undefined;
      throw error;
    }
  }

  /** Descarta o token e os cookies locais (o Moodle reaproveita o mesmo token no próximo login). */
  logout(): Promise<void> {
    this.token = undefined;
    this.userId = 0;
    this.http.clearCookies();
    return Promise.resolve();
  }

  /**
   * Tarefas, questionários, enquetes e demais módulos com datas de todos os cursos do semestre,
   * padronizados e ordenados por prazo. Uma parte que falha vira `failures`; token expirado lança.
   */
  // ponytail: chamadas em série (~3 por curso + 1 por tarefa/questionário). Teto: semestres
  // com dezenas de atividades ficam lentos; saída: paralelizar com limite (ex.: 4 por vez).
  async getActivities(): Promise<ActivityResult> {
    if (!this.token || !this.base) throw new NotAuthenticatedError();
    const instance = this.base.pathname.split('/').filter(Boolean).at(-1) ?? this.base.hostname;
    const failures: ActivityFailure[] = [];
    const fail = (courseId: string, section: string, error: unknown): void => {
      failures.push({ source: 'campus-virtual', courseId, section, ...failureOf(error) });
    };

    const courses = await this.call<MoodleCourse[]>('core_enrol_get_users_courses', {
      userid: this.userId
    });
    const found: { course: ActivityCourse; courseId: number; module: MoodleModule }[] = [];
    for (const { id, shortname, fullname, visible } of courses) {
      if (visible === 0) continue; // Curso oculto pelo docente: o aluno não tem acesso.
      const course = {
        id: `${instance}:${id}`,
        code: shortname,
        name: htmlToText(fullname).replace(/\s+-\s+Turma:\s*\S+$/i, '')
      };
      try {
        const sections = await this.call<{ modules: MoodleModule[] }[]>(
          'core_course_get_contents',
          {
            courseid: id
          }
        );
        for (const module of sections.flatMap((section) => section.modules)) {
          if (module.dates?.length || KINDS[module.modname])
            found.push({ course, courseId: id, module });
        }
      } catch (error) {
        fail(course.id, 'contents', error);
      }
    }

    const intros = new Map<number, string>();
    for (const modname of new Set(found.map(({ module }) => module.modname))) {
      const source = INTROS[modname];
      if (!source) continue;
      const courseids = [
        ...new Set(found.filter((f) => f.module.modname === modname).map((f) => f.courseId))
      ];
      try {
        for (const item of source[1](await this.call(source[0], { courseids }))) {
          const cmid = item.cmid ?? item.coursemodule;
          if (cmid !== undefined && item.intro) intros.set(cmid, htmlToText(item.intro));
        }
      } catch (error) {
        fail('', `descriptions:${modname}`, error);
      }
    }

    const activities: Activity[] = [];
    for (const { course, module } of found) {
      const at = (ids: Set<string>): number | undefined =>
        module.dates?.find((date) => ids.has(date.dataid ?? ''))?.timestamp;
      const activity = compact<Activity>({
        source: 'campus-virtual',
        id: `campus-virtual:${instance}:${module.id}`,
        kind: KINDS[module.modname] ?? 'other',
        sourceType: module.modname,
        title: htmlToText(module.name),
        description: intros.get(module.id) ?? htmlToText(module.description ?? ''),
        course,
        opensAt: iso(at(OPENS)),
        dueAt: iso(at(DUES)),
        closesAt: iso(at(CUTOFFS) ?? cutoffOf(module.customdata)),
        url: module.url
      });
      // Módulo restrito (`uservisible: false`): aparece com as datas, mas o status é negado.
      if (module.uservisible !== false) {
        try {
          await this.addStatus(activity, module);
        } catch (error) {
          fail(course.id, `status:${module.id}`, error);
        }
      }
      activities.push(activity);
    }
    return { activities: sortActivities(activities), failures };
  }

  /** `submitted` de tarefas e questionários, e a prorrogação de prazo dada ao aluno. */
  private async addStatus(activity: Activity, module: MoodleModule): Promise<void> {
    if (module.modname === 'quiz') {
      const { attempts } = await this.call<{ attempts?: unknown[] }>('mod_quiz_get_user_attempts', {
        quizid: module.instance,
        status: 'finished'
      });
      activity.submitted = (attempts?.length ?? 0) > 0;
    } else if (module.modname === 'assign') {
      const { lastattempt } = await this.call<AssignStatus>('mod_assign_get_submission_status', {
        assignid: module.instance
      });
      if (!lastattempt?.submissionsenabled) return; // Entrega fora do Moodle: status desconhecido.
      // Em grupo, vale o envio do grupo; `draft` é rascunho ainda não enviado para avaliação.
      activity.submitted =
        (lastattempt.teamsubmission ?? lastattempt.submission)?.status === 'submitted';
      if (lastattempt.extensionduedate) {
        activity.dueAt = toZonedIso(lastattempt.extensionduedate * 1000);
        delete activity.closesAt; // A prorrogação vale também além da data de corte.
      }
    }
  }

  /** Chama uma função do web service; argumentos em lista viram `nome[0]`, `nome[1]`... */
  private async call<T>(fn: string, args: Args = {}): Promise<T> {
    if (!this.token || !this.base) throw new NotAuthenticatedError();
    const fields: [string, string][] = [
      ['wstoken', this.token],
      ['wsfunction', fn],
      ['moodlewsrestformat', 'json']
    ];
    for (const [key, value] of Object.entries(args)) {
      if (typeof value === 'object')
        value.forEach((item, i) => fields.push([`${key}[${i}]`, String(item)]));
      else fields.push([key, String(value)]);
    }
    const response = await this.http.post(new URL('webservice/rest/server.php', this.base), fields);
    const data = this.json(response, fn);
    if (isException(data)) throw this.toError(data.errorcode, fn, response.url.pathname);
    return data as T;
  }

  /** Exceção do Moodle em erro da biblioteca. A mensagem do Moodle não é usada (pode ter dados). */
  private toError(code: string | undefined, fn: string, path: string): SigaaError {
    switch (code) {
      case 'invalidtoken':
        this.token = undefined;
        return new SessionExpiredError(
          { path },
          'A sessão do Campus Virtual expirou. Faça login novamente.'
        );
      case 'sitemaintenance':
        return new NetworkError('O Campus Virtual está em manutenção.', { path });
      case 'requireloginerror':
      case 'nopermissions':
      case 'accessexception':
      case 'notingroup':
        return new AccessDeniedError(`O Campus Virtual negou acesso a ${fn} (${code}).`, { path });
      default: {
        const error = new UnexpectedPageError(
          `O Campus Virtual recusou ${fn} (${code ?? 'sem código'}).`,
          { path }
        );
        error.parser = fn;
        return error;
      }
    }
  }

  private json(response: HttpResponse, what: string): unknown {
    const path = response.url.pathname;
    if (response.status >= 500) {
      throw new NetworkError(`O Campus Virtual respondeu ${response.status}.`, { path });
    }
    if (response.status === 404) {
      throw new NotFoundError('Endereço do Campus Virtual não encontrado; confira `baseUrl`.', {
        path
      });
    }
    try {
      return JSON.parse(response.body);
    } catch {
      // Sem `cause`: a mensagem do JSON.parse inclui um trecho do corpo.
      const error = new UnexpectedPageError('O Campus Virtual não respondeu em JSON.', { path });
      error.parser = what;
      throw error;
    }
  }

  /** Moodle do semestre pedido (ou o selecionado, o atual) na lista do portal. */
  private async discover(): Promise<URL> {
    const site = new URL(CAMPUS_VIRTUAL_URL);
    const response = await this.http.get(site);
    const path = response.url.pathname;
    if (response.status >= 400) {
      throw new NetworkError(`O Campus Virtual respondeu ${response.status}.`, { path });
    }
    const $ = load(response.body);
    const options = $('select[name="plataforma"] option').toArray();
    if (options.length === 0) {
      throw new UnexpectedPageError('Lista de semestres não encontrada; informe `baseUrl`.', {
        path
      });
    }
    const wanted = this.period?.replace('.', '/');
    const option = wanted
      ? options.find((el) => $(el).text().trim() === wanted)
      : (options.find((el) => $(el).is('[selected]')) ?? options[0]);
    const value = option ? $(option).attr('value') : undefined;
    if (!value) {
      throw new NotFoundError(`Semestre ${wanted ?? ''} não encontrado no Campus Virtual.`, {
        path
      });
    }
    // O caminho nem sempre segue o padrão (2023/1 é `/portal/2023_1n/`): vale o da lista.
    const base = asBase(value.replace(/login\/?$/, ''), site);
    if (base.origin !== site.origin) {
      throw new UnexpectedPageError('Semestre aponta para fora do Campus Virtual.', { path });
    }
    return base;
  }
}
