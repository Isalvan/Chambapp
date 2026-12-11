// Search for the MCP server: tasks and time entries by any field (id, title, description,
// Odoo id or URL, project, notes, dates), with partial and word-order-free matching.
// Pure functions so they can be tested without a Chambapp installation.
import { DateTime } from 'luxon';
import type { Task, TimeEntry, WorkspaceData } from '../../src/domain/models.ts';

export const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

// ---------------------------------------------------------------------------------
// Query parsing

const isoDate = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const europeanDate = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;

/** "2026-12-03", "3/12/2026", "03-12-2026" or "3.12.2026" as AAAA-MM-DD, else null. */
export function asDate(text: string): string | null {
  const value = text.trim();
  let match = isoDate.exec(value);
  let parsed: DateTime | null = null;
  if (match) parsed = DateTime.fromObject({ year: +match[1]!, month: +match[2]!, day: +match[3]! });
  match = parsed ? null : europeanDate.exec(value);
  if (match) parsed = DateTime.fromObject({ year: +match[3]!, month: +match[2]!, day: +match[1]! });
  return parsed?.isValid ? parsed.toISODate() : null;
}

/** Odoo task ids ("T12345") a reference points to: an Odoo id, a bare number or an Odoo URL. */
export function odooIdsIn(ref: string): string[] {
  const value = ref.trim();
  if (/^t?\d+$/i.test(value)) return [`T${value.replace(/^t/i, '')}`];
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return [];
  }
  const ids = new Set<string>();
  const params = new URLSearchParams(`${url.search.slice(1)}&${url.hash.replace(/^#/, '')}`);
  const fromParam = params.get('id');
  if (fromParam && /^\d+$/.test(fromParam)) ids.add(`T${fromParam}`);
  const segments = url.pathname.split('/').filter(Boolean);
  segments.forEach((segment, index) => {
    const previous = segments[index - 1]?.toLowerCase();
    if (/^\d+$/.test(segment) && (previous === 'tasks' || previous === 'task'))
      ids.add(`T${segment}`);
  });
  const last = segments.at(-1);
  if (!ids.size && last && /^\d+$/.test(last)) ids.add(`T${last}`);
  return [...ids];
}

/** A URL without the differences that do not change what it points to. */
function canonicalUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return `${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}${url.hash}`.toLowerCase();
  } catch {
    return null;
  }
}

type Query = { words: string[]; dates: string[]; phrase: string; raw: string };

