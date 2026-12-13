import type { TagCategory, TagDefinition } from '../shared/protocol.js';
import {
  getContrastingTextColor,
  groupTagsByCategory,
  sanitizeDividerSymbol,
} from '../shared/tags-utils.js';
import { clearChildren, el } from './dom-utils.js';

export function formatTagTooltip(tag: TagDefinition): string {
  return tag.description ? `${tag.name} — ${tag.description}` : tag.name;
}

export function createTagPill(
  tag: TagDefinition,
  onRemove?: (() => void) | null,
): HTMLElement {
  const color = tag.effectiveColor;
  const fg = getContrastingTextColor(color);
  return el(
    'span',
    {
      className: 'ltm-tag-pill',
      style: {
        backgroundColor: color,
        color: fg,
      },
      title: formatTagTooltip(tag),
    },
    el('span', { className: 'ltm-tag-pill-name' }, tag.name),
    onRemove
      ? el(
          'button',
          {
            type: 'button',
            className: 'ltm-tag-pill-remove',
            ariaLabel: `Remove tag ${tag.name}`,
            title: `Remove ${tag.name}`,
            onClick: (e) => {
              e.stopPropagation();
              onRemove();
            },
          },
          '×',
        )
      : null,
  );
}

/**
 * Render an item's tags sorted in category order with divider symbols between
 * non-empty category groups (no category titles, matching card display rules).
 */
export function renderGroupedTagPills(
  itemTagIds: readonly string[],
  tagsById: ReadonlyMap<string, TagDefinition>,
  categories: readonly TagCategory[],
  dividerSymbol: string,
  onRemoveTag?: (tagId: string) => void,
): HTMLElement {
  const wrap = el('div', { className: 'ltm-taglist-flow' });
  const itemTags = itemTagIds
    .map((id) => tagsById.get(id))
    .filter((t): t is TagDefinition => Boolean(t));

  if (itemTags.length === 0) {
    wrap.appendChild(el('span', { className: 'ltm-item-subtitle' }, 'Untagged'));
    return wrap;
  }

  const groups = groupTagsByCategory(itemTags, categories);
  const symbol = sanitizeDividerSymbol(dividerSymbol);

  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      wrap.appendChild(
        el('span', { className: 'ltm-divider', ariaLabel: 'Category divider' }, symbol),
      );
    }
    for (const tag of group.tags) {
      wrap.appendChild(
        createTagPill(tag, onRemoveTag ? () => onRemoveTag(tag.id) : null),
      );
    }
  });

  return wrap;
}

export interface TagListWidgetState {
  tags: readonly TagDefinition[];
  categories: readonly TagCategory[];
  dividerSymbol: string;
  selectedTagIds: ReadonlySet<string>;
  disabled?: boolean;
  showClear?: boolean;
}

export interface TagListWidgetCallbacks {
  onToggleTag: (tagId: string) => void;
  onManageTags: () => void;
  onClearSelection?: () => void;
  onVisibilityChange?: (hidden: boolean) => void;
}

/**
 * Stateful Tag List section keeping the tag filter input mounted across
 * updates so mobile/desktop users never lose typing focus, with compact
 * touch scrolling and an Expand/Compact toggle for large tag libraries.
 */
export class TagListWidget {
  readonly element: HTMLElement;
  private hidden = false;
  private expanded = false;
  private tagFilterQuery = '';
  private lastState: TagListWidgetState | null = null;

  private readonly headerButtonsArea: HTMLElement;
  private readonly bodyArea: HTMLElement;
  private readonly searchWrap: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly activeRow: HTMLElement;
  private readonly flowWrap: HTMLElement;
  private readonly descArea: HTMLElement;

  constructor(private readonly callbacks: TagListWidgetCallbacks) {
    this.element = el('div', { className: 'ltm-taglist' });
    this.headerButtonsArea = el('div', { className: 'ltm-row' });
    this.element.appendChild(
      el(
        'div',
        { className: 'ltm-taglist-header' },
        el('h3', { className: 'ltm-taglist-title' }, 'Tag List'),
        this.headerButtonsArea,
      ),
    );

    this.bodyArea = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
    this.searchInput = el('input', {
      type: 'search',
      className: 'ltm-input ltm-input-sm',
      placeholder: 'Filter tags...',
      ariaLabel: 'Filter tag list',
      onInput: () => {
        this.tagFilterQuery = this.searchInput.value;
        this.renderDynamic();
      },
    });
    this.searchWrap = el('div', null, this.searchInput);
    this.activeRow = el('div', { className: 'ltm-filter-pills' });
    this.flowWrap = el('div');
    this.descArea = el('div');

    this.bodyArea.appendChild(this.searchWrap);
    this.bodyArea.appendChild(this.activeRow);
    this.bodyArea.appendChild(this.flowWrap);
    this.bodyArea.appendChild(this.descArea);
    this.element.appendChild(this.bodyArea);
  }

  update(state: TagListWidgetState): void {
    this.lastState = state;
    this.renderHeader(state);
    this.renderDynamic();
  }

