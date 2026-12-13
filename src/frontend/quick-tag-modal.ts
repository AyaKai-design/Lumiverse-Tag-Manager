import type { SpindleFrontendContext, SpindleModalHandle } from 'lumiverse-spindle-types';
import type {
  ItemTargetRef,
  TagDefinition,
  TagManagerSnapshot,
} from '../shared/protocol.js';
import { pickPaletteColor } from '../shared/tags-utils.js';
import { clearChildren, el } from './dom-utils.js';
import { createTagPill, formatTagTooltip } from './tag-list.js';

export interface TargetTagSectionOptions {
  title: string;
  subtitle?: string;
  target: ItemTargetRef;
  assignedTagIds: readonly string[];
  tags: readonly TagDefinition[];
  disabledReason?: string | null;
  onToggleTag: (target: ItemTargetRef, tagId: string, assigned: boolean) => Promise<void>;
  onCreateAndAssign: (target: ItemTargetRef, name: string, color?: string) => Promise<void>;
}

export function buildTargetTagSection(opts: TargetTagSectionOptions): HTMLElement {
  const section = el('section', { className: 'ltm-card' });
  const assignedSet = new Set(opts.assignedTagIds);
  const tagsById = new Map(opts.tags.map((t) => [t.id, t]));

  const header = el(
    'div',
    { className: 'ltm-row-between' },
    el(
      'div',
      null,
      el('div', { className: 'ltm-item-title' }, opts.title),
      opts.subtitle ? el('div', { className: 'ltm-item-subtitle' }, opts.subtitle) : null,
    ),
    el('span', { className: 'ltm-item-subtitle' }, `${opts.assignedTagIds.length} assigned`),
  );
  section.appendChild(header);

  if (opts.disabledReason) {
    section.appendChild(el('div', { className: 'ltm-status-bar' }, opts.disabledReason));
    return section;
  }

  const assignedRow = el('div', { className: 'ltm-filter-pills' });
  const assignedWithDesc: TagDefinition[] = [];
  if (opts.assignedTagIds.length === 0) {
    assignedRow.appendChild(el('span', { className: 'ltm-item-subtitle' }, 'No tags assigned yet.'));
  } else {
    for (const tagId of opts.assignedTagIds) {
      const tag = tagsById.get(tagId);
      if (!tag) continue;
      if (tag.description) {
        assignedWithDesc.push(tag);
      }
      assignedRow.appendChild(
        createTagPill(tag, () => {
          void opts.onToggleTag(opts.target, tag.id, false);
        }),
      );
    }
  }
  section.appendChild(assignedRow);

  if (assignedWithDesc.length > 0) {
    const descBox = el('div', { className: 'ltm-desc-preview' });
    for (const tag of assignedWithDesc) {
      descBox.appendChild(
        el('div', null, el('strong', null, `${tag.name}: `), tag.description),
      );
    }
    section.appendChild(descBox);
  }

  const toggleWrap = el('div', { className: 'ltm-filter-pills ltm-chip-scroll' });
  let filterText = '';

  const renderToggleChips = () => {
    clearChildren(toggleWrap);
    if (opts.tags.length === 0) {
      toggleWrap.appendChild(
        el('span', { className: 'ltm-item-subtitle' }, 'Create your first tag below.'),
      );
      return;
    }
    const q = filterText.trim().toLowerCase();
    const visible = q
      ? opts.tags.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            (t.description && t.description.toLowerCase().includes(q)),
        )
      : opts.tags;

    if (visible.length === 0) {
      toggleWrap.appendChild(
        el('span', { className: 'ltm-item-subtitle' }, 'No tags match your filter.'),
      );
      return;
    }

    for (const tag of visible) {
      const isSelected = assignedSet.has(tag.id);
      toggleWrap.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: `ltm-chip-btn ${isSelected ? 'is-selected' : ''}`,
            ariaLabel: `${isSelected ? 'Remove' : 'Add'} tag ${tag.name}`,
            title: formatTagTooltip(tag),
            onClick: () => {
              void opts.onToggleTag(opts.target, tag.id, !isSelected);
            },
          },
          el('span', {
            className: 'ltm-swatch',
            style: { backgroundColor: tag.effectiveColor },
          }),
          tag.name,
        ),
      );
    }
  };

  if (opts.tags.length > 12) {
    const filterInput = el('input', {
      type: 'search',
      className: 'ltm-input ltm-input-sm',
      placeholder: 'Filter tags...',
      ariaLabel: `Filter tags for ${opts.title}`,
      onInput: () => {
        filterText = filterInput.value;
        renderToggleChips();
      },
    });
    section.appendChild(filterInput);
  }

  renderToggleChips();
  section.appendChild(toggleWrap);

  const createInput = el('input', {
    type: 'text',
    className: 'ltm-input ltm-input-sm',
    placeholder: 'Create & attach new tag...',
    ariaLabel: `Create new tag for ${opts.title}`,
  });

  const submitNewTag = () => {
    const val = createInput.value.trim();
    if (!val) return;
    createInput.value = '';
    void opts.onCreateAndAssign(opts.target, val, pickPaletteColor(val));
  };

  createInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitNewTag();
    }
  });

  const createRow = el(
    'div',
    { className: 'ltm-row' },
    el('div', { style: { flex: '1', minWidth: '140px' } }, createInput),
    el(
      'button',
      {
        type: 'button',
        className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
        onClick: submitNewTag,
      },
      '+ Add',
    ),
  );
  section.appendChild(createRow);

  return section;
}

