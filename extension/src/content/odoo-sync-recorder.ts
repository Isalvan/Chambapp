import { collectTaskLinks } from '../shared/odooSync';
import { clickLabel, statusTexts, syncTarget } from '../shared/odooSyncDom';
import { MAX_FILTER_STEPS } from '../shared/odooSyncRecipe';
import type { SyncRecipeKind, SyncTarget } from '../shared/odooSyncRecipe';
import {
  createTeachingOverlay,
  overlayButton as button,
  overlayElement as el,
} from '../shared/teachingOverlay';
import type { PopupResponse } from '../shared/messages';

type RecorderConfig = { kind: SyncRecipeKind; token: string; url: string };
type Step = 'filters' | 'task-link' | 'pagination' | 'status' | 'review';

declare global {
  var __chambappSyncRecorder: ((config: RecorderConfig) => boolean) | undefined;
  var __chambappSyncRecorderClose: (() => void) | undefined;
}

const instructions: Record<Exclude<Step, 'review'>, string> = {
  filters: 'Pulsa en Odoo los filtros o favoritos que aplicas para ver tus tareas asignadas.',
  'task-link': 'Haz clic en el enlace que abre una ficha desde una tarjeta de la lista.',
  pagination: 'Haz clic en el botón Siguiente o Cargar más.',
  status: 'Haz clic en el botón, selector o etapa que muestra el estado actual de esta tarea.',
};

function open({ kind, token, url }: RecorderConfig) {
  if (location.href !== url) return false;
  globalThis.__chambappSyncRecorderClose?.();
  globalThis.__chambappRecorderClose?.();
  globalThis.__chambappPickerClose?.();
  const title =
    kind === 'assigned' ? 'Sincronizar mis tareas asignadas' : 'Reconocer una tarea cerrada';
  const { host, panel, show, header, owns } = createTeachingOverlay(
    'chambapp-odoo-sync-recorder',
    `Chambapp: ${title}`,
  );
  const steps: SyncTarget[] = [];
  let step: Step = kind === 'assigned' ? 'filters' : 'status';
  let taskLink: SyncTarget | undefined;
  let nextPage: SyncTarget | undefined;
  let status: SyncTarget | undefined;
  let closedTexts = '';
  let error = '';
  let saving = false;
  let saved = false;

  function close() {
    host.remove();
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('keydown', onKey, true);
    globalThis.__chambappSyncRecorderClose = undefined;
  }

  function choose(next: Step) {
    step = next;
    error = '';
    show(null, false, '');
    render();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape' && !saving) close();
  }

  function onMove(event: PointerEvent) {
    if (!owns(event) && !saving && !saved && step !== 'review' && event.target instanceof Element)
      show(event.target, false, 'Chambapp');
    else show(null, false, '');
  }

  function onClick(event: MouseEvent) {
    if (owns(event) || saving || saved || step === 'review' || !(event.target instanceof Element))
      return;
    const element = event.target;
    if (step === 'filters' && steps.length < MAX_FILTER_STEPS) {
      steps.push(syncTarget(element, clickLabel(element)));
      error = '';
      render();
      return; // Let the real click apply the filter so the user can teach the next one.
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    if (step === 'task-link') {
      const link = element.closest<HTMLAnchorElement>('a[href]');
      if (!link || !collectTaskLinks([link.href], url).length) {
        error =
          'Aquí no hay un enlace a una tarea de Odoo. Haz clic sobre el enlace de una tarjeta.';
        render();
        return;
      }
      taskLink = syncTarget(element);
    } else if (step === 'pagination') {
      nextPage = syncTarget(element, clickLabel(element));
    } else if (step === 'status') {
      const [text] = statusTexts(element);
      if (!text || text.length > 200) {
        error = 'No se pudo leer el estado. Haz clic justo en el texto o en el selector.';
        render();
        return;
      }
      status = syncTarget(element, text);
      if (!closedTexts) closedTexts = text;
    } else {
      error = `Ya has enseñado ${MAX_FILTER_STEPS} clics. Elige ahora el enlace de una tarea.`;
      render();
      return;
    }
    choose('review');
  }

  async function save() {
    saving = true;
    error = '';
    render();
    const recipe =
      kind === 'assigned'
        ? { listUrl: url, steps, taskLink, nextPage }
        : {
            status,
            closedTexts: closedTexts
              .split(/\r?\n/)
              .map((text) => text.trim())
              .filter(Boolean),
          };
    try {
      const response: PopupResponse = await chrome.runtime.sendMessage({
        channel: 'odoo-sync-recipe-save',
        kind,
        token,
        recipe,
      });
      if (!response?.ok) throw new Error(response?.error ?? 'La extensión no ha respondido.');
      saved = true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      saving = false;
      render();
    }
  }

  function render() {
    panel.replaceChildren(header('Odoo'), el('h2', { text: title }));
    if (saved) {
      panel.append(
        el('p', {
          className: 'ok',
          text: 'Receta guardada. Ya puedes usarla en Tareas de Chambapp.',
        }),
        button('Cerrar', close, 'primary'),
      );
      return;
    }
    if (step !== 'review') panel.append(el('p', { text: instructions[step] }));
    if (step === 'filters')
      panel.append(
        el('p', {
          text: 'Si tu favorito es predeterminado en Odoo, puedes pasar directamente a elegir el enlace.',
        }),
        el('p', { text: `Clics de filtro registrados: ${steps.length} de ${MAX_FILTER_STEPS}.` }),
      );
    if (step === 'review' && kind === 'assigned')
      panel.append(
        el('p', {
          text: `Enlace de tarea registrado. ${nextPage ? 'Paginación registrada.' : 'Si hay más páginas, elige el botón para avanzar.'}`,
        }),
      );
    if (step === 'review' && kind === 'closed') {
      const input = el('textarea');
      input.id = 'chambapp-odoo-closed-texts';
      input.rows = 3;
      input.maxLength = 6_000;
      input.value = closedTexts;
      input.disabled = saving;
      input.addEventListener('input', () => (closedTexts = input.value));
      const label = el('label', {
        text: 'Escribe los estados que significan cerrada, uno por línea.',
      });
      label.htmlFor = input.id;
      panel.append(label, input);
    }
    if (error) panel.append(el('p', { className: 'warn', text: error }));
    if (saving) {
      panel.append(el('p', { text: 'Guardando…' }));
      return;
    }
    const actions = el('div', { className: 'row' });
    if (step === 'filters')
      actions.append(button('Elegir enlace de tarea', () => choose('task-link'), 'primary'));
    if (step === 'review') {
      actions.append(button('Guardar', () => void save(), 'primary'));
      if (kind === 'assigned')
        actions.append(
          button('Elegir paginación', () => choose('pagination')),
          button('Elegir otro enlace', () => choose('task-link'), 'ghost'),
        );
      else
        actions.append(
          button(
            'Elegir otro estado',
            () => {
              closedTexts = '';
              choose('status');
            },
            'ghost',
          ),
        );
    }
    if (step === 'pagination' || (step === 'task-link' && taskLink))
      actions.append(button('Volver', () => choose('review'), 'ghost'));
    actions.append(button('Cancelar', close, 'ghost'));
    panel.append(actions);
  }

  window.addEventListener('click', onClick, true);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('keydown', onKey, true);
  globalThis.__chambappSyncRecorderClose = close;
  render();
  return true;
}

globalThis.__chambappSyncRecorder ??= open;
