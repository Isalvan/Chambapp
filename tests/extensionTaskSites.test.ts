import assert from 'node:assert/strict';
import test from 'node:test';
import {
  matchesPage,
  parseTaskSite,
  parseTaskSites,
  patternFromUrl,
  siteNameFromOrigin,
  taskPageKey,
  taskSitesToStore,
  titleWithReference,
  upsertTaskSite,
} from '../extension/src/shared/taskSites.ts';
import type { TaskSite } from '../extension/src/shared/taskSites.ts';
import { findExistingTask } from '../extension/src/shared/odooTask.ts';
import { createImporter } from '../extension/src/shared/importTask.ts';

const jira = 'https://empresa.atlassian.net';

test('patternFromUrl turns the parts that name one task into wildcards', () => {
  assert.deepEqual(patternFromUrl(`${jira}/browse/ABC-123`), {
    path: ['browse', '*'],
    hash: [],
    query: [],
  });
  assert.deepEqual(
    patternFromUrl(`${jira}/jira/software/projects/ABC/boards/1?selectedIssue=ABC-7&view=detail`),
    {
      path: ['jira', 'software', 'projects', 'ABC', 'boards', '*'],
      hash: [],
      query: ['selectedIssue'],
    },
  );
  assert.deepEqual(
    patternFromUrl('https://app.example.com/#/tasks/550e8400-e29b-41d4-a716-446655440000'),
    {
      path: [],
      hash: ['tasks', '*'],
      query: [],
    },
  );
});

test('matchesPage and taskPageKey recognise other tasks of the same site, and only those', () => {
  const page = patternFromUrl(`${jira}/browse/ABC-123`);
  assert.equal(matchesPage(page, `${jira}/browse/XYZ-9`), true);
  assert.equal(matchesPage(page, `${jira}/browse`), false);
  assert.equal(matchesPage(page, `${jira}/projects/ABC`), false);
  assert.equal(matchesPage(page, `${jira}/browse/ABC-1/comments`), false);
  // Volatile query and hash do not change the task.
  assert.equal(
    taskPageKey(page, `${jira}/browse/ABC-123?focusedCommentId=5#top`),
    `${jira}/browse/ABC-123`,
  );
  const board = patternFromUrl(`${jira}/jira/boards/1?selectedIssue=ABC-7`);
  assert.equal(
    taskPageKey(board, `${jira}/jira/boards/1?view=x&selectedIssue=ABC-8`),
    `${jira}/jira/boards/1?selectedIssue=ABC-8`,
  );
  assert.equal(taskPageKey(board, `${jira}/jira/boards/1`), null);
  assert.equal(taskPageKey(page, 'no es una url'), null);
});

test('parseTaskSite keeps only valid data', () => {
  const site = parseTaskSite({
    origin: jira,
    name: '  Jira   del equipo ',
    page: { path: ['browse', '*'], hash: [], query: [] },
    fields: {
      title: { selector: 'h1[data-testid="summary"]', label: '' },
      project: { selector: '', label: 'Proyecto' },
      evil: { selector: 'x', label: '' },
    },
    updatedAt: 5,
  });
  assert.ok(site);
  assert.equal(site.name, 'Jira del equipo');
  assert.deepEqual(Object.keys(site.fields), ['title']);
  assert.equal(parseTaskSite({ ...site, origin: `${jira}/path` }), null);
  assert.equal(parseTaskSite({ ...site, origin: 'javascript:alert(1)' }), null);
  assert.equal(parseTaskSite({ ...site, page: { path: 'browse', hash: [], query: [] } }), null);
  assert.equal(parseTaskSite({ ...site, name: '' })?.name, 'Empresa');
  // Duplicated origins keep the first one.
  assert.equal(parseTaskSites([site, { ...site, name: 'Otra' }, 3]).length, 1);
});

test('upsertTaskSite replaces the site of the same origin', () => {
  const site = parseTaskSite({
    origin: jira,
    name: 'Jira',
    page: { path: [], hash: [], query: [] },
    fields: {},
  })!;
  const sites = upsertTaskSite([site], { ...site, name: 'Jira 2' });
  assert.equal(sites.length, 1);
  assert.equal(sites[0]!.name, 'Jira 2');
});

test('siteNameFromOrigin and titleWithReference', () => {
  assert.equal(siteNameFromOrigin('https://www.linear.app'), 'Linear');
  assert.equal(titleWithReference('Arreglar login', 'ABC-12'), '[ABC-12] Arreglar login');
  assert.equal(titleWithReference('[ABC-12] Arreglar login', 'ABC-12'), '[ABC-12] Arreglar login');
  assert.equal(titleWithReference('Arreglar login', '  '), 'Arreglar login');
});

const site: TaskSite = {
  origin: jira,
  name: 'Jira',
  page: { path: ['browse', '*'], hash: [], query: [] },
  fields: { title: { selector: 'h1', label: '' } },
  updatedAt: 0,
};
const appKey = (url: string) => taskPageKey(site.page, url);

