import { OVERLAY_CSS } from './overlayStyles';

export function overlayElement<K extends keyof HTMLElementTagNameMap>(
  name: K,
  attrs: { className?: string; text?: string } = {},
  ...children: (Node | string)[]
) {
  const node = document.createElement(name);
  if (attrs.className) node.className = attrs.className;
  if (attrs.text !== undefined) node.textContent = attrs.text;
  node.append(...children);
  return node;
}

export function overlayButton(text: string, onClick: () => void, variant = '') {
  const node = overlayElement('button', { className: `b ${variant}`.trim(), text });
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export function createTeachingOverlay(hostName: string, label: string) {
  const host = document.createElement(hostName);
  const root = host.attachShadow({ mode: 'closed' });
  const style = overlayElement('style', { text: OVERLAY_CSS });
  const tag = overlayElement('div', { className: 'tag' });
  const box = overlayElement('div', { className: 'box' }, tag);
  const panel = overlayElement('div', { className: 'panel' });
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', label);
  root.append(style, box, panel);
  document.documentElement.append(host);

  function show(element: Element | null, locked: boolean, text: string) {
    if (!element) {
      box.style.display = 'none';
      return;
    }
    const rect = element.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${rect.left - 3}px`;
    box.style.top = `${rect.top - 3}px`;
    box.style.width = `${rect.width + 6}px`;
    box.style.height = `${rect.height + 6}px`;
    box.classList.toggle('locked', locked);
    tag.textContent = text;
    tag.style.top = rect.top < 30 ? `${rect.height + 6}px` : '-24px';
  }

  function header(text: string) {
    const move = overlayButton('⇅', () => panel.classList.toggle('top'), 'move');
    move.className = 'move';
    move.title = 'Mover este cuadro arriba o abajo';
    move.setAttribute('aria-label', 'Mover este cuadro arriba o abajo');
    return overlayElement(
      'div',
      { className: 'head' },
      overlayElement('span', { className: 'logo', text: 'C' }),
      overlayElement('span', { className: 'brand', text: 'Chambapp' }),
      overlayElement('span', { className: 'step', text }),
      move,
    );
  }

  const owns = (event: Event) => event.composedPath().includes(host);
  return { host, panel, show, header, owns };
}
