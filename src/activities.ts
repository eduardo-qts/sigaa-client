import {
  NotAuthenticatedError,
  SessionExpiredError,
  UnexpectedPageError,
  type SigaaErrorCode
} from './errors.js';

/** Sistema de onde a atividade foi lida. */
export type ActivitySource = 'sigaa' | 'campus-virtual';

/**
 * Tipo padronizado: `exam` (prova com data marcada), `assignment` (tarefa/trabalho com entrega),
 * `quiz` (questionário), `poll` (enquete) e `other` (demais módulos do Campus Virtual com datas).
 */
export type ActivityKind = 'exam' | 'assignment' | 'quiz' | 'poll' | 'other';

/** Disciplina da atividade. */
export interface ActivityCourse {
  /** SIGAA: `Course.id` (`período|código|turma`). Campus Virtual: `semestre:id` (`2026_2:1234`). */
  id: string;
  /** SIGAA: código do componente (`EMT0061`). Campus Virtual: nome curto do curso (`G100001`). */
  code: string;
  /** Nome da disciplina (no Campus Virtual, sem o sufixo ` - Turma: ...`). */
  name: string;
}

/**
 * Atividade com os mesmos campos nas duas fontes, pronta para alertas.
 *
 * Datas são ISO 8601 no horário de São Paulo **com deslocamento** (`2026-12-12T23:59:00-03:00`):
 * `Date.parse(dueAt)` dá o instante certo em qualquer fuso de máquina.
 */
export interface Activity {
  source: ActivitySource;
  /** Chave estável entre execuções, única entre as fontes (use para não repetir alertas). */
  id: string;
  kind: ActivityKind;
  /** Tipo na origem. SIGAA: `avaliacao`, `tarefa`, `questionario`, `enquete`. Campus Virtual: módulo do Moodle (`assign`, `quiz`...). */
  sourceType: string;
  title: string;
  /** Descrição em texto simples; vazia se a origem não tiver. */
  description: string;
  course: ActivityCourse;
  /** Abertura: início da entrega, do questionário ou da prova; criação da enquete. */
  opensAt?: string;
  /**
   * Prazo: o momento-limite para o aluno agir. Tarefa: fim da entrega (com a prorrogação dada
   * ao aluno, se houver). Questionário/enquete: fechamento. Prova: o início dela.
   */
  dueAt?: string;
  /** Encerramento definitivo: data de corte (aceita atraso até aqui) ou fim da prova. */
  closesAt?: string;
  /** `true` quando a origem informa só o dia (as horas das datas valem 00:00). */
  allDay?: boolean;
  /** Se o aluno já enviou/respondeu. Ausente quando a origem não informa ou não se aplica. */
  submitted?: boolean;
  /** Página da atividade (Campus Virtual). */
  url?: string;
}

/** Falha ao ler parte das atividades. Não contém dados pessoais. */
export interface ActivityFailure {
  source: ActivitySource;
  /** Disciplina afetada (mesmo formato de `ActivityCourse.id`); vazio se a falha não é de uma só. */
  courseId: string;
  /** O que falhou: seção do SIGAA (`Tarefas`) ou etapa do Campus Virtual (`contents`, `status:4321`...). */
  section: string;
  code: SigaaErrorCode | 'UNKNOWN';
  message: string;
  /** Presentes quando a resposta não tinha a estrutura esperada. */
  parser?: string;
  structure?: string;
}

/** Atividades lidas e o que falhou; uma parte que falha não derruba as demais. */
export interface ActivityResult {
  activities: Activity[];
  failures: ActivityFailure[];
}

type FailureDetails = Pick<ActivityFailure, 'code' | 'message' | 'parser' | 'structure'>;

/**
 * @internal Descreve um erro para uma lista de falhas, sem dados pessoais. Sessão expirada ou
 * ausente é relançada: nada mais funcionaria.
 */
export function failureOf(error: unknown): FailureDetails {
  if (error instanceof SessionExpiredError || error instanceof NotAuthenticatedError) throw error;
  const failure: FailureDetails = {
    code: (error as { code?: SigaaErrorCode }).code ?? 'UNKNOWN',
    message: error instanceof Error ? error.message : String(error)
  };
  if (error instanceof UnexpectedPageError) {
    if (error.parser) failure.parser = error.parser;
    if (error.structure) failure.structure = error.structure;
  }
  return failure;
}

/** @internal Remove as chaves `undefined` (os tipos usam `exactOptionalPropertyTypes`). */
export const compact = <T extends object>(value: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;

/** Ordena (no lugar) por prazo, ou abertura; sem data vão para o fim. */
export function sortActivities(activities: Activity[]): Activity[] {
  const when = (activity: Activity): number =>
    Date.parse(activity.dueAt ?? activity.opensAt ?? '') || Number.POSITIVE_INFINITY;
  return activities.sort((a, b) => when(a) - when(b) || 0);
}
