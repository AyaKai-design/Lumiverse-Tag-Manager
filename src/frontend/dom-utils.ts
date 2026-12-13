export type Disposer = () => void;

export class DisposerStack {
  private readonly items: Disposer[] = [];
  private disposed = false;

  add(fn: Disposer | null | undefined): Disposer {
    if (!fn) return () => {};
    if (this.disposed) {
      try {
        fn();
      } catch {
        // Ignore late cleanup errors
      }
      return () => {};
    }
    this.items.push(fn);
    return fn;
  }

  disposeAll(): void {
    if (this.disposed) return;
    this.disposed = true;
    while (this.items.length > 0) {
      const fn = this.items.pop();
      if (!fn) continue;
      try {
        fn();
      } catch {
        // Continue disposing remaining resources
      }
    }
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}

export type ChildInput = Node | string | number | null | undefined | false;

export interface ElementProps {
  className?: string;
  id?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  checked?: boolean;
  htmlFor?: string;
  role?: string;
  tabIndex?: number;
  dataset?: Record<string, string>;
  style?: Partial<CSSStyleDeclaration>;
  onClick?: (event: MouseEvent) => void;
  onInput?: (event: Event) => void;
  onChange?: (event: Event) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElementProps | null,
  ...children: ChildInput[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    if (props.className !== undefined) node.className = props.className;
    if (props.id !== undefined) node.id = props.id;
    if (props.title !== undefined) node.title = props.title;
    if (props.ariaLabel !== undefined) node.setAttribute('aria-label', props.ariaLabel);
    if (props.role !== undefined) node.setAttribute('role', props.role);
    if (props.tabIndex !== undefined) node.tabIndex = props.tabIndex;

    if (node instanceof HTMLInputElement || node instanceof HTMLButtonElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) {
      if (props.disabled !== undefined) node.disabled = props.disabled;
    }
    if (node instanceof HTMLInputElement || node instanceof HTMLButtonElement) {
      if (props.type !== undefined) node.type = props.type;
    }
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
      if (props.placeholder !== undefined) node.placeholder = props.placeholder;
    }
    if (node instanceof HTMLLabelElement && props.htmlFor !== undefined) {
      node.htmlFor = props.htmlFor;
    }
    if (props.dataset) {
      for (const [k, v] of Object.entries(props.dataset)) {
        node.dataset[k] = v;
      }
    }
    if (props.style) {
      Object.assign(node.style, props.style);
    }
    if (props.onClick) {
      const handler = props.onClick;
      node.addEventListener('click', (e) => handler(e as MouseEvent));
    }
    if (props.onInput) node.addEventListener('input', props.onInput);
    if (props.onChange) node.addEventListener('change', props.onChange);
    if (props.onKeyDown) {
      const handler = props.onKeyDown;
      node.addEventListener('keydown', (e) => handler(e as KeyboardEvent));
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }

  // Apply value/checked after children are appended (required for <select> options)
  if (props) {
    if (
      node instanceof HTMLInputElement ||
      node instanceof HTMLSelectElement ||
      node instanceof HTMLOptionElement ||
      node instanceof HTMLTextAreaElement
    ) {
      if (props.value !== undefined) node.value = props.value;
    }
    if (node instanceof HTMLInputElement && props.checked !== undefined) {
      node.checked = props.checked;
    }
  }
  return node;
}

export function clearChildren(node: Element): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export const TAG_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>';
