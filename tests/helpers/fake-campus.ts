/**
 * Campus Virtual (Moodle 4.0) falso, em memória. Reproduz o formato observado da API REST do
 * app Moodle; todos os dados são fictícios.
 */

export interface CampusRequest {
  method: string;
  url: URL;
  /** Corpo bruto, para conferir a codificação (UTF-8). */
  raw: string;
  body: URLSearchParams;
}

const TOKEN = 'tok-ficticio-123';
const USER_ID = 42;
const SITE = 'https://campusvirtual.ufsj.edu.br';

/** Igual ao Moodle real: `application/json` sem `charset`, corpo em UTF-8. */
const json = (data: unknown): Response =>
  new Response(Buffer.from(JSON.stringify(data), 'utf8'), {
    headers: { 'content-type': 'application/json' }
  });

const exception = (errorcode: string): Response =>
  json({
    exception: 'moodle_exception',
    errorcode,
    message: `Erro com dados do aluno: ${errorcode}`
  });

const sitePage = (): string => `<!DOCTYPE html><html><body>
<form method="POST" action="${SITE}/portal/2026_2/login/">
<select name="plataforma" id="plataforma" class="plataforma">
<option value="${SITE}/portal/2026_2/login/" selected>2026/2</option>
<option value="${SITE}/portal/2026_1/login/">2026/1</option>
<option value="${SITE}/portal/2023_1n/login/">2023/1</option>
<option value="https://outro.example.org/portal/2022_2/login/">2022/2</option>
</select></form></body></html>`;

const epoch = (iso: string): number => Date.parse(iso) / 1000;

const date = (dataid: string, iso: string) => ({
  label: 'Traduzido:',
  timestamp: epoch(iso),
  dataid
});

const module = (fields: Record<string, unknown>) => ({
  uservisible: true,
  visible: 1,
  dates: [],
  customdata: '""',
  ...fields,
  url: `${SITE}/portal/2026_2/mod/${String(fields.modname)}/view.php?id=${String(fields.id)}`
});

const CONTENTS: Record<number, unknown[]> = {
  10: [
    {
      name: 'Geral',
      modules: [
        module({ id: 90, instance: 9, modname: 'forum', name: 'Avisos' }),
        module({ id: 91, instance: 9, modname: 'resource', name: 'Plano de ensino' })
      ]
    },
    {
      name: 'Atividades',
      modules: [
        module({
          id: 100,
          instance: 1000,
          modname: 'assign',
          name: 'Lista 1 &amp; 2',
          dates: [
            date('allowsubmissionsfromdate', '2026-10-01T03:00:00Z'),
            date('duedate', '2026-10-16T02:59:00Z')
          ],
          customdata: JSON.stringify({ cutoffdate: String(epoch('2026-10-18T02:59:00Z')) })
        }),
        module({
          id: 101,
          instance: 1001,
          modname: 'quiz',
          name: 'Teste 1',
          dates: [
            date('timeopen', '2026-10-05T18:00:00Z'),
            date('timeclose', '2026-10-05T20:00:00Z')
          ]
        }),
        module({ id: 103, instance: 1003, modname: 'choice', name: 'Enquete de horários' }),
        module({
          id: 104,
          instance: 1004,
          modname: 'lesson',
          name: 'Lição',
          description: '<p>Estudar o capítulo 2.</p>',
          dates: [
            date('available', '2026-09-01T03:00:00Z'),
            date('deadline', '2026-09-10T03:00:00Z')
          ]
        }),
        module({
          id: 105,
          instance: 1005,
          modname: 'assign',
          name: 'Trabalho restrito',
          uservisible: false,
          dates: [date('duedate', '2026-12-01T03:00:00Z')]
        })
      ]
    }
  ],
  11: [
    {
      name: 'Geral',
      modules: [
        module({
          id: 110,
          instance: 1100,
          modname: 'assign',
          name: 'Relatório',
          dates: [date('duedate', '2026-11-10T02:59:00Z')],
          customdata: JSON.stringify({ cutoffdate: String(epoch('2026-11-12T02:59:00Z')) })
        }),
        module({
          id: 111,
          instance: 1101,
          modname: 'assign',
          name: 'Projeto em grupo',
          dates: [date('duedate', '2026-11-20T02:59:00Z')]
        })
      ]
    }
  ]
};

const STATUS: Record<number, unknown> = {
  1000: { lastattempt: { submissionsenabled: true, submission: { status: 'submitted' } } },
  // Prorrogação individual depois da data de corte.
  1100: {
    lastattempt: {
      submissionsenabled: true,
      extensionduedate: epoch('2026-11-15T02:59:00Z'),
      submission: { status: 'new' }
    }
  },
  // Envio feito por um colega do grupo: vale `teamsubmission`.
  1101: {
    lastattempt: {
      submissionsenabled: true,
      submission: { status: 'new' },
      teamsubmission: { status: 'submitted' }
    }
  }
};

