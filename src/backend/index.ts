import type { SpindleAPI } from 'lumiverse-spindle-types';
import type {
  BackendToFrontendMessage,
  FrontendToBackendMessage,
  TagManagerSnapshot,
} from '../shared/protocol.js';
import { TagStoreService } from './tag-store.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFrontendMessage(payload: unknown): payload is FrontendToBackendMessage {
  return isRecord(payload) && typeof payload.type === 'string' && payload.type.startsWith('ltm:');
}

export function initTagManagerBackend(spindle: SpindleAPI): () => void {
  const store = new TagStoreService(spindle);
  const disposers: Array<() => void> = [];
  const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const sendReply = (
    msg: BackendToFrontendMessage,
    userId?: string,
    frontendSessionId?: string,
  ): void => {
    const canRouteSession = (spindle.host?.capabilities?.['frontend-session-routing-v1'] ?? 0) >= 1;
    if (frontendSessionId && canRouteSession) {
      spindle.sendToFrontend(msg, userId, { frontendSessionId });
    } else {
      spindle.sendToFrontend(msg, userId);
    }
  };

  const replyAction = (
    requestId: string,
    snapshot: TagManagerSnapshot,
    message?: string,
    userId?: string,
    frontendSessionId?: string,
  ): void => {
    sendReply(
      {
        type: 'ltm:action_result',
        requestId,
        ok: true,
        message,
        snapshot,
      },
      userId,
      frontendSessionId,
    );
  };

  const pushSnapshot = async (userId?: string): Promise<void> => {
    try {
      const snapshot = await store.getSnapshot(userId);
      sendReply({ type: 'ltm:snapshot', snapshot }, userId);
    } catch (error) {
      spindle.log.warn(
        `Tag Manager snapshot refresh failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const scheduleRefresh = (userId: string | undefined): void => {
    store.invalidateCache(userId);
    const key = userId ?? '__default__';
    const existing = refreshTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      refreshTimers.delete(key);
      void pushSnapshot(userId);
    }, 500);
    refreshTimers.set(key, timer);
  };

  disposers.push(
    spindle.onFrontendMessage(async (payload, userId, frontendSessionId) => {
      if (!isFrontendMessage(payload)) return;
      const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';

      try {
        switch (payload.type) {
          case 'ltm:get_snapshot': {
            const snapshot = await store.getSnapshot(userId, {
              forceRefresh: Boolean(payload.forceRefresh),
            });
            sendReply({ type: 'ltm:snapshot', requestId, snapshot }, userId, frontendSessionId);
            break;
          }
          case 'ltm:create_tag': {
            const result = await store.createTag(
              {
                name: payload.name,
                color: payload.color,
                categoryId: payload.categoryId,
                description: payload.description,
              },
              userId,
            );
            replyAction(
              requestId,
              result.snapshot,
              result.created
                ? `Created tag "${result.tag.name}".`
                : `Tag "${result.tag.name}" already exists.`,
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:update_tag': {
            const snapshot = await store.updateTag(payload.tagId, payload.patch, userId);
            replyAction(requestId, snapshot, 'Tag updated.', userId, frontendSessionId);
            break;
          }
          case 'ltm:delete_tag': {
            const snapshot = await store.deleteTag(payload.tagId, userId);
            replyAction(requestId, snapshot, 'Tag deleted.', userId, frontendSessionId);
            break;
          }
          case 'ltm:delete_all_tags': {
            const snapshot = await store.deleteAllTags(userId);
            replyAction(requestId, snapshot, 'All tags deleted.', userId, frontendSessionId);
            break;
          }
          case 'ltm:apply_layout': {
            const snapshot = await store.applyLayout(payload.layout, userId);
            replyAction(
              requestId,
              snapshot,
              'Categories and tag order saved.',
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:restore_previous_layout': {
            const snapshot = await store.restorePreviousLayout(userId);
            replyAction(
              requestId,
              snapshot,
              'Previous layout restored.',
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:set_item_tags': {
            const snapshot = await store.setItemTags(payload.target, payload.tagIds, userId);
            replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
            break;
          }
          case 'ltm:toggle_item_tag': {
            const snapshot = await store.toggleItemTag(
              payload.target,
              payload.tagId,
              payload.assigned,
              userId,
            );
            replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
            break;
          }
          case 'ltm:bulk_update_tags': {
            const snapshot = await store.bulkUpdateTags(
              payload.targets,
              payload.tagIds,
              payload.action,
              userId,
            );
            replyAction(
              requestId,
              snapshot,
              `Updated ${payload.targets.length} character(s).`,
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:merge_tags': {
            const snapshot = await store.mergeTags(
              payload.sourceTagIds,
              payload.targetTagId,
              userId,
            );
            replyAction(
              requestId,
              snapshot,
              `Merged ${payload.sourceTagIds.length} tag(s).`,
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:cleanup_tags': {
            const res = await store.cleanupTags(payload.options, userId);
            const parts: string[] = [];
            if (res.removedUnused > 0) parts.push(`${res.removedUnused} unused`);
            if (res.mergedDuplicates > 0) parts.push(`${res.mergedDuplicates} duplicate(s) merged`);
            replyAction(
              requestId,
              res.snapshot,
              parts.length > 0 ? `Cleanup: ${parts.join(', ')}.` : 'Nothing to clean up.',
              userId,
              frontendSessionId,
            );
            break;
          }
          case 'ltm:update_settings': {
            const snapshot = await store.updateSettings(payload.settings, userId);
            replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
            break;
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        sendReply(
          {
            type: 'ltm:action_result',
            requestId,
            ok: false,
            message,
          },
          userId,
          frontendSessionId,
        );
      }
    }),
  );

  disposers.push(
    spindle.permissions.onChanged(() => {
      scheduleRefresh(undefined);
    }),
  );

  disposers.push(
    spindle.on('CHARACTER_EDITED', (_payload, userId) => {
      if (store.isSelfCharacterEventSuppressed(userId)) {
        return;
      }
      scheduleRefresh(userId);
    }),
  );
  disposers.push(
    spindle.on('CHARACTER_DELETED', (_payload, userId) => {
      scheduleRefresh(userId);
    }),
  );
  disposers.push(
    spindle.on('CHARACTER_DUPLICATED', (_payload, userId) => {
      scheduleRefresh(userId);
    }),
  );
  disposers.push(
    spindle.on('USER_LOGGED_OUT', (payload) => {
      if (isRecord(payload) && typeof payload.userId === 'string') {
        store.invalidateCache(payload.userId);
      } else {
        store.invalidateCache(undefined);
      }
    }),
  );

  if (spindle.commands) {
    spindle.commands.register([
      {
        id: 'open-tag-manager',
        label: 'Open Tag Manager',
        description: 'Browse, filter, and organize character tags',
        keywords: ['tags', 'filter', 'organize', 'characters'],
        scope: 'global',
      },
      {
        id: 'manage-tag-categories',
        label: 'Manage Tag Categories',
        description: 'Sort tags into ordered categories and configure group dividers',
        keywords: ['tags', 'categories', 'order', 'divider', 'sort'],
        scope: 'global',
      },
      {
        id: 'quick-tag-active-character',
        label: 'Quick-Tag Active Character',
        description: 'Add or remove tags on the active character',
        keywords: ['tag', 'quick', 'character'],
        scope: 'chat',
      },
    ]);

    disposers.push(
      spindle.commands.onInvoked(async (commandId, context, origin) => {
        const userId = origin?.userId;
        const frontendSessionId = origin?.frontendSessionId;
        if (commandId === 'open-tag-manager') {
          if (spindle.ui?.openDrawerTab) {
            await spindle.ui.openDrawerTab('tag-manager', { userId });
          } else {
            sendReply(
              { type: 'ltm:ui_command', command: 'open_manager' },
              userId,
              frontendSessionId,
            );
          }
        } else if (commandId === 'manage-tag-categories') {
          sendReply(
            { type: 'ltm:ui_command', command: 'open_category_manager' },
            userId,
            frontendSessionId,
          );
        } else if (commandId === 'quick-tag-active-character') {
          sendReply(
            {
              type: 'ltm:ui_command',
              command: 'open_quick_tag',
              characterId: context.characterId ?? null,
            },
            userId,
            frontendSessionId,
          );
        }
      }),
    );
  }

  // Signal to any connected frontend tabs that backend handlers are live
  sendReply({ type: 'ltm:backend_ready' });
  spindle.log.info('Tag Manager backend initialized.');

  return () => {
    for (const timer of refreshTimers.values()) {
      clearTimeout(timer);
    }
    refreshTimers.clear();
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors
      }
    }
    spindle.commands?.unregister();
  };
}
