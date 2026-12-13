import type { TagCategory, TagDefinition } from '../shared/protocol.js';
import {
  getContrastingTextColor,
  groupTagsByCategory,
  sanitizeDividerSymbol,
} from '../shared/tags-utils.js';
import { el } from './dom-utils.js';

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

export interface TagListSectionOptions {
  tags: readonly TagDefinition[];
  categories: readonly TagCategory[];
  dividerSymbol: string;
  selectedTagIds: ReadonlySet<string>;
  hidden: boolean;
  disabled?: boolean;
  showClear?: boolean;
  onToggleHidden: () => void;
  onToggleTag: (tagId: string) => void;
  onManageTags: () => void;
  onClearSelection?: () => void;
}

/**
 * Renders the "Tag List" section matching the character search/selection UI:
 * Header ("Tag List", "Hide"/"Show", "Manage tags") + grouped tag pills separated
 * by the customizable divider symbol without category headings.
 */
export function buildTagListSection(opts: TagListSectionOptions): HTMLElement {
  const container = el('div', { className: 'ltm-taglist' });

  const header = el(
    'div',
    { className: 'ltm-taglist-header' },
    el('h3', { className: 'ltm-taglist-title' }, 'Tag List'),
    el(
      'div',
      { className: 'ltm-row' },
      opts.showClear
        ? el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => opts.onClearSelection?.(),
            },
            'Clear',
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'ltm-btn ltm-btn-sm',
          onClick: opts.onToggleHidden,
        },
        opts.hidden ? 'Show' : 'Hide',
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ltm-btn ltm-btn-sm',
          onClick: opts.onManageTags,
        },
        'Manage tags',
      ),
    ),
  );
  container.appendChild(header);

  if (opts.hidden) {
    return container;
  }

  const flow = el('div', { className: 'ltm-taglist-flow' });
  if (opts.tags.length === 0) {
    flow.appendChild(
      el(
        'span',
        { className: 'ltm-item-subtitle' },
        'No tags yet. Click "Manage tags" to create categories and tags.',
      ),
    );
    container.appendChild(flow);
    return container;
  }

  const groups = groupTagsByCategory(opts.tags, opts.categories);
  const symbol = sanitizeDividerSymbol(opts.dividerSymbol);
  const selectedWithDesc: TagDefinition[] = [];

  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      flow.appendChild(
        el('span', { className: 'ltm-divider', ariaLabel: 'Category divider' }, symbol),
      );
    }
    for (const tag of group.tags) {
      const selected = opts.selectedTagIds.has(tag.id);
      if (selected && tag.description) {
        selectedWithDesc.push(tag);
      }
      const bg = selected ? 'var(--ltm-bg)' : tag.effectiveColor;
      const fg = selected ? 'var(--ltm-text)' : getContrastingTextColor(tag.effectiveColor);
      flow.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `ltm-taglist-pill ${selected ? 'is-selected' : ''}`,
            disabled: opts.disabled,
            title: formatTagTooltip(tag),
            style: {
              backgroundColor: bg,
              color: fg,
            },
            onClick: () => opts.onToggleTag(tag.id),
          },
          tag.name,
        ),
      );
    }
  });

  container.appendChild(flow);

  if (selectedWithDesc.length > 0) {
    const descBox = el('div', { className: 'ltm-desc-preview' });
    for (const tag of selectedWithDesc) {
      descBox.appendChild(
        el('div', null, el('strong', null, `${tag.name}: `), tag.description),
      );
    }
    container.appendChild(descBox);
  }

  return container;
}