export function fakeCampus() {
  const requests: CampusRequest[] = [];
  const state = { tokenValid: true, failing: new Map<string, string>(), html: new Set<string>() };

  const ws = (fn: string, body: URLSearchParams): Response => {
    if (body.get('wstoken') !== TOKEN || !state.tokenValid) return exception('invalidtoken');
    const failing = state.failing.get(fn);
    if (failing) return exception(failing);
    if (state.html.has(fn)) return new Response('<html>erro</html>', { status: 200 });
    const list = (name: string) =>
      [...body.entries()].filter(([k]) => k.startsWith(`${name}[`)).map(([, v]) => Number(v));
    switch (fn) {
      case 'core_webservice_get_site_info':
        return json({ userid: USER_ID, username: 'aluno', fullname: 'ALUNA FICTÍCIA' });
      case 'core_enrol_get_users_courses':
        if (body.get('userid') !== String(USER_ID)) return exception('invalidparameter');
        return json([
          { id: 10, shortname: 'G0001', fullname: 'CÁLCULO I - Turma: G0001', visible: 1 },
          {
            id: 11,
            shortname: 'G0002',
            fullname: 'FÍSICA &amp; LABORATÓRIO - Turma: G0002',
            visible: 1
          },
          { id: 12, shortname: 'G0003', fullname: 'OCULTA - Turma: G0003', visible: 0 }
        ]);
      case 'core_course_get_contents': {
        const contents = CONTENTS[Number(body.get('courseid'))];
        return contents ? json(contents) : exception('requireloginerror');
      }
      case 'mod_assign_get_assignments':
        return json({
          courses: list('courseids').map((id) => ({
            id,
            assignments:
              id === 10
                ? [{ id: 1000, cmid: 100, intro: '<p>Resolva a lista.</p><p>Envie em PDF.</p>' }]
                : [{ id: 1100, cmid: 110, intro: '' }]
          })),
          warnings: []
        });
      case 'mod_quiz_get_quizzes_by_courses':
        return json({
          quizzes: [{ id: 1001, coursemodule: 101, intro: '<p>Duração: 60 minutos.</p>' }]
        });
      case 'mod_choice_get_choices_by_courses':
        return json({ choices: [{ id: 1003, coursemodule: 103, intro: 'Escolha um horário.' }] });
      case 'mod_assign_get_submission_status':
        return json(
          STATUS[Number(body.get('assignid'))] ?? { lastattempt: { submissionsenabled: false } }
        );
      case 'mod_quiz_get_user_attempts':
        return json({ attempts: body.get('status') === 'finished' ? [] : [{ id: 1 }] });
      default:
        return exception('invalidrecord');
    }
  };

  const handler = (input: URL | string | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    const raw = typeof init?.body === 'string' ? init.body : '';
    const body = new URLSearchParams(raw);
    requests.push({ method, url, raw, body });
    if (method === 'GET' && url.pathname === '/site/') {
      return Promise.resolve(
        new Response(sitePage(), { headers: { 'content-type': 'text/html; charset=utf-8' } })
      );
    }
    const instance = /^\/portal\/(2026_2|2023_1n)\//.exec(url.pathname)?.[1];
    if (method === 'POST' && instance && url.pathname.endsWith('/login/token.php')) {
      const ok = body.get('username') === 'aluno' && body.get('password') === 'senha-ç';
      return Promise.resolve(
        json(
          ok && body.get('service') === 'moodle_mobile_app'
            ? { token: TOKEN, privatetoken: 'privado' }
            : { error: 'Nome de usuário ou senha errados: aluno', errorcode: 'invalidlogin' }
        )
      );
    }
    if (method === 'POST' && instance && url.pathname.endsWith('/webservice/rest/server.php')) {
      return Promise.resolve(ws(body.get('wsfunction') ?? '', body));
    }
    return Promise.resolve(new Response('não encontrado', { status: 404 }));
  };

  return {
    fetch: handler,
    requests,
    token: TOKEN,
    /** Revoga o token (o Moodle responde `invalidtoken`). */
    expireToken: () => (state.tokenValid = false),
    /** Faz a função `fn` responder com a exceção `errorcode`. */
    failFunction: (fn: string, errorcode: string) => state.failing.set(fn, errorcode),
    /** Faz a função `fn` responder HTML em vez de JSON. */
    htmlFunction: (fn: string) => state.html.add(fn),
    /** Funções chamadas, na ordem. */
    get calls() {
      return requests.map((r) => r.body.get('wsfunction')).filter((fn) => fn !== null);
    }
  };
}
