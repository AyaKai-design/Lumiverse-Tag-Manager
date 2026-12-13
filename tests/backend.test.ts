import { describe, expect, test } from 'bun:test';
import type { CharacterDTO, ChatDTO } from 'lumiverse-spindle-types';
import { initTagManagerBackend } from '../src/backend/index.js';
import { TagStoreService } from '../src/backend/tag-store.js';
import { createMockLumiverseHost } from './mock-host.js';

function makeChar(id: string, name: string, tags: string[] = []): CharacterDTO {
  return {
    id,
    name,
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags,
    alternate_greetings: [],
    creator: '',
    image_id: null,
    world_book_ids: [],
    extensions: {},
    created_at: 1000,
    updated_at: 1000,
  };
}

function makeChat(id: string, characterId: string, name: string): ChatDTO {
  return {
    id,
    character_id: characterId,
    name,
    metadata: {},
    created_at: 1000,
    updated_at: 1000,
  };
}

describe('TagStoreService & backend', () => {
  test('fails clearly if uuid-v1 capability is missing', async () => {
    const host = createMockLumiverseHost({
      backendCapabilities: {},
    });
    const service = new TagStoreService(host.spindle);
    await expect(service.createTag({ name: 'Test' }, 'user-1')).rejects.toThrow(
      'requires host capability uuid-v1',
    );
  });

  test('auto-discovers native character tags and supports paginated libraries (>200)', async () => {
    const manyChars = Array.from({ length: 205 }, (_, idx) =>
      makeChar(`char-${idx}`, `Char ${idx}`, idx === 0 ? ['Lore', 'Favorite'] : []),
    );
    const host = createMockLumiverseHost({
      characters: manyChars,
      chats: [makeChat('chat-1', 'char-0', 'First Chat')],
    });
    const service = new TagStoreService(host.spindle);
    const snap = await service.getSnapshot('user-1');

    expect(snap.characters).toHaveLength(205);
    expect(snap.tags.map((t) => t.name).sort()).toEqual(['Favorite', 'Lore']);
    expect(snap.tags[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('creates, renames (propagating to characters), recolors, and deletes tags', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Draft'])],
      chats: [makeChat('ch1', 'c1', 'Chapter 1')],
    });
    const service = new TagStoreService(host.spindle);

    const { tag } = await service.createTag({ name: 'Cozy', color: '#10b981' }, 'user-1');
    await service.toggleItemTag({ kind: 'chat', id: 'ch1' }, tag.id, true, 'user-1');

    const draftSnap = await service.getSnapshot('user-1');
    const draftTag = draftSnap.tags.find((t) => t.name === 'Draft')!;
    const renamed = await service.updateTag(
      draftTag.id,
      { name: 'Polished', color: '#6366f1', description: 'Ready to play' },
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Polished']);
    expect(renamed.tags.find((t) => t.id === draftTag.id)?.description).toBe('Ready to play');

    const afterDelete = await service.deleteTag(draftTag.id, 'user-1');
    expect(host.characters[0]?.tags).toEqual([]);
    expect(afterDelete.tags.some((t) => t.id === draftTag.id)).toBe(false);
  });

  test('supports bulk add/remove/replace across mixed characters and chats', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Existing'])],
      chats: [makeChat('ch1', 'c1', 'Chat 1')],
    });
    const service = new TagStoreService(host.spindle);
    const { tag: t1 } = await service.createTag({ name: 'Campaign' }, 'user-1');
    const { tag: t2 } = await service.createTag({ name: 'Arc 1' }, 'user-1');

    await service.bulkUpdateTags(
      [
        { kind: 'character', id: 'c1' },
        { kind: 'chat', id: 'ch1' },
      ],
      [t1.id, t2.id],
      'add',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1', 'Campaign', 'Existing']);

    const snapMid = await service.getSnapshot('user-1');
    expect(snapMid.chats[0]?.tagIds).toEqual([t2.id, t1.id]);

    await service.bulkUpdateTags(
      [{ kind: 'character', id: 'c1' }],
      [t1.id],
      'remove',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1', 'Existing']);

    await service.bulkUpdateTags(
      [
        { kind: 'character', id: 'c1' },
        { kind: 'chat', id: 'ch1' },
      ],
      [t2.id],
      'replace',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1']);
    const snapEnd = await service.getSnapshot('user-1');
    expect(snapEnd.chats[0]?.tagIds).toEqual([t2.id]);
  });

  test('merges multiple tags and runs cleanup (unused, case-duplicates, orphaned chats)', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['SciFi', 'Science Fiction'])],
      chats: [
        makeChat('ch1', 'c1', 'Active'),
        makeChat('ch-orphan', 'c1', 'Will be deleted'),
      ],
    });
    const service = new TagStoreService(host.spindle);
    const snap0 = await service.getSnapshot('user-1');
    const tSciFi = snap0.tags.find((t) => t.name === 'SciFi')!;
    const tFull = snap0.tags.find((t) => t.name === 'Science Fiction')!;
    const { tag: tUnused } = await service.createTag({ name: 'UnusedTag' }, 'user-1');
    await service.toggleItemTag({ kind: 'chat', id: 'ch-orphan' }, tSciFi.id, true, 'user-1');
    await service.toggleItemTag({ kind: 'chat', id: 'ch1' }, tSciFi.id, true, 'user-1');

    // Merge SciFi into Science Fiction
    const merged = await service.mergeTags([tSciFi.id], tFull.id, 'user-1');
    expect(host.characters[0]?.tags).toEqual(['Science Fiction']);
    expect(merged.chats.find((c) => c.id === 'ch1')?.tagIds).toEqual([tFull.id]);
    expect(merged.tags.some((t) => t.id === tSciFi.id)).toBe(false);

    // Delete orphan chat in host, then run cleanup
    await host.spindle.chats.delete('ch-orphan');
    const cleaned = await service.cleanupTags(
      { deleteUnused: true, mergeCaseDuplicates: true, pruneOrphanedChats: true },
      'user-1',
    );
    expect(cleaned.removedUnused).toBe(1);
    expect(cleaned.prunedChats).toBe(1);
    expect(cleaned.snapshot.tags.some((t) => t.id === tUnused.id)).toBe(false);
    expect(cleaned.snapshot.cleanupReport.orphanedChatIds).toEqual([]);
  });

  test('inherits chat tags on CHAT_FORKED when enabled and skips when disabled', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria')],
      chats: [makeChat('ch1', 'c1', 'Origin'), makeChat('ch2', 'c1', 'Forked')],
    });
    const dispose = initTagManagerBackend(host.spindle);

    const store = new TagStoreService(host.spindle);
    const { tag } = await store.createTag({ name: 'Branch' }, 'user-1');
    await store.toggleItemTag({ kind: 'chat', id: 'ch1' }, tag.id, true, 'user-1');

    host.emitBackendEvent(
      'CHAT_FORKED',
      {
        sourceChatId: 'ch1',
        forkedChatId: 'ch2',
        chat: { id: 'ch2' },
        branchId: 'b1',
        forkedAtMessageId: 'm1',
        forkedAtMessageIndex: 0,
      },
      'user-1',
    );
    await new Promise((r) => setTimeout(r, 20));

    const snap = await store.getSnapshot('user-1');
    expect(snap.chats.find((c) => c.id === 'ch2')?.tagIds).toEqual([tag.id]);

    // Disable inheritance and test another fork
    host.chats.push(makeChat('ch3', 'c1', 'Forked 2'));
    await store.updateSettings({ inheritTagsOnFork: false }, 'user-1');
    host.emitBackendEvent(
      'CHAT_FORKED',
      {
        sourceChatId: 'ch1',
        forkedChatId: 'ch3',
        chat: { id: 'ch3' },
        branchId: 'b2',
        forkedAtMessageId: 'm1',
        forkedAtMessageIndex: 0,
      },
      'user-1',
    );
    await new Promise((r) => setTimeout(r, 20));
    const snap2 = await store.getSnapshot('user-1', { forceRefresh: true });
    expect(snap2.chats.find((c) => c.id === 'ch3')?.tagIds).toEqual([]);

    dispose();
  });

  test('serializes concurrent mutations without losing chat tags', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria')],
      chats: [makeChat('ch1', 'c1', 'Chat 1')],
    });
    const service = new TagStoreService(host.spindle);
    const { tag: t1 } = await service.createTag({ name: 'One' }, 'user-1');
    const { tag: t2 } = await service.createTag({ name: 'Two' }, 'user-1');
    const { tag: t3 } = await service.createTag({ name: 'Three' }, 'user-1');

    await Promise.all([
      service.toggleItemTag({ kind: 'chat', id: 'ch1' }, t1.id, true, 'user-1'),
      service.toggleItemTag({ kind: 'chat', id: 'ch1' }, t2.id, true, 'user-1'),
      service.toggleItemTag({ kind: 'chat', id: 'ch1' }, t3.id, true, 'user-1'),
    ]);

    const snap = await service.getSnapshot('user-1');
    expect(snap.chats[0]?.tagIds.sort()).toEqual([t1.id, t2.id, t3.id].sort());
  });

  test('applies category layout, reorders character card tags, resolves color overrides, and restores previous layout', async () => {
    const host = createMockLumiverseHost({
      characters: [
        makeChar('c1', 'Aria', ['Husband', 'OC', 'Childhood Friend', 'Fanfic']),
      ],
      chats: [makeChat('ch1', 'c1', 'Intro')],
    });
    const service = new TagStoreService(host.spindle);
    const snap0 = await service.getSnapshot('user-1');

    const byName = new Map(snap0.tags.map((t) => [t.name, t]));
    const applied = await service.applyLayout(
      {
        dividerSymbol: 'ϑϱ',
        categories: [
          { id: 'draft-main', name: 'Main', color: '#ec4899', order: 0 },
          { id: 'draft-rel', name: 'Relation', color: '#3b82f6', order: 1 },
        ],
        tags: [
          { id: byName.get('Fanfic')!.id, name: 'Fanfic', color: null, categoryId: 'draft-main' },
          { id: byName.get('OC')!.id, name: 'OC', color: '#10b981', categoryId: 'draft-main' },
          { id: byName.get('Childhood Friend')!.id, name: 'Childhood Friend', color: null, categoryId: 'draft-rel' },
          { id: byName.get('Husband')!.id, name: 'Spouse', color: null, categoryId: 'draft-rel' },
        ],
      },
      'user-1',
    );

    expect(applied.settings.dividerSymbol).toBe('ϑϱ');
    expect(applied.hasPreviousLayout).toBe(true);
    expect(applied.categories.map((c) => c.name)).toEqual(['Main', 'Relation']);
    // Character card native tags array is reordered by category order then alphabetically, with rename applied!
    expect(host.characters[0]?.tags).toEqual([
      'Fanfic',
      'OC',
      'Childhood Friend',
      'Spouse',
    ]);

    const ocTag = applied.tags.find((t) => t.name === 'OC')!;
    const fanficTag = applied.tags.find((t) => t.name === 'Fanfic')!;
    const spouseTag = applied.tags.find((t) => t.name === 'Spouse')!;
    expect(ocTag.effectiveColor).toBe('#10b981');
    expect(fanficTag.effectiveColor).toBe('#ec4899');
    expect(spouseTag.effectiveColor).toBe('#3b82f6');

    // Restore previous layout reverts categories, rename, divider, and character card order
    const restored = await service.restorePreviousLayout('user-1');
    expect(restored.categories).toEqual([]);
    expect(restored.settings.dividerSymbol).toBe('•');
    expect(host.characters[0]?.tags).toEqual([
      'Childhood Friend',
      'Fanfic',
      'Husband',
      'OC',
    ]);
  });

  test('deleteAllTags clears all tags from characters and chats and stays restorable', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Fanfic', 'OC'])],
      chats: [makeChat('ch1', 'c1', 'Chat 1')],
    });
    const service = new TagStoreService(host.spindle);
    const snap0 = await service.getSnapshot('user-1');
    await service.toggleItemTag({ kind: 'chat', id: 'ch1' }, snap0.tags[0]!.id, true, 'user-1');

    const cleared = await service.deleteAllTags('user-1');
    expect(cleared.tags).toEqual([]);
    expect(host.characters[0]?.tags).toEqual([]);
    expect(cleared.chats[0]?.tagIds).toEqual([]);
    expect(cleared.hasPreviousLayout).toBe(true);

    const restored = await service.restorePreviousLayout('user-1');
    expect(restored.tags.length).toBe(2);
    expect(host.characters[0]?.tags).toEqual(['Fanfic', 'OC']);
  });

  test('caches character and chat lists across mutations and invalidates on forceRefresh or host events', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Lore'])],
      chats: [makeChat('ch1', 'c1', 'Chat 1')],
    });

    let charListCalls = 0;
    let chatListCalls = 0;
    const origCharList = host.spindle.characters.list.bind(host.spindle.characters);
    const origChatList = host.spindle.chats.list.bind(host.spindle.chats);
    host.spindle.characters.list = async (opts) => {
      charListCalls += 1;
      return origCharList(opts);
    };
    host.spindle.chats.list = async (opts) => {
      chatListCalls += 1;
      return origChatList(opts);
    };

    const service = new TagStoreService(host.spindle);
    await service.getSnapshot('user-1');
    expect(charListCalls).toBe(1);
    expect(chatListCalls).toBe(1);

    const { tag } = await service.createTag({ name: 'Cozy' }, 'user-1');
    await service.toggleItemTag({ kind: 'character', id: 'c1' }, tag.id, true, 'user-1');
    await service.getSnapshot('user-1');

    // Subsequent mutations and snapshot reads reuse cache instead of re-listing all items
    expect(charListCalls).toBe(1);
    expect(chatListCalls).toBe(1);

    // Explicit forceRefresh bypasses cache
    await service.getSnapshot('user-1', { forceRefresh: true });
    expect(charListCalls).toBe(2);
    expect(chatListCalls).toBe(2);
  });

  test('suppresses self-triggered CHARACTER_EDITED storms and sends one reply per action', async () => {
    const chars = Array.from({ length: 12 }, (_, i) =>
      makeChar(`c-${i}`, `Char ${i}`, ['Alpha', 'Beta']),
    );
    const host = createMockLumiverseHost({
      characters: chars,
      chats: [],
    });

    let charListCalls = 0;
    const origCharList = host.spindle.characters.list.bind(host.spindle.characters);
    host.spindle.characters.list = async (opts) => {
      charListCalls += 1;
      return origCharList(opts);
    };

    // Simulate a real Lumiverse host emitting CHARACTER_EDITED on every characters.update
    const origCharUpdate = host.spindle.characters.update.bind(host.spindle.characters);
    host.spindle.characters.update = async (id, input, userId) => {
      const updated = await origCharUpdate(id, input, userId);
      host.emitBackendEvent('CHARACTER_EDITED', { id }, userId);
      return updated;
    };

    let frontendMessagesSent = 0;
    const origSend = host.spindle.sendToFrontend.bind(host.spindle);
    host.spindle.sendToFrontend = (payload, userId, opts) => {
      frontendMessagesSent += 1;
      origSend(payload, userId, opts);
    };

    const disposeBackend = initTagManagerBackend(host.spindle);

    // Initial get_snapshot
    host.ctx.sendToBackend({ type: 'ltm:get_snapshot', requestId: 'req-1' });
    await new Promise((r) => setTimeout(r, 30));
    expect(charListCalls).toBe(1);
    expect(frontendMessagesSent).toBe(1);

    // Trigger bulk_update_tags across all 12 characters (which fires 12 CHARACTER_EDITED events)
    const createPromise = new Promise<any>((resolve) => {
      const unsub = host.ctx.onBackendMessage((msg: any) => {
        if (msg.requestId === 'req-2') {
          unsub();
          resolve(msg);
        }
      });
    });
    host.ctx.sendToBackend({
      type: 'ltm:create_tag',
      requestId: 'req-2',
      name: 'Gamma',
    });
    const createdMsg = await createPromise;
    const gammaId = createdMsg.snapshot.tags.find((t: any) => t.name === 'Gamma').id;

    // Wait a moment to confirm no duplicate snapshot was broadcast for create_tag
    await new Promise((r) => setTimeout(r, 20));
    expect(frontendMessagesSent).toBe(2);

    const bulkPromise = new Promise<any>((resolve) => {
      const unsub = host.ctx.onBackendMessage((msg: any) => {
        if (msg.requestId === 'req-3') {
          unsub();
          resolve(msg);
        }
      });
    });
    host.ctx.sendToBackend({
      type: 'ltm:bulk_update_tags',
      requestId: 'req-3',
      targets: chars.map((c) => ({ kind: 'character', id: c.id })),
      tagIds: [gammaId],
      action: 'add',
    });
    await bulkPromise;

    // Wait past the 500ms debounce window — still only 1 initial charListCalls and 1 reply!
    await new Promise((r) => setTimeout(r, 600));
    expect(charListCalls).toBe(1);
    expect(frontendMessagesSent).toBe(3);

    disposeBackend();
  });
});
