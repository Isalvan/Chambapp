import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceData } from '../src/domain/models.ts';
import {
  asDate,
  odooIdsIn,
  parseQuery,
  searchEntries,
  searchTasks,
  taskMatchesReference,
} from '../tools/mcp/search.ts';

const zone = 'Europe/Madrid';

function workspace(): WorkspaceData {
  const task = (id: string, extra: Record<string, unknown>) => ({
    id,
    proyecto_id: 'p1',
    titulo: id,
    descripcion: null,
    estado: 'pendiente',
    odoo_id: null,
    odoo_url: null,
    archivado_en: null,
    eliminado_en: null,
    creado_en: '2026-11-01T10:00:00Z',
    actualizado_en: '2026-11-01T10:00:00Z',
    ...extra,
  });
  const entry = (id: string, tarea: string, fecha: string, descripcion: string, extra = {}) => ({
    id,
    tarea_id: tarea,
    proyecto_id: tarea === 'c' ? 'p2' : 'p1',
    fecha,
    inicio_en: `${fecha}T09:00:00Z`,
    fin_en: `${fecha}T10:00:00Z`,
    duracion_real_segundos: 3600,
    descripcion,
    imputado_en_odoo: false,
    imputacion_odoo_id: null,
    odoo_id: null,
    odoo_url: null,
    ...extra,
  });
  return {
    projects: [
      { id: 'p1', nombre: 'Portal Clientes', cliente: 'ACME', archivado_en: null },
      { id: 'p2', nombre: 'Interno', cliente: null, archivado_en: null },
    ],
    tasks: [
      task('a', {
        titulo: 'Corregir login con Google',
        descripcion: 'El botón de **inicio de sesión** falla en Safari móvil.',
        odoo_id: 'T443212',
        odoo_url: 'https://erp.example.com/odoo/project/12/tasks/443212',
      }),
      task('b', {
        titulo: 'Migrar base de datos',
        notas_temporales: [{ id: 'n1', texto: 'revisar índices de facturas', creado_en: '' }],
        creado_en: '2026-12-03T08:00:00Z',
      }),
      task('c', { titulo: 'Reunión semanal', proyecto_id: 'p2', archivado_en: '2026-12-01' }),
      task('d', { titulo: 'Login de administradores' }),
    ],
    entries: [
      entry('e1', 'a', '2026-12-02', 'Reproducido el fallo en Safari'),
      entry('e2', 'a', '2026-12-03', 'Arreglo del token de sesión', { imputado_en_odoo: true }),
      entry('e3', 'b', '2026-12-03', 'Script de migración de facturas'),
      entry('e4', 'c', '2026-12-04', 'Daily y planificación'),
      entry('e5', 'b', '2026-12-05', 'Sigue la migración', { fin_en: null }),
    ],
  } as unknown as WorkspaceData;
}

test('asDate accepts ISO and European dates', () => {
  assert.equal(asDate('2026-12-03'), '2026-12-03');
  assert.equal(asDate('3/12/2026'), '2026-12-03');
  assert.equal(asDate('03-12-2026'), '2026-12-03');
  assert.equal(asDate('31/02/2026'), null);
  assert.equal(asDate('login'), null);
});

test('odooIdsIn reads ids from Odoo references and URLs', () => {
  assert.deepEqual(odooIdsIn('T443212'), ['T443212']);
  assert.deepEqual(odooIdsIn('443212'), ['T443212']);
  assert.deepEqual(odooIdsIn('https://erp.example.com/odoo/project/12/tasks/443212'), ['T443212']);
  assert.deepEqual(
    odooIdsIn('https://erp.example.com/web#id=443212&model=project.task&view_type=form'),
    ['T443212'],
  );
  assert.deepEqual(odooIdsIn('login'), []);
});

test('parseQuery splits words and dates and keeps URLs whole', () => {
  assert.deepEqual(parseQuery('Login  3/12/2026 «Safari»').words, ['login', 'safari']);
  assert.deepEqual(parseQuery('Login 3/12/2026').dates, ['2026-12-03']);
  assert.deepEqual(parseQuery('https://x.com/a b').words.length, 1);
});

