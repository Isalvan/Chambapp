// Injected by the worker when the user chooses "Enseñar a Chambapp a imputar aquí".
// A guided overlay over a task page: the user logs time the way they would by hand
// (open the form, type the date, the description and the hours, pick options) and, for
// each step, shows Chambapp where it happens. Chambapp keeps the steps as a recipe
// (shared/imputeRecipe.ts) and plays them back on every send. The final "Guardar" is
// recorded but never pressed here. Same closed shadow root and textContent-only texts
// as the field picker.
import { DATE_FORMATS, formatOdooDate } from '../shared/automation';
import type { DateFormat } from '../shared/automation';
import { labelFor, selectorFor } from '../shared/fieldReader';
import { ambiguityNote, fingerprintOf } from '../shared/elementFingerprintDom';
import {
  HOURS_EXAMPLES,
  HOURS_FORMATS,
  IMPUTE_VALUE_LABELS,
  describeStep,
  formatHours,
  recipeProblem,
} from '../shared/imputeRecipe';
import type {
  HoursFormat,
  ImputeRecipe,
  ImputeStep,
  ImputeTarget,
  ImputeValue,
} from '../shared/imputeRecipe';
import type { PopupResponse } from '../shared/messages';
import {
  createTeachingOverlay,
  overlayButton as button,
  overlayElement as el,
} from '../shared/teachingOverlay';

export type RecorderConfig = {
  /** App name ("Jira", "Odoo"). */
  name: string;
  /** The date format set for Odoo, proposed first. */
  dateFormat: DateFormat;
  /** Steps of the recipe saved before, if any (recording again replaces it). */
  previous: number;
};

declare global {
  var __chambappRecorder: ((config: RecorderConfig) => void) | undefined;
  var __chambappRecorderClose: (() => void) | undefined;
}

type Action = 'click' | 'date' | 'description' | 'hours' | 'choose' | 'save';

const ACTIONS: { action: Action; text: string }[] = [
  { action: 'click', text: 'Pulsar un botón o pestaña' },
  { action: 'date', text: 'Escribir la fecha' },
  { action: 'description', text: 'Escribir la descripción' },
  { action: 'hours', text: 'Escribir las horas' },
  { action: 'choose', text: 'Elegir en una lista' },
  { action: 'save', text: 'Pulsar Guardar (último paso)' },
];

const ASK: Record<Action, string> = {
  click: 'el botón, pestaña o enlace que pulsarías',
  date: 'el campo de la fecha',
  description: 'el campo de la descripción',
  hours: 'el campo de las horas',
  choose: 'la lista desplegable',
  save: 'el botón de guardar',
};

const EXAMPLE_DESCRIPTION = 'Prueba de Chambapp (no se guarda)';
const DATE_NAMES: Record<DateFormat, string> = {
  dmy: 'día/mes/año',
  mdy: 'mes/día/año',
  ymd: 'año-mes-día',
};

const CONTROL = 'input:not([type="hidden"]), textarea, select, [contenteditable="true"]';

type Step =
  | { kind: 'intro' }
  | { kind: 'menu'; note: string }
  | { kind: 'pick'; action: Action; chosen: Element | null; history: Element[] }
  | { kind: 'format'; action: 'date' | 'hours'; control: HTMLElement }
  | { kind: 'option'; control: HTMLSelectElement }
  | { kind: 'finish' }
  | { kind: 'done'; message: string; failed: boolean };

const normalize = (value: string | null | undefined) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

function controlIn(element: Element): HTMLElement | null {
  if (element.matches(CONTROL)) return element as HTMLElement;
  return element.querySelector<HTMLElement>(CONTROL);
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function typeInto(element: HTMLElement, value: string) {
  element.focus();
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  } else if (element.isContentEditable) element.textContent = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  element.blur();
}