test('findExistingTask matches a task of another app by its page, not by Odoo ids', () => {
  const tasks = [
    {
      id: 'a',
      titulo: 'Login',
      proyecto_id: 'p',
      odoo_id: null,
      odoo_url: `${jira}/browse/ABC-1?x=1`,
      eliminado_en: null,
    },
    {
      id: 'b',
      titulo: 'Odoo',
      proyecto_id: 'p',
      odoo_id: null,
      odoo_url: 'https://empresa.odoo.com/odoo/project/1/tasks/0',
      eliminado_en: null,
    },
  ];
  const detected = {
    origin: jira,
    recordId: 0,
    code: null,
    app: { name: 'Jira', key: `${jira}/browse/ABC-1` },
  };
  assert.equal(findExistingTask(tasks, detected, appKey)?.task.id, 'a');
  assert.equal(
    findExistingTask(
      tasks,
      { ...detected, app: { name: 'Jira', key: `${jira}/browse/ABC-2` } },
      appKey,
    ),
    null,
  );
});

test('the importer keeps one import per task page of another app', async () => {
  const tasks: {
    id: string;
    titulo: string;
    proyecto_id: string;
    odoo_id: string | null;
    odoo_url: string | null;
    eliminado_en: string | null;
  }[] = [];
  const importTask = createImporter({
    loadProjects: async () => [{ id: 'p1', nombre: 'Web', archivado_en: null, eliminado_en: null }],
    loadTasks: async () => [...tasks],
    createProject: async () => {
      throw new Error('no');
    },
    createTask: async (task) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const created = { id: `t${tasks.length + 1}`, eliminado_en: null, ...task };
      tasks.push(created);
      return created;
    },
  });
  const input = (key: string) => ({
    userId: 'u',
    detected: {
      origin: jira,
      recordId: 0,
      app: { name: 'Jira', key: `${jira}/browse/${key}` },
      url: `${jira}/browse/${key}`,
      title: key,
      projectName: '',
      code: null,
      plannedMinutes: null,
    },
    title: key,
    choice: { kind: 'project' as const, projectId: 'p1' },
    allowPossibleDuplicate: false,
    appKey,
  });
  const [first, second, other] = await Promise.all([
    importTask(input('ABC-1')),
    importTask(input('ABC-1')),
    importTask(input('ABC-2')),
  ]);
  assert.equal(first.task.id, second.task.id);
  assert.notEqual(other.task.id, first.task.id);
  assert.equal(tasks.length, 2);
  assert.equal((await importTask(input('ABC-1'))).kind, 'existing');
});

// ---------------------------------------------------------------- going back to a version

test('taskSitesToStore keeps what a newer version stored and this one cannot read', () => {
  const target = { selector: '#hours', text: '', label: 'Horas' };
  const recipe = {
    steps: [
      { kind: 'fill', target, value: 'hours', future: 'paso nuevo' },
      { kind: 'fill', target: { ...target, selector: '#desc' }, value: 'description' },
      { kind: 'save', target: { ...target, selector: '#save' } },
    ],
    dateFormat: 'dmy',
    hoursFormat: 'clock',
    updatedAt: 5,
  };
  const page = { path: ['browse', '*'], hash: [], query: [] };
  const jiraSite = {
    origin: jira,
    name: 'Jira',
    page,
    fields: {},
    imputation: recipe,
    updatedAt: 1,
    color: 'azul',
  };
  const unreadableRecipe = { steps: [{ kind: 'teleport', target }], updatedAt: 9 };
  const odoo = 'https://odoo.empresa.com';
  const odooSite = {
    origin: odoo,
    name: 'Odoo',
    page,
    fields: {},
    imputation: unreadableRecipe,
    updatedAt: 2,
  };
  const futureSite = { origin: 'https://linear.app', page: { routes: [] }, name: 'Linear' };
  const stored = [jiraSite, odooSite, futureSite];
  const sites = parseTaskSites(stored);
  assert.equal(sites.length, 2);

  // Nothing changed: everything is stored exactly as it was.
  assert.deepEqual(taskSitesToStore(stored, sites), stored);

  // A site edited here keeps its unknown fields and the recipe it did not change.
  const edited = sites.map((site) =>
    site.origin === jira ? { ...site, name: 'Mi Jira', updatedAt: 3 } : site,
  );
  const [jiraAfter, odooAfter, futureAfter] = taskSitesToStore(stored, edited) as Record<
    string,
    unknown
  >[];
  assert.equal(jiraAfter!.name, 'Mi Jira');
  assert.equal(jiraAfter!.color, 'azul');
  assert.deepEqual(jiraAfter!.imputation, recipe);
  assert.deepEqual(odooAfter, odooSite);
  assert.deepEqual(futureAfter, futureSite);

  // A recipe removed here is removed; a recipe this version cannot read is kept.
  const removed = sites.map((site) => {
    const { imputation: _gone, ...rest } = site;
    void _gone;
    return { ...rest, updatedAt: 4 };
  });
  const after = taskSitesToStore(stored, removed) as Record<string, unknown>[];
  assert.equal(after[0]!.imputation, undefined);
  assert.deepEqual(after[1]!.imputation, unreadableRecipe);

  // A site removed here is removed; unreadable sites stay unless one of the same origin is saved.
  const onlyOdoo = taskSitesToStore(stored, sites.slice(1)) as Record<string, unknown>[];
  assert.deepEqual(
    onlyOdoo.map((site) => site.origin),
    [odoo, 'https://linear.app'],
  );
  const linear = parseTaskSite({ origin: 'https://linear.app', page, fields: {}, updatedAt: 6 })!;
  assert.deepEqual(
    (taskSitesToStore(stored, [...sites, linear]) as Record<string, unknown>[]).map(
      (site) => site.origin,
    ),
    [jira, odoo, 'https://linear.app'],
  );
  assert.deepEqual(taskSitesToStore(undefined, sites.slice(0, 1)), sites.slice(0, 1));
});
