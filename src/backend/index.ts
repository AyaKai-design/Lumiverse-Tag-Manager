import type { ChatForkedPayloadDTO, SpindleAPI } from 'lumiverse-spindle-types';
import type {
  BackendToFrontendMessage,
  FrontendToBackendMessage,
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
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: result.created
                  ? `Created tag "${result.tag.name}".`
                  : `Tag "${result.tag.name}" already exists.`,
                snapshot: result.snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot: result.snapshot }, userId);
            break;
          }
          case 'ltm:update_tag': {
            const snapshot = await store.updateTag(payload.tagId, payload.patch, userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: 'Tag updated.',
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:delete_tag': {
            const snapshot = await store.deleteTag(payload.tagId, userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: 'Tag deleted.',
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:delete_all_tags': {
            const snapshot = await store.deleteAllTags(userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: 'All tags deleted.',
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:apply_layout': {
            const snapshot = await store.applyLayout(payload.layout, userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: 'Categories and tag order saved.',
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:restore_previous_layout': {
            const snapshot = await store.restorePreviousLayout(userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: 'Previous layout restored.',
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:set_item_tags': {
            const snapshot = await store.setItemTags(payload.target, payload.tagIds, userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:toggle_item_tag': {
            const snapshot = await store.toggleItemTag(
              payload.target,
              payload.tagId,
              payload.assigned,
              userId,
            );
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:bulk_update_tags': {
            const snapshot = await store.bulkUpdateTags(
              payload.targets,
              payload.tagIds,
              payload.action,
              userId,
            );
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: `Updated ${payload.targets.length} item(s).`,
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:merge_tags': {
            const snapshot = await store.mergeTags(
              payload.sourceTagIds,
              payload.targetTagId,
              userId,
            );
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: `Merged ${payload.sourceTagIds.length} tag(s).`,
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:cleanup_tags': {
            const res = await store.cleanupTags(payload.options, userId);
            const parts: string[] = [];
            if (res.removedUnused > 0) parts.push(`${res.removedUnused} unused`);
            if (res.mergedDuplicates > 0) parts.push(`${res.mergedDuplicates} duplicate(s) merged`);
            if (res.prunedChats > 0) parts.push(`${res.prunedChats} orphaned chat(s) pruned`);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                message: parts.length > 0 ? `Cleanup: ${parts.join(', ')}.` : 'Nothing to clean up.',
                snapshot: res.snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot: res.snapshot }, userId);
            break;
          }
          case 'ltm:update_settings': {
            const snapshot = await store.updateSettings(payload.settings, userId);
            sendReply(
              {
                type: 'ltm:action_result',
                requestId,
                ok: true,
                snapshot,
              },
              userId,
              frontendSessionId,
            );
            sendReply({ type: 'ltm:snapshot', snapshot }, userId);
            break;
          }
          case 'ltm:open_quick_tag': {
            sendReply(
              {
                type: 'ltm:ui_command',
                command: 'open_quick_tag',
                chatId: payload.chatId ?? null,
                characterId: payload.characterId ?? null,
              },
              userId,
              frontendSessionId,
            );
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
      store.invalidateCache(undefined, 'all');
      void pushSnapshot();
    }),
  );

  disposers.push(
    spindle.on('CHARACTER_EDITED', (_payload, userId) => {
      store.invalidateCache(userId, 'characters');
      void pushSnapshot(userId);
    }),
  );
  disposers.push(
    spindle.on('CHARACTER_DELETED', (_payload, userId) => {
      store.invalidateCache(userId, 'characters');
      void pushSnapshot(userId);
    }),
  );
  disposers.push(
    spindle.on('CHARACTER_DUPLICATED', (_payload, userId) => {
      store.invalidateCache(userId, 'characters');
      void pushSnapshot(userId);
    }),
  );
  disposers.push(
    spindle.on('CHAT_CHANGED', (payload, userId) => {
      const changed = isRecord(payload) && Array.isArray(payload.changedFields)
        ? payload.changedFields
        : null;
      if (!changed || changed.includes('name')) {
        store.invalidateCache(userId, 'chats');
        void pushSnapshot(userId);
      }
    }),
  );
  disposers.push(
    spindle.on('CHAT_FORKED', async (payload: ChatForkedPayloadDTO, userId) => {
      try {
        store.invalidateCache(userId, 'chats');
        const snapshot = await store.inheritChatTagsOnFork(
          payload.sourceChatId,
          payload.forkedChatId,
          userId,
        );
        if (snapshot) {
          sendReply({ type: 'ltm:snapshot', snapshot }, userId);
        }
      } catch (error) {
        spindle.log.warn(
          `Tag Manager fork inheritance failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
  );
  disposers.push(
    spindle.on('USER_LOGGED_OUT', (payload) => {
      if (isRecord(payload) && typeof payload.userId === 'string') {
        store.invalidateCache(payload.userId, 'all');
      } else {
        store.invalidateCache(undefined, 'all');
      }
    }),
  );

  if (spindle.commands) {
    spindle.commands.register([
      {
        id: 'open-tag-manager',
        label: 'Open Tag Manager',
        description: 'Browse, filter, and organize character and chat tags',
        keywords: ['tags', 'filter', 'organize', 'characters', 'chats'],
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
        id: 'quick-tag-active-chat',
        label: 'Quick-Tag Current Chat & Character',
        description: 'Add or remove tags on the active chat and character',
        keywords: ['tag', 'quick', 'chat', 'character'],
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
        } else if (commandId === 'quick-tag-active-chat') {
          sendReply(
            {
              type: 'ltm:ui_command',
              command: 'open_quick_tag',
              chatId: context.chatId ?? null,
              characterId: context.characterId ?? null,
            },
            userId,
            frontendSessionId,
          );
        }
      }),
    );
  }

  spindle.log.info('Tag Manager backend initialized.');

  return () => {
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
