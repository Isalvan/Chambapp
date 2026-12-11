import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignedProjectChoice,
  assignedTaskCode,
  collectTaskLinks,
  existingAssignedTask,
  isClosedStatus,
  linkedTask,
} from '../extension/src/shared/odooSync.ts';
import {
  fullElementPath,
  MAX_FILTER_STEPS,
  matchesFullPath,
  parseAssignedRecipe,
  parseClosedRecipe,
} from '../extension/src/shared/odooSyncRecipe.ts';
import type { SyncTarget } from '../extension/src/shared/odooSyncRecipe.ts';
import { stableClasses } from '../extension/src/shared/fieldReader.ts';
import {
  APP_SOURCE,
  EXTENSION_SOURCE,
  isAppMessage,
  isExtensionMessage,
  isLocalOperation,
} from '../src/features/extension/protocol.ts';

const origin = 'https://company.odoo.com';
const listUrl = `${origin}/odoo/my-tasks`;

const button: SyncTarget = {
  selector: 'button[name="favorite"]',
  text: 'Mis tareas',
  fingerprint: {
    tag: 'button',
    attrs: { name: 'favorite' },
    classes: ['filter'],
    path: ['nav.favorites', 'div.control'],
    inDialog: false,
    scope: '',
    nth: 0,
    peers: 1,
  },
  fullPath: ['html.web', 'body', 'div.control', 'nav.favorites', 'button.filter'],
};
const taskLink: SyncTarget = {
  selector: '.card:nth-of-type(2) > a',
  text: 'Actualizar mapa',
  fingerprint: { ...button.fingerprint, tag: 'a', attrs: {}, classes: [], path: ['div.card'] },
  fullPath: ['html.web', 'body', 'main.list', 'div.card', 'a'],
};
const assigned = { listUrl, steps: [button], taskLink, nextPage: button };

test('assigned recipes keep the list, filter clicks, full paths and optional pagination', () => {
  assert.deepEqual(parseAssignedRecipe(assigned, origin), assigned);
  const defaults = { listUrl, steps: [], taskLink };
  assert.deepEqual(parseAssignedRecipe(defaults, origin), defaults);
  for (const corrupt of [
    null,
    [],
    { ...assigned, listUrl: 'https://other.example/odoo/my-tasks' },
    { ...assigned, listUrl: `${origin}/web/login?redirect=/odoo` },
    { ...assigned, listUrl: `${origin}/odoo/my-tasks/12` },
    { ...assigned, listUrl: 'https://person@company.odoo.com/odoo/my-tasks' },
    { ...assigned, steps: Array(MAX_FILTER_STEPS + 1).fill(button) },
    { ...assigned, steps: [null] },
    { ...assigned, taskLink: { ...taskLink, selector: ' ' } },
    { ...assigned, taskLink: { ...taskLink, fullPath: ['body', 'a'] } },
    { ...assigned, taskLink: { ...taskLink, fullPath: ['html', 'body..broken', 'a'] } },
    { ...assigned, taskLink: { ...taskLink, fullPath: ['html', 'body', 'button'] } },
    { ...assigned, taskLink: { ...taskLink, fingerprint: null } },
    { ...assigned, nextPage: null },
  ]) {
    assert.equal(parseAssignedRecipe(corrupt, origin), null);
  }
});

test('closed recipes validate the status target and the editable state texts', () => {
  const closed = { status: button, closedTexts: ['Resuelta', '  Anulada  ', 'Resuelta'] };
  assert.deepEqual(parseClosedRecipe(closed), {
    status: button,
    closedTexts: ['Resuelta', 'Anulada'],
  });
  for (const corrupt of [
    null,
    {},
    { ...closed, status: { ...button, fullPath: ['html', , 'button'] } },
    { ...closed, closedTexts: [] },
    { ...closed, closedTexts: ['  '] },
    { ...closed, closedTexts: ['Done', 1] },
    { ...closed, closedTexts: ['a'.repeat(201)] },
  ]) {
    assert.equal(parseClosedRecipe(corrupt), null);
  }
});