test('taskMatchesReference by id, Odoo id and Odoo URL', () => {
  const [a] = workspace().tasks;
  assert.ok(taskMatchesReference(a!, 'a'));
  assert.ok(taskMatchesReference(a!, 't443212'));
  assert.ok(taskMatchesReference(a!, 'https://erp.example.com/web#id=443212&model=project.task'));
  assert.ok(taskMatchesReference(a!, 'https://ERP.example.com/odoo/project/12/tasks/443212/'));
  assert.ok(!taskMatchesReference(a!, 'login'));
});

test('searchTasks by any field, partial and in any order', () => {
  const data = workspace();
  const ids = (texto: string, extra = {}) =>
    searchTasks(data, { texto, ...extra }, zone).map((hit) => hit.task.id);
  assert.deepEqual(ids('login'), ['a', 'd']);
  assert.deepEqual(ids('safari sesion'), ['a']); // description, accents ignored, any order
  assert.deepEqual(ids('https://erp.example.com/odoo/project/12/tasks/443212'), ['a']);
  assert.deepEqual(ids('T443212'), ['a']);
  assert.deepEqual(ids('facturas indices'), ['b']); // temporary notes
  assert.deepEqual(ids('acme login'), ['a', 'd']); // client
  assert.deepEqual(ids('reunion'), []); // archived
  assert.deepEqual(ids('reunion', { incluir_archivadas: true }), ['c']);
  assert.deepEqual(ids('3/12/2026'), ['b', 'a']); // created or worked that day
  assert.deepEqual(ids('2026-12-03', { fecha_de: 'creacion' }), ['b']);
  const best = searchTasks(data, { texto: 'Corregir login con Google' }, zone)[0]!;
  assert.equal(best.task.id, 'a');
  assert.ok(best.score > searchTasks(data, { texto: 'login' }, zone)[1]!.score - 1);
  assert.deepEqual(
    searchTasks(data, { descripcion: 'safari' }, zone).map((hit) => hit.task.id),
    ['a'],
  );
  assert.deepEqual(
    searchTasks(data, { desde: '2026-12-02', hasta: '2026-12-02', fecha_de: 'trabajo' }, zone).map(
      (hit) => hit.task.id,
    ),
    ['a'],
  );
});

test('searchEntries by message, task, Odoo, project and date', () => {
  const data = workspace();
  const now = Date.parse('2026-12-05T11:00:00Z');
  const ids = (criteria: Parameters<typeof searchEntries>[1]) =>
    searchEntries(data, criteria, now).map((entry) => entry.id);
  assert.deepEqual(ids({ texto: 'migracion facturas' }), ['e3']);
  assert.deepEqual(ids({ texto: 'migracion' }), ['e5', 'e3']);
  assert.deepEqual(ids({ texto: 'T443212' }), ['e2', 'e1']);
  assert.deepEqual(ids({ texto: 'https://erp.example.com/web#id=443212' }), ['e2', 'e1']);
  assert.deepEqual(ids({ texto: 'google 2026-12-03' }), ['e2']);
  assert.deepEqual(ids({ texto: 'e4' }), ['e4']);
  assert.deepEqual(ids({ texto: 'interno' }), ['e4']);
  assert.deepEqual(ids({ descripcion: 'sesion' }), ['e2']);
  assert.deepEqual(ids({ tarea_ids: ['b'], en_curso: true }), ['e5']);
  assert.deepEqual(ids({ odoo: 'imputado' }), ['e2']);
  assert.deepEqual(ids({ desde: '2026-12-03', hasta: '2026-12-04' }).sort(), ['e2', 'e3', 'e4']);
  assert.deepEqual(ids({ duracion_min: 61 }), ['e5']); // running for two hours
});

test('isInitialize spots the request that opens an MCP session', async () => {
  const { isInitialize } = await import('../tools/mcp/tools.ts');
  assert.ok(isInitialize({ jsonrpc: '2.0', id: 1, method: 'initialize' }));
  assert.ok(isInitialize([{ method: 'notifications/initialized' }, { method: 'initialize' }]));
  assert.ok(!isInitialize({ jsonrpc: '2.0', id: 2, method: 'tools/call' }));
  assert.ok(!isInitialize(null));
});