function open(config: RecorderConfig) {
  const {
    host,
    panel,
    show,
    header,
    owns: own,
  } = createTeachingOverlay('chambapp-impute-recorder', 'Chambapp: enseñar a imputar horas');

  const steps: ImputeStep[] = [];
  let dateFormat: DateFormat = config.dateFormat;
  let hoursFormat: HoursFormat = 'clock';
  let step: Step = { kind: 'intro' };
  let hovered: Element | null = null;
  let saving = false;

  const picking = () => step.kind === 'pick' && !step.chosen;
  function stepList() {
    const list = el('ol', { className: 'steps' });
    for (const item of steps) list.append(el('li', { text: describeStep(item) }));
    return list;
  }

  function close() {
    window.removeEventListener('mousemove', onMove, true);
    for (const type of BLOCKED) window.removeEventListener(type, block, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', reposition, true);
    window.removeEventListener('resize', reposition);
    host.remove();
    if (globalThis.__chambappRecorderClose === close)
      globalThis.__chambappRecorderClose = undefined;
  }

  function target(element: Element, withText: boolean): ImputeTarget {
    const text = withText
      ? normalize((element as HTMLElement).innerText ?? element.textContent)
      : '';
    return {
      selector: selectorFor(element),
      text: text.length <= 80 ? text : '',
      label: withText ? '' : labelFor(element),
      // Its HTML and surroundings: two buttons called «Guardar» are told apart by them.
      fingerprint: fingerprintOf(element, !withText),
    };
  }

  function menu(note = '') {
    step = { kind: 'menu', note };
    hovered = null;
    render();
  }

  /** The user accepted the highlighted element for the current action. */
  function accept(action: Action, chosen: Element) {
    if (action === 'click') {
      steps.push({ kind: 'click', target: target(chosen, true) });
      // Do it for real, so the page moves on (a dialog opens, a tab shows its list…).
      menu('Hecho: lo hemos pulsado por ti. ¿Qué haces después?');
      (chosen as HTMLElement).click();
      return;
    }
    if (action === 'save') {
      steps.push({ kind: 'save', target: target(chosen, true) });
      step = { kind: 'finish' };
      render();
      return;
    }
    const control = controlIn(chosen);
    if (!control) return;
    if (action === 'choose') {
      if (control instanceof HTMLSelectElement) step = { kind: 'option', control };
      render();
      return;
    }
    if (action === 'date' || action === 'hours') {
      step = { kind: 'format', action, control };
      render();
      return;
    }
    steps.push({ kind: 'fill', target: target(control, false), value: 'description' });
    typeInto(control, EXAMPLE_DESCRIPTION);
    menu(`Hemos escrito «${EXAMPLE_DESCRIPTION}» como ejemplo. ¿Qué haces después?`);
  }

  function record(value: ImputeValue, control: HTMLElement, example: string) {
    steps.push({ kind: 'fill', target: target(control, false), value });
    typeInto(control, example);
    menu(`Hemos escrito «${example}» como ejemplo. ¿Qué haces después?`);
  }

  function render() {
    panel.replaceChildren();
    if (step.kind === 'intro') {
      show(null, false, '');
      panel.append(
        header('Imputar horas'),
        el('h2', { text: `Enséñale a Chambapp a imputar horas en ${config.name}` }),
        el('p', {
          text: 'Haz lo mismo que harías a mano para apuntar horas en esta tarea. En cada paso nos dices qué vas a hacer y haces clic donde ocurre: Chambapp lo apunta y lo repetirá por ti cada vez que envíes partes.',
        }),
        el('p', {
          text: 'Escribiremos valores de ejemplo y nunca pulsaremos Guardar: no se guardará nada.',
        }),
        config.previous
          ? el('p', {
              className: 'warn',
              text: `Ya hay una receta de ${config.previous} pasos: la nueva la sustituirá.`,
            })
          : '',
        el(
          'div',
          { className: 'row' },
          button('Empezar', () => menu(), 'primary'),
          button('Ahora no', close, 'ghost'),
        ),
      );
      return;
    }
    if (step.kind === 'menu') {
      show(null, false, '');
      panel.append(header(`Paso ${steps.length + 1}`), el('h2', { text: '¿Qué haces ahora?' }));
      if (step.note) panel.append(el('p', { className: 'ok', text: step.note }));
      else if (!steps.length)
        panel.append(
          el('p', {
            text: 'Lo primero suele ser pulsar el botón para añadir horas («Log work», «Añadir una línea», la pestaña «Partes de horas»…).',
          }),
        );
      if (steps.length) panel.append(stepList());
      const grid = el('div', { className: 'grid' });
      for (const { action, text } of ACTIONS)
        grid.append(
          button(
            text,
            () => {
              step = { kind: 'pick', action, chosen: null, history: [] };
              render();
            },
            action === 'save' ? 'primary' : '',
          ),
        );
      const actions = el('div', { className: 'row' });
      if (steps.length)
        actions.append(
          button(
            'Deshacer el último',
            () => {
              steps.pop();
              menu();
            },
            'ghost',
          ),
        );
      actions.append(button('Cancelar', close, 'ghost'));
      panel.append(grid, actions);
      return;
    }
    if (step.kind === 'pick') {
      const current = step;
      const label = ACTIONS.find((item) => item.action === current.action)!.text;
      panel.append(header(`Paso ${steps.length + 1}`));
      if (!current.chosen) {
        const title = el('h2', {}, el('span', { className: 'pulse' }), 'Haz clic en ');
        title.append(el('em', { text: ASK[current.action] }));
        panel.append(
          title,
          current.action === 'save'
            ? el('p', { text: 'No lo pulsaremos: solo apuntamos dónde está.' })
            : '',
          el(
            'div',
            { className: 'row' },
            button('Volver', () => menu(), 'ghost'),
          ),
        );
        show(hovered, false, label);
        return;
      }
      show(current.chosen, true, label);
      const wantsControl = ['date', 'description', 'hours', 'choose'].includes(current.action);
      const control = wantsControl ? controlIn(current.chosen) : null;
      const bad = wantsControl
        ? !control
          ? 'Aquí no hay un campo donde escribir. Haz clic justo encima del recuadro.'
          : current.action === 'choose' && !(control instanceof HTMLSelectElement)
            ? 'Esto no es una lista desplegable. Si es un menú que se abre al pulsarlo, usa «Pulsar un botón o pestaña» para abrirlo y otra vez para elegir la opción.'
            : ''
        : '';
      const text = normalize((current.chosen as HTMLElement).innerText);
      panel.append(el('h2', { text: '¿Es este?' }));
      if (!wantsControl && text)
        panel.append(el('div', { className: 'quote', text: text.slice(0, 200) }));
      if (bad) panel.append(el('p', { className: 'warn', text: bad }));
      else {
        const picked = wantsControl ? control! : current.chosen;
        const note = ambiguityNote(
          fingerprintOf(picked, wantsControl),
          wantsControl ? labelFor(picked) || 'campo' : text,
        );
        if (note) panel.append(el('p', { className: 'ok', text: note }));
      }
      const actions = el('div', { className: 'row' });
      if (!bad)
        actions.append(
          button('Sí, es este', () => accept(current.action, current.chosen!), 'primary'),
        );
      const parent = current.chosen.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement)
        actions.append(
          button('Coger más', () => {
            step = { ...current, chosen: parent, history: [...current.history, current.chosen!] };
            render();
          }),
        );
      if (current.history.length)
        actions.append(
          button('Coger menos', () => {
            step = {
              ...current,
              chosen: current.history.at(-1)!,
              history: current.history.slice(0, -1),
            };
            render();
          }),
        );
      actions.append(
        button(
          'Elegir otro',
          () => {
            step = { ...current, chosen: null, history: [] };
            render();
          },
          'ghost',
        ),
      );
      panel.append(actions);
      return;
    }
    if (step.kind === 'format') {
      const current = step;
      show(current.control, true, IMPUTE_VALUE_LABELS[current.action]);
      panel.append(header(`Paso ${steps.length + 1}`));
      const grid = el('div', { className: 'grid' });
      if (current.action === 'date') {
        panel.append(
          el('h2', { text: '¿Cómo escribe la fecha esta app?' }),
          el('p', { text: 'Elige el formato en que la verías escrita en este campo.' }),
        );
        for (const format of DATE_FORMATS) {
          const example = formatOdooDate(today(), format);
          grid.append(
            button(
              `${example} (${DATE_NAMES[format]})`,
              () => {
                dateFormat = format;
                record('date', current.control, example);
              },
              format === dateFormat ? 'primary' : '',
            ),
          );
        }
      } else {
        panel.append(
          el('h2', { text: '¿Cómo escribe las horas esta app?' }),
          el('p', { text: 'Por ejemplo, para dos horas y media:' }),
        );
        for (const format of HOURS_FORMATS)
          grid.append(
            button(
              HOURS_EXAMPLES[format],
              () => {
                hoursFormat = format;
                record('hours', current.control, formatHours(150, format));
              },
              format === hoursFormat ? 'primary' : '',
            ),
          );
      }
      panel.append(
        grid,
        el(
          'div',
          { className: 'row' },
          button('Volver', () => menu(), 'ghost'),
        ),
      );
      return;
    }
    if (step.kind === 'option') {
      const current = step;
      show(current.control, true, 'Lista');
      panel.append(
        header(`Paso ${steps.length + 1}`),
        el('h2', { text: '¿Qué opción eliges siempre?' }),
      );
      const grid = el('div', { className: 'grid' });
      for (const option of current.control.options) {
        const text = normalize(option.text);
        if (!text || option.disabled) continue;
        grid.append(
          button(text, () => {
            steps.push({
              kind: 'choose',
              target: target(current.control, false),
              option: option.value,
              optionText: text.slice(0, 80),
            });
            current.control.value = option.value;
            current.control.dispatchEvent(new Event('change', { bubbles: true }));
            menu(`Hemos elegido «${text}». ¿Qué haces después?`);
          }),
        );
      }
      panel.append(
        grid,
        el(
          'div',
          { className: 'row' },
          button('Volver', () => menu(), 'ghost'),
        ),
      );
      return;
    }
    if (step.kind === 'finish') {
      show(null, false, '');
      const problem = recipeProblem(steps);
      panel.append(header('Último paso'), el('h2', { text: 'Así imputará Chambapp' }), stepList());
      if (problem)
        panel.append(
          el('p', { className: 'warn', text: `${problem} Pulsa «Seguir» y añade lo que falta.` }),
        );
      else
        panel.append(
          el('p', {
            text: 'No hemos pulsado Guardar: si quieres, cierra o descarta el formulario a mano.',
          }),
        );
      const actions = el('div', { className: 'row' });
      if (!problem) actions.append(button('Guardar la receta', () => void submit(), 'primary'));
      actions.append(
        button('Seguir', () => {
          steps.pop();
          menu();
        }),
        button('Cancelar', close, 'ghost'),
      );
      panel.append(actions);
      return;
    }
    show(null, false, '');
    panel.append(
      header(step.failed ? 'No se ha guardado' : '¡Listo!'),
      el('h2', {
        text: step.failed
          ? 'No se ha podido guardar'
          : `Chambapp ya sabe imputar en ${config.name}`,
      }),
      el('p', { className: step.failed ? 'warn' : '', text: step.message }),
      el(
        'div',
        { className: 'row' },
        step.failed
          ? button('Volver', () => ((step = { kind: 'finish' }), render()), 'primary')
          : '',
        button('Cerrar', close, step.failed ? 'ghost' : 'primary'),
      ),
    );
  }

  async function submit() {
    if (saving) return;
    saving = true;
    const recipe: ImputeRecipe = { steps, dateFormat, hoursFormat, updatedAt: Date.now() };
    try {
      const response = (await chrome.runtime.sendMessage({ channel: 'recipe-save', recipe })) as
        PopupResponse | undefined;
      if (!response) throw new Error('La extensión no ha respondido. Vuelve a intentarlo.');
      if (!response.ok) throw new Error(response.error);
      step = {
        kind: 'done',
        failed: false,
        message:
          'Desde ahora, «Enviar» en Parte semanal imputará las horas de las tareas de esta web siguiendo estos pasos. Si algo cambia en la web, vuelve a enseñárselo.',
      };
    } catch (cause) {
      step = {
        kind: 'done',
        failed: true,
        message: cause instanceof Error ? cause.message : 'Vuelve a intentarlo.',
      };
    } finally {
      saving = false;
      render();
    }
  }

  // ------------------------------------------------------------ page events
  const BLOCKED = [
    'mousedown',
    'mouseup',
    'pointerdown',
    'pointerup',
    'dblclick',
    'auxclick',
  ] as const;
  function block(event: Event) {
    if (!picking() || own(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function eventTarget(event: Event): Element | null {
    const first = event.composedPath()[0];
    return first instanceof Element ? first : null;
  }
  function onMove(event: MouseEvent) {
    if (!picking() || own(event) || step.kind !== 'pick') return;
    const element = eventTarget(event);
    if (!element || element === hovered) return;
    hovered = element;
    show(
      hovered,
      false,
      ACTIONS.find((item) => item.action === (step as { action: Action }).action)!.text,
    );
  }
  function onClick(event: MouseEvent) {
    if (!picking() || own(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const element = eventTarget(event);
    if (!element || step.kind !== 'pick') return;
    step = { ...step, chosen: element, history: [] };
    render();
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || step.kind !== 'pick') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (step.chosen) {
      step = { ...step, chosen: null, history: [] };
      render();
    } else menu();
  }
  function reposition() {
    if (step.kind === 'pick') show(step.chosen ?? hovered, !!step.chosen, '');
  }

  window.addEventListener('mousemove', onMove, true);
  for (const type of BLOCKED) window.addEventListener(type, block, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
  render();
  globalThis.__chambappRecorderClose = close;
}

globalThis.__chambappRecorder = (config) => {
  globalThis.__chambappRecorderClose?.();
  globalThis.__chambappPickerClose?.();
  open(config);
};