test('full paths retain all stable classes at every depth and compare levels without positions', () => {
  type Node = { tagName: string; classList: string[]; parentElement: Node | null };
  let node: Node | null = null;
  for (const [tagName, ...classList] of [
    ['HTML', 'web', 'active'],
    ['BODY', 'o_web_client', 'body-test'],
    ...Array.from({ length: 8 }, () => ['DIV', 'nested']),
    [
      'A',
      'zebra',
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'component.link',
      'o_selected',
      'generated123',
    ],
  ]) {
    node = { tagName: tagName!, classList, parentElement: node };
  }
  assert.ok(node);
  const path = fullElementPath(node, (element) =>
    stableClasses(element as unknown as Element, Infinity),
  );
  assert.deepEqual(path, [
    'html.web',
    'body.body-test.o_web_client',
    ...Array(8).fill('div.nested'),
    'a.component\\.link.five.four.one.seven.six.three.two.zebra',
  ]);
  assert.ok(
    matchesFullPath(path, [
      ...path.slice(0, -1),
      'a.one.zebra.two.three.four.five.six.seven.component\\.link',
    ]),
  );
  assert.ok(matchesFullPath(path, [...path.slice(0, -1), `${path.at(-1)}.new-class`]));
  assert.equal(matchesFullPath(path, path.slice(1)), false);
  assert.equal(
    matchesFullPath(path, ['html.web', 'section.body-test.o_web_client', ...path.slice(2)]),
    false,
  );
  assert.equal(matchesFullPath(path, ['html.web', 'body.o_web_client', ...path.slice(2)]), false);
  assert.equal(
    matchesFullPath(path, [...path.slice(0, -1), path.at(-1)!.replace('\\.', '.')]),
    false,
  );
});

test('task links resolve against the list and deduplicate route variants and repeated cards', () => {
  const hrefs = [
    '/odoo/project/11/tasks/21',
    '/odoo/my-tasks/21',
    '/web#id=21&model=project.task',
    '/odoo/my-tasks/22?debug=1',
    '/web#id=23&model=project.task',
    '/odoo/my-tasks',
    '/web#id=23&model=project.project',
    'https://other.example/odoo/my-tasks/24',
    'https://person@company.odoo.com/odoo/my-tasks/26',
    'javascript:void(0)',
    'https://[wrong',
  ];
  assert.deepEqual(collectTaskLinks(hrefs, listUrl), [
    { origin, recordId: 21, url: `${origin}/odoo/project/11/tasks/21` },
    { origin, recordId: 22, url: `${origin}/odoo/my-tasks/22?debug=1` },
    { origin, recordId: 23, url: `${origin}/web#id=23&model=project.task` },
  ]);
});

test('assigned tasks already linked by URL, record id or displayed code are skipped', () => {
  const [link] = collectTaskLinks(['/odoo/my-tasks/21'], listUrl);
  const task = { id: 'a', titulo: 'Tarea', proyecto_id: 'p', odoo_url: null, odoo_id: null };
  assert.equal(existingAssignedTask([], link!), null);
  assert.equal(
    existingAssignedTask([{ ...task, odoo_url: `${origin}/web#id=21&model=project.task` }], link!)
      ?.kind,
    'same',
  );
  assert.equal(existingAssignedTask([{ ...task, odoo_id: 't21' }], link!)?.kind, 'possible');
  assert.equal(
    existingAssignedTask([{ ...task, odoo_id: 'T456' }], link!, 'T456')?.kind,
    'possible',
  );
  assert.equal(
    existingAssignedTask([{ ...task, odoo_id: 'T21', eliminado_en: 'now' }], link!),
    null,
  );
  assert.equal(existingAssignedTask([{ ...task, odoo_id: 'T99' }], link!), null);
  assert.equal(assignedTaskCode({ code: null, recordId: 21 }), 'T21');
  assert.equal(assignedTaskCode({ code: 'T456', recordId: 21 }), 'T456');
});

