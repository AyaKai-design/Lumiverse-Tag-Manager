import type { SpindleFrontendContext, SpindleModalHandle } from 'lumiverse-spindle-types';
import type {
  BulkTagAction,
  EntityFilterKind,
  ItemTargetRef,
  TagDefinition,
  TagFilterMode,
  TagManagerSettings,
  TagManagerSnapshot,
} from '../shared/protocol.js';
import {
  TAG_COLOR_PALETTE,
  filterBrowseItems,
  pickPaletteColor,
  sanitizeDividerSymbol,
  sanitizeOptionalHexColor,
  sanitizeTagColor,
  toBrowseItems,
  type BrowseItem,
} from '../shared/tags-utils.js';
import { clearChildren, el } from './dom-utils.js';
import { buildTargetTagSection } from './quick-tag-modal.js';
import { TagListWidget, createTagPill, renderGroupedTagPills } from './tag-list.js';

const BROWSE_PAGE_SIZE = 40;
const MANAGE_TAGS_PAGE_SIZE = 50;

export interface TagManagerPanelActions {
  onRefresh: () => Promise<void>;
  onOpenCategoryManager: () => void;
  onCreateTag: (
    name: string,
    color?: string | null,
    categoryId?: string | null,
    description?: string,
  ) => Promise<void>;
  onUpdateTag: (
    tagId: string,
    patch: {
      name?: string;
      color?: string | null;
      categoryId?: string | null;
      description?: string;
    },
  ) => Promise<void>;
  onDeleteTag: (tagId: string) => Promise<void>;
  onToggleItemTag: (target: ItemTargetRef, tagId: string, assigned: boolean) => Promise<void>;
  onCreateAndAssign: (target: ItemTargetRef, name: string, color?: string) => Promise<void>;
  onBulkUpdateTags: (
    targets: ItemTargetRef[],
    tagIds: string[],
    action: BulkTagAction,
  ) => Promise<void>;
  onMergeTags: (sourceTagIds: string[], targetTagId: string) => Promise<void>;
  onCleanupTags: (options: {
    deleteUnused?: boolean;
    mergeCaseDuplicates?: boolean;
    pruneOrphanedChats?: boolean;
  }) => Promise<void>;
  onUpdateSettings: (patch: Partial<TagManagerSettings>) => Promise<void>;
  onRequestPermissions: (missing: string[]) => Promise<void>;
}

type ActiveSubTab = 'browse' | 'manage';

function itemKey(ref: ItemTargetRef): string {
  return `${ref.kind}:${ref.id}`;
}

function parseItemKey(key: string): ItemTargetRef | null {
  const idx = key.indexOf(':');
  if (idx <= 0) return null;
  const kind = key.slice(0, idx);
  const id = key.slice(idx + 1);
  if ((kind === 'character' || kind === 'chat') && id) {
    return { kind, id };
  }
  return null;
}

export class TagManagerPanelView {
  private activeTab: ActiveSubTab = 'browse';
  private entityKind: EntityFilterKind = 'all';
  private tagFilterMode: TagFilterMode = 'any';
  private selectedFilterTagIds = new Set<string>();
  private searchQuery = '';
  private browseVisibleLimit = BROWSE_PAGE_SIZE;
  private manageTagSearch = '';
  private manageTagVisibleLimit = MANAGE_TAGS_PAGE_SIZE;

  private selectedItemKeys = new Set<string>();
  private bulkTagIds = new Set<string>();

  private mergeSourceIds = new Set<string>();
  private mergeTargetId = '';

  private cleanupDeleteUnused = true;
  private cleanupMergeDuplicates = true;
  private cleanupPruneChats = true;

  private snapshot: TagManagerSnapshot | null = null;
  private statusMessage: { text: string; isError: boolean } | null = null;

  private activeItemModal: SpindleModalHandle | null = null;
  private activeItemModalTarget: ItemTargetRef | null = null;
  private activeTagModal: SpindleModalHandle | null = null;

