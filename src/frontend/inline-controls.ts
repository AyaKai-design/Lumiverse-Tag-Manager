import type {
  SpindleCharacterEditorState,
  SpindleCharacterEditorTabHandle,
  SpindleFrontendContext,
  SpindleInputBarActionHandle,
  SpindleMountPoint,
} from 'lumiverse-spindle-types';
import type { ItemTargetRef, TagManagerSnapshot } from '../shared/protocol.js';
import { filterBrowseItems, toBrowseItems } from '../shared/tags-utils.js';
import { TAG_ICON_SVG, clearChildren, el, type Disposer } from './dom-utils.js';
import { buildTargetTagSection } from './quick-tag-modal.js';
import { TagListWidget, renderGroupedTagPills } from './tag-list.js';

const LANDING_RESULTS_PAGE_SIZE = 30;

export interface InlineControlsOptions {
  onOpenQuickTag: () => void;
  onOpenCategoryManager: () => void;
  onOpenCharacterTags?: (characterId: string) => void;
  onToggleTag: (target: ItemTargetRef, tagId: string, assigned: boolean) => Promise<void>;
  onCreateAndAssign: (target: ItemTargetRef, name: string, color?: string) => Promise<void>;
  onRequestPermissions: (missing: string[]) => Promise<void>;
}

export interface InlineControlsController {
  updateSnapshot(snapshot: TagManagerSnapshot): void;
  refreshActiveContext(): void;
  ensureHeaderMounted(): void;
  destroy(): void;
}