test('project mapping uses an active project with a folded name or creates the Odoo name', () => {
  const project = { id: 'a', nombre: 'Formación', archivado_en: null, eliminado_en: null };
  const archived = { ...project, id: 'b', archivado_en: 'now' };
  assert.deepEqual(assignedProjectChoice([archived, project], 'FORMACION'), {
    kind: 'project',
    projectId: 'a',
  });
  assert.deepEqual(assignedProjectChoice([project], '[F] formacion'), {
    kind: 'project',
    projectId: 'a',
  });
  assert.deepEqual(assignedProjectChoice([archived], '[F] Formación'), {
    kind: 'new-project',
    name: 'Formación',
  });
  assert.deepEqual(assignedProjectChoice([], ''), { kind: 'new-project', name: 'Odoo' });
  assert.deepEqual(assignedProjectChoice([{ ...project, nombre: 'odoo' }], ' '), {
    kind: 'project',
    projectId: 'a',
  });
});

test('closed text uses exact folded defaults or the taught labels', () => {
  for (const label of [
    ' HECHO ',
    'hecha',
    'cerrado',
    'Cerráda:',
    'Done',
    'Cancelado',
    'cancelada',
    'Canceled',
  ])
    assert.equal(isClosedStatus(label), true, label);
  for (const label of ['En curso', 'Not done', 'Cancelada por revisar', 'Resuelta', ''])
    assert.equal(isClosedStatus(label), false, label);
  assert.equal(isClosedStatus(' Revisión   terminada ', ['Revision terminada']), true);
  assert.equal(isClosedStatus('Done', ['Resuelta']), false);
});

test('closing opens saved Odoo links and can resolve a code without borrowing links from another site', () => {
  const url = `${origin}/odoo/my-tasks/21`;
  assert.deepEqual(linkedTask({ odoo_url: url, odoo_id: 'T456' }, origin), {
    url,
    origin,
    recordId: 21,
  });
  assert.equal(linkedTask({ odoo_url: null, odoo_id: 'T21' }, origin)?.recordId, 21);
  assert.equal(
    linkedTask({ odoo_url: 'https://other.example/odoo/my-tasks/21', odoo_id: 'T21' }, origin),
    null,
  );
  assert.equal(linkedTask({ odoo_url: null, odoo_id: 'ABC-21' }, origin), null);
});

test('the bridge validates sync requests, progress, summaries and optimistic local edits', () => {
  const requestId = 'c41b1bbc-2093-4306-9e93-decf09cd02f5';
  const request = {
    source: APP_SOURCE,
    type: 'odoo-sync',
    requestId,
    userId: requestId,
    action: 'close-done',
    generation: null,
  };
  assert.ok(isAppMessage(request));
  assert.equal(isAppMessage({ ...request, action: 'open-many' }), false);
  assert.equal(isAppMessage({ ...request, userId: 'someone else' }), false);
  const progress = {
    source: EXTENSION_SOURCE,
    type: 'odoo-sync-progress',
    requestId,
    progress: { phase: 'reviewing', current: 3, total: 12 },
  };
  assert.ok(isExtensionMessage(progress));
  assert.equal(
    isExtensionMessage({ ...progress, progress: { phase: 'reviewing', current: 4, total: 3 } }),
    false,
  );
  const result = {
    source: EXTENSION_SOURCE,
    type: 'odoo-sync-result',
    requestId,
    result: {
      imported: ['Nueva tarea'],
      closed: [],
      existing: 2,
      errors: [{ task: 'T21', message: 'No se pudo leer.' }],
      error: '',
    },
  };
  assert.ok(isExtensionMessage(result));
  assert.equal(
    isExtensionMessage({ ...result, result: { ...result.result, existing: -1 } }),
    false,
  );
  assert.equal(
    isExtensionMessage({ ...result, result: { ...result.result, errors: ['Error'] } }),
    false,
  );
  const edit = { kind: 'completar-tarea-odoo', taskId: requestId, version: 3 };
  assert.ok(isLocalOperation(edit));
  assert.equal(isLocalOperation({ ...edit, version: -1 }), false);
});