  private readonly shell: HTMLElement;
  private readonly statusArea: HTMLElement;
  private readonly bodyArea: HTMLElement;
  private readonly browseTagList: TagListWidget;
  private browseListArea: HTMLElement | null = null;
  private bulkBarArea: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly ctx: SpindleFrontendContext,
    private readonly actions: TagManagerPanelActions,
  ) {
    this.shell = el('div', { className: 'ltm-root' });
    this.statusArea = el('div');
    this.bodyArea = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    this.shell.appendChild(this.statusArea);
    this.shell.appendChild(this.bodyArea);
    this.root.appendChild(this.shell);

    this.browseTagList = new TagListWidget({
      onToggleTag: (tagId) => {
        if (this.selectedFilterTagIds.has(tagId)) {
          this.selectedFilterTagIds.delete(tagId);
        } else {
          this.selectedFilterTagIds.add(tagId);
        }
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.updateBrowseDynamicRegions();
      },
      onManageTags: () => this.actions.onOpenCategoryManager(),
      onClearSelection: () => {
        this.selectedFilterTagIds.clear();
        this.tagFilterMode = 'any';
        this.searchQuery = '';
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.renderAll();
      },
    });

    this.renderAll();
  }

  setKeyboardInset(insetBottom: number): void {
    this.shell.style.setProperty('--ltm-keyboard-inset', `${Math.max(0, insetBottom)}px`);
  }

  setStatus(text: string | null, isError = false): void {
    this.statusMessage = text ? { text, isError } : null;
    this.renderStatusAndPermissions();
  }

  setSnapshot(snapshot: TagManagerSnapshot): void {
    this.snapshot = snapshot;

    const validTagIds = new Set(snapshot.tags.map((t) => t.id));
    for (const id of Array.from(this.selectedFilterTagIds)) {
      if (!validTagIds.has(id)) this.selectedFilterTagIds.delete(id);
    }
    for (const id of Array.from(this.bulkTagIds)) {
      if (!validTagIds.has(id)) this.bulkTagIds.delete(id);
    }
    for (const id of Array.from(this.mergeSourceIds)) {
      if (!validTagIds.has(id)) this.mergeSourceIds.delete(id);
    }
    if (this.mergeTargetId && !validTagIds.has(this.mergeTargetId)) {
      this.mergeTargetId = '';
    }

    const validItemKeys = new Set<string>();
    for (const c of snapshot.characters) validItemKeys.add(itemKey({ kind: 'character', id: c.id }));
    for (const c of snapshot.chats) validItemKeys.add(itemKey({ kind: 'chat', id: c.id }));
    for (const key of Array.from(this.selectedItemKeys)) {
      if (!validItemKeys.has(key)) this.selectedItemKeys.delete(key);
    }

    this.renderAll();
    this.refreshItemModal();
  }

  destroy(): void {
    this.activeItemModal?.dismiss();
    this.activeItemModal = null;
    this.activeTagModal?.dismiss();
    this.activeTagModal = null;
    clearChildren(this.root);
  }

  private renderStatusAndPermissions(): void {
    clearChildren(this.statusArea);

    if (this.snapshot) {
      const missing: string[] = [];
      if (!this.snapshot.permissions.characters) missing.push('characters');
      if (!this.snapshot.permissions.chats) missing.push('chats');
      if (missing.length > 0) {
        this.statusArea.appendChild(
          el(
            'div',
            { className: 'ltm-banner' },
            el('span', null, `Permissions needed: ${missing.join(', ')}`),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
                onClick: () => {
                  void this.actions.onRequestPermissions(missing);
                },
              },
              'Grant Permissions',
            ),
          ),
        );
      }
    }

    if (this.statusMessage) {
      this.statusArea.appendChild(
        el(
          'div',
          {
            className: `ltm-status-bar ${this.statusMessage.isError ? 'is-error' : ''}`,
            role: 'status',
          },
          this.statusMessage.text,
        ),
      );
    }
  }

  private renderAll(): void {
    this.renderStatusAndPermissions();
    clearChildren(this.bodyArea);
    this.browseListArea = null;
    this.bulkBarArea = null;

    const cleanupIssueCount = this.snapshot
      ? this.snapshot.cleanupReport.unusedTagIds.length +
        this.snapshot.cleanupReport.duplicateGroups.length +
        this.snapshot.cleanupReport.orphanedChatIds.length
      : 0;

    const header = el(
      'div',
      { className: 'ltm-header' },
      el(
        'div',
        { className: 'ltm-tabs', role: 'tablist', ariaLabel: 'Tag Manager views' },
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `ltm-tab-btn ${this.activeTab === 'browse' ? 'is-active' : ''}`,
            onClick: () => {
              if (this.activeTab === 'browse') return;
              this.activeTab = 'browse';
              this.renderAll();
            },
          },
          'Browse & Filter',
        ),
        el(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: `ltm-tab-btn ${this.activeTab === 'manage' ? 'is-active' : ''}`,
            onClick: () => {
              if (this.activeTab === 'manage') return;
              this.activeTab = 'manage';
              this.renderAll();
            },
          },
          'Manage Tags',
          cleanupIssueCount > 0
            ? el('span', { className: 'ltm-count-pill', title: 'Cleanup suggestions' }, String(cleanupIssueCount))
            : null,
        ),
      ),
      el(
        'div',
        { className: 'ltm-row' },
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
            onClick: () => this.actions.onOpenCategoryManager(),
          },
          'Categories',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            title: 'Refresh characters, chats, and tags',
            onClick: () => {
              void this.actions.onRefresh();
            },
          },
          'Refresh',
        ),
      ),
    );
    this.bodyArea.appendChild(header);

    if (!this.snapshot) {
      this.bodyArea.appendChild(el('div', { className: 'ltm-empty' }, 'Loading Tag Manager...'));
      return;
    }

    if (this.activeTab === 'browse') {
      this.renderBrowseView(this.snapshot);
    } else {
      this.renderManageView(this.snapshot);
    }
  }

  private getFilteredItems(snap: TagManagerSnapshot): BrowseItem[] {
    const allItems = toBrowseItems(snap.characters, snap.chats);
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    return filterBrowseItems(allItems, tagsById, {
      entityKind: this.entityKind,
      tagFilterMode: this.tagFilterMode,
      selectedTagIds: Array.from(this.selectedFilterTagIds),
      searchQuery: this.searchQuery,
    });
  }

  private renderBrowseView(snap: TagManagerSnapshot): void {
    const controlsCard = el('div', { className: 'ltm-card' });

    const entityTabs = el(
      'div',
      { className: 'ltm-row-between' },
      el(
        'div',
        { className: 'ltm-filter-pills' },
        ...(['all', 'character', 'chat'] as const).map((kind) => {
          const label =
            kind === 'all'
              ? `All (${snap.characters.length + snap.chats.length})`
              : kind === 'character'
                ? `Characters (${snap.characters.length})`
                : `Chats (${snap.chats.length})`;
          return el(
            'button',
            {
              type: 'button',
              className: `ltm-chip-btn ${this.entityKind === kind ? 'is-selected' : ''}`,
              onClick: () => {
                this.entityKind = kind;
                this.browseVisibleLimit = BROWSE_PAGE_SIZE;
                this.renderAll();
              },
            },
            label,
          );
        }),
      ),
      el(
        'select',
        {
          className: 'ltm-select',
          ariaLabel: 'Tag filter mode',
          style: { width: 'auto', minWidth: '122px', minHeight: '30px', fontSize: '12px' },
          value: this.tagFilterMode,
          onChange: (e) => {
            const val = (e.target as HTMLSelectElement).value as TagFilterMode;
            this.tagFilterMode = val;
            this.browseVisibleLimit = BROWSE_PAGE_SIZE;
            this.updateBrowseDynamicRegions();
          },
        },
        el('option', { value: 'any' }, 'Match: Any tag'),
        el('option', { value: 'all' }, 'Match: All tags'),
        el('option', { value: 'untagged' }, 'Untagged only'),
      ),
    );
    controlsCard.appendChild(entityTabs);

    const searchInput = el('input', {
      type: 'search',
      className: 'ltm-input',
      placeholder: 'Search characters, chats, or tag names...',
      ariaLabel: 'Search characters, chats, or tags',
      value: this.searchQuery,
      onInput: (e) => {
        this.searchQuery = (e.target as HTMLInputElement).value;
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.updateBrowseDynamicRegions();
      },
    });
    controlsCard.appendChild(searchInput);

    // Category-grouped Tag List (with compact scroll, search, Hide/Show & Manage tags)
    controlsCard.appendChild(this.browseTagList.element);

    this.bodyArea.appendChild(controlsCard);

    this.bulkBarArea = el('div');
    this.bodyArea.appendChild(this.bulkBarArea);

    this.browseListArea = el('div', { className: 'ltm-item-list' });
    this.bodyArea.appendChild(this.browseListArea);

    this.updateBrowseDynamicRegions();
  }

  private updateBrowseDynamicRegions(): void {
    const snap = this.snapshot;
    if (!snap || !this.browseListArea || !this.bulkBarArea) return;

    // 1. Tag List section (ordered by categories with divider symbols)
    this.browseTagList.update({
      tags: snap.tags,
      categories: snap.categories,
      dividerSymbol: snap.settings.dividerSymbol,
      selectedTagIds: this.selectedFilterTagIds,
      disabled: this.tagFilterMode === 'untagged',
      showClear:
        this.selectedFilterTagIds.size > 0 ||
        this.tagFilterMode === 'untagged' ||
        this.searchQuery.trim().length > 0,
    });

    const filtered = this.getFilteredItems(snap);

    // 2. Bulk selection & action bar
    clearChildren(this.bulkBarArea);
    const bulkWrap = el('div', {
      className: this.selectedItemKeys.size > 0 ? 'ltm-bulk-bar' : 'ltm-row-between',
    });

    const selectionControls = el(
      'div',
      { className: 'ltm-row' },
      el(
        'span',
        { className: 'ltm-item-subtitle' },
        this.selectedItemKeys.size > 0
          ? `${this.selectedItemKeys.size} selected · ${filtered.length} shown`
          : `${filtered.length} item(s) shown`,
      ),
      filtered.length > 0
        ? el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => {
                for (const item of filtered) {
                  this.selectedItemKeys.add(itemKey({ kind: item.kind, id: item.id }));
                }
                this.updateBrowseDynamicRegions();
              },
            },
            'Select Visible',
          )
        : null,
      this.selectedItemKeys.size > 0
        ? el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => {
                this.selectedItemKeys.clear();
                this.updateBrowseDynamicRegions();
              },
            },
            'Clear Selection',
          )
        : null,
    );
    bulkWrap.appendChild(selectionControls);

    if (this.selectedItemKeys.size > 0) {
      const bulkTagRow = el('div', { className: 'ltm-filter-pills ltm-chip-scroll' });
      for (const tag of snap.tags) {
        const active = this.bulkTagIds.has(tag.id);
        bulkTagRow.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: `ltm-chip-btn ${active ? 'is-selected' : ''}`,
              onClick: () => {
                if (active) this.bulkTagIds.delete(tag.id);
                else this.bulkTagIds.add(tag.id);
                this.updateBrowseDynamicRegions();
              },
            },
            el('span', { className: 'ltm-swatch', style: { backgroundColor: tag.effectiveColor } }),
            tag.name,
          ),
        );
      }
      bulkWrap.appendChild(bulkTagRow);

      const selectedTargets = Array.from(this.selectedItemKeys)
        .map(parseItemKey)
        .filter((ref): ref is ItemTargetRef => ref !== null);
      const selectedTagIds = Array.from(this.bulkTagIds);

      bulkWrap.appendChild(
        el(
          'div',
          { className: 'ltm-row' },
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              disabled: selectedTagIds.length === 0,
              onClick: () => {
                void this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, 'add');
              },
            },
            'Add Selected Tags',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              disabled: selectedTagIds.length === 0,
              onClick: () => {
                void this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, 'remove');
              },
            },
            'Remove Selected Tags',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
              onClick: async () => {
                const { confirmed } = await this.ctx.ui.showConfirm({
                  title: 'Replace Tags on Selected Items',
                  message: `Replace existing tags on ${selectedTargets.length} item(s) with ${selectedTagIds.length} selected tag(s)?`,
                  variant: 'warning',
                  confirmLabel: 'Replace',
                });
                if (confirmed) {
                  await this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, 'replace');
                }
              },
            },
            'Replace Tags',
          ),
        ),
      );
    }

    this.bulkBarArea.appendChild(bulkWrap);

    // 3. Item cards (tags grouped by category with dividers)
    clearChildren(this.browseListArea);
    if (filtered.length === 0) {
      this.browseListArea.appendChild(
        el('div', { className: 'ltm-empty' }, 'No characters or chats match your filters.'),
      );
      return;
    }

    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const shownItems = filtered.slice(0, this.browseVisibleLimit);
    for (const item of shownItems) {
      const ref: ItemTargetRef = { kind: item.kind, id: item.id };
      const key = itemKey(ref);
      const isChecked = this.selectedItemKeys.has(key);

      const checkbox = el('input', {
        type: 'checkbox',
        checked: isChecked,
        ariaLabel: `Select ${item.title}`,
        onChange: () => {
          if (checkbox.checked) this.selectedItemKeys.add(key);
          else this.selectedItemKeys.delete(key);
          this.updateBrowseDynamicRegions();
        },
      });

      const pillsRow = renderGroupedTagPills(
        item.tagIds,
        tagsById,
        snap.categories,
        snap.settings.dividerSymbol,
        (tagId) => {
          void this.actions.onToggleItemTag(ref, tagId, false);
        },
      );

      const card = el(
        'article',
        { className: `ltm-item-card ${isChecked ? 'is-selected' : ''}` },
        el(
          'div',
          { className: 'ltm-item-head' },
          el(
            'div',
            { className: 'ltm-item-title-wrap' },
            checkbox,
            el(
              'div',
              { style: { minWidth: '0', flex: '1' } },
              el('div', { className: 'ltm-item-title', title: item.title }, item.title),
              el('div', { className: 'ltm-item-subtitle' }, item.subtitle),
            ),
          ),
          el(
            'div',
            { className: 'ltm-row' },
            el('span', { className: 'ltm-kind-badge' }, item.kind === 'character' ? 'Char' : 'Chat'),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  this.openItemTagModal(ref);
                },
              },
              '+ Tag',
            ),
          ),
        ),
        pillsRow,
      );

      this.browseListArea.appendChild(card);
    }

    if (filtered.length > shownItems.length) {
      this.browseListArea.appendChild(
        el(
          'div',
          { className: 'ltm-load-more' },
          el(
            'span',
            { className: 'ltm-item-subtitle' },
            `Showing ${shownItems.length} of ${filtered.length} matching items`,
          ),
          el(
            'div',
            { className: 'ltm-row' },
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  this.browseVisibleLimit += BROWSE_PAGE_SIZE;
                  this.updateBrowseDynamicRegions();
                },
              },
              'Show more',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  this.browseVisibleLimit = filtered.length;
                  this.updateBrowseDynamicRegions();
                },
              },
              'Show all',
            ),
          ),
        ),
      );
    }
  }

  private openItemTagModal(ref: ItemTargetRef): void {
    this.activeItemModal?.dismiss();
    this.activeItemModalTarget = ref;
    const modal = this.ctx.ui.showModal({
      title: ref.kind === 'character' ? 'Edit Character Tags' : 'Edit Chat Tags',
      width: 440,
      maxHeight: 520,
    });
    this.activeItemModal = modal;
    modal.onDismiss(() => {
      if (this.activeItemModal === modal) {
        this.activeItemModal = null;
        this.activeItemModalTarget = null;
      }
    });
    this.refreshItemModal();
  }

  private refreshItemModal(): void {
    if (!this.activeItemModal || !this.activeItemModalTarget || !this.snapshot) return;
    const root = this.activeItemModal.root;
    clearChildren(root);
    root.className = 'ltm-modal';

    const ref = this.activeItemModalTarget;
    if (ref.kind === 'character') {
      const char = this.snapshot.characters.find((c) => c.id === ref.id);
      if (!char) {
        root.appendChild(el('div', { className: 'ltm-empty' }, 'Character no longer exists.'));
        return;
      }
      root.appendChild(
        buildTargetTagSection({
          title: char.name,
          subtitle: 'Character Card',
          target: ref,
          assignedTagIds: char.tagIds,
          tags: this.snapshot.tags,
          onToggleTag: this.actions.onToggleItemTag,
          onCreateAndAssign: this.actions.onCreateAndAssign,
        }),
      );
    } else {
      const chat = this.snapshot.chats.find((c) => c.id === ref.id);
      if (!chat) {
        root.appendChild(el('div', { className: 'ltm-empty' }, 'Chat no longer exists.'));
        return;
      }
      root.appendChild(
        buildTargetTagSection({
          title: chat.name || 'Untitled Chat',
          subtitle: chat.characterName ? `Chat · ${chat.characterName}` : 'Chat Session',
          target: ref,
          assignedTagIds: chat.tagIds,
          tags: this.snapshot.tags,
          onToggleTag: this.actions.onToggleItemTag,
          onCreateAndAssign: this.actions.onCreateAndAssign,
        }),
      );
    }
  }

  private renderManageView(snap: TagManagerSnapshot): void {
    const categoriesById = new Map(snap.categories.map((c) => [c.id, c]));

    // 0. Category Organizer Banner
    this.bodyArea.appendChild(
      el(
        'section',
        { className: 'ltm-card' },
        el(
          'div',
          { className: 'ltm-row-between' },
          el(
            'div',
            { style: { flex: '1', minWidth: '180px' } },
            el('h3', { className: 'ltm-section-title' }, 'Categories & Card Order'),
            el(
              'div',
              { className: 'ltm-item-subtitle', style: { marginTop: '4px' } },
              `${snap.categories.length} category(s) · Divider "${snap.settings.dividerSymbol}" · Tags sync in category order onto character cards.`,
            ),
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              onClick: () => this.actions.onOpenCategoryManager(),
            },
            'Manage tag categories',
          ),
        ),
      ),
    );

    // 1. Create Tag Card
    let chosenColor: string | null = TAG_COLOR_PALETTE[0] ?? '#6366f1';
    let selectedCategoryId = '';
    const nameInput = el('input', {
      type: 'text',
      className: 'ltm-input',
      placeholder: 'New tag name (e.g. Fantasy, Comfort, WIP)',
      ariaLabel: 'New tag name',
    });
    const descInput = el('input', {
      type: 'text',
      className: 'ltm-input ltm-input-sm',
      placeholder: 'Optional description...',
      ariaLabel: 'New tag description',
    });
    const colorInput = el('input', {
      type: 'text',
      className: 'ltm-input ltm-input-sm',
      value: chosenColor,
      ariaLabel: 'Custom hex color',
      style: { width: '92px' },
    });
    const categorySelect = el(
      'select',
      {
        className: 'ltm-select',
        ariaLabel: 'New tag category',
        value: selectedCategoryId,
        onChange: () => {
          selectedCategoryId = categorySelect.value;
        },
      },
      el('option', { value: '' }, 'Category: Uncategorized'),
      ...snap.categories.map((c) => el('option', { value: c.id }, `Category: ${c.name}`)),
    );

    const paletteWrap = el('div', { className: 'ltm-palette-grid' });
    const paletteButtons: HTMLButtonElement[] = [];
    const syncPaletteSelection = (hex: string | null) => {
      chosenColor = hex ? sanitizeTagColor(hex, chosenColor ?? '') : null;
      colorInput.value = chosenColor ?? '';
      for (const btn of paletteButtons) {
        btn.classList.toggle('is-active', btn.dataset.color === (chosenColor ?? ''));
      }
    };

    for (const hex of TAG_COLOR_PALETTE) {
      const btn = el('button', {
        type: 'button',
        className: `ltm-palette-btn ${hex === chosenColor ? 'is-active' : ''}`,
        ariaLabel: `Select color ${hex}`,
        dataset: { color: hex },
        style: { backgroundColor: hex },
        onClick: () => syncPaletteSelection(hex),
      });
      paletteButtons.push(btn);
      paletteWrap.appendChild(btn);
    }

    colorInput.addEventListener('change', () => {
      const cleaned = sanitizeOptionalHexColor(colorInput.value);
      syncPaletteSelection(cleaned);
    });

    const handleCreate = () => {
      const name = nameInput.value.trim();
      if (!name) return;
      const color = sanitizeOptionalHexColor(colorInput.value);
      const description = descInput.value.trim();
      nameInput.value = '';
      descInput.value = '';
      void this.actions.onCreateTag(
        name,
        color,
        selectedCategoryId || null,
        description,
      );
    };

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleCreate();
      }
    });

    this.bodyArea.appendChild(
      el(
        'section',
        { className: 'ltm-card' },
        el('h3', { className: 'ltm-section-title' }, 'Create Tag'),
        nameInput,
        categorySelect,
        descInput,
        el('div', { className: 'ltm-row-between' }, paletteWrap, colorInput),
        el(
          'div',
          { className: 'ltm-row-between' },
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => syncPaletteSelection(null),
            },
            'Use category color',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              onClick: handleCreate,
            },
            'Create Tag',
          ),
        ),
      ),
    );

    // 2. Tag Directory (searchable + paginated for large tag counts)
    const directoryCard = el(
      'section',
      { className: 'ltm-card' },
      el(
        'div',
        { className: 'ltm-row-between' },
        el('h3', { className: 'ltm-section-title' }, `All Tags (${snap.tags.length})`),
      ),
    );

    const directoryList = el('div', { className: 'ltm-item-list' });
    const renderDirectoryList = () => {
      clearChildren(directoryList);
      if (snap.tags.length === 0) {
        directoryList.appendChild(el('div', { className: 'ltm-empty' }, 'No tags created yet.'));
        return;
      }

      const q = this.manageTagSearch.trim().toLowerCase();
      const matchingTags = q
        ? snap.tags.filter(
            (t) =>
              t.name.toLowerCase().includes(q) ||
              (t.description && t.description.toLowerCase().includes(q)),
          )
        : snap.tags;

      if (matchingTags.length === 0) {
        directoryList.appendChild(
          el('div', { className: 'ltm-empty' }, 'No tags match your search.'),
        );
        return;
      }

      const shownTags = matchingTags.slice(0, this.manageTagVisibleLimit);
      for (const tag of shownTags) {
        const usage = snap.usageByTagId[tag.id] ?? { characters: 0, chats: 0, total: 0 };
        const catName = tag.categoryId ? categoriesById.get(tag.categoryId)?.name : null;
        directoryList.appendChild(
          el(
            'div',
            { className: 'ltm-item-card' },
            el(
              'div',
              { className: 'ltm-row-between' },
              el(
                'div',
                { className: 'ltm-row', style: { minWidth: '0', flex: '1' } },
                createTagPill(tag, null),
                catName ? el('span', { className: 'ltm-kind-badge' }, catName) : null,
                el(
                  'span',
                  { className: 'ltm-item-subtitle' },
                  `${usage.characters} char · ${usage.chats} chat`,
                ),
              ),
              el(
                'div',
                { className: 'ltm-row' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'ltm-btn ltm-btn-sm',
                    onClick: () => {
                      this.selectedFilterTagIds.clear();
                      this.selectedFilterTagIds.add(tag.id);
                      this.tagFilterMode = 'any';
                      this.browseVisibleLimit = BROWSE_PAGE_SIZE;
                      this.activeTab = 'browse';
                      this.renderAll();
                    },
                  },
                  'Filter',
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'ltm-btn ltm-btn-sm',
                    onClick: () => {
                      this.openEditTagModal(tag, snap);
                    },
                  },
                  'Edit',
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'ltm-btn ltm-btn-danger ltm-btn-sm',
                    onClick: async () => {
                      const { confirmed } = await this.ctx.ui.showConfirm({
                        title: `Delete "${tag.name}"`,
                        message: `Remove "${tag.name}" from ${usage.characters} character(s) and ${usage.chats} chat(s)?`,
                        variant: 'danger',
                        confirmLabel: 'Delete Tag',
                      });
                      if (confirmed) {
                        await this.actions.onDeleteTag(tag.id);
                      }
                    },
                  },
                  'Delete',
                ),
              ),
            ),
            tag.description
              ? el('div', { className: 'ltm-item-subtitle' }, tag.description)
              : null,
          ),
        );
      }

      if (matchingTags.length > shownTags.length) {
        directoryList.appendChild(
          el(
            'div',
            { className: 'ltm-load-more' },
            el(
              'span',
              { className: 'ltm-item-subtitle' },
              `Showing ${shownTags.length} of ${matchingTags.length} tags`,
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'ltm-btn ltm-btn-sm',
                onClick: () => {
                  this.manageTagVisibleLimit += MANAGE_TAGS_PAGE_SIZE;
                  renderDirectoryList();
                },
              },
              'Show more',
            ),
          ),
        );
      }
    };

    if (snap.tags.length > 10 || this.manageTagSearch.length > 0) {
      const tagSearchInput = el('input', {
        type: 'search',
        className: 'ltm-input ltm-input-sm',
        value: this.manageTagSearch,
        placeholder: 'Search tags...',
        ariaLabel: 'Search all tags',
        onInput: () => {
          this.manageTagSearch = tagSearchInput.value;
          this.manageTagVisibleLimit = MANAGE_TAGS_PAGE_SIZE;
          renderDirectoryList();
        },
      });
      directoryCard.appendChild(tagSearchInput);
    }

    renderDirectoryList();
    directoryCard.appendChild(directoryList);
    this.bodyArea.appendChild(directoryCard);

    // 3. Merge Tags Card
    if (snap.tags.length >= 2) {
      const mergeCard = el(
        'section',
        { className: 'ltm-card' },
        el('h3', { className: 'ltm-section-title' }, 'Merge Tags'),
        el(
          'div',
          { className: 'ltm-item-subtitle' },
          'Select source tags to fold into a single target tag.',
        ),
      );

      const sourcePills = el('div', { className: 'ltm-filter-pills ltm-chip-scroll' });
      for (const tag of snap.tags) {
        const selected = this.mergeSourceIds.has(tag.id);
        sourcePills.appendChild(
          el(
            'button',
            {
              type: 'button',
              className: `ltm-chip-btn ${selected ? 'is-selected' : ''}`,
              disabled: tag.id === this.mergeTargetId,
              onClick: () => {
                if (selected) this.mergeSourceIds.delete(tag.id);
                else this.mergeSourceIds.add(tag.id);
                this.renderAll();
              },
            },
            el('span', { className: 'ltm-swatch', style: { backgroundColor: tag.effectiveColor } }),
            tag.name,
          ),
        );
      }
      mergeCard.appendChild(sourcePills);

      const targetSelect = el(
        'select',
        {
          className: 'ltm-select',
          ariaLabel: 'Merge target tag',
          value: this.mergeTargetId,
          onChange: (e) => {
            this.mergeTargetId = (e.target as HTMLSelectElement).value;
            this.mergeSourceIds.delete(this.mergeTargetId);
            this.renderAll();
          },
        },
        el('option', { value: '' }, 'Choose target tag...'),
        ...snap.tags.map((t) => el('option', { value: t.id }, t.name)),
      );
      mergeCard.appendChild(targetSelect);

      mergeCard.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
            disabled: this.mergeSourceIds.size === 0 || !this.mergeTargetId,
            onClick: async () => {
              const target = snap.tags.find((t) => t.id === this.mergeTargetId);
              if (!target || this.mergeSourceIds.size === 0) return;
              const { confirmed } = await this.ctx.ui.showConfirm({
                title: 'Merge Tags',
                message: `Merge ${this.mergeSourceIds.size} selected tag(s) into "${target.name}"? Source tags will be deleted.`,
                variant: 'warning',
                confirmLabel: 'Merge',
              });
              if (confirmed) {
                const sources = Array.from(this.mergeSourceIds);
                this.mergeSourceIds.clear();
                await this.actions.onMergeTags(sources, target.id);
              }
            },
          },
          `Merge ${this.mergeSourceIds.size} Tag(s)`,
        ),
      );

      this.bodyArea.appendChild(mergeCard);
    }

    // 4. Cleanup & Settings Card
    const { unusedTagIds, duplicateGroups, orphanedChatIds } = snap.cleanupReport;
    const makeToggle = (label: string, checked: boolean, onChange: (val: boolean) => void) => {
      const input = el('input', {
        type: 'checkbox',
        checked,
        onChange: () => onChange(input.checked),
      });
      return el('label', { className: 'ltm-row', style: { cursor: 'pointer' } }, input, el('span', null, label));
    };

    const dividerSettingInput = el('input', {
      type: 'text',
      className: 'ltm-input ltm-input-sm',
      value: snap.settings.dividerSymbol,
      ariaLabel: 'Group divider symbol setting',
      style: { width: '76px' },
    });

    const cleanupCard = el(
      'section',
      { className: 'ltm-card' },
      el('h3', { className: 'ltm-section-title' }, 'Cleanup & Preferences'),
      makeToggle(
        `Delete unused tags (${unusedTagIds.length} detected)`,
        this.cleanupDeleteUnused,
        (v) => {
          this.cleanupDeleteUnused = v;
        },
      ),
      makeToggle(
        `Merge case-duplicate tags (${duplicateGroups.length} group(s))`,
        this.cleanupMergeDuplicates,
        (v) => {
          this.cleanupMergeDuplicates = v;
        },
      ),
      makeToggle(
        `Prune deleted chat records (${orphanedChatIds.length} orphaned)`,
        this.cleanupPruneChats,
        (v) => {
          this.cleanupPruneChats = v;
        },
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ltm-btn ltm-btn-sm',
          onClick: async () => {
            const { confirmed } = await this.ctx.ui.showConfirm({
              title: 'Run Tag Cleanup',
              message: 'Apply the selected cleanup actions to your tag library?',
              variant: 'warning',
              confirmLabel: 'Run Cleanup',
            });
            if (confirmed) {
              await this.actions.onCleanupTags({
                deleteUnused: this.cleanupDeleteUnused,
                mergeCaseDuplicates: this.cleanupMergeDuplicates,
                pruneOrphanedChats: this.cleanupPruneChats,
              });
            }
          },
        },
        'Run Cleanup',
      ),
      el('hr', { style: { border: 'none', borderTop: '1px solid var(--ltm-border)', margin: '4px 0' } }),
      el(
        'div',
        { className: 'ltm-row-between' },
        el('span', null, 'Group divider symbol'),
        el(
          'div',
          { className: 'ltm-row' },
          dividerSettingInput,
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => {
                void this.actions.onUpdateSettings({
                  dividerSymbol: sanitizeDividerSymbol(dividerSettingInput.value),
                });
              },
            },
            'Apply',
          ),
        ),
      ),
      makeToggle(
        'Inherit chat tags when a chat is forked',
        snap.settings.inheritTagsOnFork,
        (v) => {
          void this.actions.onUpdateSettings({ inheritTagsOnFork: v });
        },
      ),
    );

    this.bodyArea.appendChild(cleanupCard);
  }

  private openEditTagModal(tag: TagDefinition, snap: TagManagerSnapshot): void {
    this.activeTagModal?.dismiss();
    const modal = this.ctx.ui.showModal({
      title: `Edit Tag · ${tag.name}`,
      width: 420,
      maxHeight: 460,
    });
    this.activeTagModal = modal;
    modal.onDismiss(() => {
      if (this.activeTagModal === modal) {
        this.activeTagModal = null;
      }
    });

    const root = modal.root;
    root.className = 'ltm-modal';

    let chosenColor: string | null = tag.color;
    let chosenCategoryId: string = tag.categoryId ?? '';
    const nameInput = el('input', {
      type: 'text',
      className: 'ltm-input',
      value: tag.name,
      ariaLabel: 'Tag name',
    });
    const catSelect = el(
      'select',
      {
        className: 'ltm-select',
        ariaLabel: 'Tag category',
        value: chosenCategoryId,
        onChange: () => {
          chosenCategoryId = catSelect.value;
        },
      },
      el('option', { value: '' }, 'Uncategorized'),
      ...snap.categories.map((c) => el('option', { value: c.id }, c.name)),
    );
    const descInput = el('input', {
      type: 'text',
      className: 'ltm-input',
      value: tag.description,
      placeholder: 'Optional description',
      ariaLabel: 'Tag description',
    });
    const colorInput = el('input', {
      type: 'text',
      className: 'ltm-input ltm-input-sm',
      value: chosenColor ?? '',
      placeholder: 'Inherit',
      ariaLabel: 'Tag hex color',
      style: { width: '96px' },
    });

    const paletteWrap = el('div', { className: 'ltm-palette-grid' });
    const paletteButtons: HTMLButtonElement[] = [];
    const syncColor = (hex: string | null) => {
      chosenColor = hex ? sanitizeTagColor(hex, pickPaletteColor(tag.name)) : null;
      colorInput.value = chosenColor ?? '';
      for (const btn of paletteButtons) {
        btn.classList.toggle('is-active', btn.dataset.color === (chosenColor ?? ''));
      }
    };

    for (const hex of TAG_COLOR_PALETTE) {
      const btn = el('button', {
        type: 'button',
        className: `ltm-palette-btn ${hex === chosenColor ? 'is-active' : ''}`,
        dataset: { color: hex },
        style: { backgroundColor: hex },
        onClick: () => syncColor(hex),
      });
      paletteButtons.push(btn);
      paletteWrap.appendChild(btn);
    }
    colorInput.addEventListener('change', () => syncColor(sanitizeOptionalHexColor(colorInput.value)));

    root.appendChild(el('label', null, el('span', { className: 'ltm-item-subtitle' }, 'Name'), nameInput));
    root.appendChild(el('label', null, el('span', { className: 'ltm-item-subtitle' }, 'Category'), catSelect));
    root.appendChild(el('label', null, el('span', { className: 'ltm-item-subtitle' }, 'Description'), descInput));
    root.appendChild(
      el(
        'div',
        { className: 'ltm-row-between' },
        paletteWrap,
        el(
          'div',
          { className: 'ltm-row' },
          colorInput,
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => syncColor(null),
            },
            'Use category',
          ),
        ),
      ),
    );
    root.appendChild(
      el(
        'div',
        { className: 'ltm-row-between' },
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            onClick: () => modal.dismiss(),
          },
          'Cancel',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
            onClick: async () => {
              const nextName = nameInput.value.trim();
              if (!nextName) return;
              modal.dismiss();
              await this.actions.onUpdateTag(tag.id, {
                name: nextName,
                color: sanitizeOptionalHexColor(colorInput.value),
                categoryId: chosenCategoryId || null,
                description: descInput.value.trim(),
              });
            },
          },
          'Save Changes',
        ),
      ),
    );
  }
}
