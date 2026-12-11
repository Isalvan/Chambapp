// MCP server for Chambapp: lets an assistant such as GitHub Copilot read and change the
// same data the user handles in the app.
//
// Entry points: server.ts (stdio, launched by the client) and http.ts (Streamable HTTP,
// the chambapp-local-mcp container behind nginx at /mcp) for Chambapp local, and
// api/mcp.ts (Vercel) for the cloud edition, with a personal token (see api.ts).
//
// It reuses the app's own rules: week figures, rounding and the overlap planner.
// Encrypted notes and passwords stay out: they need the master key.
import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as z from 'zod';
import type {
  CalendarAbsence,
  Json,
  Project,
  Task,
  TaskNote,
  TimeEntry,
  WorkspaceData,
} from '../../src/domain/models.ts';
import { dashboardSummary } from '../../src/features/dashboard/dashboardSelectors.ts';
import { buildWeekOverview } from '../../src/features/week/weekOverview.model.ts';
import { mondayForDate, todayInZone } from '../../src/domain/time.ts';
import { personalMinutesInYear, readPersonalAllowance } from '../../src/domain/calendar.ts';
import { readImputationThresholds } from '../../src/domain/imputationThresholds.ts';
import {
  describeAffected,
  planAroundBreaks,
  planBreak,
  planEntry,
} from '../../src/domain/overlap.ts';
import type { OverlapPlan, OverlapStep, PlannedEntry } from '../../src/domain/overlap.ts';
import { ChambappError, command, loadWorkspace, readAll } from './api.ts';
import { readAssistantInstructions } from '../../src/domain/assistantInstructions.ts';
import { gapsOfDay, previousWorkedDay, tasksOfDay } from './insights.ts';
import { normalize, searchEntries, searchTasks, taskMatchesReference } from './search.ts';

// ---------------------------------------------------------------------------------
// Formatting and parsing

const zoneOf = (data: WorkspaceData) => data.profile.zona_horaria;

function when(iso: string | null | undefined, zone: string) {
  if (!iso) return null;
  return DateTime.fromISO(iso, { zone }).toFormat('yyyy-LL-dd HH:mm:ss');
}