export function createInlineControls(
  ctx: SpindleFrontendContext,
  options: InlineControlsOptions,
): InlineControlsController {
  let latestSnapshot: TagManagerSnapshot | null = null;
  let landingContainer: Element | null = null;
  let landingMountAttempted = false;
  let landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
  const landingSelectedTagIds = new Set<string>();
  let landingResultsBox: HTMLElement | null = null;

  const landingTagList = new TagListWidget({
    onToggleTag: (tagId) => {
      if (landingSelectedTagIds.has(tagId)) {
        landingSelectedTagIds.delete(tagId);
      } else {
        landingSelectedTagIds.add(tagId);
      }
      landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
      renderLandingTagList();
    },
    onManageTags: options.onOpenCategoryManager,
    onClearSelection: () => {
      landingSelectedTagIds.clear();
      landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
      renderLandingTagList();
    },
    onVisibilityChange: () => {
      if (latestSnapshot) renderLandingResults(latestSnapshot);
    },
  });

  let inputBarAction: SpindleInputBarActionHandle | null = null;
  let inputBarClickUnsub: Disposer | null = null;
  let charEditorTab: SpindleCharacterEditorTabHandle | null = null;
  let charEditorUnsub: Disposer | null = null;
  let charTabActivateUnsub: Disposer | null = null;
  let disposed = false;

  const tryMount = (
    point: SpindleMountPoint,
    current: Element | null,
  ): Element | null => {
    if (disposed) return null;
    if (current && current.isConnected) return current;
    if (typeof ctx.ui.mount !== 'function') return null;
    try {
      return ctx.ui.mount(point) ?? null;
    } catch {
      return null;
    }
  };

  const syncInputBarAction = () => {
    if (disposed || !inputBarAction) return;
    const { chatId, characterId } = ctx.getActiveChat();
    const hasTarget = Boolean(chatId || characterId);
    inputBarAction.setEnabled(hasTarget);

    if (!hasTarget) {
      inputBarAction.setLabel('Chat Tags');
      inputBarAction.setSubtitle('Open a chat to quick-tag it');
      return;
    }

    const snap = latestSnapshot;
    const chatTags =
      snap && chatId ? snap.chats.find((c) => c.id === chatId)?.tagIds ?? [] : [];
    const charTags =
      snap && characterId ? snap.characters.find((c) => c.id === characterId)?.tagIds ?? [] : [];
    const combinedIds = chatTags.length > 0 ? chatTags : charTags;

    if (!snap || combinedIds.length === 0) {
      inputBarAction.setLabel('Chat Tags');
      inputBarAction.setSubtitle('Add or edit tags for this chat & character');
      return;
    }

    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const names = combinedIds
      .map((id) => tagsById.get(id)?.name)
      .filter((name): name is string => Boolean(name));

    const preview =
      names.length <= 3
        ? names.join(', ')
        : `${names.slice(0, 3).join(', ')} +${names.length - 3}`;

    inputBarAction.setLabel(`Chat Tags (${combinedIds.length})`);
    inputBarAction.setSubtitle(preview || `${combinedIds.length} tag(s) assigned`);
  };

  const renderLandingResults = (snap: TagManagerSnapshot) => {
    if (!landingResultsBox) return;
    clearChildren(landingResultsBox);

    if (landingTagList.isHidden() || landingSelectedTagIds.size === 0) {
      landingResultsBox.style.display = 'none';
      return;
    }

    landingResultsBox.style.display = 'flex';
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const items = filterBrowseItems(toBrowseItems(snap.characters, []), tagsById, {
      entityKind: 'character',
      tagFilterMode: 'all',
      selectedTagIds: Array.from(landingSelectedTagIds),
      searchQuery: '',
    });

    if (items.length === 0) {
      landingResultsBox.appendChild(
        el('div', { className: 'ltm-empty' }, 'No characters match all selected tags.'),
      );
      return;
    }

    const shown = items.slice(0, landingVisibleLimit);
    for (const item of shown) {
      landingResultsBox.appendChild(
        el(
          'div',
          { className: 'ltm-item-card' },
          el(
            'div',
            { className: 'ltm-row-between' },
            el('strong', null, item.title),
            el(
              'span',
              { className: 'ltm-item-subtitle' },
              `${item.tagIds.length} tag(s)`,
            ),
          ),
          renderGroupedTagPills(
            item.tagIds,
            tagsById,
            snap.categories,
            snap.settings.dividerSymbol,
          ),
        ),
      );
    }

    if (items.length > shown.length) {
      landingResultsBox.appendChild(
        el(
          'div',
          { className: 'ltm-load-more' },
          el(
            'span',
            { className: 'ltm-item-subtitle' },
            `Showing ${shown.length} of ${items.length} characters`,
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-sm',
              onClick: () => {
                landingVisibleLimit += LANDING_RESULTS_PAGE_SIZE;
                renderLandingResults(snap);
              },
            },
            'Show more',
          ),
        ),
      );
    }
  };

  const renderLandingTagList = () => {
    if (disposed || !landingContainer) return;
    const snap = latestSnapshot;
    if (!snap) return;

    const validIds = new Set(snap.tags.map((t) => t.id));
    for (const id of Array.from(landingSelectedTagIds)) {
      if (!validIds.has(id)) landingSelectedTagIds.delete(id);
    }

    if (!landingResultsBox || !landingContainer.contains(landingTagList.element)) {
      clearChildren(landingContainer);
      landingResultsBox = el('div', { className: 'ltm-item-list' });
      const wrap = el(
        'div',
        { className: 'ltm-landing-wrap' },
        landingTagList.element,
        landingResultsBox,
      );
      landingContainer.appendChild(wrap);
    }

    landingTagList.update({
      tags: snap.tags,
      categories: snap.categories,
      dividerSymbol: snap.settings.dividerSymbol,
      selectedTagIds: landingSelectedTagIds,
      showClear: landingSelectedTagIds.size > 0,
    });
    renderLandingResults(snap);
  };

  const ensureMounts = () => {
    const nextLanding = tryMount('landing_characters', landingContainer);
    landingMountAttempted = true;
    if (nextLanding !== landingContainer) {
      landingContainer = nextLanding;
      renderLandingTagList();
    }
  };

  const renderCharacterEditorTab = (state?: SpindleCharacterEditorState) => {
    if (disposed || !charEditorTab) return;
    const root = charEditorTab.root;
    clearChildren(root);
    root.className = 'ltm-char-tab';

    const editorState = state ?? ctx.ui.characterEditor?.getState();
    if (!editorState?.open || !editorState.characterId) {
      root.appendChild(el('div', { className: 'ltm-empty' }, 'Select a character to edit its tags.'));
      return;
    }

    const snap = latestSnapshot;
    if (!snap) {
      root.appendChild(el('div', { className: 'ltm-empty' }, 'Loading tags...'));
      return;
    }

    if (!snap.permissions.characters) {
      root.appendChild(
        el(
          'div',
          { className: 'ltm-banner' },
          el('span', null, 'Grant "characters" permission to edit character tags.'),
          el(
            'button',
            {
              type: 'button',
              className: 'ltm-btn ltm-btn-primary ltm-btn-sm',
              onClick: () => {
                void options.onRequestPermissions(['characters']);
              },
            },
            'Grant Permission',
          ),
        ),
      );
      return;
    }

    const char = snap.characters.find((c) => c.id === editorState.characterId);
    root.appendChild(
      buildTargetTagSection({
        title: char ? char.name : 'Character Tags',
        subtitle: 'Synced in category order with character card tags',
        target: { kind: 'character', id: editorState.characterId },
        assignedTagIds: char?.tagIds ?? [],
        tags: snap.tags,
        onToggleTag: options.onToggleTag,
        onCreateAndAssign: options.onCreateAndAssign,
      }),
    );
  };

  // Register Chat Tags option inside the chat input bar Extras menu
  if (typeof ctx.ui.registerInputBarAction === 'function') {
    try {
      inputBarAction = ctx.ui.registerInputBarAction({
        id: 'quick-tag-chat',
        label: 'Chat Tags',
        subtitle: 'Add or edit tags for this chat & character',
        iconSvg: TAG_ICON_SVG,
        enabled: true,
      });
      inputBarClickUnsub = inputBarAction.onClick(() => {
        options.onOpenQuickTag();
      });
      syncInputBarAction();
    } catch {
      inputBarAction = null;
    }
  }

  ensureMounts();
  if (typeof ctx.ui.registerCharacterEditorTab === 'function') {
    try {
      charEditorTab = ctx.ui.registerCharacterEditorTab({
        id: 'character-tags',
        title: 'Tags',
        guide: {
          title: 'Character Tags',
          markdown:
            'Assign, remove, or create colored tags for this character. Changes sync directly to the character card in category order.',
        },
      });
      charTabActivateUnsub = charEditorTab.onActivate(() => {
        renderCharacterEditorTab();
      });
      if (ctx.ui.characterEditor) {
        charEditorUnsub = ctx.ui.characterEditor.onChange((state) => {
          renderCharacterEditorTab(state);
        });
      }
      renderCharacterEditorTab();
    } catch {
      charEditorTab = null;
    }
  }

  return {
    updateSnapshot(snapshot) {
      latestSnapshot = snapshot;
      if (!landingContainer && !landingMountAttempted) {
        ensureMounts();
      }
      syncInputBarAction();
      renderLandingTagList();
      renderCharacterEditorTab();
    },

    refreshActiveContext() {
      ensureMounts();
      syncInputBarAction();
      renderLandingTagList();
    },

    ensureHeaderMounted: ensureMounts,

    destroy() {
      if (disposed) return;
      disposed = true;
      inputBarClickUnsub?.();
      inputBarAction?.destroy();
      inputBarAction = null;
      charTabActivateUnsub?.();
      charEditorUnsub?.();
      charEditorTab?.destroy();
      if (landingContainer) {
        clearChildren(landingContainer);
        landingContainer = null;
      }
    },
  };
}