export interface QuickTagModalController {
  open(params: {
    chatId: string | null;
    characterId: string | null;
    getSnapshot: () => TagManagerSnapshot | null;
  }): void;
  update(snapshot: TagManagerSnapshot): void;
  close(): void;
}

export function createQuickTagModalController(
  ctx: SpindleFrontendContext,
  actions: {
    onToggleTag: (target: ItemTargetRef, tagId: string, assigned: boolean) => Promise<void>;
    onCreateAndAssign: (target: ItemTargetRef, name: string, color?: string) => Promise<void>;
    onOpenFullManager: () => void;
    onRequestPermissions: (missing: string[]) => Promise<void>;
  },
): QuickTagModalController {
  let activeModal: SpindleModalHandle | null = null;
  let currentChatId: string | null = null;
  let currentCharacterId: string | null = null;
  let latestSnapshot: TagManagerSnapshot | null = null;

  const renderBody = () => {
    if (!activeModal) return;
    const root = activeModal.root;
    clearChildren(root);
    root.className = 'ltm-modal';

    const snap = latestSnapshot;
    if (!snap) {
      root.appendChild(el('div', { className: 'ltm-empty' }, 'Loading tags...'));
      return;
    }

    const missing: string[] = [];
    if (!snap.permissions.characters) missing.push('characters');
    if (!snap.permissions.chats) missing.push('chats');
    if (missing.length > 0) {
      root.appendChild(
        el(
          'div',
          { className: 'ltm-banner' },
          el('span', null, `Missing permissions: ${missing.join(', ')}`),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              onClick: () => {
                void actions.onRequestPermissions(missing);
              },
            },
            'Grant Permissions',
          ),
        ),
      );
    }

    let renderedAny = false;

    if (currentChatId) {
      const chat = snap.chats.find((c) => c.id === currentChatId);
      renderedAny = true;
      root.appendChild(
        buildTargetTagSection({
          title: chat ? chat.name || 'Untitled Chat' : 'Active Chat',
          subtitle: chat?.characterName ? `Chat · ${chat.characterName}` : 'Current Chat',
          target: { kind: 'chat', id: currentChatId },
          assignedTagIds: chat?.tagIds ?? [],
          tags: snap.tags,
          disabledReason: !snap.permissions.chats
            ? 'Grant "chats" permission to tag chats.'
            : null,
          onToggleTag: actions.onToggleTag,
          onCreateAndAssign: actions.onCreateAndAssign,
        }),
      );
    }

    if (currentCharacterId) {
      const char = snap.characters.find((c) => c.id === currentCharacterId);
      renderedAny = true;
      root.appendChild(
        buildTargetTagSection({
          title: char ? char.name : 'Active Character',
          subtitle: 'Character Card',
          target: { kind: 'character', id: currentCharacterId },
          assignedTagIds: char?.tagIds ?? [],
          tags: snap.tags,
          disabledReason: !snap.permissions.characters
            ? 'Grant "characters" permission to tag characters.'
            : null,
          onToggleTag: actions.onToggleTag,
          onCreateAndAssign: actions.onCreateAndAssign,
        }),
      );
    }

    if (!renderedAny) {
      root.appendChild(
        el(
          'div',
          { className: 'ltm-empty' },
          'No active chat or character selected. Open the full Tag Manager to browse and organize your library.',
        ),
      );
    }

    root.appendChild(
      el(
        'div',
        { className: 'ltm-row-between' },
        el('span', { className: 'ltm-item-subtitle' }, `${snap.tags.length} total tags`),
        el(
          'button',
          {
            type: 'button',
            className: 'ltm-btn ltm-btn-sm',
            onClick: () => {
              activeModal?.dismiss();
              actions.onOpenFullManager();
            },
          },
          'Open Full Tag Manager',
        ),
      ),
    );
  };

  return {
    open({ chatId, characterId, getSnapshot }) {
      currentChatId = chatId;
      currentCharacterId = characterId;
      latestSnapshot = getSnapshot();

      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }

      const modal = ctx.ui.showModal({
        title: 'Quick Tag',
        width: 460,
        maxHeight: 560,
      });
      activeModal = modal;
      modal.onDismiss(() => {
        if (activeModal === modal) {
          activeModal = null;
        }
      });
      renderBody();
    },

    update(snapshot) {
      latestSnapshot = snapshot;
      if (activeModal) {
        renderBody();
      }
    },

    close() {
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }
    },
  };
}