  isHidden(): boolean {
    return this.hidden;
  }

  private renderHeader(state: TagListWidgetState): void {
    clearChildren(this.headerButtonsArea);

    if (state.showClear) {
      this.headerButtonsArea.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            onClick: () => {
              this.tagFilterQuery = '';
              this.searchInput.value = '';
              this.callbacks.onClearSelection?.();
            },
          },
          'Clear',
        ),
      );
    }

    if (!this.hidden && state.tags.length > 8) {
      this.headerButtonsArea.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            onClick: () => {
              this.expanded = !this.expanded;
              this.renderHeader(state);
              this.renderDynamic();
            },
          },
          this.expanded ? 'Compact' : 'Expand',
        ),
      );
    }

    this.headerButtonsArea.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'ltm-btn ltm-btn-sm',
          onClick: () => {
            this.hidden = !this.hidden;
            this.renderHeader(state);
            this.renderDynamic();
            this.callbacks.onVisibilityChange?.(this.hidden);
          },
        },
        this.hidden ? 'Show' : 'Hide',
      ),
    );

    this.headerButtonsArea.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'ltm-btn ltm-btn-sm',
          onClick: this.callbacks.onManageTags,
        },
        'Manage tags',
      ),
    );
  }

  private renderDynamic(): void {
    const state = this.lastState;
    if (!state) return;

    this.bodyArea.style.display = this.hidden ? 'none' : 'flex';
    if (this.hidden) {
      clearChildren(this.activeRow);
      clearChildren(this.flowWrap);
      clearChildren(this.descArea);
      return;
    }

    const showSearch = state.tags.length > 10 || this.tagFilterQuery.length > 0;
    this.searchWrap.style.display = showSearch ? 'block' : 'none';

    const tagsById = new Map(state.tags.map((t) => [t.id, t]));
    clearChildren(this.activeRow);
    const selectedWithDesc: TagDefinition[] = [];
    if (state.selectedTagIds.size > 0 && state.tags.length > 10) {
      this.activeRow.style.display = 'flex';
      this.activeRow.appendChild(el('span', { className: 'ltm-item-subtitle' }, 'Active:'));
      for (const id of state.selectedTagIds) {
        const tag = tagsById.get(id);
        if (!tag) continue;
        this.activeRow.appendChild(
          createTagPill(tag, () => this.callbacks.onToggleTag(tag.id)),
        );
      }
    } else {
      this.activeRow.style.display = 'none';
    }

    clearChildren(this.flowWrap);
    this.flowWrap.className = `ltm-taglist-flow ltm-taglist-scroll ${this.expanded ? 'is-expanded' : ''}`;

    if (state.tags.length === 0) {
      this.flowWrap.appendChild(
        el(
          'span',
          { className: 'ltm-item-subtitle' },
          'No tags yet. Click "Manage tags" to create categories and tags.',
        ),
      );
      clearChildren(this.descArea);
      return;
    }

    const q = this.tagFilterQuery.trim().toLowerCase();
    const visibleTags = q
      ? state.tags.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            (t.description && t.description.toLowerCase().includes(q)),
        )
      : state.tags;

    for (const id of state.selectedTagIds) {
      const tag = tagsById.get(id);
      if (tag && tag.description) selectedWithDesc.push(tag);
    }

    if (visibleTags.length === 0) {
      this.flowWrap.appendChild(
        el('span', { className: 'ltm-item-subtitle' }, 'No tags match your filter.'),
      );
    } else {
      const groups = groupTagsByCategory(visibleTags, state.categories);
      const symbol = sanitizeDividerSymbol(state.dividerSymbol);

      groups.forEach((group, groupIndex) => {
        if (groupIndex > 0) {
          this.flowWrap.appendChild(
            el('span', { className: 'ltm-divider', ariaLabel: 'Category divider' }, symbol),
          );
        }
        for (const tag of group.tags) {
          const selected = state.selectedTagIds.has(tag.id);
          const bg = selected ? 'var(--ltm-bg)' : tag.effectiveColor;
          const fg = selected ? 'var(--ltm-text)' : getContrastingTextColor(tag.effectiveColor);
          this.flowWrap.appendChild(
            el(
              'button',
              {
                type: 'button',
                className: `ltm-taglist-pill ${selected ? 'is-selected' : ''}`,
                disabled: state.disabled,
                title: formatTagTooltip(tag),
                style: {
                  backgroundColor: bg,
                  color: fg,
                },
                onClick: () => this.callbacks.onToggleTag(tag.id),
              },
              tag.name,
            ),
          );
        }
      });
    }

    clearChildren(this.descArea);
    if (selectedWithDesc.length > 0) {
      const descBox = el('div', { className: 'ltm-desc-preview' });
      for (const tag of selectedWithDesc) {
        descBox.appendChild(
          el('div', null, el('strong', null, `${tag.name}: `), tag.description),
        );
      }
      this.descArea.appendChild(descBox);
    }
  }
}
