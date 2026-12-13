import { describe, expect, test } from 'bun:test';
import type { CharacterDTO } from 'lumiverse-spindle-types';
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

describe('TagStoreService & backend (character-only)', () => {
  test('fails clearly if uuid-v1 capability is missing', async () => {
    const host = createMockLumiverseHost({
      backendCapabilities: {},
    });
    const service = new TagStoreService(host.spindle);
    await expect(service.createTag({ name: 'Test' }, 'user-1')).rejects.toThrow(
      'requires host capability uuid-v1',
    );
  });

  test('auto-discovers native character tags, paginates >200 characters, and never queries chats', async () => {
    const manyChars = Array.from({ length: 205 }, (_, idx) =>
      makeChar(`char-${idx}`, `Char ${idx}`, idx === 0 ? ['Lore', 'Favorite'] : []),
    );
    const host = createMockLumiverseHost({
      characters: manyChars,
      permissions: ['characters'],
    });

    let chatListCalls = 0;
    host.spindle.chats.list = async () => {
      chatListCalls += 1;
      return { data: [], total: 0 };
    };

    const service = new TagStoreService(host.spindle);
    const snap = await service.getSnapshot('user-1');

    expect(chatListCalls).toBe(0);
    expect(snap.characters).toHaveLength(205);
    expect(snap.tags.map((t) => t.name).sort()).toEqual(['Favorite', 'Lore']);
    expect(snap.tags[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('creates, renames (propagating to characters), recolors, and deletes tags', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Draft'])],
      permissions: ['characters'],
    });
    const service = new TagStoreService(host.spindle);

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

  test('supports bulk add/remove/replace across characters', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Existing']), makeChar('c2', 'Kael', [])],
      permissions: ['characters'],
    });
    const service = new TagStoreService(host.spindle);
    const { tag: t1 } = await service.createTag({ name: 'Campaign' }, 'user-1');
    const { tag: t2 } = await service.createTag({ name: 'Arc 1' }, 'user-1');

    await service.bulkUpdateTags(
      [
        { kind: 'character', id: 'c1' },
        { kind: 'character', id: 'c2' },
      ],
      [t1.id, t2.id],
      'add',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1', 'Campaign', 'Existing']);
    expect(host.characters[1]?.tags).toEqual(['Arc 1', 'Campaign']);

    await service.bulkUpdateTags(
      [{ kind: 'character', id: 'c1' }],
      [t1.id],
      'remove',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1', 'Existing']);

    await service.bulkUpdateTags(
      [{ kind: 'character', id: 'c1' }],
      [t2.id],
      'replace',
      'user-1',
    );
    expect(host.characters[0]?.tags).toEqual(['Arc 1']);
  });

  test('merges multiple tags and runs cleanup (unused, case-duplicates)', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['SciFi', 'Science Fiction'])],
      permissions: ['characters'],
    });
    const service = new TagStoreService(host.spindle);
    const snap0 = await service.getSnapshot('user-1');
    const tSciFi = snap0.tags.find((t) => t.name === 'SciFi')!;
    const tFull = snap0.tags.find((t) => t.name === 'Science Fiction')!;
    const { tag: tUnused } = await service.createTag({ name: 'UnusedTag' }, 'user-1');

    const merged = await service.mergeTags([tSciFi.id], tFull.id, 'user-1');
    expect(host.characters[0]?.tags).toEqual(['Science Fiction']);
    expect(merged.tags.some((t) => t.id === tSciFi.id)).toBe(false);

    const cleaned = await service.cleanupTags(
      { deleteUnused: true, mergeCaseDuplicates: true },
      'user-1',
    );
    expect(cleaned.removedUnused).toBe(1);
    expect(cleaned.snapshot.tags.some((t) => t.id === tUnused.id)).toBe(false);
  });

  test('serializes concurrent mutations without losing character tags', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria')],
      permissions: ['characters'],
    });
    const service = new TagStoreService(host.spindle);
    const { tag: t1 } = await service.createTag({ name: 'One' }, 'user-1');
    const { tag: t2 } = await service.createTag({ name: 'Two' }, 'user-1');
    const { tag: t3 } = await service.createTag({ name: 'Three' }, 'user-1');

    await Promise.all([
      service.toggleItemTag({ kind: 'character', id: 'c1' }, t1.id, true, 'user-1'),
      service.toggleItemTag({ kind: 'character', id: 'c1' }, t2.id, true, 'user-1'),
      service.toggleItemTag({ kind: 'character', id: 'c1' }, t3.id, true, 'user-1'),
    ]);

    expect(host.characters[0]?.tags.sort()).toEqual(['One', 'Three', 'Two']);
  });

  test('applies category layout, reorders character card tags, resolves color overrides, and restores previous layout', async () => {
    const host = createMockLumiverseHost({
      characters: [
        makeChar('c1', 'Aria', ['Husband', 'OC', 'Childhood Friend', 'Fanfic']),
      ],
      permissions: ['characters'],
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

  test('deleteAllTags clears all tags from characters and stays restorable', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Fanfic', 'OC'])],
      permissions: ['characters'],
    });
    const service = new TagStoreService(host.spindle);
    await service.getSnapshot('user-1');

    const cleared = await service.deleteAllTags('user-1');
    expect(cleared.tags).toEqual([]);
    expect(host.characters[0]?.tags).toEqual([]);
    expect(cleared.hasPreviousLayout).toBe(true);

    const restored = await service.restorePreviousLayout('user-1');
    expect(restored.tags.length).toBe(2);
    expect(host.characters[0]?.tags).toEqual(['Fanfic', 'OC']);
  });

  test('caches character list across mutations and invalidates on forceRefresh', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Lore'])],
      permissions: ['characters'],
    });

    let charListCalls = 0;
    const origCharList = host.spindle.characters.list.bind(host.spindle.characters);
    host.spindle.characters.list = async (opts) => {
      charListCalls += 1;
      return origCharList(opts);
    };

    const service = new TagStoreService(host.spindle);
    await service.getSnapshot('user-1');
    expect(charListCalls).toBe(1);

    const { tag } = await service.createTag({ name: 'Cozy' }, 'user-1');
    await service.toggleItemTag({ kind: 'character', id: 'c1' }, tag.id, true, 'user-1');
    await service.getSnapshot('user-1');

    expect(charListCalls).toBe(1);

    await service.getSnapshot('user-1', { forceRefresh: true });
    expect(charListCalls).toBe(2);
  });

  test('suppresses self-triggered CHARACTER_EDITED storms and sends one reply per action', async () => {
    const chars = Array.from({ length: 12 }, (_, i) =>
      makeChar(`c-${i}`, `Char ${i}`, ['Alpha', 'Beta']),
    );
    const host = createMockLumiverseHost({
      characters: chars,
      permissions: ['characters'],
    });

    let charListCalls = 0;
    const origCharList = host.spindle.characters.list.bind(host.spindle.characters);
    host.spindle.characters.list = async (opts) => {
      charListCalls += 1;
      return origCharList(opts);
    };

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
    // initTagManagerBackend emits ltm:backend_ready once on init
    expect(frontendMessagesSent).toBe(1);

    host.ctx.sendToBackend({ type: 'ltm:get_snapshot', requestId: 'req-1' });
    await new Promise((r) => setTimeout(r, 30));
    expect(charListCalls).toBe(1);
    expect(frontendMessagesSent).toBe(2);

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

    await new Promise((r) => setTimeout(r, 20));
    expect(frontendMessagesSent).toBe(3);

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

    await new Promise((r) => setTimeout(r, 600));
    expect(charListCalls).toBe(1);
    expect(frontendMessagesSent).toBe(4);

    disposeBackend();
  });
});
