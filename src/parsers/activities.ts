import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { compact, type ActivityKind } from '../activities.js';
import { UnexpectedPageError } from '../errors.js';
import { parseJsfLink } from '../jsf/form.js';
import type { Page } from '../page.js';
import { fold, htmlToText, parseBrZoned, parseTimes, textOf } from '../util/text.js';

/** Atividade lida de uma seção da turma virtual (a turma vem de quem chamou). */
export interface ActivityEntry {
  /** Parâmetro `id` dos links da linha: id interno do SIGAA, estável entre sessões. */
  sigaaId?: string;
  kind: ActivityKind;
  title: string;
  description: string;
  opensAt?: string;
  dueAt?: string;
  closesAt?: string;
  allDay?: boolean;
  submitted?: boolean;
}

/**
 * Tabelas da listagem cujo `fieldset` tem a legenda `legend`. Lista vazia só quando o SIGAA
 * diz "Nenhum item foi encontrado"; qualquer outra página é erro (o SIGAA abriu outra coisa).
 */
function listings(page: Page, legend: string): AnyNode[] {
  const $ = page.$;
  const fieldset = $('fieldset')
    .filter((_, el) => fold(textOf($(el).children('legend'))) === fold(legend))
    .first();
  const tables = fieldset.find('table.listing').toArray();
  if (tables.length === 0 && fieldset.find('.empty-listing').length === 0) {
    throw new UnexpectedPageError(`Listagem "${legend}" não encontrada.`, {
      path: page.url.pathname
    });
  }
  return tables;
}

/** Localiza colunas pelo cabeçalho (sem acento e caixa); `fallback` se nenhum rótulo casar. */
function columns($: CheerioAPI, table: AnyNode) {
  const headers = $(table)
    .find('thead th')
    .toArray()
    .map((th) => fold(textOf($(th))));
  return (labels: string[], fallback: number): number => {
    const index = headers.findIndex((header) => labels.some((label) => header.includes(label)));
    return index >= 0 ? index : fallback;
  };
}

/** Linhas de dados (`td`) da tabela, já com o `id` do primeiro link JSF que o tiver. */
function rows($: CheerioAPI, table: AnyNode) {
  return $(table)
    .find('tbody > tr')
    .toArray()
    .map((tr) => {
      const cells = $(tr).children('td');
      const id = cells
        .find('a[onclick]')
        .toArray()
        .map((a) => parseJsfLink($(a).attr('onclick'))?.params.id)
        .find(Boolean);
      return { cells, id };
    });
}

/** Provas de "Datas de Avaliações" (menu "Avaliações"). A hora é texto livre (`13:15 às 15:05`, `19h`). */
export function parseExams(page: Page): ActivityEntry[] {
  const $ = page.$;
  return listings(page, 'Datas de Avaliações').flatMap((table) => {
    const col = columns($, table);
    const [dateCol, timeCol, titleCol] = [col(['data'], 0), col(['hora'], 1), col(['descri'], 2)];
    return rows($, table).flatMap(({ cells, id }) => {
      const title = textOf(cells.eq(titleCol));
      if (!title) return [];
      const date = textOf(cells.eq(dateCol));
      const [start, end] = parseTimes(textOf(cells.eq(timeCol)));
      const [startsAt] = parseBrZoned(`${date} ${start ?? ''}`);
      const [endsAt] = end ? parseBrZoned(`${date} ${end}`) : [];
      return compact<ActivityEntry>({
        sigaaId: id,
        kind: 'exam',
        title,
        description: '',
        opensAt: startsAt,
        dueAt: startsAt,
        closesAt: endsAt,
        allDay: startsAt && !start ? true : undefined
      });
    });
  });
}

/** Tarefas (menu "Tarefas"), individuais e em grupo: período de entrega, descrição e envio. */
export function parseTasks(page: Page): ActivityEntry[] {
  const $ = page.$;
  const entries: ActivityEntry[] = [];
  for (const table of listings(page, 'Tarefas')) {
    const col = columns($, table);
    const [titleCol, periodCol] = [col(['titulo'], 1), col(['periodo'], 2)];
    let current: ActivityEntry | undefined;
    for (const { cells, id } of rows($, table)) {
      if (cells.length > periodCol) {
        // "de 24/03/2026 às 00h00 a 07/04/2026 às 23h59"; com uma data só, ela é o prazo.
        const [first, ...rest] = parseBrZoned(textOf(cells.eq(periodCol)));
        const links = cells.find('a[onclick]').toArray();
        current = compact<ActivityEntry>({
          sigaaId: id,
          kind: 'assignment',
          title: textOf(cells.eq(titleCol)),
          description: '',
          opensAt: rest.length > 0 ? first : undefined,
          dueAt: rest.at(-1) ?? first,
          // O link "Visualizar Tarefa Enviada/Corrigida" só aparece depois do envio do aluno.
          submitted: links.some((a) => fold($(a).attr('title') ?? '').startsWith('visualizar'))
        });
        entries.push(current);
      } else if (current && cells.length === 1) {
        // Linha seguinte: a descrição, sem o link "Baixar arquivo" do anexo.
        const body = cells.first().clone();
        body.find('a[href*="verProducao"]').remove();
        current.description = htmlToText(body);
        current = undefined;
      }
    }
  }
  return entries;
}

/**
 * Questionários (menu "Questionários"). Nenhuma turma da UFSJ tinha questionários para validar:
 * segue a estrutura do SIGAA (título, início, fim) e localiza as colunas pelo cabeçalho.
 */
export function parseQuizzes(page: Page): ActivityEntry[] {
  const $ = page.$;
  return listings(page, 'Questionários').flatMap((table) => {
    const col = columns($, table);
    const titleCol = col(['titulo', 'questionario'], 0);
    const startCol = col(['inicio', 'abertura'], 1);
    const endCol = col(['fim', 'termino', 'encerramento', 'prazo'], 2);
    return rows($, table).flatMap(({ cells, id }) => {
      const title = textOf(cells.eq(titleCol));
      if (!title) return [];
      return compact<ActivityEntry>({
        sigaaId: id,
        kind: 'quiz',
        title,
        description: '',
        opensAt: parseBrZoned(textOf(cells.eq(startCol)))[0],
        dueAt: parseBrZoned(textOf(cells.eq(endCol)))[0]
      });
    });
  });
}

/** Enquetes (menu "Enquetes"). A coluna "Criado por" (CPF do docente) é descartada de propósito. */
export function parsePolls(page: Page): ActivityEntry[] {
  const $ = page.$;
  return listings(page, 'Enquetes').flatMap((table) => {
    const col = columns($, table);
    const [titleCol, createdCol, dueCol] = [
      col(['pergunta'], 0),
      col(['criado em'], 2),
      col(['prazo'], 3)
    ];
    return rows($, table).flatMap(({ cells, id }) => {
      const title = textOf(cells.eq(titleCol));
      if (!title) return [];
      return compact<ActivityEntry>({
        sigaaId: id,
        kind: 'poll',
        title,
        description: '',
        opensAt: parseBrZoned(textOf(cells.eq(createdCol)))[0],
        dueAt: parseBrZoned(textOf(cells.eq(dueCol)))[0]
      });
    });
  });
}
