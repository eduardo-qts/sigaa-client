import { X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import { describe, expect, it } from 'vitest';
import { RNP_INTERMEDIATE } from '../../src/campus/tls.js';
import {
  AuthenticationError,
  CampusVirtualClient,
  NotAuthenticatedError,
  NotFoundError,
  SessionExpiredError,
  UnexpectedPageError,
  type CampusVirtualClientOptions
} from '../../src/index.js';
import { fakeCampus } from '../helpers/fake-campus.js';

const MOODLE = 'https://campusvirtual.ufsj.edu.br/portal/2026_2/';

async function loggedIn(options: CampusVirtualClientOptions = {}) {
  const server = fakeCampus();
  const client = new CampusVirtualClient({ fetch: server.fetch, retryDelayMs: 1, ...options });
  await client.login({ username: 'aluno', password: 'senha-ç' });
  return { server, client };
}

describe('login no Campus Virtual', () => {
  it('descobre o Moodle do semestre atual e envia o formulário em UTF-8', async () => {
    const { server, client } = await loggedIn();
    expect(client.isAuthenticated).toBe(true);
    expect(server.requests[0]?.url.href).toBe('https://campusvirtual.ufsj.edu.br/site/');
    const token = server.requests.find((r) => r.url.pathname.endsWith('/token.php'))!;
    expect(token.url.href).toBe(`${MOODLE}login/token.php`);
    expect(token.raw).toContain('password=senha-%C3%A7');
    expect(token.raw).toContain('service=moodle_mobile_app');
  });

  it('usa o semestre pedido, mesmo com caminho fora do padrão', async () => {
    const { server } = await loggedIn({ period: '2023.1' });
    expect(server.requests.at(-1)?.url.pathname).toBe('/portal/2023_1n/webservice/rest/server.php');
  });

  it('com baseUrl, não consulta a lista de semestres', async () => {
    const { server } = await loggedIn({ baseUrl: MOODLE.slice(0, -1) });
    expect(server.requests[0]?.url.href).toBe(`${MOODLE}login/token.php`);
  });

  it('semestre inexistente ou fora do domínio é erro claro', async () => {
    const server = fakeCampus();
    const login = (period: string) =>
      new CampusVirtualClient({ fetch: server.fetch, period }).login({
        username: 'aluno',
        password: 'senha-ç'
      });
    await expect(login('2019.1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(login('2022.2')).rejects.toBeInstanceOf(UnexpectedPageError);
    expect(server.requests.some((r) => r.url.hostname !== 'campusvirtual.ufsj.edu.br')).toBe(false);
  });

  it('credencial inválida vira AuthenticationError sem repetir o usuário', async () => {
    const client = new CampusVirtualClient({ fetch: fakeCampus().fetch });
    const error: unknown = await client
      .login({ username: 'aluno', password: 'errada' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthenticationError);
    expect((error as Error).message).not.toContain('aluno');
    expect(client.isAuthenticated).toBe(false);
  });

  it('exige login e logout descarta o token', async () => {
    const server = fakeCampus();
    const client = new CampusVirtualClient({ fetch: server.fetch });
    await expect(client.getActivities()).rejects.toBeInstanceOf(NotAuthenticatedError);
    expect(server.requests).toHaveLength(0);
    await client.login({ username: 'aluno', password: 'senha-ç' });
    await client.logout();
    expect(client.isAuthenticated).toBe(false);
    await expect(client.getActivities()).rejects.toBeInstanceOf(NotAuthenticatedError);
  });
});

describe('CampusVirtualClient.getActivities', () => {
  it('padroniza tarefas, questionários, enquetes e módulos com datas, por prazo', async () => {
    const { server, client } = await loggedIn();
    const { activities, failures } = await client.getActivities();
    expect(failures).toEqual([]);
    expect(activities.map((a) => a.id)).toEqual([
      'campus-virtual:2026_2:104',
      'campus-virtual:2026_2:101',
      'campus-virtual:2026_2:100',
      'campus-virtual:2026_2:110',
      'campus-virtual:2026_2:111',
      'campus-virtual:2026_2:105',
      'campus-virtual:2026_2:103'
    ]);
    const byId = (cmid: number) => activities.find((a) => a.id === `campus-virtual:2026_2:${cmid}`);
    expect(byId(100)).toEqual({
      source: 'campus-virtual',
      id: 'campus-virtual:2026_2:100',
      kind: 'assignment',
      sourceType: 'assign',
      title: 'Lista 1 & 2',
      description: 'Resolva a lista.\nEnvie em PDF.',
      course: { id: '2026_2:10', code: 'G0001', name: 'CÁLCULO I' },
      opensAt: '2026-10-01T00:00:00-03:00',
      dueAt: '2026-10-15T23:59:00-03:00',
      closesAt: '2026-10-17T23:59:00-03:00',
      submitted: true,
      url: `${MOODLE}mod/assign/view.php?id=100`
    });
    expect(byId(101)).toMatchObject({
      kind: 'quiz',
      description: 'Duração: 60 minutos.',
      opensAt: '2026-10-05T15:00:00-03:00',
      dueAt: '2026-10-05T17:00:00-03:00',
      submitted: false
    });
    expect(byId(103)).toMatchObject({ kind: 'poll', description: 'Escolha um horário.' });
    expect(byId(103)).not.toHaveProperty('dueAt');
    expect(byId(104)).toMatchObject({ kind: 'other', description: 'Estudar o capítulo 2.' });
    // Prorrogação individual: novo prazo, sem a data de corte.
    expect(byId(110)).toMatchObject({ dueAt: '2026-11-14T23:59:00-03:00', submitted: false });
    expect(byId(110)).not.toHaveProperty('closesAt');
    expect(byId(110)?.course.name).toBe('FÍSICA & LABORATÓRIO');
    // Em grupo, vale o envio do grupo.
    expect(byId(111)).toMatchObject({ submitted: true });
    // Restrito ao aluno: entra com as datas, sem consultar o status.
    expect(byId(105)).not.toHaveProperty('submitted');
    const statusCalls = server.requests.filter(
      (r) => r.body.get('wsfunction') === 'mod_assign_get_submission_status'
    );
    expect(statusCalls.map((r) => r.body.get('assignid'))).toEqual(['1000', '1100', '1101']);
    // Curso oculto não é consultado; o token não vai na URL.
    expect(server.requests.some((r) => r.body.get('courseid') === '12')).toBe(false);
    expect(server.requests.some((r) => r.url.href.includes(server.token))).toBe(false);
  });

  it('isola falhas por etapa sem expor a mensagem do Moodle', async () => {
    const { server, client } = await loggedIn();
    server.failFunction('mod_assign_get_submission_status', 'nopermissions');
    server.htmlFunction('mod_quiz_get_quizzes_by_courses');
    const { activities, failures } = await client.getActivities();
    expect(activities).toHaveLength(7);
    expect(activities.find((a) => a.sourceType === 'quiz')?.description).toBe('');
    expect(failures.map((f) => `${f.section} ${f.code}`)).toEqual([
      'descriptions:quiz UNEXPECTED_PAGE',
      'status:100 ACCESS_DENIED',
      'status:110 ACCESS_DENIED',
      'status:111 ACCESS_DENIED'
    ]);
    expect(failures[0]).toMatchObject({ courseId: '', parser: 'mod_quiz_get_quizzes_by_courses' });
    expect(failures[1]).toMatchObject({ source: 'campus-virtual', courseId: '2026_2:10' });
    const text = JSON.stringify(failures);
    expect(text).not.toContain('dados do aluno');
    expect(text).not.toContain(server.token);
  });

  it('token revogado lança SessionExpiredError e encerra a sessão local', async () => {
    const { server, client } = await loggedIn();
    server.expireToken();
    const error: unknown = await client.getActivities().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SessionExpiredError);
    expect((error as Error).message).toContain('Campus Virtual');
    expect(client.isAuthenticated).toBe(false);
  });
});

describe('cadeia TLS do Campus Virtual', () => {
  it('a intermediária embutida é a da RNP, emitida por uma raiz que o Node já confia', () => {
    const intermediate = new X509Certificate(RNP_INTERMEDIATE);
    expect(intermediate.fingerprint256).toBe(
      'E1:07:47:D4:DA:7B:AB:09:CB:A9:95:2F:01:9D:35:34:CB:9F:BA:07:0B:F1:3D:87:91:B1:69:9C:D2:FF:59:DD'
    );
    expect(intermediate.ca).toBe(true);
    const root = rootCertificates
      .map((pem) => new X509Certificate(pem))
      .find((cert) => intermediate.checkIssued(cert));
    expect(root?.subject).toContain('GlobalSign Root R46');
    expect(intermediate.verify(root!.publicKey)).toBe(true);
  });
});
