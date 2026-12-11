import { describe, expect, it } from 'vitest';
import { sortActivities, type Activity } from '../../src/activities.js';
import { SessionExpiredError, SigaaClient, UnexpectedPageError } from '../../src/index.js';
import { Page } from '../../src/page.js';
import { parseExams, parsePolls, parseQuizzes, parseTasks } from '../../src/parsers/activities.js';
import { htmlToText, parseBrZoned, parseTimes, toZonedIso } from '../../src/util/text.js';
import {
  courseSection,
  emptyActivitiesBody,
  examsBody,
  pollsBody,
  quizzesBody,
  tasksBody
} from '../fixtures/pages.js';
import { fakeSigaa, type FakeSigaaOptions } from '../helpers/fake-sigaa.js';

const pageOf = (body: string): Page =>
  new Page(
    new URL('https://sig.ufsj.edu.br/sigaa/ava/index.jsf'),
    200,
    courseSection('AAA0001', body)
  );

describe('datas com fuso', () => {
  it('formata instantes no horário de São Paulo, com deslocamento', () => {
    expect(toZonedIso(Date.UTC(2026, 11, 13, 2, 59))).toBe('2026-12-12T23:59:00-03:00');
  });

  it('lê datas e horas do SIGAA sem depender do fuso da máquina', () => {
    expect(parseBrZoned('de 24/03/2026 às 00h00 a 07/04/2026 às 23h59')).toEqual([
      '2026-03-24T00:00:00-03:00',
      '2026-04-07T23:59:00-03:00'
    ]);
    expect(parseBrZoned('20/05/2026 23:59')).toEqual(['2026-05-20T23:59:00-03:00']);
    // Horário de verão (até 2019): o deslocamento vem do fuso, não é fixo.
    expect(parseBrZoned('15/01/2018 12:00')).toEqual(['2018-01-15T12:00:00-02:00']);
  });

  it('descarta datas e horas impossíveis', () => {
    expect(parseBrZoned('31/02/2026, 10/13/2026, 00/01/2026 e 01/01/2026 25:00')).toEqual([]);
  });

  it('lê horários em texto livre', () => {
    expect(parseTimes('13:15 às 15:05')).toEqual(['13:15', '15:05']);
    expect(parseTimes('19h')).toEqual(['19:00']);
    expect(parseTimes('das 8h30 às 10 h')).toEqual(['08:30', '10:00']);
    expect(parseTimes('a combinar')).toEqual([]);
  });

  it('converte HTML em texto simples', () => {
    expect(htmlToText('<p>A &amp; B</p><p>C<br>D</p><script>x()</script>')).toBe('A & B\nC\nD');
  });
});

describe('parsers das seções de atividades', () => {
  it('provas: início, fim e dia inteiro quando não há hora', () => {
    const exams = parseExams(
      pageOf(
        examsBody([
          { date: '20/10/2026', time: '19:00 às 20:40', title: 'Prova 1', id: '501' },
          { date: '10/12/2026', time: 'a combinar', title: 'Exame especial' }
        ])
      )
    );
    expect(exams).toEqual([
      {
        sigaaId: '501',
        kind: 'exam',
        title: 'Prova 1',
        description: '',
        opensAt: '2026-10-20T19:00:00-03:00',
        dueAt: '2026-10-20T19:00:00-03:00',
        closesAt: '2026-10-20T20:40:00-03:00'
      },
      {
        kind: 'exam',
        title: 'Exame especial',
        description: '',
        opensAt: '2026-12-10T00:00:00-03:00',
        dueAt: '2026-12-10T00:00:00-03:00',
        allDay: true
      }
    ]);
  });

  it('tarefas: período de entrega, descrição sem o anexo e situação do envio', () => {
    const tasks = parseTasks(
      pageOf(
        tasksBody([
          {
            title: 'Lista 1',
            period: 'de 01/10/2026 às 00h00 a 15/10/2026 às 23h59',
            description: '<p>Resolver os exercícios.</p><p>Entregar em PDF.</p>',
            id: '601',
            canSend: true,
            sent: true,
            attachment: true
          },
          {
            title: 'Relatório',
            period: '30/11/2026 18:00',
            description: 'Texto.',
            id: '602',
            canSend: true,
            sent: false
          }
        ])
      )
    );
    expect(tasks).toEqual([
      {
        sigaaId: '601',
        kind: 'assignment',
        title: 'Lista 1',
        description: 'Resolver os exercícios.\nEntregar em PDF.',
        opensAt: '2026-10-01T00:00:00-03:00',
        dueAt: '2026-10-15T23:59:00-03:00',
        submitted: true
      },
      {
        sigaaId: '602',
        kind: 'assignment',
        title: 'Relatório',
        description: 'Texto.',
        dueAt: '2026-11-30T18:00:00-03:00',
        submitted: false
      }
    ]);
  });

  it('questionários: início e fim', () => {
    expect(
      parseQuizzes(
        pageOf(
          quizzesBody([
            { title: 'Q1', start: '05/10/2026 08:00', end: '06/10/2026 23:59', id: '701' }
          ])
        )
      )
    ).toEqual([
      {
        sigaaId: '701',
        kind: 'quiz',
        title: 'Q1',
        description: '',
        opensAt: '2026-10-05T08:00:00-03:00',
        dueAt: '2026-10-06T23:59:00-03:00'
      }
    ]);
  });

  it('enquetes: descarta o usuário (CPF) de quem criou', () => {
    const polls = parsePolls(
      pageOf(
        pollsBody([
          {
            question: 'Dia da prova?',
            author: '12345678900',
            createdAt: '01/09/2026',
            deadline: '05/09/2026 23:59',
            id: '801'
          }
        ])
      )
    );
    expect(polls).toEqual([
      {
        sigaaId: '801',
        kind: 'poll',
        title: 'Dia da prova?',
        description: '',
        opensAt: '2026-09-01T00:00:00-03:00',
        dueAt: '2026-09-05T23:59:00-03:00'
      }
    ]);
    expect(JSON.stringify(polls)).not.toContain('12345678900');
  });

  it('seção vazia é lista vazia; página sem a seção é erro', () => {
    expect(parseExams(pageOf(emptyActivitiesBody('Datas de Avaliações')))).toEqual([]);
    expect(parseTasks(pageOf(emptyActivitiesBody('Tarefas')))).toEqual([]);
    expect(parseQuizzes(pageOf(emptyActivitiesBody('Questionários')))).toEqual([]);
    expect(parsePolls(pageOf(emptyActivitiesBody('Enquetes')))).toEqual([]);
    expect(() => parseTasks(pageOf(emptyActivitiesBody('Enquetes')))).toThrow(UnexpectedPageError);
  });
});

