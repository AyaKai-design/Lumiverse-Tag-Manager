import type { SpindleFrontendContext, SpindleFrontendTeardown } from 'lumiverse-spindle-types';
import type {
  BackendToFrontendMessage,
  FrontendToBackendMessage,
  ItemTargetRef,
  TagManagerSnapshot,
} from '../shared/protocol.js';
import { createCategoryManagerModalController } from './category-manager.js';
import { DisposerStack, TAG_ICON_SVG } from './dom-utils.js';
import { createInlineControls } from './inline-controls.js';
import { createQuickTagModalController } from './quick-tag-modal.js';
import { TAG_MANAGER_CSS } from './styles.js';
import { TagManagerPanelView } from './tag-manager-panel.js';

const REQUEST_TIMEOUT_MS = 120_000;
const STARTUP_RETRY_DELAY_MS = 3_500;

type PendingRequest = {
  resolve: (msg: BackendToFrontendMessage) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

function isBackendMessage(payload: unknown): payload is BackendToFrontendMessage {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'type' in payload &&
    typeof (payload as { type: unknown }).type === 'string' &&
    (payload as { type: string }).type.startsWith('ltm:')
  );
}

export function initTagManagerFrontend(ctx: SpindleFrontendContext): SpindleFrontendTeardown {
  // Mandatory Lumiverse frontend UUID capability check (uses ctx.uuid only)
  if (!ctx.uuid || (ctx.host.capabilities['frontend-uuid-v1'] ?? 0) < 1) {
    throw new Error('Tag Manager requires frontend-uuid-v1. Update Lumiverse.');
  }
  const frontendUuid = ctx.uuid;

  const disposers = new DisposerStack();
  const pending = new Map<string, PendingRequest>();

  let latestSnapshot: TagManagerSnapshot | null = null;
  let latestRevision = 0;
  let inFlightSnapshotPromise: Promise<void> | null = null;
  let startupRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let backendReadySeen = false;

  disposers.add(() => {
    if (startupRetryTimer) {
      clearTimeout(startupRetryTimer);
      startupRetryTimer = null;
    }
    for (const req of pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('Tag Manager unloaded.'));
    }
    pending.clear();
  });

  disposers.add(ctx.dom.addStyle(TAG_MANAGER_CSS));

  const drawerTab = ctx.ui.registerDrawerTab({
    id: 'tag-manager',
    title: 'Tag Manager',
    shortName: 'Tags',
    headerTitle: 'Tag Manager',
    description: 'Organize characters with colored tags, ordered categories, and bulk tools.',
    keywords: ['tags', 'organize', 'filter', 'characters', 'categories', 'bulk'],
    iconSvg: TAG_ICON_SVG,
    guide: {
      title: 'Tag Manager Guide',
      markdown: [
        '### Tag Manager',
        '- **Browse & Filter:** Filter characters by tag (`Any`, `All`, or `Untagged`) and search by name.',
        '- **Categories & Card Order:** Sort tags into ordered categories with custom divider symbols. Character cards automatically sync in category order.',
        '- **Bulk Actions:** Select multiple characters to add, remove, or replace tags in one operation.',
        '- **Quick Tag:** Use **Character Tags** in the chat input Extras menu, the `Tags` tab in the Character Editor, or the Command Palette.',
      ].join('\n'),
    },
  });
  disposers.add(() => drawerTab.destroy());

  const sendRequest = <T extends FrontendToBackendMessage>(
    build: (requestId: string) => T,
  ): Promise<BackendToFrontendMessage> => {
    if (disposers.isDisposed) {
      return Promise.reject(new Error('Tag Manager is disposed.'));
    }
    const requestId = frontendUuid.v4();
    const message = build(requestId);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('Tag Manager request timed out.'));
      }, REQUEST_TIMEOUT_MS);

      pending.set(requestId, { resolve, reject, timer });
      try {
        ctx.sendToBackend(message);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const applySnapshot = (
    snapshot: TagManagerSnapshot,
    force = false,
    clearStatus = false,
  ): void => {
    if (disposers.isDisposed) return;
    if (!force && snapshot.revision < latestRevision) {
      return;
    }
    if (startupRetryTimer) {
      clearTimeout(startupRetryTimer);
      startupRetryTimer = null;
    }
    latestRevision = snapshot.revision;
    latestSnapshot = snapshot;
    if (clearStatus) {
      panel.setStatus(null, false);
    }
    panel.setSnapshot(snapshot);
    quickModal.update(snapshot);
    categoryModal.updateSnapshot(snapshot);
    inlineControls.updateSnapshot(snapshot);
    updateTabBadge();
  };

  const updateTabBadge = (): void => {
    if (disposers.isDisposed) return;
    const { characterId } = ctx.getActiveChat();
    if (!characterId || !latestSnapshot) {
      drawerTab.setBadge(null);
      return;
    }
    const char = latestSnapshot.characters.find((c) => c.id === characterId);
    const count = char?.tagIds.length ?? 0;
    drawerTab.setBadge(count > 0 ? String(count) : null);
  };

  const runAction = async <T extends FrontendToBackendMessage>(
    build: (requestId: string) => T,
  ): Promise<void> => {
    try {
      const reply = await sendRequest(build);
      if (disposers.isDisposed) return;
      if (reply.type === 'ltm:action_result') {
        if (!reply.ok) {
          panel.setStatus(reply.message ?? 'Operation failed.', true);
          return;
        }
        panel.setStatus(reply.message ?? null, false);
        if (reply.snapshot) {
          applySnapshot(reply.snapshot, true);
        }
      } else if (reply.type === 'ltm:snapshot') {
        applySnapshot(reply.snapshot, true, true);
      }
    } catch (error) {
      if (!disposers.isDisposed) {
        panel.setStatus(error instanceof Error ? error.message : String(error), true);
      }
    }
  };

  const fetchSnapshot = (forceRefresh = false): Promise<void> => {
    if (!forceRefresh && inFlightSnapshotPromise) {
      return inFlightSnapshotPromise;
    }
    const p = runAction((requestId) => ({
      type: 'ltm:get_snapshot',
      requestId,
      forceRefresh,
    })).finally(() => {
      if (inFlightSnapshotPromise === p) {
        inFlightSnapshotPromise = null;
      }
    });
    inFlightSnapshotPromise = p;
    return p;
  };

  const handleToggleItemTag = async (
    target: ItemTargetRef,
    tagId: string,
    assigned: boolean,
  ): Promise<void> => {
    await runAction((requestId) => ({
      type: 'ltm:toggle_item_tag',
      requestId,
      target,
      tagId,
      assigned,
    }));
  };

  const handleCreateAndAssign = async (
    target: ItemTargetRef,
    name: string,
    color?: string,
  ): Promise<void> => {
    try {
      const createReply = await sendRequest((requestId) => ({
        type: 'ltm:create_tag',
        requestId,
        name,
        color,
      }));
      if (disposers.isDisposed) return;
      if (createReply.type === 'ltm:action_result') {
        if (!createReply.ok) {
          panel.setStatus(createReply.message ?? 'Could not create tag.', true);
          return;
        }
        const snap = createReply.snapshot;
        if (snap) {
          applySnapshot(snap, true);
          const created = snap.tags.find(
            (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase(),
          );
          if (created) {
            await handleToggleItemTag(target, created.id, true);
          }
        }
      }
    } catch (error) {
      if (!disposers.isDisposed) {
        panel.setStatus(error instanceof Error ? error.message : String(error), true);
      }
    }
  };

  const handleRequestPermissions = async (missing: string[]): Promise<void> => {
    if (missing.length === 0) return;
    try {
      await ctx.permissions.request(missing, {
        reason: 'Tag Manager needs access to list and update tags on your characters.',
      });
      await fetchSnapshot(true);
    } catch (error) {
      if (!disposers.isDisposed) {
        panel.setStatus(
          error instanceof Error ? error.message : 'Permission request declined.',
          true,
        );
      }
    }
  };

  const categoryModal = createCategoryManagerModalController(ctx, {
    generateId: () => frontendUuid.v7(),
    onApplyLayout: (layout) =>
      runAction((requestId) => ({
        type: 'ltm:apply_layout',
        requestId,
        layout,
      })),
    onRestorePreviousLayout: () =>
      runAction((requestId) => ({
        type: 'ltm:restore_previous_layout',
        requestId,
      })),
    onDeleteAllTags: () =>
      runAction((requestId) => ({
        type: 'ltm:delete_all_tags',
        requestId,
      })),
  });
  disposers.add(() => categoryModal.close());

  const panel = new TagManagerPanelView(drawerTab.root, ctx, {
    onRefresh: () => fetchSnapshot(true),
    onOpenCategoryManager: () => categoryModal.open(latestSnapshot),
    onCreateTag: (name, color, categoryId, description) =>
      runAction((requestId) => ({
        type: 'ltm:create_tag',
        requestId,
        name,
        color,
        categoryId,
        description,
      })),
    onUpdateTag: (tagId, patch) =>
      runAction((requestId) => ({
        type: 'ltm:update_tag',
        requestId,
        tagId,
        patch,
      })),
    onDeleteTag: (tagId) =>
      runAction((requestId) => ({
        type: 'ltm:delete_tag',
        requestId,
        tagId,
      })),
    onToggleItemTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onBulkUpdateTags: (targets, tagIds, action) =>
      runAction((requestId) => ({
        type: 'ltm:bulk_update_tags',
        requestId,
        targets,
        tagIds,
        action,
      })),
    onMergeTags: (sourceTagIds, targetTagId) =>
      runAction((requestId) => ({
        type: 'ltm:merge_tags',
        requestId,
        sourceTagIds,
        targetTagId,
      })),
    onCleanupTags: (options) =>
      runAction((requestId) => ({
        type: 'ltm:cleanup_tags',
        requestId,
        options,
      })),
    onUpdateSettings: (settings) =>
      runAction((requestId) => ({
        type: 'ltm:update_settings',
        requestId,
        settings,
      })),
    onRequestPermissions: handleRequestPermissions,
  });
  disposers.add(() => panel.destroy());

  const quickModal = createQuickTagModalController(ctx, {
    onToggleTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onOpenFullManager: () => drawerTab.activate(),
    onRequestPermissions: handleRequestPermissions,
  });
  disposers.add(() => quickModal.close());

  const openQuickTag = (overrideCharacterId?: string | null) => {
    const active = ctx.getActiveChat();
    const characterId =
      overrideCharacterId !== undefined ? overrideCharacterId : active.characterId;
    quickModal.open({
      characterId,
      getSnapshot: () => latestSnapshot,
    });
  };

  const inlineControls = createInlineControls(ctx, {
    onOpenQuickTag: () => openQuickTag(),
    onOpenCategoryManager: () => categoryModal.open(latestSnapshot),
    onToggleTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onRequestPermissions: handleRequestPermissions,
  });
  disposers.add(() => inlineControls.destroy());

  disposers.add(
    ctx.onBackendMessage((payload) => {
      if (disposers.isDisposed || !isBackendMessage(payload)) return;

      if (payload.type === 'ltm:backend_ready') {
        backendReadySeen = true;
        if (!latestSnapshot) {
          inFlightSnapshotPromise = null;
          void fetchSnapshot(false);
        }
        return;
      }

      if ('requestId' in payload && payload.requestId) {
        const req = pending.get(payload.requestId);
        if (req) {
          clearTimeout(req.timer);
          pending.delete(payload.requestId);
          req.resolve(payload);
          return;
        }
      }

      if (payload.type === 'ltm:snapshot') {
        applySnapshot(payload.snapshot, false, true);
      } else if (payload.type === 'ltm:error') {
        panel.setStatus(payload.error, true);
      } else if (payload.type === 'ltm:ui_command') {
        if (payload.command === 'open_manager') {
          drawerTab.activate();
        } else if (payload.command === 'open_category_manager') {
          categoryModal.open(latestSnapshot);
        } else if (payload.command === 'open_quick_tag') {
          openQuickTag(payload.characterId);
        }
      }
    }),
  );

  disposers.add(
    drawerTab.onActivate(() => {
      if (!latestSnapshot) {
        void fetchSnapshot(false);
      }
    }),
  );

  disposers.add(
    ctx.events.on('CHAT_SWITCHED', () => {
      inlineControls.refreshActiveContext();
      updateTabBadge();
      const { characterId } = ctx.getActiveChat();
      if (latestSnapshot && characterId && !latestSnapshot.characters.some((c) => c.id === characterId)) {
        void fetchSnapshot(true);
      }
    }),
  );

  disposers.add(
    ctx.events.on('CHAT_CHANGED', () => {
      inlineControls.refreshActiveContext();
      updateTabBadge();
    }),
  );

  disposers.add(
    ctx.events.on('USER_LOGGED_OUT', () => {
      latestSnapshot = null;
      latestRevision = 0;
      quickModal.close();
      categoryModal.close();
      drawerTab.setBadge(null);
      panel.setStatus('Signed out.', false);
    }),
  );

  if (ctx.ui.events) {
    const kb = ctx.ui.events.getKeyboardState();
    panel.setKeyboardInset(kb.visible ? kb.insetBottom : 0);
    disposers.add(
      ctx.ui.events.onKeyboardChange((state) => {
        panel.setKeyboardInset(state.visible ? state.insetBottom : 0);
      }),
    );
  }

  const teardown = (): void => {
    disposers.disposeAll();
  };

  if (typeof ctx.onTeardown === 'function') {
    ctx.onTeardown(teardown);
  }

  // Kick off initial state fetch and retry once if backend had not initialized yet
  void fetchSnapshot(false);
  startupRetryTimer = setTimeout(() => {
    startupRetryTimer = null;
    if (!disposers.isDisposed && !latestSnapshot && !backendReadySeen) {
      inFlightSnapshotPromise = null;
      void fetchSnapshot(false);
    }
  }, STARTUP_RETRY_DELAY_MS);

  return teardown;
}