function hours(seconds: number | null | undefined) {
  const total = Math.max(0, Math.round(seconds ?? 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

const percent = (value: number | null | undefined) =>
  value === null || value === undefined ? null : `${Math.round(value * 10) / 10} %`;

/**
 * A moment typed by a person or an assistant: ISO with offset, "YYYY-MM-DD HH:mm[:ss]"
 * or "HH:mm[:ss]" (that day, `date` or today), in the profile's time zone.
 */
function instant(text: string, zone: string, date?: string) {
  const value = text.trim();
  let parsed: DateTime;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(value)) {
    const day = date ?? todayInZone(zone);
    const [h, m, s] = value.split(':').map(Number);
    parsed = DateTime.fromISO(day, { zone }).set({ hour: h, minute: m, second: s ?? 0 });
  } else {
    parsed = DateTime.fromISO(value.replace(' ', 'T'), { zone });
  }
  if (!parsed.isValid)
    throw new ChambappError(
      `Fecha u hora no válida: «${text}». Usa "HH:mm", "AAAA-MM-DD HH:mm" o ISO 8601.`,
    );
  return parsed.toUTC().toISO()!;
}

function day(text: string | undefined, zone: string) {
  if (!text) return todayInZone(zone);
  const value = text.trim().toLowerCase();
  const today = DateTime.fromISO(todayInZone(zone), { zone });
  if (value === 'hoy') return today.toISODate()!;
  if (value === 'ayer') return today.minus({ days: 1 }).toISODate()!;
  if (value === 'mañana' || value === 'manana') return today.plus({ days: 1 }).toISODate()!;
  const parsed = DateTime.fromISO(value, { zone });
  if (!parsed.isValid) throw new ChambappError(`Fecha no válida: «${text}». Usa AAAA-MM-DD.`);
  return parsed.toISODate()!;
}

/**
 * By id, exact name or a fragment that matches only one. `exactOnly` (for deletions) skips
 * fragments, so a loose word never picks what gets deleted.
 */
function pick<T extends { id: string }>(
  rows: readonly T[],
  ref: string,
  name: (row: T) => string,
  kind: string,
  exactOnly = false,
) {
  const byId = rows.find((row) => row.id === ref);
  if (byId) return byId;
  const wanted = normalize(ref);
  const exact = rows.filter((row) => normalize(name(row)) === wanted);
  if (exact.length === 1) return exact[0]!;
  const partial = exactOnly ? exact : rows.filter((row) => normalize(name(row)).includes(wanted));
  if (!partial.length && exactOnly)
    throw new ChambappError(
      `No encuentro ${kind} «${ref}» por su id o su nombre exacto. Para borrar, indica uno de los dos.`,
    );
  if (partial.length === 1) return partial[0]!;
  if (!partial.length) throw new ChambappError(`No encuentro ${kind} «${ref}».`);
  throw new ChambappError(
    `Hay varias coincidencias para ${kind} «${ref}»: ${partial
      .slice(0, 10)
      .map((row) => `«${name(row)}» (${row.id})`)
      .join(', ')}. Indica el id.`,
  );
}

const findProject = (data: WorkspaceData, ref: string, exactOnly = false) =>
  pick(data.projects, ref, (row) => row.nombre, 'el proyecto', exactOnly);
/** By id, Odoo id ("T123"), Odoo URL, exact title or a title fragment that matches only one. */
function findTask(data: WorkspaceData, ref: string, exactOnly = false) {
  const byReference = data.tasks.filter((task) => taskMatchesReference(task, ref));
  if (byReference.length === 1) return byReference[0]!;
  if (byReference.length > 1)
    throw new ChambappError(
      `Hay varias tareas con la referencia «${ref}»: ${byReference
        .slice(0, 10)
        .map((task) => `«${task.titulo}» (${task.id})`)
        .join(', ')}. Indica el id.`,
    );
  return pick(data.tasks, ref, (row) => row.titulo, 'la tarea', exactOnly);
}

/** Every task a loose reference may mean (for filters, where several are fine). */
function tasksForFilter(data: WorkspaceData, ref: string) {
  const exact = data.tasks.filter((task) => taskMatchesReference(task, ref));
  if (exact.length) return exact;
  const found = searchTasks(data, { texto: ref, incluir_archivadas: true }, zoneOf(data))
    .filter((hit) => hit.coincide_en.some((field) => field === 'titulo' || field === 'odoo'))
    .map((hit) => hit.task);
  if (!found.length) throw new ChambappError(`No encuentro la tarea «${ref}».`);
  return found;
}

function byId<T extends { id: string }>(rows: readonly T[], id: string, kind: string) {
  const row = rows.find((item) => item.id === id);
  if (!row) throw new ChambappError(`No existe ${kind} con id ${id}.`);
  return row;
}

// ---------------------------------------------------------------------------------
// Views of the data

function projectView(project: Project, data: WorkspaceData) {
  const tasks = data.tasks.filter((task) => task.proyecto_id === project.id);
  const seconds = data.entries
    .filter((entry) => tasks.some((task) => task.id === entry.tarea_id))
    .reduce((sum, entry) => sum + (entry.duracion_real_segundos ?? 0), 0);
  return {
    id: project.id,
    nombre: project.nombre,
    cliente: project.cliente,
    descripcion: project.descripcion,
    presupuesto:
      project.presupuesto_minutos === null ? null : hours(project.presupuesto_minutos * 60),
    consumido: hours(seconds),
    tareas: tasks.length,
    archivado: !!project.archivado_en,
  };
}

function taskView(task: Task, data: WorkspaceData, withNotes = false) {
  const project = data.projects.find((row) => row.id === task.proyecto_id);
  const entries = data.entries.filter((entry) => entry.tarea_id === task.id);
  const seconds = entries.reduce((sum, entry) => sum + (entry.duracion_real_segundos ?? 0), 0);
  const notes = task.notas_temporales ?? [];
  return {
    id: task.id,
    titulo: task.titulo,
    proyecto: project?.nombre ?? null,
    proyecto_id: task.proyecto_id,
    estado: task.estado,
    descripcion: task.descripcion,
    estimacion: task.estimacion_minutos === null ? null : hours(task.estimacion_minutos * 60),
    consumido: hours(seconds),
    odoo_id: task.odoo_id,
    odoo_url: task.odoo_url,
    archivada: !!task.archivado_en || !!project?.archivado_en,
    ...(withNotes
      ? {
          notas_temporales: [...notes]
            .sort((a, b) => b.creado_en.localeCompare(a.creado_en))
            .map((note) => ({
              id: note.id,
              texto: note.texto,
              hecha: !!note.hecha,
              creada: when(note.creado_en, zoneOf(data)),
            })),
        }
      : { notas_temporales_pendientes: notes.filter((note) => !note.hecha).length }),
  };
}

function entryView(entry: TimeEntry, data: WorkspaceData) {
  const zone = zoneOf(data);
  const task = data.tasks.find((row) => row.id === entry.tarea_id);
  const project = data.projects.find((row) => row.id === entry.proyecto_id);
  return {
    id: entry.id,
    fecha: entry.fecha,
    inicio: when(entry.inicio_en, zone),
    fin: when(entry.fin_en, zone) ?? 'en curso',
    duracion: entry.fin_en ? hours(entry.duracion_real_segundos) : null,
    tarea: task?.titulo ?? null,
    tarea_id: entry.tarea_id,
    proyecto: project?.nombre ?? null,
    descripcion: entry.descripcion,
    odoo: entry.imputado_en_odoo ? 'imputado' : 'sin imputar',
  };
}

function plannedEntries(data: WorkspaceData): PlannedEntry[] {
  const tasks = new Map(data.tasks.map((task) => [task.id, task]));
  const projects = new Map(data.projects.map((project) => [project.id, project]));
  return data.entries.map((entry) => {
    const task = tasks.get(entry.tarea_id);
    return {
      id: entry.id,
      version: entry.version,
      tarea_id: entry.tarea_id,
      inicio_en: entry.inicio_en,
      fin_en: entry.fin_en,
      descripcion: entry.descripcion,
      imputado_en_odoo: entry.imputado_en_odoo,
      label: task?.titulo ?? 'Parte',
      locked: null,
      archived: !task || !!task.archivado_en || !!projects.get(task.proyecto_id)?.archivado_en,
    };
  });
}

function dayView(data: WorkspaceData, date: string) {
  const zone = zoneOf(data);
  const now = new Date().toISOString();
  const today = todayInZone(zone);
  const overview = buildWeekOverview(data, mondayForDate(date), today, now);
  const current = overview.days.find((item) => item.date === date);
  const report = overview.reportDays.find((item) => item.date === date);
  const sheet = overview.timesheetDays.find((item) => item.date === date);
  return {
    fecha: date,
    objetivo: report ? hours(report.targetSeconds) : null,
    fichado: hours(current?.workedSeconds ?? 0),
    imputado: hours(current?.imputedSeconds ?? 0),
    porcentaje_imputado: percent(current?.imputedPercent),
    semaforo: current?.tone ?? null,
    provisional: current?.provisional ?? false,
    descansos_total: hours(current?.breakSeconds ?? 0),
    odoo: current?.odoo ?? '—',
    fichajes: (current?.attendance ?? []).map((record) => ({
      id: record.id,
      entrada: when(record.start, zone),
      salida: when(record.end, zone) ?? 'abierto',
      duracion: hours(record.seconds),
    })),
    descansos: (current?.breaks ?? []).map((item) => ({
      id: item.id,
      inicio: when(item.inicio_en, zone),
      fin: when(item.fin_en, zone),
      nota: item.nota,
    })),
    tareas: (sheet?.groups ?? []).map((group) => ({
      tarea: group.title,
      tarea_id: group.taskId,
      real: hours(group.realSeconds),
      imputado: hours(group.loggedSeconds),
      odoo:
        group.status === 'imputed'
          ? 'imputado'
          : group.status === 'partial'
            ? 'parcial'
            : 'pendiente',
      partes: group.entries.map((entry) => entryView(entry, data)),
    })),
    asuntos_propios: data.absences
      .filter((item) => item.tipo === 'asuntos_propios' && item.inicio === date)
      .map((item) => ({
        id: item.id,
        titulo: item.titulo,
        horas: hours((item.minutos ?? 0) * 60),
      })),
    ausencias: data.absences
      .filter((item) => item.tipo !== 'asuntos_propios' && item.inicio <= date && date <= item.fin)
      .map((item) => ({ id: item.id, tipo: item.tipo, titulo: item.titulo })),
  };
}

// ---------------------------------------------------------------------------------
// Writes

async function runSteps(steps: readonly OverlapStep[]) {
  const results: unknown[] = [];
  for (const step of steps) results.push(await command(step.action, step.payload));
  return results;
}

/** Saves a plan, or returns what it would change when it needs confirmation. */
async function applyPlan(
  plan: OverlapPlan,
  confirmed: boolean,
  extra: () => Promise<unknown> = async () => null,
) {
  if (!plan.ok) throw new ChambappError(plan.reason);
  const changes = describeAffected(plan);
  if (plan.pieces.length > 1)
    changes.push(
      `Se guardará en ${plan.pieces.length} tramos para no pisar descansos u otros partes.`,
    );
  if (plan.adjusted && !confirmed)
    return {
      guardado: false,
      motivo:
        'Este cambio afecta a otros partes. Muéstraselo al usuario y repite con confirmar: true.',
      cambios: changes,
    };
  await runSteps(plan.steps);
  await extra();
  return { guardado: true, cambios: changes };
}

function payload(values: Record<string, Json | undefined>) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

async function saveTaskNotes(task: Task, notes: TaskNote[]) {
  return command('guardar_notas_tarea', {
    id: task.id,
    version: task.version,
    notas: notes as unknown as Json,
  });
}

// ---------------------------------------------------------------------------------
// Server

const instructions = [
  'Chambapp: fichajes (asistencia), partes de horas por tarea, cronómetro, descansos, proyectos, tareas, calendario y jornada.',
  'Las horas se interpretan en la zona horaria del perfil. Acepta "HH:mm" (hoy), "AAAA-MM-DD HH:mm" o ISO 8601.',
  'Tareas y proyectos se pueden indicar por id o por nombre (si el nombre es ambiguo la herramienta pide el id). Las tareas también por su id de Odoo (T12345) o su URL de Odoo.',
  'Para localizar una tarea o un parte por cualquier dato (URL, trozo de la descripción o del mensaje, fecha, id…) usa buscar_tareas y buscar_partes.',
  'Los partes no se pueden solapar: si un cambio recorta o divide otros partes, la herramienta devuelve los cambios sin guardar y hay que repetirla con confirmar: true tras enseñárselos al usuario.',
  'Antes de borrar algo, pide confirmación al usuario.',
  'El envío real a Odoo lo hace la extensión del navegador; aquí solo se marca o desmarca un parte como imputado.',
  'Las notas cifradas y las contraseñas no están disponibles.',
  'Antes de redactar la descripción de un parte o de una tarea, sigue las instrucciones del usuario (más abajo, o con la herramienta instrucciones_usuario si no las tienes). Lo que el usuario pida en la conversación manda sobre ellas.',
].join('\n');

let server: McpServer;

/** The user's own instructions for assistants (Settings → Copilot); '' when none. */
export async function loadAssistantInstructions() {
  const [profile] = await readAll<{ preferencias: WorkspaceData['profile']['preferencias'] }>(
    'perfiles',
    'select=preferencias',
  );
  return profile ? readAssistantInstructions(profile.preferencias ?? {}) : '';
}

/** True for a JSON-RPC body that opens a session (the only one that carries instructions). */
export function isInitialize(body: unknown) {
  const messages = Array.isArray(body) ? body : [body];
  return messages.some(
    (message) =>
      !!message &&
      typeof message === 'object' &&
      (message as { method?: unknown }).method === 'initialize',
  );
}

function withUserInstructions(own: string) {
  return own
    ? `${instructions}\n\nInstrucciones del usuario (escritas en Chambapp → Ajustes → Copilot; síguelas siempre, salvo que el usuario pida otra cosa en la conversación):\n${own}`
    : instructions;
}

/**
 * A server with every tool registered (one per stdio process or per HTTP request).
 * `userInstructions` (loadAssistantInstructions) is appended to the server's own.
 */
export function createServer(userInstructions = '') {
  server = new McpServer(
    { name: 'chambapp', version: '1.3.0' },
    { instructions: withUserInstructions(userInstructions) },
  );
  registerTools();
  return server;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

function reply(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function tool<Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: Shape,
  handler: (args: z.infer<z.ZodObject<Shape>>, data: WorkspaceData) => Promise<unknown>,
  options: { readOnly?: boolean; destructive?: boolean } = {},
) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: shape,
      annotations: {
        readOnlyHint: !!options.readOnly,
        destructiveHint: !!options.destructive,
        openWorldHint: false,
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (async (args: any) => {
      try {
        const data = await loadWorkspace();
        return reply(await handler(args, data));
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        return { content: [{ type: 'text', text: message }], isError: true };
      }
    }) as never,
  );
}

const optionalText = z.string().trim().min(1).optional();
const confirm = z
  .boolean()
  .optional()
  .describe(
    'true para guardar aunque recorte o divida otros partes (tras confirmarlo con el usuario).',
  );

function registerTools() {
  // --- Read ------------------------------------------------------------------------

  tool(
    'estado_actual',
    'Qué está pasando ahora: cronómetro en marcha, fichaje abierto, resumen de hoy (fichado, imputado, %) y avisos de la semana.',
    {},
    async (_args, data) => {
      const zone = zoneOf(data);
      const today = todayInZone(zone);
      const summary = dashboardSummary(data, today);
      const running = data.entries.find((entry) => !entry.fin_en);
      const open = data.fichajes.find((record) => !record.fin_en);
      return {
        ahora: when(data.serverTime, zone),
        zona_horaria: zone,
        usuario: data.profile.nombre,
        cronometro: running
          ? {
              ...entryView(running, data),
              transcurrido: hours(
                (Date.parse(data.serverTime) - Date.parse(running.inicio_en)) / 1000,
              ),
            }
          : null,
        fichaje_abierto: open ? { id: open.id, entrada: when(open.inicio_en, zone) } : null,
        hoy: {
          fecha: today,
          fichado: hours(summary.today.workedSeconds),
          imputado: hours(summary.today.imputedSeconds),
          porcentaje_imputado: percent(summary.today.imputedPercent),
          semaforo: summary.today.tone,
          provisional: summary.today.provisional,
        },
        avisos: summary.alerts.map((alert) => alert.label),
      };
    },
    { readOnly: true },
  );

  tool(
    'instrucciones_usuario',
    'Instrucciones que el usuario ha escrito para los asistentes en Chambapp → Ajustes → Copilot (por ejemplo, cómo redactar los partes). Léelas antes de crear o editar partes y tareas si no te llegaron al conectar.',
    {},
    async (_args, data) => {
      const own = readAssistantInstructions(data.profile.preferencias);
      return own
        ? { instrucciones: own }
        : {
            instrucciones: null,
            nota: 'El usuario no ha escrito instrucciones. Si no te dice otra cosa, imita el estilo de sus últimos partes (listar_partes).',
          };
    },
    { readOnly: true },
  );

  tool(
    'resumen_dia',
    'Detalle de un día: objetivo, fichado, imputado, % y semáforo, fichajes, descansos, tareas con sus partes y estado en Odoo, asuntos propios y ausencias.',
    { fecha: z.string().optional().describe('AAAA-MM-DD, "hoy" o "ayer". Por defecto hoy.') },
    async ({ fecha }, data) => dayView(data, day(fecha, zoneOf(data))),
    { readOnly: true },
  );

  tool(
    'resumen_semana',
    'Semana (lunes a domingo) que contiene la fecha: objetivo, fichado, imputado, %, descansos y una fila por día, como en la pantalla Semana.',
    {
      fecha: z
        .string()
        .optional()
        .describe('Cualquier día de la semana (AAAA-MM-DD). Por defecto la actual.'),
    },
    async ({ fecha }, data) => {
      const zone = zoneOf(data);
      const monday = mondayForDate(day(fecha, zone));
      const overview = buildWeekOverview(data, monday, todayInZone(zone), new Date().toISOString());
      const thresholds = readImputationThresholds(data.profile.preferencias);
      return {
        lunes: monday,
        objetivo: hours(overview.targetSeconds),
        asuntos_propios: hours(overview.personalSeconds),
        fichado: hours(overview.total.workedSeconds),
        imputado: hours(overview.total.imputedSeconds),
        porcentaje_imputado: percent(overview.total.imputedPercent),
        semaforo: overview.total.tone,
        descansos: hours(overview.breakSeconds),
        umbrales: `verde ${thresholds.verdeDesde}–${thresholds.maximo} %, ámbar desde ${thresholds.ambarDesde} %`,
        dias: overview.days.map((item) => ({
          fecha: item.date,
          dia: item.name,
          objetivo: hours(
            overview.reportDays.find((row) => row.date === item.date)?.targetSeconds ?? 0,
          ),
          fichado: hours(item.workedSeconds),
          imputado: hours(item.imputedSeconds),
          porcentaje: percent(item.imputedPercent),
          semaforo: item.tone,
          descansos: hours(item.breakSeconds),
          odoo: item.odoo,
        })),
      };
    },
    { readOnly: true },
  );

  // --- High level (read only: they propose, the assistant then uses the write tools) --

  tool(
    'cuadrar_dia',
    'Huecos de un día: tiempo fichado (asistencia) sin parte ni descanso, con la tarea que probablemente corresponde a cada hueco. Úsala para proponer al usuario los partes que faltan; después créalos con crear_parte si los acepta.',
    { fecha: z.string().optional().describe('AAAA-MM-DD, "hoy" o "ayer". Por defecto hoy.') },
    async ({ fecha }, data) => {
      const zone = zoneOf(data);
      const date = day(fecha, zone);
      const now = Date.parse(data.serverTime);
      const gaps = gapsOfDay(data, date, now);
      const view = dayView(data, date);
      const tasks = new Map(data.tasks.map((task) => [task.id, task]));
      const total = gaps.reduce((sum, gap) => sum + (gap.end - gap.start) / 1000, 0);
      return {
        fecha: date,
        fichado: view.fichado,
        imputado: view.imputado,
        sin_parte: hours(total),
        huecos: gaps.map((gap) => {
          const task = gap.suggestedTaskId ? tasks.get(gap.suggestedTaskId) : undefined;
          return {
            inicio: when(new Date(gap.start).toISOString(), zone),
            fin: when(new Date(gap.end).toISOString(), zone),
            duracion: hours((gap.end - gap.start) / 1000),
            tarea_sugerida: task ? { id: task.id, titulo: task.titulo } : null,
          };
        }),
        siguiente_paso: gaps.length
          ? 'Enseña los huecos al usuario y, para los que acepte, llama a crear_parte con su inicio, fin y tarea.'
          : 'El día está cuadrado: todo el tiempo fichado tiene parte o descanso.',
      };
    },
    { readOnly: true },
  );

  tool(
    'preparar_envio_semana',
    'Qué falta antes de enviar la semana a Odoo: por día, el tiempo fichado sin parte y los partes aún sin imputar, agrupados por tarea (con su tarea de Odoo si la tiene). El envío lo hace la extensión del navegador.',
    {
      fecha: z
        .string()
        .optional()
        .describe('Cualquier día de la semana (AAAA-MM-DD). Por defecto la actual.'),
    },
    async ({ fecha }, data) => {
      const zone = zoneOf(data);
      const monday = mondayForDate(day(fecha, zone));
      const overview = buildWeekOverview(data, monday, todayInZone(zone), data.serverTime);
      const tasks = new Map(data.tasks.map((task) => [task.id, task]));
      const days = overview.days.map((item) => {
        const sheet = overview.timesheetDays.find((row) => row.date === item.date);
        const pending = (sheet?.groups ?? [])
          .filter((group) => group.status !== 'imputed')
          .map((group) => {
            const entries = group.entries.filter(
              (entry) => !entry.imputado_en_odoo && entry.fin_en,
            );
            const task = tasks.get(group.taskId);
            return {
              tarea: group.title,
              tarea_id: group.taskId,
              tarea_odoo: task?.odoo_id ?? null,
              sin_imputar: hours(
                entries.reduce((sum, entry) => sum + (entry.duracion_imputada_segundos ?? 0), 0),
              ),
              partes: entries.map((entry) => entry.id),
            };
          })
          .filter((group) => group.partes.length);
        return {
          fecha: item.date,
          dia: item.name,
          fichado_sin_parte: hours(Math.max(0, item.workedSeconds - item.imputedSeconds)),
          pendiente_odoo: pending,
        };
      });
      const withoutOdooTask = days.flatMap((item) =>
        item.pendiente_odoo.filter((group) => !group.tarea_odoo).map((group) => group.tarea),
      );
      return {
        lunes: monday,
        dias: days.filter(
          (item) => item.pendiente_odoo.length || item.fichado_sin_parte !== '0 min',
        ),
        tareas_sin_tarea_odoo: [...new Set(withoutOdooTask)],
        siguiente_paso:
          'Cuadra los días con tiempo sin parte (cuadrar_dia) y envía la semana desde Chambapp → Semana con la extensión. Las tareas sin tarea de Odoo no se pueden enviar.',
      };
    },
    { readOnly: true },
  );

  tool(
    'resumen_para_standup',
    'Texto para la daily: lo que se hizo el último día trabajado y lo que se lleva hoy, por tarea con su tiempo y las descripciones de los partes, más las tareas en curso.',
    { fecha: z.string().optional().describe('Día de la daily (AAAA-MM-DD). Por defecto hoy.') },
    async ({ fecha }, data) => {
      const zone = zoneOf(data);
      const date = day(fecha, zone);
      const now = Date.parse(data.serverTime);
      const tasks = new Map(data.tasks.map((task) => [task.id, task]));
      const projects = new Map(data.projects.map((project) => [project.id, project]));
      const describe = (target: string | null) =>
        target
          ? {
              fecha: target,
              tareas: tasksOfDay(data, target, now).map((item) => {
                const task = tasks.get(item.taskId);
                return {
                  tarea: task?.titulo ?? 'Tarea',
                  proyecto: task ? (projects.get(task.proyecto_id)?.nombre ?? null) : null,
                  tiempo: hours(item.seconds),
                  en_marcha: item.running,
                  descripciones: item.descriptions,
                };
              }),
            }
          : null;
      const previous = describe(previousWorkedDay(data, date));
      const today = describe(date);
      const lines = (label: string, value: ReturnType<typeof describe>) =>
        value && value.tareas.length
          ? [
              `${label} (${value.fecha}):`,
              ...value.tareas.map(
                (item) =>
                  `- ${item.tarea}${item.proyecto ? ` [${item.proyecto}]` : ''}: ${item.tiempo}${item.descripciones.length ? ` — ${item.descripciones.join('; ')}` : ''}`,
              ),
            ]
          : [];
      const ongoing = data.tasks
        .filter((task) => task.estado === 'en_curso' && !task.archivado_en && !task.eliminado_en)
        .map((task) => task.titulo);
      return {
        anterior: previous,
        hoy: today,
        tareas_en_curso: ongoing,
        texto: [
          ...lines('Último día trabajado', previous),
          ...lines('Hoy', today),
          ...(ongoing.length ? [`En curso: ${ongoing.join(', ')}`] : []),
        ].join('\n'),
      };
    },
    { readOnly: true },
  );

  tool(
    'listar_proyectos',
    'Proyectos y clientes con su presupuesto, tiempo consumido y número de tareas.',
    { incluir_archivados: z.boolean().optional() },
    async ({ incluir_archivados }, data) =>
      data.projects
        .filter((project) => incluir_archivados || !project.archivado_en)
        .map((project) => projectView(project, data)),
    { readOnly: true },
  );

  tool(
    'listar_tareas',
    'Tareas con proyecto, estado, estimación, tiempo consumido e id de Odoo. Filtra por proyecto, estado o texto. Para buscar por cualquier campo (URL, fechas, notas…) usa buscar_tareas.',
    {
      proyecto: optionalText.describe('Id o nombre del proyecto.'),
      estado: z.enum(['pendiente', 'en_curso', 'completada']).optional(),
      buscar: optionalText.describe(
        'Texto (palabras en cualquier orden) en el título, la descripción, el id, el id o la URL de Odoo, el proyecto o las notas.',
      ),
      incluir_archivadas: z.boolean().optional(),
    },
    async ({ proyecto, estado, buscar, incluir_archivadas }, data) => {
      const project = proyecto ? findProject(data, proyecto) : null;
      return searchTasks(
        data,
        { texto: buscar, proyecto_id: project?.id, estado, incluir_archivadas },
        zoneOf(data),
      ).map((hit) => taskView(hit.task, data));
    },
    { readOnly: true },
  );

  tool(
    'buscar_tareas',
    [
      'Busca tareas por cualquier dato: id, título, descripción (también parcial, palabras en cualquier orden), id de Odoo (T123 o 123), URL de Odoo, proyecto o cliente, notas temporales o fecha.',
      'En `texto` vale cualquier cosa; las fechas que contenga (AAAA-MM-DD o DD/MM/AAAA) filtran por día de trabajo, creación o actualización.',
      'Los demás campos acotan. Devuelve las mejores coincidencias primero, con dónde coincide cada una.',
    ].join(' '),
    {
      texto: optionalText.describe(
        'Lo que sea: id, título, trozo de la descripción, T12345, URL de Odoo, proyecto, fecha…',
      ),
      titulo: optionalText.describe('Palabras que deben estar en el título.'),
      descripcion: optionalText.describe('Palabras que deben estar en la descripción.'),
      odoo: optionalText.describe('Id de Odoo (T12345 o 12345) o URL de la tarea en Odoo.'),
      proyecto: optionalText.describe('Id o nombre del proyecto.'),
      estado: z.enum(['pendiente', 'en_curso', 'completada']).optional(),
      fecha: optionalText.describe('Un día concreto (AAAA-MM-DD, "hoy" o "ayer").'),
      desde: optionalText.describe('AAAA-MM-DD, inclusive.'),
      hasta: optionalText.describe('AAAA-MM-DD, inclusive.'),
      fecha_de: z
        .enum(['cualquiera', 'trabajo', 'creacion', 'actualizacion'])
        .optional()
        .describe(
          'A qué fecha se refieren fecha/desde/hasta: días con partes, creación, última actualización o cualquiera (por defecto).',
        ),
      incluir_archivadas: z.boolean().optional(),
      limite: z.number().int().min(1).max(200).optional(),
    },
    async (args, data) => {
      const zone = zoneOf(data);
      const project = args.proyecto ? findProject(data, args.proyecto) : null;
      const single = args.fecha ? day(args.fecha, zone) : undefined;
      if (
        !args.texto &&
        !args.titulo &&
        !args.descripcion &&
        !args.odoo &&
        !project &&
        !args.estado &&
        !single &&
        !args.desde &&
        !args.hasta
      )
        throw new ChambappError('Indica algo que buscar (texto, título, Odoo, proyecto, fecha…).');
      const hits = searchTasks(
        data,
        {
          texto: args.texto,
          titulo: args.titulo,
          descripcion: args.descripcion,
          odoo: args.odoo,
          proyecto_id: project?.id,
          estado: args.estado,
          desde: single ?? (args.desde ? day(args.desde, zone) : undefined),
          hasta: single ?? (args.hasta ? day(args.hasta, zone) : undefined),
          fecha_de: args.fecha_de,
          incluir_archivadas: args.incluir_archivadas,
        },
        zone,
      );
      return {
        total: hits.length,
        tareas: hits.slice(0, args.limite ?? 50).map((hit) => ({
          ...taskView(hit.task, data),
          coincide_en: hit.coincide_en,
          ultimo_trabajo: hit.ultimo_trabajo,
          creada: when(hit.task.creado_en, zone),
          actualizada: when(hit.task.actualizado_en, zone),
        })),
        ...(hits.length ? {} : { pista: 'Prueba con menos palabras o incluir_archivadas: true.' }),
      };
    },
    { readOnly: true },
  );

  tool(
    'ver_tarea',
    'Una tarea con sus notas temporales y sus últimos partes.',
    { tarea: z.string().describe('Id o nombre de la tarea.') },
    async ({ tarea }, data) => {
      const task = findTask(data, tarea);
      return {
        ...taskView(task, data, true),
        ultimos_partes: data.entries
          .filter((entry) => entry.tarea_id === task.id)
          .slice(0, 20)
          .map((entry) => entryView(entry, data)),
      };
    },
    { readOnly: true },
  );

  tool(
    'listar_partes',
    'Partes de horas (tiempo por tarea) entre dos fechas, del más reciente al más antiguo. Para buscar en todo el historial por cualquier dato usa buscar_partes.',
    {
      desde: z.string().optional().describe('AAAA-MM-DD. Por defecto, el lunes de esta semana.'),
      hasta: z.string().optional().describe('AAAA-MM-DD. Por defecto, hoy.'),
      proyecto: optionalText,
      tarea: optionalText.describe('Id, nombre, id de Odoo o URL de Odoo de la tarea.'),
      odoo: z.enum(['imputado', 'sin_imputar']).optional(),
      buscar: optionalText.describe(
        'Palabras (en cualquier orden) en la descripción, la tarea, su Odoo o el proyecto.',
      ),
      limite: z.number().int().min(1).max(500).optional(),
    },
    async ({ desde, hasta, proyecto, tarea, odoo, buscar, limite }, data) => {
      const zone = zoneOf(data);
      const from = desde ? day(desde, zone) : mondayForDate(todayInZone(zone));
      const to = day(hasta, zone);
      const project = proyecto ? findProject(data, proyecto) : null;
      const rows = searchEntries(
        data,
        {
          texto: buscar,
          tarea_ids: tarea ? tasksForFilter(data, tarea).map((task) => task.id) : undefined,
          proyecto_id: project?.id,
          desde: from,
          hasta: to,
          odoo,
        },
        Date.parse(data.serverTime),
      ).map((entry) => entryView(entry, data));
      return { desde: from, hasta: to, total: rows.length, partes: rows.slice(0, limite ?? 200) };
    },
    { readOnly: true },
  );

  tool(
    'buscar_partes',
    [
      'Busca partes de horas en todo el historial por cualquier dato: id del parte, mensaje/descripción (también parcial, palabras en cualquier orden), tarea (título, id, id o URL de Odoo), proyecto o cliente, fecha, estado en Odoo, en curso o duración.',
      'En `texto` vale cualquier cosa; las fechas que contenga (AAAA-MM-DD o DD/MM/AAAA) filtran por el día del parte.',
      'Devuelve los más recientes primero y el tiempo total de lo encontrado.',
    ].join(' '),
    {
      texto: optionalText.describe(
        'Lo que sea: id del parte, trozo del mensaje, título de la tarea, T12345, URL de Odoo, proyecto, fecha…',
      ),
      descripcion: optionalText.describe('Palabras que deben estar en el mensaje del parte.'),
      tarea: optionalText.describe(
        'Id, título (o parte de él), id de Odoo o URL de Odoo de la tarea. Si encaja con varias, se incluyen todas.',
      ),
      proyecto: optionalText.describe('Id o nombre del proyecto.'),
      fecha: optionalText.describe('Un día concreto (AAAA-MM-DD, "hoy" o "ayer").'),
      desde: optionalText.describe('AAAA-MM-DD, inclusive. Sin él, desde el principio.'),
      hasta: optionalText.describe('AAAA-MM-DD, inclusive. Sin él, hasta hoy y más allá.'),
      odoo: z.enum(['imputado', 'sin_imputar']).optional(),
      en_curso: z.boolean().optional().describe('true: solo el del cronómetro en marcha.'),
      duracion_min_minutos: z.number().min(0).optional(),
      duracion_max_minutos: z.number().min(0).optional(),
      limite: z.number().int().min(1).max(500).optional(),
    },
    async (args, data) => {
      const zone = zoneOf(data);
      const project = args.proyecto ? findProject(data, args.proyecto) : null;
      const single = args.fecha ? day(args.fecha, zone) : undefined;
      const tasks = args.tarea ? tasksForFilter(data, args.tarea) : null;
      const entries = searchEntries(
        data,
        {
          texto: args.texto,
          descripcion: args.descripcion,
          tarea_ids: tasks?.map((task) => task.id),
          proyecto_id: project?.id,
          desde: single ?? (args.desde ? day(args.desde, zone) : undefined),
          hasta: single ?? (args.hasta ? day(args.hasta, zone) : undefined),
          odoo: args.odoo,
          en_curso: args.en_curso,
          duracion_min: args.duracion_min_minutos,
          duracion_max: args.duracion_max_minutos,
        },
        Date.parse(data.serverTime),
      );
      const total = entries.reduce((sum, entry) => sum + (entry.duracion_real_segundos ?? 0), 0);
      return {
        total: entries.length,
        tiempo_total: hours(total),
        ...(tasks && tasks.length > 1
          ? { tareas_incluidas: tasks.map((task) => ({ id: task.id, titulo: task.titulo })) }
          : {}),
        partes: entries.slice(0, args.limite ?? 100).map((entry) => entryView(entry, data)),
        ...(entries.length ? {} : { pista: 'Prueba con menos palabras o sin filtros de fecha.' }),
      };
    },
    { readOnly: true },
  );

  tool(
    'listar_fichajes',
    'Fichajes (entradas y salidas) entre dos fechas.',
    {
      desde: z.string().optional().describe('AAAA-MM-DD. Por defecto, el lunes de esta semana.'),
      hasta: z.string().optional().describe('AAAA-MM-DD. Por defecto, hoy.'),
    },
    async ({ desde, hasta }, data) => {
      const zone = zoneOf(data);
      const from = desde ? day(desde, zone) : mondayForDate(todayInZone(zone));
      const to = day(hasta, zone);
      return data.fichajes
        .filter((record) => record.fecha >= from && record.fecha <= to)
        .map((record) => ({
          id: record.id,
          fecha: record.fecha,
          entrada: when(record.inicio_en, zone),
          salida: when(record.fin_en, zone) ?? 'abierto',
          duracion: record.fin_en ? hours(record.duracion_segundos) : null,
        }));
    },
    { readOnly: true },
  );

  tool(
    'listar_descansos',
    'Descansos entre dos fechas.',
    {
      desde: z.string().optional().describe('AAAA-MM-DD. Por defecto, el lunes de esta semana.'),
      hasta: z.string().optional().describe('AAAA-MM-DD. Por defecto, hoy.'),
    },
    async ({ desde, hasta }, data) => {
      const zone = zoneOf(data);
      const from = DateTime.fromISO(desde ? day(desde, zone) : mondayForDate(todayInZone(zone)), {
        zone,
      });
      const to = DateTime.fromISO(day(hasta, zone), { zone }).plus({ days: 1 });
      return data.breaks
        .filter(
          (item) =>
            Date.parse(item.fin_en) > from.toMillis() && Date.parse(item.inicio_en) < to.toMillis(),
        )
        .map((item) => ({
          id: item.id,
          inicio: when(item.inicio_en, zone),
          fin: when(item.fin_en, zone),
          duracion: hours((Date.parse(item.fin_en) - Date.parse(item.inicio_en)) / 1000),
          nota: item.nota,
        }));
    },
    { readOnly: true },
  );

  tool(
    'listar_calendario',
    'Festivos, vacaciones y asuntos propios de un año, y la bolsa anual de asuntos propios.',
    { anio: z.number().int().min(1900).max(2100).optional() },
    async ({ anio }, data) => {
      const year = anio ?? Number(todayInZone(zoneOf(data)).slice(0, 4));
      const allowance = readPersonalAllowance(data.profile.preferencias);
      const used = personalMinutesInYear(data.absences, year);
      return {
        anio: year,
        asuntos_propios: {
          usados: hours(used * 60),
          bolsa_anual: allowance === null ? null : hours(allowance * 60),
          disponibles: allowance === null ? null : hours(Math.max(0, allowance - used) * 60),
        },
        ausencias: data.absences
          .filter(
            (item) => item.inicio.startsWith(String(year)) || item.fin.startsWith(String(year)),
          )
          .map((item: CalendarAbsence) => ({
            id: item.id,
            tipo: item.tipo,
            titulo: item.titulo,
            inicio: item.inicio,
            fin: item.fin,
            ...(item.tipo === 'asuntos_propios' ? { horas: hours((item.minutos ?? 0) * 60) } : {}),
          })),
      };
    },
    { readOnly: true },
  );

  tool(
    'ver_ajustes',
    'Perfil (nombre, zona horaria, redondeo), jornada semanal vigente y anteriores, umbrales del % imputado y preferencias.',
    {},
    async (_args, data) => ({
      nombre: data.profile.nombre,
      zona_horaria: data.profile.zona_horaria,
      redondeo_minutos: data.profile.intervalo_redondeo_minutos,
      umbrales_imputacion: readImputationThresholds(data.profile.preferencias),
      preferencias: data.profile.preferencias,
      jornadas_semanales: data.configurations.map((configuration) => ({
        id: configuration.id,
        vigente_desde: configuration.vigente_desde,
        total: hours(configuration.minutos_semanales * 60),
        dias: data.days
          .filter((item) => item.configuracion_id === configuration.id)
          .map((item) => ({ dia: item.dia_semana, objetivo: hours(item.minutos_objetivo * 60) })),
      })),
    }),
    { readOnly: true },
  );

  // --- Timer -----------------------------------------------------------------------

  tool(
    'iniciar_cronometro',
    'Empieza a contar tiempo en una tarea (también con una hora de inicio pasada). Solo puede haber un cronómetro en marcha.',
    {
      tarea: z.string().describe('Id o nombre de la tarea.'),
      inicio: optionalText.describe('Hora de inicio pasada ("09:15"). Por defecto, ahora.'),
      descripcion: optionalText,
    },
    async ({ tarea, inicio, descripcion }, data) => {
      const task = findTask(data, tarea);
      const result = await command<{ parte: TimeEntry }>(
        'iniciar',
        payload({
          operacion_id: randomUUID(),
          tarea_id: task.id,
          inicio_en: inicio ? instant(inicio, zoneOf(data)) : undefined,
          descripcion,
        }),
      );
      return {
        iniciado: true,
        tarea: task.titulo,
        desde: when(result.parte.inicio_en, zoneOf(data)),
      };
    },
  );

  tool(
    'detener_cronometro',
    'Detiene el cronómetro en marcha. Si pasó por encima de un descanso, el parte se recorta a su alrededor.',
    {},
    async (_args, data) => {
      const running = data.entries.find((entry) => !entry.fin_en);
      if (!running) throw new ChambappError('No hay ningún cronómetro en marcha.');
      const result = await command<{ parte: TimeEntry }>('detener', {
        operacion_id: randomUUID(),
        parte_id: running.id,
      });
      const part = result.parte;
      const steps = planAroundBreaks(
        {
          id: part.id,
          version: part.version,
          tarea_id: part.tarea_id,
          inicio_en: part.inicio_en,
          fin_en: part.fin_en,
          descripcion: part.descripcion,
          imputado_en_odoo: part.imputado_en_odoo,
        },
        data.breaks,
      );
      await runSteps(steps);
      const task = data.tasks.find((row) => row.id === part.tarea_id);
      return {
        detenido: true,
        tarea: task?.titulo ?? null,
        inicio: when(part.inicio_en, zoneOf(data)),
        fin: when(part.fin_en, zoneOf(data)),
        duracion: hours((Date.parse(part.fin_en!) - Date.parse(part.inicio_en)) / 1000),
        recortado_por_descansos: steps.length > 0,
      };
    },
  );

  // --- Time entries ----------------------------------------------------------------

  tool(
    'crear_parte',
    'Registra tiempo hecho en una tarea entre dos horas. Si pisa otros partes, el más largo se recorta o divide (pide confirmar). Redacta la descripción según las instrucciones del usuario (instrucciones_usuario), salvo que te pida otra cosa.',
    {
      tarea: z.string().describe('Id o nombre de la tarea.'),
      inicio: z.string().describe('"HH:mm" (hoy o `fecha`), "AAAA-MM-DD HH:mm" o ISO.'),
      fin: z.string(),
      fecha: z
        .string()
        .optional()
        .describe('Día para horas sin fecha (AAAA-MM-DD). Por defecto hoy.'),
      descripcion: optionalText,
      imputado_en_odoo: z
        .boolean()
        .optional()
        .describe('Márcalo si ya está imputado en Odoo a mano.'),
      confirmar: confirm,
    },
    async ({ tarea, inicio, fin, fecha, descripcion, imputado_en_odoo, confirmar }, data) => {
      const zone = zoneOf(data);
      const date = fecha ? day(fecha, zone) : undefined;
      const task = findTask(data, tarea);
      const start = instant(inicio, zone, date);
      const end = instant(fin, zone, date);
      const plan = planEntry({
        draft: { start: Date.parse(start), end: Date.parse(end) },
        draftPayload: payload({
          tarea_id: task.id,
          descripcion: descripcion ?? null,
          imputado_en_odoo: imputado_en_odoo ?? false,
        }) as Record<string, string | number | boolean | null>,
        entries: plannedEntries(data),
        breaks: data.breaks,
        now: Date.now(),
      });
      return {
        tarea: task.titulo,
        inicio: when(start, zone),
        fin: when(end, zone),
        ...(await applyPlan(plan, !!confirmar)),
      };
    },
  );

  tool(
    'editar_parte',
    'Cambia un parte: horas, tarea, descripción o la marca de imputado en Odoo. Redacta la descripción según las instrucciones del usuario (instrucciones_usuario), salvo que te pida otra cosa.',
    {
      parte_id: z.string(),
      inicio: optionalText,
      fin: optionalText,
      tarea: optionalText.describe('Id o nombre de la nueva tarea.'),
      descripcion: z.string().optional(),
      imputado_en_odoo: z.boolean().optional(),
      confirmar: confirm,
    },
    async ({ parte_id, inicio, fin, tarea, descripcion, imputado_en_odoo, confirmar }, data) => {
      const zone = zoneOf(data);
      const entry = byId(data.entries, parte_id, 'el parte');
      if (!entry.fin_en && (inicio || fin))
        throw new ChambappError(
          'Ese parte tiene el cronómetro en marcha: detenlo antes de cambiar sus horas.',
        );
      const start = inicio ? instant(inicio, zone, entry.fecha) : entry.inicio_en;
      const end = fin ? instant(fin, zone, entry.fecha) : entry.fin_en!;
      const fields = payload({
        tarea_id: tarea ? findTask(data, tarea).id : undefined,
        descripcion: descripcion === undefined ? undefined : descripcion.trim() || null,
        imputado_en_odoo,
      }) as Record<string, string | number | boolean | null>;
      if (!inicio && !fin) {
        await command('editar_parte', { id: entry.id, version: entry.version, ...fields });
        return { guardado: true, cambios: [] };
      }
      const plan = planEntry({
        draft: { start: Date.parse(start), end: Date.parse(end) },
        draftId: entry.id,
        draftVersion: entry.version,
        draftPayload: { tarea_id: entry.tarea_id, descripcion: entry.descripcion, ...fields },
        entries: plannedEntries(data),
        breaks: data.breaks,
        now: Date.now(),
      });
      return applyPlan(plan, !!confirmar);
    },
  );

  tool(
    'eliminar_parte',
    'Borra un parte de horas. Confirma antes con el usuario.',
    { parte_id: z.string() },
    async ({ parte_id }, data) => {
      const entry = byId(data.entries, parte_id, 'el parte');
      await command('eliminar_parte', {
        id: entry.id,
        version: entry.version,
        descartar_activo: !entry.fin_en,
      });
      return { eliminado: true, parte: entryView(entry, data) };
    },
    { destructive: true },
  );

  tool(
    'marcar_imputado_odoo',
    'Marca partes como ya imputados en Odoo (a mano). Los partes de una misma tarea y día se imputan juntos y se redondean una sola vez.',
    { parte_ids: z.array(z.string()).min(1).max(1000) },
    async ({ parte_ids }, data) => {
      const entries = parte_ids.map((id) => byId(data.entries, id, 'el parte'));
      const groups = new Map<string, TimeEntry[]>();
      for (const entry of entries) {
        const key = `${entry.tarea_id}:${entry.jornada_id}`;
        groups.set(key, [...(groups.get(key) ?? []), entry]);
      }
      for (const list of groups.values())
        await command('imputar_partes', {
          partes: list.map((entry) => ({ id: entry.id, version: entry.version })),
        });
      return { imputados: entries.length, grupos: groups.size };
    },
  );

  tool(
    'deshacer_imputacion_odoo',
    'Quita la marca de imputado en Odoo de un parte (y de los imputados junto a él).',
    { parte_id: z.string() },
    async ({ parte_id }, data) => {
      const entry = byId(data.entries, parte_id, 'el parte');
      if (!entry.imputacion_odoo_id) throw new ChambappError('Ese parte no está imputado en Odoo.');
      const result = await command<{ partes: unknown[] }>('deshacer_imputacion', {
        id: entry.imputacion_odoo_id,
      });
      return { liberados: result.partes.length };
    },
  );

  // --- Attendance ------------------------------------------------------------------

  tool('fichar_entrada', 'Ficha la entrada ahora (hora del servidor).', {}, async (_args, data) => {
    if (data.fichajes.some((record) => !record.fin_en))
      throw new ChambappError('Ya hay un fichaje abierto: ficha la salida primero.');
    const record = await command<{ inicio_en: string }>('fichar_entrada', { id: randomUUID() });
    return { entrada: when(record.inicio_en, zoneOf(data)) };
  });

  tool('fichar_salida', 'Ficha la salida del fichaje abierto ahora.', {}, async (_args, data) => {
    const open = data.fichajes.find((record) => !record.fin_en);
    if (!open) throw new ChambappError('No hay ningún fichaje abierto.');
    const record = await command<{ inicio_en: string; fin_en: string }>('fichar_salida', {
      id: open.id,
      version: open.version,
    });
    return {
      entrada: when(record.inicio_en, zoneOf(data)),
      salida: when(record.fin_en, zoneOf(data)),
    };
  });

  tool(
    'crear_fichaje',
    'Añade un fichaje a mano: entrada y, si se sabe, salida.',
    {
      entrada: z.string().describe('"HH:mm" (hoy o `fecha`), "AAAA-MM-DD HH:mm" o ISO.'),
      salida: optionalText,
      fecha: z.string().optional(),
    },
    async ({ entrada, salida, fecha }, data) => {
      const zone = zoneOf(data);
      const date = fecha ? day(fecha, zone) : undefined;
      const record = await command<{ id: string; inicio_en: string; fin_en: string | null }>(
        'crear_fichaje',
        {
          id: randomUUID(),
          inicio_en: instant(entrada, zone, date),
          fin_en: salida ? instant(salida, zone, date) : null,
        },
      );
      return {
        id: record.id,
        entrada: when(record.inicio_en, zone),
        salida: when(record.fin_en, zone),
      };
    },
  );

  tool(
    'editar_fichaje',
    'Corrige la entrada o la salida de un fichaje.',
    { fichaje_id: z.string(), entrada: optionalText, salida: optionalText },
    async ({ fichaje_id, entrada, salida }, data) => {
      const zone = zoneOf(data);
      const record = byId(data.fichajes, fichaje_id, 'el fichaje');
      const saved = await command<{ inicio_en: string; fin_en: string | null }>(
        'editar_fichaje',
        payload({
          id: record.id,
          version: record.version,
          inicio_en: entrada ? instant(entrada, zone, record.fecha) : undefined,
          fin_en: salida ? instant(salida, zone, record.fecha) : undefined,
        }),
      );
      return { entrada: when(saved.inicio_en, zone), salida: when(saved.fin_en, zone) };
    },
  );

  tool(
    'eliminar_fichaje',
    'Borra un fichaje. Confirma antes con el usuario.',
    { fichaje_id: z.string() },
    async ({ fichaje_id }, data) => {
      const record = byId(data.fichajes, fichaje_id, 'el fichaje');
      await command('eliminar_fichaje', { id: record.id, version: record.version });
      return { eliminado: true };
    },
    { destructive: true },
  );

  // --- Breaks ----------------------------------------------------------------------

  async function saveBreak(
    data: WorkspaceData,
    args: { inicio: string; fin: string; fecha?: string; nota?: string; confirmar?: boolean },
    existing?: WorkspaceData['breaks'][number],
  ) {
    const zone = zoneOf(data);
    const date = args.fecha ? day(args.fecha, zone) : undefined;
    const start = instant(args.inicio, zone, date);
    let end = instant(args.fin, zone, date);
    // Like the app: a break that ends "earlier" than it starts goes past midnight.
    if (Date.parse(end) <= Date.parse(start))
      end = new Date(Date.parse(end) + 24 * 3600 * 1000).toISOString();
    // Checked before cutting any entry: the database would reject the break afterwards and
    // leave the entries already cut.
    const clash = data.breaks.find(
      (other) =>
        other.id !== existing?.id &&
        Date.parse(other.inicio_en) < Date.parse(end) &&
        Date.parse(other.fin_en) > Date.parse(start),
    );
    if (clash)
      throw new ChambappError(
        `Se solapa con otro descanso (${when(clash.inicio_en, zone)} – ${when(clash.fin_en, zone)}, id ${clash.id}).`,
      );
    const plan = planBreak({
      pause: { start: Date.parse(start), end: Date.parse(end) },
      entries: plannedEntries(data),
      now: Date.now(),
    });
    const result = await applyPlan(plan, !!args.confirmar, () =>
      command(
        'guardar_descanso',
        payload({
          id: existing?.id ?? randomUUID(),
          version: existing?.version,
          inicio_en: start,
          fin_en: end,
          nota: args.nota ?? existing?.nota ?? null,
        }),
      ),
    );
    return { inicio: when(start, zone), fin: when(end, zone), ...result };
  }

  tool(
    'crear_descanso',
    'Añade un descanso. Tiene prioridad: recorta o divide los partes que pisa (pide confirmar).',
    {
      inicio: z.string(),
      fin: z.string(),
      fecha: z.string().optional(),
      nota: optionalText,
      confirmar: confirm,
    },
    async (args, data) => saveBreak(data, args),
  );

  tool(
    'editar_descanso',
    'Cambia las horas o la nota de un descanso.',
    {
      descanso_id: z.string(),
      inicio: optionalText,
      fin: optionalText,
      nota: z.string().optional(),
      confirmar: confirm,
    },
    async ({ descanso_id, inicio, fin, nota, confirmar }, data) => {
      const existing = byId(data.breaks, descanso_id, 'el descanso');
      const zone = zoneOf(data);
      return saveBreak(
        data,
        {
          inicio: inicio ?? DateTime.fromISO(existing.inicio_en, { zone }).toISO()!,
          fin: fin ?? DateTime.fromISO(existing.fin_en, { zone }).toISO()!,
          fecha: DateTime.fromISO(existing.inicio_en, { zone }).toISODate()!,
          nota,
          confirmar,
        },
        existing,
      );
    },
  );

  tool(
    'eliminar_descanso',
    'Borra un descanso (los partes que recortó no se restauran).',
    { descanso_id: z.string() },
    async ({ descanso_id }, data) => {
      const existing = byId(data.breaks, descanso_id, 'el descanso');
      await command('eliminar_descanso', { id: existing.id, version: existing.version });
      return { eliminado: true };
    },
    { destructive: true },
  );

  // --- Projects and tasks ----------------------------------------------------------

  tool(
    'crear_proyecto',
    'Crea un proyecto.',
    {
      nombre: z.string().trim().min(1).max(200),
      cliente: optionalText,
      descripcion: optionalText,
      presupuesto_horas: z.number().min(0).optional(),
    },
    async ({ nombre, cliente, descripcion, presupuesto_horas }, data) => {
      const project = await command<Project>(
        'crear_proyecto',
        payload({
          nombre,
          cliente: cliente ?? null,
          descripcion: descripcion ?? null,
          presupuesto_minutos:
            presupuesto_horas === undefined ? null : Math.round(presupuesto_horas * 60),
        }),
      );
      return projectView(project, data);
    },
  );

  tool(
    'editar_proyecto',
    'Cambia nombre, cliente, descripción o presupuesto de un proyecto, o lo archiva / restaura.',
    {
      proyecto: z.string().describe('Id o nombre.'),
      nombre: optionalText,
      cliente: z.string().optional(),
      descripcion: z.string().optional(),
      presupuesto_horas: z.number().min(0).nullable().optional(),
      archivado: z.boolean().optional(),
    },
    async ({ proyecto, nombre, cliente, descripcion, presupuesto_horas, archivado }, data) => {
      const project = findProject(data, proyecto);
      const saved = await command<Project>(
        'editar_proyecto',
        payload({
          id: project.id,
          version: project.version,
          nombre,
          cliente: cliente === undefined ? undefined : cliente.trim() || null,
          descripcion: descripcion === undefined ? undefined : descripcion.trim() || null,
          presupuesto_minutos:
            presupuesto_horas === undefined
              ? undefined
              : presupuesto_horas === null
                ? null
                : Math.round(presupuesto_horas * 60),
          archivado,
        }),
      );
      return projectView(saved, data);
    },
  );

  tool(
    'eliminar_proyecto',
    'Borra un proyecto con todas sus tareas y partes. Confirma antes con el usuario.',
    { proyecto: z.string() },
    async ({ proyecto }, data) => {
      const project = findProject(data, proyecto, true);
      await command('eliminar_proyecto', {
        id: project.id,
        version: project.version,
        confirmar_cascada: true,
      });
      return { eliminado: project.nombre };
    },
    { destructive: true },
  );

  tool(
    'crear_tarea',
    'Crea una tarea en un proyecto.',
    {
      proyecto: z.string().describe('Id o nombre del proyecto.'),
      titulo: z.string().trim().min(1).max(300),
      descripcion: z
        .string()
        .trim()
        .max(100_000)
        .optional()
        .describe('Descripción en Markdown (títulos, listas, enlaces…).'),
      estado: z.enum(['pendiente', 'en_curso', 'completada']).optional(),
      estimacion_horas: z.number().min(0).optional(),
      odoo_id: optionalText.describe('T seguido de dígitos, p. ej. T12345.'),
      odoo_url: optionalText,
    },
    async (
      { proyecto, titulo, descripcion, estado, estimacion_horas, odoo_id, odoo_url },
      data,
    ) => {
      const project = findProject(data, proyecto);
      const task = await command<Task>(
        'crear_tarea',
        payload({
          proyecto_id: project.id,
          titulo,
          descripcion: descripcion || null,
          estado: estado ?? 'pendiente',
          estimacion_minutos:
            estimacion_horas === undefined ? null : Math.round(estimacion_horas * 60),
          odoo_id: odoo_id?.toUpperCase(),
          odoo_url,
        }),
      );
      return taskView(task, { ...data, tasks: [...data.tasks, task] });
    },
  );

  tool(
    'editar_tarea',
    'Cambia título, descripción, estado, estimación, proyecto o datos de Odoo de una tarea, o la archiva / restaura.',
    {
      tarea: z.string().describe('Id o nombre.'),
      titulo: optionalText,
      descripcion: z
        .string()
        .max(100_000)
        .optional()
        .describe('Descripción en Markdown; vacía para quitarla.'),
      estado: z.enum(['pendiente', 'en_curso', 'completada']).optional(),
      estimacion_horas: z.number().min(0).nullable().optional(),
      proyecto: optionalText.describe('Mover a otro proyecto (id o nombre).'),
      odoo_id: z.string().optional(),
      odoo_url: z.string().optional(),
      archivada: z.boolean().optional(),
    },
    async (args, data) => {
      const task = findTask(data, args.tarea);
      const saved = await command<Task>(
        'editar_tarea',
        payload({
          id: task.id,
          version: task.version,
          titulo: args.titulo,
          descripcion: args.descripcion === undefined ? undefined : args.descripcion.trim() || null,
          estado: args.estado,
          estimacion_minutos:
            args.estimacion_horas === undefined
              ? undefined
              : args.estimacion_horas === null
                ? null
                : Math.round(args.estimacion_horas * 60),
          proyecto_id: args.proyecto ? findProject(data, args.proyecto).id : undefined,
          odoo_id:
            args.odoo_id === undefined ? undefined : args.odoo_id.trim().toUpperCase() || null,
          odoo_url: args.odoo_url === undefined ? undefined : args.odoo_url.trim() || null,
          archivado: args.archivada,
        }),
      );
      return taskView(saved, {
        ...data,
        tasks: data.tasks.map((row) => (row.id === saved.id ? saved : row)),
      });
    },
  );

  tool(
    'eliminar_tarea',
    'Borra una tarea con todos sus partes. Confirma antes con el usuario.',
    { tarea: z.string() },
    async ({ tarea }, data) => {
      const task = findTask(data, tarea, true);
      const running = data.entries.some((entry) => entry.tarea_id === task.id && !entry.fin_en);
      await command('eliminar_tarea', {
        id: task.id,
        version: task.version,
        confirmar_cascada: true,
        descartar_activo: running,
      });
      return { eliminada: task.titulo };
    },
    { destructive: true },
  );

  tool(
    'nota_temporal',
    'Notas temporales de una tarea (texto plano, sin cifrar): añadir, cambiar el texto, marcar como hecha / pendiente o borrar.',
    {
      tarea: z.string().describe('Id o nombre de la tarea.'),
      accion: z.enum(['anadir', 'editar', 'marcar_hecha', 'marcar_pendiente', 'borrar']),
      nota_id: optionalText.describe('Obligatorio salvo para añadir.'),
      texto: z.string().trim().min(1).max(4000).optional(),
    },
    async ({ tarea, accion, nota_id, texto }, data) => {
      const task = findTask(data, tarea);
      const notes = [...(task.notas_temporales ?? [])];
      if (accion === 'anadir') {
        if (!texto) throw new ChambappError('Falta el texto de la nota.');
        notes.push({ id: randomUUID(), texto, creado_en: new Date().toISOString(), hecha: false });
      } else {
        const index = notes.findIndex((note) => note.id === nota_id);
        if (index < 0) throw new ChambappError('No encuentro esa nota en la tarea.');
        if (accion === 'borrar') notes.splice(index, 1);
        else if (accion === 'editar') {
          if (!texto) throw new ChambappError('Falta el texto nuevo.');
          notes[index] = { ...notes[index]!, texto };
        } else notes[index] = { ...notes[index]!, hecha: accion === 'marcar_hecha' };
      }
      const saved = await saveTaskNotes(task, notes);
      return taskView(saved as unknown as Task, data, true);
    },
  );

  // --- Calendar and workday --------------------------------------------------------

  tool(
    'guardar_ausencia',
    'Crea o cambia un festivo, vacaciones (día entero, objetivo cero) o asuntos propios (horas que se restan del objetivo de un día).',
    {
      ausencia_id: optionalText.describe('Solo para editar una existente.'),
      tipo: z.enum(['festivo', 'vacaciones', 'asuntos_propios']),
      titulo: z.string().trim().min(1).max(200),
      inicio: z.string().describe('AAAA-MM-DD.'),
      fin: z
        .string()
        .optional()
        .describe('AAAA-MM-DD. Por defecto igual que inicio. Asuntos propios: un solo día.'),
      horas: z.number().positive().max(24).optional().describe('Solo asuntos propios.'),
    },
    async ({ ausencia_id, tipo, titulo, inicio, fin, horas }, data) => {
      const zone = zoneOf(data);
      const existing = ausencia_id ? byId(data.absences, ausencia_id, 'la ausencia') : null;
      const start = day(inicio, zone);
      const end = tipo === 'asuntos_propios' ? start : day(fin ?? inicio, zone);
      if (tipo === 'asuntos_propios' && !horas)
        throw new ChambappError('Indica cuántas horas de asuntos propios son.');
      const saved = await command<CalendarAbsence>(
        'guardar_ausencia',
        payload({
          id: existing?.id ?? randomUUID(),
          version: existing?.version,
          tipo,
          titulo,
          inicio: start,
          fin: end,
          minutos: tipo === 'asuntos_propios' ? Math.round(horas! * 60) : undefined,
        }),
      );
      return {
        id: saved.id,
        tipo: saved.tipo,
        titulo: saved.titulo,
        inicio: saved.inicio,
        fin: saved.fin,
      };
    },
  );

  tool(
    'eliminar_ausencia',
    'Borra un festivo, vacaciones o asuntos propios.',
    { ausencia_id: z.string() },
    async ({ ausencia_id }, data) => {
      const existing = byId(data.absences, ausencia_id, 'la ausencia');
      await command('eliminar_ausencia', { id: existing.id, version: existing.version });
      return { eliminada: existing.titulo };
    },
    { destructive: true },
  );

  tool(
    'editar_jornada',
    'Cambia el objetivo de horas o las notas de un día concreto.',
    {
      fecha: z.string().describe('AAAA-MM-DD.'),
      objetivo_horas: z.number().min(0).max(24).optional(),
      notas: z.string().optional(),
    },
    async ({ fecha, objetivo_horas, notas }, data) => {
      const date = day(fecha, zoneOf(data));
      let workday = data.jornadas.find((row) => row.fecha === date);
      if (!workday) {
        const result = await command<{ jornadas: WorkspaceData['jornadas'] | null }>(
          'generar_semana',
          {
            lunes: mondayForDate(date),
          },
        );
        workday = (result.jornadas ?? []).find((row) => row.fecha === date);
      }
      if (!workday)
        throw new ChambappError(
          'Ese día no tiene jornada (no es laborable en tu configuración semanal).',
        );
      const saved = await command<WorkspaceData['jornadas'][number]>(
        'editar_jornada',
        payload({
          id: workday.id,
          version: workday.version,
          minutos_objetivo:
            objetivo_horas === undefined ? undefined : Math.round(objetivo_horas * 60),
          notas: notas === undefined ? undefined : notas.trim() || null,
        }),
      );
      return {
        fecha: saved.fecha,
        objetivo: hours(saved.minutos_objetivo * 60),
        notas: saved.notas,
      };
    },
  );

  tool(
    'configurar_jornada_semanal',
    'Nueva jornada semanal a partir de un lunes: total de horas y días laborables, repartidas por igual o día a día. Las semanas ya generadas conservan su objetivo.',
    {
      vigente_desde: z.string().describe('Lunes (AAAA-MM-DD) desde el que se aplica.'),
      horas_semanales: z.number().positive().max(168),
      dias: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .optional()
        .describe('1 = lunes … 7 = domingo. Por defecto 1–5.'),
      reparto_horas: z
        .record(z.string(), z.number().min(0).max(24))
        .optional()
        .describe('Horas por día, p. ej. {"1": 8.5, "5": 6}. Debe sumar el total.'),
    },
    async ({ vigente_desde, horas_semanales, dias, reparto_horas }, data) => {
      const monday = day(vigente_desde, zoneOf(data));
      if (mondayForDate(monday) !== monday)
        throw new ChambappError('vigente_desde debe ser un lunes.');
      const saved = await command<{ id: string }>(
        'crear_configuracion_semanal',
        payload({
          vigente_desde: monday,
          minutos_semanales: Math.round(horas_semanales * 60),
          dias: dias ?? [1, 2, 3, 4, 5],
          reparto: reparto_horas
            ? Object.fromEntries(
                Object.entries(reparto_horas).map(([key, value]) => [key, Math.round(value * 60)]),
              )
            : undefined,
        }),
      );
      return { creada: saved.id, vigente_desde: monday };
    },
  );

  tool(
    'editar_perfil',
    'Cambia nombre, zona horaria, redondeo de los partes nuevos, umbrales del % imputado o la bolsa anual de asuntos propios.',
    {
      nombre: optionalText,
      zona_horaria: optionalText.describe('IANA, p. ej. Europe/Madrid.'),
      redondeo_minutos: z
        .union([
          z.literal(0),
          z.literal(5),
          z.literal(10),
          z.literal(15),
          z.literal(30),
          z.literal(60),
        ])
        .optional(),
      umbrales_imputacion: z
        .object({ verdeDesde: z.number(), ambarDesde: z.number(), maximo: z.number() })
        .optional()
        .describe('Porcentajes: ámbar < verde ≤ máximo ≤ 200.'),
      bolsa_asuntos_propios_horas: z.number().min(0).nullable().optional(),
    },
    async (args, data) => {
      const preferences = { ...data.profile.preferencias };
      if (args.umbrales_imputacion) preferences.umbrales_imputacion = args.umbrales_imputacion;
      if (args.bolsa_asuntos_propios_horas !== undefined)
        preferences.asuntos_propios_minutos_anuales =
          args.bolsa_asuntos_propios_horas === null
            ? undefined
            : Math.round(args.bolsa_asuntos_propios_horas * 60);
      const changedPreferences =
        !!args.umbrales_imputacion || args.bolsa_asuntos_propios_horas !== undefined;
      const saved = await command<WorkspaceData['profile']>(
        'editar_perfil',
        payload({
          version: data.profile.version,
          nombre: args.nombre,
          zona_horaria: args.zona_horaria,
          intervalo_redondeo_minutos: args.redondeo_minutos,
          preferencias: changedPreferences
            ? (JSON.parse(JSON.stringify(preferences)) as Json)
            : undefined,
        }),
      );
      return {
        nombre: saved.nombre,
        zona_horaria: saved.zona_horaria,
        redondeo_minutos: saved.intervalo_redondeo_minutos,
        umbrales_imputacion: readImputationThresholds(saved.preferencias),
        bolsa_asuntos_propios: readPersonalAllowance(saved.preferencias),
      };
    },
  );
}
