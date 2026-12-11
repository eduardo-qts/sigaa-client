import { load, type Cheerio } from 'cheerio';
import type { AnyNode } from 'domhandler';

/** Colapsa qualquer sequência de espaços (inclusive NBSP) e remove as pontas. */
export const clean = (text: string | undefined | null): string =>
  (text ?? '').replace(/\s+/g, ' ').trim();

/** Texto normalizado de um elemento. */
export const textOf = (element: Cheerio<AnyNode>): string => clean(element.text());

/** Texto simples de um HTML: uma linha por parágrafo ou bloco, espaços normalizados. Não altera `html`. */
export function htmlToText(html: string | Cheerio<AnyNode>): string {
  const root = typeof html === 'string' ? load(html, null, false).root() : html.clone();
  root.find('script, style').remove();
  root.find('br').replaceWith('\n');
  root.find('p, div, li, tr, h1, h2, h3, h4, h5, h6').append('\n');
  return root
    .text()
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Remove acentos e caixa, para comparar rótulos sem depender de grafia. */
export const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

/** `dd/mm/aaaa` (ou `dd/mm/aaaa hh:mm`) para `Date` em horário local; `undefined` se inválida. */
export function parseBrDate(text: string): Date | undefined {
  const match = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D+(\d{1,2})[:h](\d{2}))?/.exec(text);
  if (!match) return undefined;
  const [, day, month, year, hour, minute] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour ?? 0),
    Number(minute ?? 0)
  );
  return date.getDate() === Number(day) ? date : undefined;
}

/** Número com vírgula ou ponto decimal; `undefined` se não for numérico. */
export function parseDecimal(text: string): number | undefined {
  const normalized = clean(text).replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return undefined;
  return Number(normalized);
}

/** `Date` local para `AAAA-MM-DD` (sem fuso, para serializar sem surpresas). */
export const toIsoDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Como {@link parseBrDate}, mas devolve ISO local: `AAAA-MM-DD` ou `AAAA-MM-DDTHH:MM` se houver hora. */
export function parseBrIso(text: string): string | undefined {
  const date = parseBrDate(text);
  if (!date) return undefined;
  const time = /\d{1,2}[:h]\d{2}/.test(text)
    ? `T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    : '';
  return toIsoDate(date) + time;
}

/** Fuso da UFSJ (e dos horários exibidos pelo SIGAA e pelo Campus Virtual). */
const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Sao_Paulo',
  timeZoneName: 'longOffset'
});

/** Deslocamento de São Paulo para UTC, em minutos, no instante `ms` (`-180` = `-03:00`). */
function offsetMinutes(ms: number): number {
  const name = offsetFormat.formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value;
  const [, sign, hours = '0', minutes = '0'] = /([+-])(\d{2}):(\d{2})/.exec(name ?? '') ?? [];
  return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Instante (ms) em ISO 8601 no horário de São Paulo, com deslocamento: `2026-12-12T23:59:00-03:00`. */
export function toZonedIso(ms: number): string {
  const offset = offsetMinutes(ms);
  const wall = new Date(ms + offset * 60_000);
  const abs = Math.abs(offset);
  return (
    `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}` +
    `T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}` +
    `${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

// Data e, a até 10 caracteres de distância, a hora (`19:00`, `às 23h59`).
const BR_DATE_TIME = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[^\d/]{1,10}(\d{1,2})[:h](\d{2}))?/g;

/**
 * Todas as datas `dd/mm/aaaa` de `text`, com a hora que vier logo depois (`hh:mm` ou `hhhmm`),
 * como ISO com o fuso de São Paulo (veja {@link toZonedIso}). Sem hora, vale 00:00. Não depende
 * do fuso da máquina.
 */
export function parseBrZoned(text: string): string[] {
  const dates: string[] = [];
  for (const match of text.matchAll(BR_DATE_TIME)) {
    const [day = 0, month = 0, year = 0, hour = 0, minute = 0] = match
      .slice(1)
      .map((part: string | undefined) => Number(part ?? 0)); // Grupo não casado = `undefined`.
    const asUtc = Date.UTC(year, month - 1, day, hour, minute);
    const valid = month >= 1 && month <= 12 && hour <= 23 && minute <= 59;
    if (!valid || new Date(asUtc).getUTCDate() !== day) continue;
    // Duas passadas: o deslocamento certo é o do instante local, não o do "mesmo relógio em UTC".
    const guess = asUtc - offsetMinutes(asUtc) * 60_000;
    dates.push(toZonedIso(asUtc - offsetMinutes(guess) * 60_000));
  }
  return dates;
}

/** Horários de `text` (`13:15`, `19h`, `19h30`, `19 horas`) como `HH:MM`. */
export function parseTimes(text: string): string[] {
  const times: string[] = [];
  for (const [, h = '', m1, m2] of text.matchAll(/(\d{1,2})\s*(?::\s*(\d{2})|h(\d{2})?)/gi)) {
    const [hour, minute] = [Number(h), Number(m1 ?? m2 ?? 0)];
    if (hour <= 23 && minute <= 59) times.push(`${pad(hour)}:${pad(minute)}`);
  }
  return times;
}
