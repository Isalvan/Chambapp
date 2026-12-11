import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { QueueAction } from '../../../src/features/extension/protocol';
import { ask } from '../shared/messages';
import type { ExtensionState, QueueView, TabContext } from '../shared/messages';
import { Button, ErrorText, Notice } from '../shared/ui';
import { errorMessage } from '../shared/feedback';
import { MAX_TASK_DESCRIPTION_LENGTH } from '../../../src/domain/taskDescription';
import { formatFloatTime, normalizeOdooCode, parseFloatTime } from '../shared/odooTask';
import { originPattern } from '../shared/patterns';
import type { SyncRecipeKind } from '../shared/odooSyncRecipe';

const syncLabels = {
  assigned: {
    teach: 'Enseñar a sincronizar mis tareas asignadas',
    forget: 'Olvidar cómo sincronizar mis tareas asignadas',
  },
  closed: {
    teach: 'Enseñar cómo se ve una tarea cerrada',
    forget: 'Olvidar cómo se ve una tarea cerrada',
  },
};

function SyncTeaching({
  tabId,
  saved,
}: {
  tabId: number;
  saved: ExtensionState['odooSyncRecipes'];
}) {
  const [recipes, setRecipes] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(kind: SyncRecipeKind, forget: boolean) {
    setBusy(true);
    setError('');
    try {
      if (forget) setRecipes(await ask({ type: 'odoo-sync-recipe-remove', kind }));
      else {
        await ask({ type: 'odoo-sync-recorder-start', tabId, kind });
        window.close();
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack stack--tight">
      {(['assigned', 'closed'] as const).map((kind) => (
        <div className="stack stack--tight" key={kind}>
          <Button
            id={`odoo-sync-teach-${kind}`}
            variant="ghost"
            icon="generate"
            disabled={busy}
            onClick={() => void change(kind, false)}
          >
            {syncLabels[kind].teach}
          </Button>
          {recipes[kind] ? (
            <Button
              id={`odoo-sync-forget-${kind}`}
              variant="ghost"
              icon="close"
              disabled={busy}
              onClick={() => void change(kind, true)}
            >
              {syncLabels[kind].forget}
            </Button>
          ) : null}
        </div>
      ))}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Origin of a web page (http/https), or null for browser pages, files… */
function webOrigin(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Opens the field picker on the tab: asks for the site's permission (it needs this
 * click), then the worker shows the guided overlay and the popup closes.
 */
async function teach(tabId: number, origin: string) {
  const asking = chrome.permissions.request({ origins: [originPattern(origin)] });
  // Firefox closes the popup while it asks: the worker opens the picker once granted.
  void ask({ type: 'picker-pending', tabId }).catch(() => undefined);
  const granted = await asking;
  if (!granted) throw new Error('Sin el permiso Chambapp no puede leer esta web.');
  await ask({ type: 'picker-start', tabId });
  window.close();
}

/** Opens the imputation recorder on the tab, the same way as the field picker. */
async function teachImputation(tabId: number, origin: string) {
  const asking = chrome.permissions.request({ origins: [originPattern(origin)] });
  void ask({ type: 'recorder-pending', tabId }).catch(() => undefined);
  const granted = await asking;
  if (!granted) throw new Error('Sin el permiso Chambapp no puede imputar en esta web.');
  await ask({ type: 'recorder-start', tabId });
  window.close();
}

/**
 * "Enseñar a Chambapp a imputar aquí": records, on a task page, the clicks and fields
 * that log time in that app, so the send queue can replay them for any app.
 */
function ImputeCard({
  tab,
  name,
  taught,
  onRemoved,
}: {
  tab: chrome.tabs.Tab;
  name: string;
  taught: boolean;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const origin = webOrigin(tab.url);
  if (!origin || tab.id === undefined) return null;
  const run = (job: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    job().then(
      () => setBusy(false),
      (cause: unknown) => {
        setError(errorMessage(cause));
        setBusy(false);
      },
    );
  };
  const start = () => run(() => teachImputation(tab.id!, origin));
  const remove = () =>
    run(async () => {
      await ask({ type: 'recipe-remove', origin });
      onRemoved();
    });
  return (
    <div className="stack stack--tight">
      {taught ? (
        <p className="muted">Chambapp imputa en {name} con los pasos que le enseñaste.</p>
      ) : null}
      <Button variant="ghost" icon="generate" disabled={busy} onClick={start}>
        {taught
          ? 'Volver a enseñar cómo imputar aquí'
          : name === 'Odoo'
            ? '¿Falla la imputación? Enséñale a imputar aquí'
            : `Enseñar a Chambapp a imputar en ${name}`}
      </Button>
      {taught ? (
        <Button variant="ghost" icon="close" disabled={busy} onClick={remove}>
          Olvidar los pasos de imputación
        </Button>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** "Enseñar a Chambapp a leer esta página": the entry to the field picker. */
function TeachCard({
  tab,
  configured,
  detected,
}: {
  tab: chrome.tabs.Tab;
  configured: string | null;
  detected: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const origin = webOrigin(tab.url);
  if (!origin || tab.id === undefined) return null;
  const start = () => {
    setBusy(true);
    setError('');
    teach(tab.id!, origin).catch((cause: unknown) => {
      setError(errorMessage(cause));
      setBusy(false);
    });
  };
  if (detected)
    return (
      <div className="stack stack--tight">
        <Button variant="ghost" icon="edit" disabled={busy} onClick={start}>
          ¿Algún dato sale mal? Elegirlos en la página
        </Button>
        <ErrorText>{error}</ErrorText>
      </div>
    );
  return (
    <Notice
      icon="generate"
      title={
        configured
          ? `Esto no parece una tarea de ${configured}`
          : '¿Es esta la página de una tarea?'
      }
    >
      <p>
        {configured
          ? 'Abre una tarea en esta web. Si ya estás en una, vuelve a enseñarle a Chambapp dónde está cada dato.'
          : 'Enséñale a Chambapp a leerla: haz clic en el nombre, el proyecto y el resto de datos de la tarea, y acepta. Sirve para Jira, Odoo o cualquier otra web.'}
      </p>
      <Button
        variant={configured ? 'secondary' : 'primary'}
        icon="generate"
        style={{ marginTop: 8 }}
        disabled={busy}
        onClick={start}
      >
        {configured ? 'Volver a elegir los datos' : 'Enseñar a Chambapp a leer esta página'}
      </Button>
      <ErrorText>{error}</ErrorText>
    </Notice>
  );
}

const statusLabel: Record<QueueView['status'], { text: string; tone: string }> = {
  pending: { text: 'En cola', tone: '' },
  processing: { text: 'Enviando', tone: 'badge--accent' },
  success: { text: 'Imputado', tone: 'badge--success' },
  error: { text: 'Error', tone: 'badge--danger' },
  uncertain: { text: 'Revisa la línea', tone: 'badge--warning' },
  'sent-unmarked': { text: 'Sin marcar', tone: 'badge--warning' },
};

const NEW_PROJECT = '__new__';

function TaskImport({ context, onDone }: { context: TabContext; onDone: () => void }) {
  const detected = context.detected!;
  const appName = detected.app?.name ?? 'Odoo';
  const [title, setTitle] = useState(detected.title);
  const [project, setProject] = useState(
    context.suggestedProjectId ?? (detected.projectName ? NEW_PROJECT : ''),
  );
  const [newName, setNewName] = useState(detected.projectName);
  const [code, setCode] = useState(detected.code ?? '');
  const [estimate, setEstimate] = useState(
    detected.plannedMinutes === null || detected.plannedMinutes === undefined
      ? ''
      : formatFloatTime(detected.plannedMinutes),
  );
  const [description, setDescription] = useState(detected.description ?? '');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const missing = [
    !detected.title && 'nombre',
    !detected.projectName && !context.suggestedProjectId && 'proyecto',
    !detected.code && !detected.app && 'ID de Odoo',
    (detected.plannedMinutes === null || detected.plannedMinutes === undefined) &&
      'horas planificadas',
    !detected.description && 'descripción',
  ].filter(Boolean) as string[];
  const heading = detected.title || 'Tarea sin nombre detectado';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  if (context.existing?.kind === 'same')
    return (
      <section className="panel task-card stack--tight stack">
        <p className="eyebrow">Tarea de {appName}</p>
        <h2>{heading}</h2>
        <p className="form-ok">
          Ya está en Chambapp como «{context.existing.titulo}» en {context.existing.proyecto}.
        </p>
      </section>
    );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const typedCode = code.trim();
    if (typedCode && !normalizeOdooCode(typedCode)) {
      setError('El ID de Odoo debe ser una T seguida de números, por ejemplo T457973.');
      return;
    }
    const minutes = estimate.trim() ? parseFloatTime(estimate) : null;
    if (estimate.trim() && minutes === null) {
      setError('Escribe las horas como 1:30 o 1,5 (o déjalo vacío).');
      return;
    }
    setBusy(true);
    try {
      const result = await ask<{ kind: string; titulo: string }>({
        type: 'import-task',
        tabId: context.tabId,
        title,
        choice:
          project === NEW_PROJECT
            ? { kind: 'new-project', name: newName }
            : { kind: 'project', projectId: project },
        allowPossibleDuplicate: allowDuplicate,
        code: typedCode || null,
        estimacionMinutos: minutes,
        descripcion: description,
      });
      if (result.kind === 'possible-duplicate')
        setError('Ya existe una tarea con ese ID. Marca «Crear de todos modos» si es otra.');
      else {
        setDone(
          result.kind === 'existing' ? 'Ya estaba en Chambapp.' : 'Tarea añadida a Chambapp.',
        );
        onDone();
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel task-card stack" onSubmit={submit}>
      <div className="stack stack--tight">
        <div className="row">
          <p className="eyebrow">Tarea de {appName} detectada</p>
          <span className="spacer" />
          {detected.code ? <span className="badge">{detected.code}</span> : null}
        </div>
        <h2>{heading}</h2>
        {detected.projectName ? (
          <p className="dim">
            Proyecto en {appName}: {detected.projectName}
          </p>
        ) : null}
      </div>
      {missing.length ? (
        <Notice icon="info" title="Completa lo que falta">
          <p>
            No se ha podido leer de {appName}: {missing.join(', ')}. Rellénalo abajo antes de
            añadirla (el ID, las horas y la descripción son opcionales).
          </p>
        </Notice>
      ) : null}
      {context.existing?.kind === 'possible' ? (
        <Notice icon="info" title="Posible duplicado">
          <p>
            Ya hay una tarea con el ID {detected.code} («{context.existing.titulo}»,{' '}
            {context.existing.proyecto}). Puede ser de otra instancia de Odoo.
          </p>
          <label className="row" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={allowDuplicate}
              onChange={(event) => setAllowDuplicate(event.target.checked)}
            />
            Crear de todos modos
          </label>
        </Notice>
      ) : null}
      <div className="field">
        <label htmlFor="task-title">Nombre en Chambapp</label>
        <input
          id="task-title"
          value={title}
          placeholder="Escribe el nombre de la tarea"
          maxLength={300}
          onChange={(event) => setTitle(event.target.value)}
          required
          disabled={busy}
        />
      </div>
      <div className="field">
        <label htmlFor="task-project">Proyecto</label>
        <select
          id="task-project"
          value={project}
          onChange={(event) => setProject(event.target.value)}
          required
          disabled={busy}
        >
          <option value="" disabled>
            Elige un proyecto
          </option>
          {context.projects.map((item) => (
            <option key={item.id} value={item.id}>
              {item.nombre}
              {item.origen === 'local' ? ' · Local' : ''}
            </option>
          ))}
          <option value={NEW_PROJECT}>+ Crear proyecto nuevo…</option>
        </select>
        {project === NEW_PROJECT ? (
          <input
            aria-label="Nombre del proyecto nuevo"
            value={newName}
            maxLength={200}
            onChange={(event) => setNewName(event.target.value)}
            required
            disabled={busy}
          />
        ) : null}
      </div>
      <div className="row">
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="task-code">ID de Odoo</label>
          <input
            id="task-code"
            value={code}
            maxLength={64}
            placeholder="T457973"
            onChange={(event) => setCode(event.target.value)}
            disabled={busy}
          />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="task-estimate">Horas planificadas</label>
          <input
            id="task-estimate"
            value={estimate}
            maxLength={12}
            placeholder="1:30"
            inputMode="decimal"
            onChange={(event) => setEstimate(event.target.value)}
            disabled={busy}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="task-description">Descripción (Markdown)</label>
        <textarea
          id="task-description"
          className="task-description-input"
          value={description}
          maxLength={MAX_TASK_DESCRIPTION_LENGTH}
          rows={6}
          placeholder={`Se copia de ${appName}; puedes escribirla o editarla.`}
          spellCheck={false}
          onChange={(event) => setDescription(event.target.value)}
          disabled={busy}
        />
        <span className="field__hint">
          {description.length.toLocaleString('es')} caracteres · se verá con formato en Chambapp
        </span>
      </div>
      <ErrorText>{error}</ErrorText>
      {done ? <p className="form-ok">{done}</p> : null}
      <Button
        type="submit"
        variant="primary"
        icon="plus"
        block
        disabled={
          busy ||
          (context.existing?.kind === 'possible' &&
            !allowDuplicate &&
            normalizeOdooCode(code) === detected.code)
        }
      >
        {busy ? 'Añadiendo…' : 'Añadir a Chambapp'}
      </Button>
    </form>
  );
}

function QueueList({
  items,
  onAction,
  busy,
}: {
  items: QueueView[];
  onAction: (id: string, action: QueueAction) => void;
  busy: boolean;
}) {
  if (!items.length)
    return <p className="dim">Los partes que envíes desde Parte semanal aparecerán aquí.</p>;
  return (
    <ul className="list">
      {items.map((item) => {
        const label = statusLabel[item.status];
        return (
          <li key={item.requestId} className="list-item queue-item">
            <div className="row" style={{ width: '100%' }}>
              <span className="mono">{item.request.fecha}</span>
              <span className="mono">{item.request.horasFormato}</span>
              <span className="spacer" />
              <span className={`badge ${label.tone}`}>{label.text}</span>
            </div>
            <span
              className="truncate muted"
              style={{ width: '100%' }}
              title={item.request.descripcion}
            >
              {item.request.descripcion}
            </span>
            {item.error ? <span className="field__hint">{item.error}</span> : null}
            <div className="row row--wrap">
              {item.status === 'error' ? (
                <Button disabled={busy} onClick={() => onAction(item.requestId, 'retry')}>
                  Reintentar
                </Button>
              ) : null}
              {item.status === 'uncertain' ? (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => onAction(item.requestId, 'confirm-not-created')}
                  >
                    No se creó: reintentar
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => onAction(item.requestId, 'confirm-created')}
                  >
                    Sí se creó: marcar
                  </Button>
                </>
              ) : null}
              {['pending', 'error', 'sent-unmarked', 'success'].includes(item.status) ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onAction(item.requestId, 'discard')}
                >
                  {item.status === 'success' ? 'Quitar' : 'Descartar'}
                </Button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function OdooView({ state, tab }: { state: ExtensionState; tab: chrome.tabs.Tab | null }) {
  const [context, setContext] = useState<TabContext | null>(null);
  const [queue, setQueue] = useState<QueueView[]>([]);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const origin = state.settings.odooOrigin;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      tab?.id !== undefined && webOrigin(tab.url)
        ? ask<TabContext>({ type: 'tab-context', tabId: tab.id })
        : Promise.resolve(null),
      ask<QueueView[]>({ type: 'queue-list' }),
    ]).then(
      ([nextContext, nextQueue]) => {
        if (cancelled) return;
        setContext(nextContext);
        setQueue(nextQueue);
      },
      (cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tab, origin, version]);

  useEffect(() => {
    const listener = (message: { channel?: string }) => {
      if (message?.channel === 'queue-changed')
        void ask<QueueView[]>({ type: 'queue-list' }).then(setQueue, () => undefined);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const [acting, setActing] = useState(false);
  async function act(requestId: string, action: QueueAction) {
    if (acting) return;
    setError('');
    setActing(true);
    try {
      setQueue(await ask<QueueView[]>({ type: 'queue-action', requestId, action }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActing(false);
    }
  }

  const odooReady = !!state.settings.odooOrigin && state.odooPermission;
  const pageOrigin = webOrigin(tab?.url);
  const configured =
    state.taskSites.find((site) => site.origin === pageOrigin)?.name ??
    (pageOrigin && pageOrigin === state.settings.odooOrigin ? 'Odoo' : null);

  return (
    <div className="stack">
      <ErrorText>{error}</ErrorText>
      {context?.detected ? (
        <TaskImport
          key={context.detected.url}
          context={context}
          onDone={() => setVersion((value) => value + 1)}
        />
      ) : null}
      {tab ? <TeachCard tab={tab} configured={configured} detected={!!context?.detected} /> : null}
      {tab && configured && context?.detected ? (
        <ImputeCard
          tab={tab}
          name={configured}
          taught={!!state.taskSites.find((site) => site.origin === pageOrigin)?.imputation}
          onRemoved={() => setVersion((value) => value + 1)}
        />
      ) : null}
      {odooReady && pageOrigin === origin && tab?.id !== undefined ? (
        <SyncTeaching key={origin} tabId={tab.id} saved={state.odooSyncRecipes} />
      ) : null}
      {!context?.detected && !pageOrigin ? (
        <Notice icon="external" title="Abre una tarea">
          <p>
            En la página de una tarea (de {state.settings.odooOrigin ? 'tu Odoo, ' : ''}Jira o
            cualquier otra web) el icono muestra «+» y aquí podrás añadirla a Chambapp.
          </p>
        </Notice>
      ) : null}
      <div className="section-title">
        <p className="eyebrow">Envíos de horas</p>
      </div>
      {odooReady ? null : (
        <Notice icon="settings" title="Configura tu Odoo">
          <p>Indica la dirección de tu Odoo en los ajustes para enviar partes de horas.</p>
          <Button style={{ marginTop: 8 }} onClick={() => void chrome.runtime.openOptionsPage()}>
            Abrir ajustes
          </Button>
        </Notice>
      )}
      <QueueList items={queue} busy={acting} onAction={(id, action) => void act(id, action)} />
    </div>
  );
}
