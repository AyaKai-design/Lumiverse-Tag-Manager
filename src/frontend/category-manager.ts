import type { SpindleFrontendContext, SpindleModalHandle } from 'lumiverse-spindle-types';
import type {
  TagLayoutDraft,
  TagLayoutDraftCategory,
  TagLayoutDraftTag,
  TagManagerSnapshot,
} from '../shared/protocol.js';
import {
  DEFAULT_DIVIDER_SYMBOL,
  DEFAULT_TAG_COLOR,
  cleanTagDisplayName,
  normalizeTagName,
  sanitizeDividerSymbol,
  sanitizeOptionalHexColor,
} from '../shared/tags-utils.js';
import { clearChildren, el } from './dom-utils.js';

export interface CategoryManagerActions {
  generateId: () => string;
  onApplyLayout: (layout: TagLayoutDraft) => Promise<void>;
  onRestorePreviousLayout: () => Promise<void>;
  onDeleteAllTags: () => Promise<void>;
}

interface DraftState {
  categories: TagLayoutDraftCategory[];
  tags: Array<TagLayoutDraftTag & { usageCount: number }>;
  dividerSymbol: string;
}

function createDraftFromSnapshot(snap: TagManagerSnapshot): DraftState {
  return {
    categories: snap.categories
      .map((c, idx) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        order: typeof c.order === 'number' ? c.order : idx,
      }))
      .sort((a, b) => a.order - b.order),
    tags: snap.tags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      categoryId: t.categoryId,
      description: t.description,
      usageCount: snap.usageByTagId[t.id]?.total ?? 0,
    })),
    dividerSymbol: snap.settings.dividerSymbol || DEFAULT_DIVIDER_SYMBOL,
  };
}

export interface CategoryManagerModalController {
  open(snapshot: TagManagerSnapshot | null): void;
  updateSnapshot(snapshot: TagManagerSnapshot): void;
  close(): void;
}