/** Splits free text into words (all must appear, in any order) and dates. */
export function parseQuery(text: string): Query {
  const raw = text.trim();
  const words: string[] = [];
  const dates: string[] = [];
  // A whole URL is one word: splitting it would match almost anything.
  const tokens = /^https?:\/\//i.test(raw) ? [raw] : raw.split(/\s+/);
  for (const token of tokens) {
    const date = asDate(token);
    if (date) dates.push(date);
    else if (token) words.push(normalize(token.replace(/^["'«(]+|["'»),.;:]+$/g, '')));
  }
  return { words: words.filter(Boolean), dates, phrase: normalize(raw), raw };
}

const containsAll = (haystack: string, words: readonly string[]) =>
  words.every((word) => haystack.includes(word));

// ---------------------------------------------------------------------------------
// Tasks

const localDate = (iso: string | null | undefined, zone: string) =>
  iso ? DateTime.fromISO(iso, { zone }).toISODate() : null;

/** Exact references: id, Odoo id or Odoo URL. */
export function taskMatchesReference(task: Task, ref: string) {
  const value = ref.trim();
  if (!value) return false;
  if (task.id === value) return true;
  if (task.odoo_id && odooIdsIn(value).includes(task.odoo_id.toUpperCase())) return true;
  const url = canonicalUrl(value);
  return !!url && (url === canonicalUrl(task.odoo_url) || false);
}

export type TaskSearch = {
  /** Anything: id, title, description, Odoo id or URL, project, client, notes or a date. */
  texto?: string;
  titulo?: string;
  descripcion?: string;
  /** Odoo id ("T123", "123") or Odoo URL. */
  odoo?: string;
  proyecto_id?: string;
  estado?: Task['estado'];
  /** AAAA-MM-DD, inclusive. */
  desde?: string;
  hasta?: string;
  /** Which date `desde`/`hasta` and dates in `texto` look at. */
  fecha_de?: 'cualquiera' | 'trabajo' | 'creacion' | 'actualizacion';
  incluir_archivadas?: boolean;
};

export type TaskHit = {
  task: Task;
  score: number;
  coincide_en: string[];
  ultimo_trabajo: string | null;
};

export function searchTasks(data: WorkspaceData, criteria: TaskSearch, zone: string): TaskHit[] {
  const projects = new Map(data.projects.map((project) => [project.id, project]));
  const workedDays = new Map<string, Set<string>>();
  for (const entry of data.entries) {
    const days = workedDays.get(entry.tarea_id) ?? new Set<string>();
    days.add(entry.fecha);
    workedDays.set(entry.tarea_id, days);
  }
  const query = criteria.texto ? parseQuery(criteria.texto) : null;
  const title = criteria.titulo ? parseQuery(criteria.titulo).words : [];
  const description = criteria.descripcion ? parseQuery(criteria.descripcion).words : [];
  const kind = criteria.fecha_de ?? 'cualquiera';

  const datesOf = (task: Task) => {
    const worked = workedDays.get(task.id) ?? new Set<string>();
    const created = localDate(task.creado_en, zone);
    const updated = localDate(task.actualizado_en, zone);
    const list: string[] = [];
    if (kind === 'cualquiera' || kind === 'trabajo') list.push(...worked);
    if ((kind === 'cualquiera' || kind === 'creacion') && created) list.push(created);
    if ((kind === 'cualquiera' || kind === 'actualizacion') && updated) list.push(updated);
    return list;
  };

  const hits: TaskHit[] = [];
  for (const task of data.tasks) {
    const project = projects.get(task.proyecto_id);
    if (!criteria.incluir_archivadas && (task.archivado_en || project?.archivado_en)) continue;
    if (criteria.proyecto_id && task.proyecto_id !== criteria.proyecto_id) continue;
    if (criteria.estado && task.estado !== criteria.estado) continue;
    if (criteria.odoo && !taskMatchesReference(task, criteria.odoo)) continue;
    const normalizedTitle = normalize(task.titulo);
    const normalizedDescription = normalize(task.descripcion ?? '');
    if (!containsAll(normalizedTitle, title)) continue;
    if (!containsAll(normalizedDescription, description)) continue;
    const dates = datesOf(task);
    if (criteria.desde || criteria.hasta) {
      const from = criteria.desde ?? '0000-01-01';
      const to = criteria.hasta ?? '9999-12-31';
      if (!dates.some((date) => date >= from && date <= to)) continue;
    }

    let score = 1;
    const where = new Set<string>();
    if (query) {
      if (query.dates.length && !query.dates.some((date) => dates.includes(date))) continue;
      if (query.dates.length) where.add('fecha');
      if (taskMatchesReference(task, query.raw)) {
        score = 100;
        where.add(task.id === query.raw.trim() ? 'id' : 'odoo');
      } else if (query.words.length) {
        const fields: [string, string][] = [
          ['titulo', normalizedTitle],
          ['descripcion', normalizedDescription],
          ['odoo', normalize(`${task.odoo_id ?? ''} ${task.odoo_url ?? ''}`)],
          ['id', task.id.toLowerCase()],
          ['proyecto', normalize(`${project?.nombre ?? ''} ${project?.cliente ?? ''}`)],
          ['notas', normalize((task.notas_temporales ?? []).map((note) => note.texto).join(' '))],
        ];
        const everything = fields.map(([, text]) => text).join(' \n ');
        if (!containsAll(everything, query.words)) continue;
        for (const [name, text] of fields)
          if (query.words.some((word) => text.includes(word))) where.add(name);
        if (normalizedTitle === query.phrase) score = 80;
        else if (normalizedTitle.includes(query.phrase)) score = 60;
        else if (containsAll(normalizedTitle, query.words)) score = 40;
        else if (where.has('titulo')) score = 20;
        else score = 10;
      }
    }
    const worked = [...(workedDays.get(task.id) ?? [])].sort();
    hits.push({ task, score, coincide_en: [...where], ultimo_trabajo: worked.at(-1) ?? null });
  }
  return hits.sort(
    (a, b) =>
      b.score - a.score ||
      (b.ultimo_trabajo ?? '').localeCompare(a.ultimo_trabajo ?? '') ||
      b.task.actualizado_en.localeCompare(a.task.actualizado_en),
  );
}

// ---------------------------------------------------------------------------------
// Time entries

export type EntrySearch = {
  /** Anything: entry id, description, task (title, id, Odoo id or URL), project or a date. */
  texto?: string;
  descripcion?: string;
  /** Only entries of these tasks (already resolved). */
  tarea_ids?: readonly string[];
  proyecto_id?: string;
  desde?: string;
  hasta?: string;
  odoo?: 'imputado' | 'sin_imputar';
  en_curso?: boolean;
  /** Real duration bounds, in minutes. */
  duracion_min?: number;
  duracion_max?: number;
};

export function searchEntries(
  data: WorkspaceData,
  criteria: EntrySearch,
  now: number,
): TimeEntry[] {
  const tasks = new Map(data.tasks.map((task) => [task.id, task]));
  const projects = new Map(data.projects.map((project) => [project.id, project]));
  const query = criteria.texto ? parseQuery(criteria.texto) : null;
  const description = criteria.descripcion ? parseQuery(criteria.descripcion).words : [];
  const wanted = criteria.tarea_ids ? new Set(criteria.tarea_ids) : null;
  const seconds = (entry: TimeEntry) =>
    entry.fin_en
      ? (entry.duracion_real_segundos ?? 0)
      : Math.max(0, (now - Date.parse(entry.inicio_en)) / 1000);

  return data.entries
    .filter((entry) => {
      if (wanted && !wanted.has(entry.tarea_id)) return false;
      if (criteria.proyecto_id && entry.proyecto_id !== criteria.proyecto_id) return false;
      if (criteria.desde && entry.fecha < criteria.desde) return false;
      if (criteria.hasta && entry.fecha > criteria.hasta) return false;
      if (criteria.odoo && entry.imputado_en_odoo !== (criteria.odoo === 'imputado')) return false;
      if (criteria.en_curso !== undefined && !entry.fin_en !== criteria.en_curso) return false;
      if (criteria.duracion_min !== undefined && seconds(entry) < criteria.duracion_min * 60)
        return false;
      if (criteria.duracion_max !== undefined && seconds(entry) > criteria.duracion_max * 60)
        return false;
      if (!containsAll(normalize(entry.descripcion ?? ''), description)) return false;
      if (!query) return true;
      if (query.dates.length && !query.dates.includes(entry.fecha)) return false;
      const task = tasks.get(entry.tarea_id);
      if (entry.id === query.raw.trim() || entry.imputacion_odoo_id === query.raw.trim())
        return true;
      if (task && taskMatchesReference(task, query.raw)) return true;
      if (entry.odoo_id && odooIdsIn(query.raw).includes(entry.odoo_id.toUpperCase())) return true;
      const project = projects.get(entry.proyecto_id);
      const haystack = normalize(
        [
          entry.id,
          entry.descripcion,
          entry.odoo_id,
          entry.odoo_url,
          task?.id,
          task?.titulo,
          task?.odoo_id,
          task?.odoo_url,
          project?.nombre,
          project?.cliente,
        ]
          .filter(Boolean)
          .join(' \n '),
      );
      return containsAll(haystack, query.words);
    })
    .sort((a, b) => b.inicio_en.localeCompare(a.inicio_en));
}