describe('sortActivities', () => {
  it('ordena por prazo (ou abertura) e deixa sem data no fim', () => {
    const at = (id: string, dates: Partial<Activity>) => ({ id, ...dates }) as Activity;
    const sorted = sortActivities([
      at('sem-data', {}),
      at('dez', { dueAt: '2026-12-01T00:00:00-03:00' }),
      at('so-abertura', { opensAt: '2026-11-01T00:00:00-03:00' }),
      // Instante anterior a 'dez', mas com texto "maior": a ordem é pelo instante.
      at('antes', { dueAt: '2026-12-01T01:00:00+01:00' })
    ]);
    expect(sorted.map((a) => a.id)).toEqual(['so-abertura', 'antes', 'dez', 'sem-data']);
  });
});

async function loggedIn(options: FakeSigaaOptions = {}) {
  const server = fakeSigaa(options);
  const client = new SigaaClient({ fetch: server.fetch, retryDelayMs: 1 });
  await client.login({ username: 'aluno', password: 'senha-ç' });
  return { server, client };
}

describe('client.getActivities', () => {
  it('lê as quatro seções das turmas do período, padroniza e ordena por prazo', async () => {
    const { client } = await loggedIn();
    const { activities, failures } = await client.getActivities();
    expect(failures).toEqual([]);
    expect(activities.map((a) => a.id)).toEqual([
      'sigaa:enquete:801',
      'sigaa:questionario:701',
      'sigaa:tarefa:601',
      'sigaa:avaliacao:501',
      'sigaa:avaliacao:502',
      'sigaa:tarefa:602'
    ]);
    const task = activities.find((a) => a.id === 'sigaa:tarefa:601')!;
    expect(task).toMatchObject({
      source: 'sigaa',
      kind: 'assignment',
      sourceType: 'tarefa',
      title: 'Lista 1',
      description: 'Resolver os exercícios.',
      course: { code: 'AAA0001', name: 'ALGORITMOS - PARTE I' },
      dueAt: '2026-10-15T23:59:00-03:00',
      submitted: true
    });
    expect(task.course.id).toMatch(/^2026\.2\|AAA0001\|/);
    expect(JSON.stringify(activities)).not.toContain('12345678900');
  });

  it('isola a seção que falha e segue com as demais', async () => {
    const { client } = await loggedIn({ brokenSections: ['Tarefas'] });
    const { activities, failures } = await client.getActivities();
    expect(activities.map((a) => a.kind).sort()).toEqual(['exam', 'exam', 'poll', 'quiz']);
    expect(failures).toHaveLength(2); // uma por turma do período
    for (const failure of failures) {
      expect(failure).toMatchObject({
        source: 'sigaa',
        section: 'Tarefas',
        code: 'UNEXPECTED_PAGE',
        parser: 'parseTasks'
      });
    }
  });

  it('sessão expirada interrompe a leitura', async () => {
    const { server, client } = await loggedIn();
    await client.getCourses();
    server.expireSessions();
    await expect(client.getActivities()).rejects.toBeInstanceOf(SessionExpiredError);
  });
});