export function createCategoryManagerModalController(
  ctx: SpindleFrontendContext,
  actions: CategoryManagerActions,
): CategoryManagerModalController {
  let activeModal: SpindleModalHandle | null = null;
  let latestSnapshot: TagManagerSnapshot | null = null;
  let draft: DraftState | null = null;
  let errorText: string | null = null;
  let tagSearchQuery = '';
  const perCategoryLimit = new Map<string, number>();
  const CATEGORY_TAGS_PAGE_SIZE = 60;

  const render = () => {
    if (!activeModal) return;
    const root = activeModal.root;
    clearChildren(root);
    root.className = 'ltm-modal ltm-cat-manager';

    if (!draft || !latestSnapshot) {
      root.appendChild(el('div', { className: 'ltm-empty' }, 'Loading tag categories...'));
      return;
    }

    const currentDraft = draft;
    const currentSnap = latestSnapshot;

    root.appendChild(
      el(
        'p',
        { className: 'ltm-cat-help' },
        'Create categories, arrange the categories in card order, and rename tags. Tags are alphabetized inside each category. A tag color overrides its category color. Category names stay in this manager; the tag list and character cards show only tags with dividers between groups.',
      ),
    );

    if (errorText) {
      root.appendChild(
        el('div', { className: 'ltm-status-bar is-error', role: 'alert' }, errorText),
      );
    }

    // Top creation bar: [New category name...] [Divider symbol] [Add category]
    const newCatInput = el('input', {
      type: 'text',
      className: 'ltm-input',
      placeholder: 'New category name...',
      ariaLabel: 'New category name',
    });
    const dividerInput = el('input', {
      type: 'text',
      className: 'ltm-input',
      value: currentDraft.dividerSymbol,
      placeholder: 'Divider',
      ariaLabel: 'Group divider symbol',
      title: 'Divider symbol shown between tag groups',
      style: { width: '96px' },
      onInput: () => {
        currentDraft.dividerSymbol = dividerInput.value;
      },
    });

    const addCategory = () => {
      const name = cleanTagDisplayName(newCatInput.value);
      if (!name) return;
      const norm = normalizeTagName(name);
      if (currentDraft.categories.some((c) => normalizeTagName(c.name) === norm)) {
        errorText = `Category "${name}" already exists.`;
        render();
        return;
      }
      errorText = null;
      currentDraft.categories.push({
        id: `draft-cat-${actions.generateId()}`,
        name,
        color: null,
        order: currentDraft.categories.length,
      });
      newCatInput.value = '';
      render();
    };

    newCatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCategory();
      }
    });

    root.appendChild(
      el(
        'div',
        { className: 'ltm-cat-topbar' },
        el('div', { style: { flex: '1', minWidth: '170px' } }, newCatInput),
        dividerInput,
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-primary',
            onClick: addCategory,
          },
          'Add category',
        ),
      ),
    );

    // Helper to build tag rows inside a category (or uncategorized)
    const buildTagRows = (
      categoryId: string | null,
      fallbackColor: string,
    ): HTMLElement => {
      const list = el('div', { className: 'ltm-cat-list' });
      const q = tagSearchQuery.trim().toLowerCase();
      const tagsInBucket = currentDraft.tags
        .filter((t) => {
          if (categoryId === null ? t.categoryId !== null : t.categoryId !== categoryId) {
            return false;
          }
          if (!q) return true;
          return (
            t.name.toLowerCase().includes(q) ||
            (t.description && t.description.toLowerCase().includes(q))
          );
        })
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

      if (tagsInBucket.length === 0) {
        list.appendChild(
          el(
            'div',
            { className: 'ltm-item-subtitle' },
            q ? 'No matching tags in this category.' : 'No tags in this category yet.',
          ),
        );
        return list;
      }

      const bucketKey = categoryId ?? '__uncategorized__';
      const limit = perCategoryLimit.get(bucketKey) ?? CATEGORY_TAGS_PAGE_SIZE;
      const shownTags = tagsInBucket.slice(0, limit);

      for (const tag of shownTags) {
        const effectiveHex =
          sanitizeOptionalHexColor(tag.color) ??
          sanitizeOptionalHexColor(fallbackColor) ??
          DEFAULT_TAG_COLOR;

        const nameInput = el('input', {
          type: 'text',
          className: 'ltm-input ltm-input-sm',
          value: tag.name,
          ariaLabel: `Tag name for ${tag.name}`,
          style: { flex: '1', minWidth: '120px' },
          onInput: () => {
            tag.name = nameInput.value;
          },
        });

        const colorPicker = el('input', {
          type: 'color',
          className: 'ltm-color-picker',
          value: effectiveHex,
          ariaLabel: `Color for tag ${tag.name}`,
          title: tag.color ? 'Custom tag color' : 'Inheriting category color',
          onInput: () => {
            tag.color = colorPicker.value.toLowerCase();
          },
        });

        const catSelect = el(
          'select',
          {
            className: 'ltm-select',
            ariaLabel: `Category for tag ${tag.name}`,
            style: { width: 'auto', minWidth: '120px', minHeight: '30px', fontSize: '12px' },
            value: tag.categoryId ?? '',
            onChange: () => {
              tag.categoryId = catSelect.value || null;
              render();
            },
          },
          el('option', { value: '' }, 'Uncategorized'),
          ...currentDraft.categories.map((cat) =>
            el('option', { value: cat.id }, cat.name),
          ),
        );

        const descInput = el('input', {
          type: 'text',
          className: 'ltm-input ltm-input-sm',
          value: tag.description ?? '',
          placeholder: 'Add a short description for this tag...',
          ariaLabel: `Description for tag ${tag.name}`,
          onInput: () => {
            tag.description = descInput.value;
          },
        });

        list.appendChild(
          el(
            'div',
            { className: 'ltm-cat-tag-row' },
            el(
              'div',
              { className: 'ltm-cat-tag-main' },
              nameInput,
              el('span', { className: 'ltm-cat-tag-count', title: 'Assigned items' }, String(tag.usageCount)),
              colorPicker,
              el(
                'button',
                {
                  type: 'button',
                  className: 'ltm-btn ltm-btn-sm',
                  title: 'Reset to category color',
                  onClick: () => {
                    tag.color = null;
                    render();
                  },
                },
                categoryId === null ? 'Default' : 'Use category',
              ),
              catSelect,
              el(
                'button',
                {
                  type: 'button',
                  className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
                  ariaLabel: `Delete tag ${tag.name}`,
                  title: `Delete ${tag.name}`,
                  onClick: () => {
                    currentDraft.tags = currentDraft.tags.filter((t) => t.id !== tag.id);
                    render();
                  },
                },
                '×',
              ),
            ),
            descInput,
          ),
        );
      }

      if (tagsInBucket.length > shownTags.length) {
        list.appendChild(
          el(
            'div',
            { className: 'ltm-load-more' },
            el(
              'span',
              { className: 'ltm-item-subtitle' },
              `Showing ${shownTags.length} of ${tagsInBucket.length} tags`,
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  perCategoryLimit.set(bucketKey, limit + CATEGORY_TAGS_PAGE_SIZE);
                  render();
                },
              },
              'Show more',
            ),
          ),
        );
      }

      return list;
    };

    const buildAddTagRow = (categoryId: string | null): HTMLElement => {
      const addInput = el('input', {
        type: 'text',
        className: 'ltm-input ltm-input-sm',
        placeholder:
          categoryId === null
            ? 'Add an uncategorized tag...'
            : 'Add a tag to this category...',
        ariaLabel: 'Add tag to category',
      });

      const addTag = () => {
        const clean = cleanTagDisplayName(addInput.value);
        if (!clean) return;
        const norm = normalizeTagName(clean);
        const existing = currentDraft.tags.find((t) => normalizeTagName(t.name) === norm);
        if (existing) {
          existing.categoryId = categoryId;
          errorText = null;
          addInput.value = '';
          render();
          return;
        }
        errorText = null;
        currentDraft.tags.push({
          id: `draft-tag-${actions.generateId()}`,
          name: clean,
          color: null,
          categoryId,
          description: '',
          usageCount: 0,
        });
        addInput.value = '';
        render();
      };

      addInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addTag();
        }
      });

      return el(
        'div',
        { className: 'ltm-row' },
        el('div', { style: { flex: '1', minWidth: '150px' } }, addInput),
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            onClick: addTag,
          },
          'Add tag',
        ),
      );
    };

    // Ordered Category Cards + persistent tag filter bar
    const catsContainer = el('div', { className: 'ltm-cat-list' });
    const renderCategoryCards = () => {
      clearChildren(catsContainer);
      currentDraft.categories.forEach((cat, idx) => {
        const catColorHex = sanitizeOptionalHexColor(cat.color) ?? DEFAULT_TAG_COLOR;

        const catNameInput = el('input', {
          type: 'text',
          className: 'ltm-input ltm-input-sm',
          value: cat.name,
          ariaLabel: `Category name ${cat.name}`,
          style: { flex: '1', minWidth: '120px' },
          onInput: () => {
            cat.name = catNameInput.value;
          },
        });

        const catColorPicker = el('input', {
          type: 'color',
          className: 'ltm-color-picker',
          value: catColorHex,
          ariaLabel: `Category color for ${cat.name}`,
          onInput: () => {
            cat.color = catColorPicker.value.toLowerCase();
            render();
          },
        });

        const moveCategory = (delta: -1 | 1) => {
          const swapIdx = idx + delta;
          if (swapIdx < 0 || swapIdx >= currentDraft.categories.length) return;
          const other = currentDraft.categories[swapIdx]!;
          currentDraft.categories[swapIdx] = cat;
          currentDraft.categories[idx] = other;
          currentDraft.categories.forEach((c, order) => {
            c.order = order;
          });
          render();
        };

        const card = el(
          'section',
          { className: 'ltm-cat-card' },
          el(
            'div',
            { className: 'ltm-cat-head' },
            catNameInput,
            catColorPicker,
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  cat.color = null;
                  render();
                },
              },
              'Default',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                disabled: idx === 0,
                onClick: () => moveCategory(-1),
              },
              '↑ Category',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                disabled: idx === currentDraft.categories.length - 1,
                onClick: () => moveCategory(1),
              },
              '↓ Category',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
                onClick: () => {
                  currentDraft.tags = currentDraft.tags.filter((t) => t.categoryId !== cat.id);
                  render();
                },
              },
              'Delete all tags here',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
                onClick: () => {
                  currentDraft.categories = currentDraft.categories.filter((c) => c.id !== cat.id);
                  currentDraft.categories.forEach((c, order) => {
                    c.order = order;
                  });
                  for (const t of currentDraft.tags) {
                    if (t.categoryId === cat.id) t.categoryId = null;
                  }
                  render();
                },
              },
              'Delete category',
            ),
          ),
          buildAddTagRow(cat.id),
          buildTagRows(cat.id, catColorHex),
        );

        catsContainer.appendChild(card);
      });

      const uncategorizedTags = currentDraft.tags.filter((t) => t.categoryId === null);
      if (uncategorizedTags.length > 0 || currentDraft.categories.length === 0) {
        catsContainer.appendChild(
          el(
            'section',
            { className: 'ltm-cat-card' },
            el(
              'div',
              { className: 'ltm-row-between' },
              el('strong', null, 'Uncategorized'),
              uncategorizedTags.length > 0
                ? el(
                    'button',
                    {
                      type: 'button',
                      className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
                      onClick: () => {
                        currentDraft.tags = currentDraft.tags.filter((t) => t.categoryId !== null);
                        render();
                      },
                    },
                    'Delete all tags here',
                  )
                : null,
            ),
            buildAddTagRow(null),
            buildTagRows(null, DEFAULT_TAG_COLOR),
          ),
        );
      }
    };

    if (currentDraft.tags.length > 10 || tagSearchQuery.length > 0) {
      const searchTagsInput = el('input', {
        type: 'search',
        className: 'ltm-input ltm-input-sm',
        value: tagSearchQuery,
        placeholder: 'Filter tags in manager...',
        ariaLabel: 'Filter tags in category manager',
        onInput: () => {
          tagSearchQuery = searchTagsInput.value;
          perCategoryLimit.clear();
          renderCategoryCards();
        },
      });
      root.appendChild(searchTagsInput);
    }

    renderCategoryCards();
    root.appendChild(catsContainer);

    // Footer bar: Delete all tags | Restore previous layout | Cancel | Save & apply
    root.appendChild(
      el(
        'div',
        { className: 'ltm-cat-footer' },
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
            disabled: currentDraft.tags.length === 0,
            onClick: async () => {
              const { confirmed } = await ctx.ui.showConfirm({
                title: 'Delete All Tags',
                message:
                  'Remove every tag from all characters and chats? You can undo this afterward with "Restore previous layout".',
                variant: 'danger',
                confirmLabel: 'Delete All Tags',
              });
              if (confirmed) {
                await actions.onDeleteAllTags();
              }
            },
          },
          'Delete all tags',
        ),
        el(
          'div',
          { className: 'ltm-row' },
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              disabled: !currentSnap.hasPreviousLayout,
              onClick: async () => {
                const { confirmed } = await ctx.ui.showConfirm({
                  title: 'Restore Previous Layout',
                  message:
                    'Restore the categories, tag order, colors, and divider from your previous saved layout?',
                  variant: 'warning',
                  confirmLabel: 'Restore',
                });
                if (confirmed) {
                  await actions.onRestorePreviousLayout();
                }
              },
            },
            'Restore previous layout',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => {
                activeModal?.dismiss();
              },
            },
            'Cancel',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              onClick: async () => {
                // Validate duplicate category/tag names before submitting
                const catNames = new Set<string>();
                for (const c of currentDraft.categories) {
                  const clean = cleanTagDisplayName(c.name);
                  if (!clean) {
                    errorText = 'Category name cannot be empty.';
                    render();
                    return;
                  }
                  const norm = normalizeTagName(clean);
                  if (catNames.has(norm)) {
                    errorText = `Duplicate category name "${clean}".`;
                    render();
                    return;
                  }
                  catNames.add(norm);
                }

                const tagNames = new Set<string>();
                for (const t of currentDraft.tags) {
                  const clean = cleanTagDisplayName(t.name);
                  if (!clean) {
                    errorText = 'Tag name cannot be empty.';
                    render();
                    return;
                  }
                  const norm = normalizeTagName(clean);
                  if (tagNames.has(norm)) {
                    errorText = `Duplicate tag name "${clean}".`;
                    render();
                    return;
                  }
                  tagNames.add(norm);
                }

                errorText = null;
                const payload: TagLayoutDraft = {
                  categories: currentDraft.categories.map((c, order) => ({
                    id: c.id,
                    name: cleanTagDisplayName(c.name),
                    color: sanitizeOptionalHexColor(c.color),
                    order,
                  })),
                  tags: currentDraft.tags.map((t) => ({
                    id: t.id,
                    name: cleanTagDisplayName(t.name),
                    color: sanitizeOptionalHexColor(t.color),
                    categoryId: t.categoryId,
                    description: t.description,
                  })),
                  dividerSymbol: sanitizeDividerSymbol(currentDraft.dividerSymbol),
                };

                await actions.onApplyLayout(payload);
                activeModal?.dismiss();
              },
            },
            'Save & apply',
          ),
        ),
      ),
    );
  };

  return {
    open(snapshot) {
      latestSnapshot = snapshot;
      draft = snapshot ? createDraftFromSnapshot(snapshot) : null;
      errorText = null;
      tagSearchQuery = '';
      perCategoryLimit.clear();

      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }

      const modal = ctx.ui.showModal({
        title: 'Manage tag categories',
        width: 760,
        maxHeight: 680,
      });
      activeModal = modal;
      modal.onDismiss(() => {
        if (activeModal === modal) {
          activeModal = null;
          draft = null;
          errorText = null;
        }
      });
      render();
    },

    updateSnapshot(snapshot) {
      latestSnapshot = snapshot;
      if (activeModal) {
        draft = createDraftFromSnapshot(snapshot);
        render();
      }
    },

    close() {
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
        draft = null;
      }
    },
  };
}
