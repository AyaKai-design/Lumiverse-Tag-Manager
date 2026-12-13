import type { CharacterDTO, ChatDTO, SpindleAPI } from 'lumiverse-spindle-types';
import type {
  BulkTagAction,
  ItemTargetRef,
  TagCategory,
  TagDefinition,
  TagLayoutDraft,
  TagManagerSettings,
  TagManagerSnapshot,
  TagPermissionsState,
  TaggedCharacterSummary,
  TaggedChatSummary,
} from '../shared/protocol.js';
import {
  DEFAULT_DIVIDER_SYMBOL,
  cleanTagDisplayName,
  computeCleanupReport,
  computeUsageByTagId,
  dedupeStrings,
  dedupeTagNamesCaseInsensitive,
  normalizeTagName,
  resolveTagColor,
  sanitizeDividerSymbol,
  sanitizeOptionalHexColor,
  sortCategories,
  sortTagIdsByCategory,
  sortTagNamesByCategory,
  sortTagsByCategory,
} from '../shared/tags-utils.js';

const STORE_PATH = 'tag-manager-store.json';
const PAGE_SIZE = 500;
const PAGE_CONCURRENCY = 4;
const UPDATE_CONCURRENCY = 8;
const CACHE_TTL_MS = 60_000;
const RPC_TIMEOUT_MS = 25_000;
const SELF_EVENT_TAIL_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms.`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

interface StoredTagRecord {
  id: string;
  name: string;
  color: string | null;
  categoryId: string | null;
  description: string;
  createdAt: number;
  updatedAt: number;
}

interface LayoutBackup {
  categories: TagCategory[];
  tags: StoredTagRecord[];
  chatTags: Record<string, string[]>;
  characterTags?: Record<string, string[]>;
  dividerSymbol: string;
}

interface PersistedTagStore {
  version: 2;
  revision: number;
  categories: TagCategory[];
  tags: StoredTagRecord[];
  chatTags: Record<string, string[]>;
  settings: TagManagerSettings;
  previousLayout: LayoutBackup | null;
}

const DEFAULT_SETTINGS: TagManagerSettings = {
  inheritTagsOnFork: true,
  dividerSymbol: DEFAULT_DIVIDER_SYMBOL,
};

function createEmptyStore(): PersistedTagStore {
  return {
    version: 2,
    revision: 1,
    categories: [],
    tags: [],
    chatTags: {},
    settings: { ...DEFAULT_SETTINGS },
    previousLayout: null,
  };
}

function cloneBackup(
  store: PersistedTagStore,
  characters?: readonly { id: string; tags?: readonly string[] }[],
): LayoutBackup {
  const chatTagsCopy: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(store.chatTags)) {
    chatTagsCopy[k] = [...v];
  }
  const characterTagsCopy: Record<string, string[]> | undefined = characters
    ? Object.fromEntries(characters.map((c) => [c.id, [...(c.tags ?? [])]]))
    : undefined;
  return {
    categories: store.categories.map((c) => ({ ...c })),
    tags: store.tags.map((t) => ({ ...t })),
    chatTags: chatTagsCopy,
    characterTags: characterTagsCopy,
    dividerSymbol: store.settings.dividerSymbol,
  };
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface CachedCharacter {
  id: string;
  name: string;
  tags: string[];
  avatar_url: string | null;
  updated_at: number;
}

interface CachedChat {
  id: string;
  character_id: string;
  name: string;
  updated_at: number;
}

interface UserHostCache {
  characters: CachedCharacter[];
  chats: CachedChat[];
  charsLoaded: boolean;
  chatsLoaded: boolean;
  charsFetchedAt: number;
  chatsFetchedAt: number;
}

function toCachedCharacter(c: CharacterDTO): CachedCharacter {
  const avatar =
    c.avatar_url && !c.avatar_url.startsWith('data:') ? c.avatar_url : null;
  return {
    id: c.id,
    name: c.name,
    tags: [...(c.tags ?? [])],
    avatar_url: avatar,
    updated_at: c.updated_at,
  };
}

function toCachedChat(c: ChatDTO): CachedChat {
  return {
    id: c.id,
    character_id: c.character_id,
    name: c.name,
    updated_at: c.updated_at,
  };
}

export class TagStoreService {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly hostCache = new Map<string, UserHostCache>();
  private readonly activeCharUpdates = new Map<string, number>();
  private readonly suppressCharEventsUntil = new Map<string, number>();

  constructor(private readonly spindle: SpindleAPI) {}

  isSelfCharacterEventSuppressed(userId?: string): boolean {
    const keys = userId ? [userId, '__default__'] : Array.from(new Set([
      ...this.activeCharUpdates.keys(),
      ...this.suppressCharEventsUntil.keys(),
    ]));
    const now = Date.now();
    for (const key of keys) {
      if ((this.activeCharUpdates.get(key) ?? 0) > 0) return true;
      if ((this.suppressCharEventsUntil.get(key) ?? 0) > now) return true;
    }
    return false;
  }

  private async updateCharacterTags(
    charId: string,
    tags: string[],
    userId?: string,
  ): Promise<CachedCharacter> {
    const key = userId ?? '__default__';
    this.activeCharUpdates.set(key, (this.activeCharUpdates.get(key) ?? 0) + 1);
    try {
      const updated = await withTimeout(
        this.spindle.characters.update(charId, { tags }, userId),
        RPC_TIMEOUT_MS,
        'Character tag update',
      );
      const cached = toCachedCharacter(updated);
      this.upsertCachedCharacter(cached, userId);
      return cached;
    } finally {
      const nextCount = Math.max(0, (this.activeCharUpdates.get(key) ?? 1) - 1);
      this.activeCharUpdates.set(key, nextCount);
      this.suppressCharEventsUntil.set(key, Date.now() + SELF_EVENT_TAIL_MS);
    }
  }

  invalidateCache(userId?: string, kind: 'characters' | 'chats' | 'all' = 'all'): void {
    if (userId === undefined) {
      if (kind === 'all') {
        this.hostCache.clear();
        return;
      }
      for (const entry of this.hostCache.values()) {
        if (kind === 'characters') entry.charsLoaded = false;
        if (kind === 'chats') entry.chatsLoaded = false;
      }
      return;
    }

    const entry = this.hostCache.get(userId);
    if (!entry) return;
    if (kind === 'all') {
      this.hostCache.delete(userId);
    } else if (kind === 'characters') {
      entry.charsLoaded = false;
    } else if (kind === 'chats') {
      entry.chatsLoaded = false;
    }
  }

  private getOrCreateCache(userId?: string): UserHostCache {
    const key = userId ?? '__default__';
    let entry = this.hostCache.get(key);
    if (!entry) {
      entry = {
        characters: [],
        chats: [],
        charsLoaded: false,
        chatsLoaded: false,
        charsFetchedAt: 0,
        chatsFetchedAt: 0,
      };
      this.hostCache.set(key, entry);
    }
    return entry;
  }

  private upsertCachedCharacter(updated: CachedCharacter, userId?: string): void {
    const cache = this.getOrCreateCache(userId);
    if (!cache.charsLoaded) return;
    const idx = cache.characters.findIndex((c) => c.id === updated.id);
    if (idx >= 0) {
      cache.characters[idx] = updated;
    } else {
      cache.characters.push(updated);
    }
  }

  private assertUuidCapability(): void {
    const cap = this.spindle.host?.capabilities?.['uuid-v1'] ?? 0;
    if (cap < 1 || !this.spindle.uuid || typeof this.spindle.uuid.v7 !== 'function') {
      throw new Error('Tag Manager requires host capability uuid-v1. Update Lumiverse.');
    }
  }

  private enqueue<T>(userId: string | undefined, task: () => Promise<T>): Promise<T> {
    const key = userId ?? '__default__';
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    this.queues.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }

  private normalizeStoredTag(raw: Partial<StoredTagRecord>): StoredTagRecord | null {
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
    const name = cleanTagDisplayName(raw.name);
    if (!name) return null;
    return {
      id: raw.id,
      name,
      color: sanitizeOptionalHexColor(raw.color ?? null),
      categoryId: typeof raw.categoryId === 'string' && raw.categoryId ? raw.categoryId : null,
      description: typeof raw.description === 'string' ? raw.description.trim() : '',
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    };
  }

  private normalizeStoredCategory(raw: Partial<TagCategory>, fallbackOrder: number): TagCategory | null {
    if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
    const name = cleanTagDisplayName(raw.name);
    if (!name) return null;
    return {
      id: raw.id,
      name,
      color: sanitizeOptionalHexColor(raw.color ?? null),
      order: typeof raw.order === 'number' ? raw.order : fallbackOrder,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    };
  }

  private async readStore(userId?: string): Promise<PersistedTagStore> {
    const fallback = createEmptyStore();
    const raw = this.spindle.userStorage
      ? await this.spindle.userStorage.getJson<Partial<PersistedTagStore>>(STORE_PATH, {
          fallback,
          userId,
        })
      : await this.spindle.storage.getJson<Partial<PersistedTagStore>>(STORE_PATH, {
          fallback,
        });

    const categories: TagCategory[] = Array.isArray(raw?.categories)
      ? raw.categories
          .map((c, idx) => this.normalizeStoredCategory(c, idx))
          .filter((c): c is TagCategory => c !== null)
      : [];

    const validCatIds = new Set(categories.map((c) => c.id));
    const tags: StoredTagRecord[] = Array.isArray(raw?.tags)
      ? raw.tags
          .map((t) => this.normalizeStoredTag(t))
          .filter((t): t is StoredTagRecord => t !== null)
          .map((t) => ({
            ...t,
            categoryId: t.categoryId && validCatIds.has(t.categoryId) ? t.categoryId : null,
          }))
      : [];

    const chatTags: Record<string, string[]> = {};
    if (raw?.chatTags && typeof raw.chatTags === 'object') {
      for (const [chatId, ids] of Object.entries(raw.chatTags)) {
        if (Array.isArray(ids)) {
          chatTags[chatId] = dedupeStrings(ids.filter((id): id is string => typeof id === 'string'));
        }
      }
    }

    let previousLayout: LayoutBackup | null = null;
    if (raw?.previousLayout && typeof raw.previousLayout === 'object') {
      const prevCats = Array.isArray(raw.previousLayout.categories)
        ? raw.previousLayout.categories
            .map((c, idx) => this.normalizeStoredCategory(c, idx))
            .filter((c): c is TagCategory => c !== null)
        : [];
      const prevTags = Array.isArray(raw.previousLayout.tags)
        ? raw.previousLayout.tags
            .map((t) => this.normalizeStoredTag(t))
            .filter((t): t is StoredTagRecord => t !== null)
        : [];
      const prevChatTags: Record<string, string[]> = {};
      if (raw.previousLayout.chatTags && typeof raw.previousLayout.chatTags === 'object') {
        for (const [chatId, ids] of Object.entries(raw.previousLayout.chatTags)) {
          if (Array.isArray(ids)) {
            prevChatTags[chatId] = dedupeStrings(
              ids.filter((id): id is string => typeof id === 'string'),
            );
          }
        }
      }
      const prevCharTags: Record<string, string[]> | undefined =
        raw.previousLayout.characterTags && typeof raw.previousLayout.characterTags === 'object'
          ? Object.fromEntries(
              Object.entries(raw.previousLayout.characterTags)
                .filter(([, ids]) => Array.isArray(ids))
                .map(([charId, ids]) => [
                  charId,
                  ids.filter((name): name is string => typeof name === 'string'),
                ]),
            )
          : undefined;
      previousLayout = {
        categories: prevCats,
        tags: prevTags,
        chatTags: prevChatTags,
        characterTags: prevCharTags,
        dividerSymbol: sanitizeDividerSymbol(raw.previousLayout.dividerSymbol),
      };
    }

    return {
      version: 2,
      revision: typeof raw?.revision === 'number' && raw.revision >= 1 ? raw.revision : 1,
      categories: sortCategories(categories),
      tags,
      chatTags,
      settings: {
        inheritTagsOnFork:
          typeof raw?.settings?.inheritTagsOnFork === 'boolean'
            ? raw.settings.inheritTagsOnFork
            : DEFAULT_SETTINGS.inheritTagsOnFork,
        dividerSymbol: sanitizeDividerSymbol(raw?.settings?.dividerSymbol),
      },
      previousLayout,
    };
  }

  private async writeStore(store: PersistedTagStore, userId?: string): Promise<void> {
    store.revision += 1;
    if (this.spindle.userStorage) {
      await this.spindle.userStorage.setJson(STORE_PATH, store, { indent: 2, userId });
    } else {
      await this.spindle.storage.setJson(STORE_PATH, store, { indent: 2 });
    }
  }

  private getPermissionsState(): TagPermissionsState {
    return {
      characters: this.spindle.permissions.has('characters'),
      chats: this.spindle.permissions.has('chats'),
    };
  }

  private async fetchAllPaginated<TRaw, TCached>(
    fetchPage: (offset: number) => Promise<{ data: TRaw[]; total: number }>,
    mapRow: (row: TRaw) => TCached,
    label: string,
  ): Promise<TCached[]> {
    const firstPage = await withTimeout(fetchPage(0), RPC_TIMEOUT_MS, label);
    const out: TCached[] = firstPage.data.map(mapRow);
    const step = firstPage.data.length;
    if (step === 0 || out.length >= firstPage.total) {
      return out;
    }

    const offsets: number[] = [];
    for (let offset = step; offset < firstPage.total; offset += step) {
      offsets.push(offset);
    }

    for (let start = 0; start < offsets.length; start += PAGE_CONCURRENCY) {
      const batch = offsets.slice(start, start + PAGE_CONCURRENCY);
      const pages = await Promise.all(
        batch.map((offset) => withTimeout(fetchPage(offset), RPC_TIMEOUT_MS, label)),
      );
      for (const page of pages) {
        for (const row of page.data) {
          out.push(mapRow(row));
        }
      }
    }

    return out;
  }

  private async listAllCharacters(userId?: string, forceRefresh = false): Promise<CachedCharacter[]> {
    if (!this.spindle.permissions.has('characters')) {
      const cache = this.getOrCreateCache(userId);
      cache.characters = [];
      cache.charsLoaded = false;
      return [];
    }

    const cache = this.getOrCreateCache(userId);
    const isFresh = cache.charsLoaded && Date.now() - cache.charsFetchedAt < CACHE_TTL_MS;
    if (!forceRefresh && isFresh) {
      return cache.characters;
    }

    const results = await this.fetchAllPaginated(
      (offset) => this.spindle.characters.list({ limit: PAGE_SIZE, offset, userId }),
      toCachedCharacter,
      'List characters',
    );

    cache.characters = results;
    cache.charsLoaded = true;
    cache.charsFetchedAt = Date.now();
    return results;
  }

  private async listAllChats(userId?: string, forceRefresh = false): Promise<CachedChat[]> {
    if (!this.spindle.permissions.has('chats')) {
      const cache = this.getOrCreateCache(userId);
      cache.chats = [];
      cache.chatsLoaded = false;
      return [];
    }

    const cache = this.getOrCreateCache(userId);
    const isFresh = cache.chatsLoaded && Date.now() - cache.chatsFetchedAt < CACHE_TTL_MS;
    if (!forceRefresh && isFresh) {
      return cache.chats;
    }

    const results = await this.fetchAllPaginated(
      (offset) => this.spindle.chats.list({ limit: PAGE_SIZE, offset, userId }),
      toCachedChat,
      'List chats',
    );

    cache.chats = results;
    cache.chatsLoaded = true;
    cache.chatsFetchedAt = Date.now();
    return results;
  }

  private resolveDefinitions(store: PersistedTagStore): {
    sortedCategories: TagCategory[];
    sortedTags: TagDefinition[];
    tagsById: Map<string, TagDefinition>;
    tagByNorm: Map<string, TagDefinition>;
  } {
    const sortedCategories = sortCategories(store.categories);
    const categoriesById = new Map(sortedCategories.map((c) => [c.id, c]));

    const resolved: TagDefinition[] = store.tags.map((t) => ({
      ...t,
      effectiveColor: resolveTagColor(t, categoriesById),
    }));

    const sortedTags = sortTagsByCategory(resolved, sortedCategories);
    const tagsById = new Map<string, TagDefinition>();
    const tagByNorm = new Map<string, TagDefinition>();
    for (const tag of sortedTags) {
      tagsById.set(tag.id, tag);
      const norm = normalizeTagName(tag.name);
      if (!tagByNorm.has(norm)) {
        tagByNorm.set(norm, tag);
      }
    }

    return { sortedCategories, sortedTags, tagsById, tagByNorm };
  }

  private async syncNativeCharacterTags(
    store: PersistedTagStore,
    characters: readonly CachedCharacter[],
  ): Promise<boolean> {
    const byNorm = new Map<string, StoredTagRecord>();
    for (const tag of store.tags) {
      const norm = normalizeTagName(tag.name);
      if (!byNorm.has(norm)) {
        byNorm.set(norm, tag);
      }
    }

    let mutated = false;
    const now = Date.now();

    for (const char of characters) {
      for (const rawName of char.tags ?? []) {
        const display = cleanTagDisplayName(rawName);
        if (!display) continue;
        const norm = normalizeTagName(display);
        if (!byNorm.has(norm)) {
          this.assertUuidCapability();
          const id = await this.spindle.uuid.v7();
          const newTag: StoredTagRecord = {
            id,
            name: display,
            color: null,
            categoryId: null,
            description: '',
            createdAt: now,
            updatedAt: now,
          };
          store.tags.push(newTag);
          byNorm.set(norm, newTag);
          mutated = true;
        }
      }
    }

    return mutated;
  }

  private async syncAllCharactersTagOrder(
    store: PersistedTagStore,
    characters: readonly CachedCharacter[],
    userId?: string,
    renameMap?: ReadonlyMap<string, string>,
    removedNormNames?: ReadonlySet<string>,
  ): Promise<CachedCharacter[]> {
    if (!this.spindle.permissions.has('characters')) {
      return [...characters];
    }

    const { sortedCategories, tagByNorm } = this.resolveDefinitions(store);
    const updatedChars: CachedCharacter[] = [...characters];
    const pendingUpdates: Array<{ index: number; charId: string; sortedNames: string[] }> = [];

    for (let i = 0; i < characters.length; i += 1) {
      const char = characters[i]!;
      const rawTags = char.tags ?? [];
      const transformed: string[] = [];

      for (const raw of rawTags) {
        const norm = normalizeTagName(raw);
        if (removedNormNames?.has(norm)) continue;
        const renamed = renameMap?.get(norm);
        const nameToUse = renamed ?? cleanTagDisplayName(raw);
        if (nameToUse) {
          transformed.push(nameToUse);
        }
      }

      const sortedNames = sortTagNamesByCategory(transformed, tagByNorm, sortedCategories);
      if (!arraysEqual(rawTags, sortedNames)) {
        pendingUpdates.push({ index: i, charId: char.id, sortedNames });
      }
    }

    for (let start = 0; start < pendingUpdates.length; start += UPDATE_CONCURRENCY) {
      const chunk = pendingUpdates.slice(start, start + UPDATE_CONCURRENCY);
      await Promise.all(
        chunk.map(async (item) => {
          updatedChars[item.index] = await this.updateCharacterTags(
            item.charId,
            item.sortedNames,
            userId,
          );
        }),
      );
    }

    return updatedChars;
  }

  private buildSnapshot(
    store: PersistedTagStore,
    rawCharacters: readonly CachedCharacter[],
    rawChats: readonly CachedChat[],
    permissions: TagPermissionsState,
  ): TagManagerSnapshot {
    const { sortedCategories, sortedTags, tagsById, tagByNorm } =
      this.resolveDefinitions(store);

    const charNameById = new Map<string, string>();
    const characters: TaggedCharacterSummary[] = rawCharacters.map((c) => {
      charNameById.set(c.id, c.name);
      const sortedNames = sortTagNamesByCategory(
        c.tags ?? [],
        tagByNorm,
        sortedCategories,
      );
      const tagIds: string[] = [];
      for (const name of sortedNames) {
        const match = tagByNorm.get(normalizeTagName(name));
        if (match) {
          tagIds.push(match.id);
        }
      }
      return {
        id: c.id,
        name: c.name,
        avatarUrl: c.avatar_url ?? null,
        tags: sortedNames,
        tagIds: dedupeStrings(tagIds),
        updatedAt: c.updated_at,
      };
    });

    const liveChatIds = new Set<string>();
    const chats: TaggedChatSummary[] = rawChats.map((chat) => {
      liveChatIds.add(chat.id);
      const rawIds = store.chatTags[chat.id] ?? [];
      const sortedIds = sortTagIdsByCategory(rawIds, tagsById, sortedCategories);
      return {
        id: chat.id,
        characterId: chat.character_id,
        characterName: charNameById.get(chat.character_id) ?? '',
        name: chat.name,
        tagIds: sortedIds,
        updatedAt: chat.updated_at,
      };
    });

    const usageByTagId = computeUsageByTagId(sortedTags, characters, chats);
    const cleanupReport = computeCleanupReport(
      sortedTags,
      usageByTagId,
      Object.keys(store.chatTags),
      liveChatIds,
      permissions.chats,
    );

    return {
      revision: store.revision,
      categories: sortedCategories,
      tags: sortedTags,
      characters,
      chats,
      usageByTagId,
      cleanupReport,
      settings: { ...store.settings },
      hasPreviousLayout: store.previousLayout !== null,
      permissions,
    };
  }

  private async loadContextAndBuildSnapshot(
    store: PersistedTagStore,
    userId?: string,
    forceRefresh = false,
  ): Promise<TagManagerSnapshot> {
    const permissions = this.getPermissionsState();
    const [rawCharacters, rawChats] = await Promise.all([
      this.listAllCharacters(userId, forceRefresh),
      this.listAllChats(userId, forceRefresh).catch((err) => {
        this.spindle.log.warn(
          `Tag Manager chat list fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return this.getOrCreateCache(userId).chats;
      }),
    ]);

    const discovered = await this.syncNativeCharacterTags(store, rawCharacters);
    if (discovered) {
      await this.writeStore(store, userId);
    }

    return this.buildSnapshot(store, rawCharacters, rawChats, permissions);
  }

  getSnapshot(
    userId?: string,
    options?: { forceRefresh?: boolean },
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      return this.loadContextAndBuildSnapshot(store, userId, Boolean(options?.forceRefresh));
    });
  }

  createTag(
    input: {
      name: string;
      color?: string | null;
      categoryId?: string | null;
      description?: string;
    },
    userId?: string,
  ): Promise<{ tag: TagDefinition; created: boolean; snapshot: TagManagerSnapshot }> {
    return this.enqueue(userId, async () => {
      const display = cleanTagDisplayName(input.name);
      if (!display) {
        throw new Error('Tag name cannot be empty.');
      }
      const norm = normalizeTagName(display);
      const store = await this.readStore(userId);
      const existing = store.tags.find((t) => normalizeTagName(t.name) === norm);
      if (existing) {
        const snapshot = await this.loadContextAndBuildSnapshot(store, userId);
        const resolved = snapshot.tags.find((t) => t.id === existing.id)!;
        return { tag: resolved, created: false, snapshot };
      }

      this.assertUuidCapability();
      const now = Date.now();
      const validCategoryId =
        input.categoryId && store.categories.some((c) => c.id === input.categoryId)
          ? input.categoryId
          : null;
      const newRecord: StoredTagRecord = {
        id: await this.spindle.uuid.v7(),
        name: display,
        color: sanitizeOptionalHexColor(input.color),
        categoryId: validCategoryId,
        description: (input.description ?? '').trim(),
        createdAt: now,
        updatedAt: now,
      };
      store.tags.push(newRecord);
      await this.writeStore(store, userId);
      const snapshot = await this.loadContextAndBuildSnapshot(store, userId);
      const resolved = snapshot.tags.find((t) => t.id === newRecord.id)!;
      return { tag: resolved, created: true, snapshot };
    });
  }

  updateTag(
    tagId: string,
    patch: {
      name?: string;
      color?: string | null;
      categoryId?: string | null;
      description?: string;
    },
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const target = store.tags.find((t) => t.id === tagId);
      if (!target) {
        throw new Error('Tag not found.');
      }

      const oldName = target.name;
      let renamed = false;
      let categoryChanged = false;

      if (typeof patch.name === 'string') {
        const display = cleanTagDisplayName(patch.name);
        if (!display) {
          throw new Error('Tag name cannot be empty.');
        }
        const norm = normalizeTagName(display);
        const conflict = store.tags.find(
          (t) => t.id !== tagId && normalizeTagName(t.name) === norm,
        );
        if (conflict) {
          throw new Error(`A tag named "${conflict.name}" already exists. Use Merge instead.`);
        }
        if (display !== oldName) {
          target.name = display;
          renamed = true;
        }
      }

      if (patch.color !== undefined) {
        target.color = sanitizeOptionalHexColor(patch.color);
      }

      if (patch.categoryId !== undefined) {
        const nextCatId =
          patch.categoryId && store.categories.some((c) => c.id === patch.categoryId)
            ? patch.categoryId
            : null;
        if (nextCatId !== target.categoryId) {
          target.categoryId = nextCatId;
          categoryChanged = true;
        }
      }

      if (typeof patch.description === 'string') {
        target.description = patch.description.trim();
      }

      target.updatedAt = Date.now();

      if ((renamed || categoryChanged) && this.spindle.permissions.has('characters')) {
        const characters = await this.listAllCharacters(userId);
        const renameMap = renamed
          ? new Map([[normalizeTagName(oldName), target.name]])
          : undefined;
        await this.syncAllCharactersTagOrder(store, characters, userId, renameMap);
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  deleteTag(tagId: string, userId?: string): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const idx = store.tags.findIndex((t) => t.id === tagId);
      if (idx === -1) {
        throw new Error('Tag not found.');
      }
      const [removed] = store.tags.splice(idx, 1);
      if (!removed) {
        throw new Error('Tag not found.');
      }

      for (const [chatId, ids] of Object.entries(store.chatTags)) {
        const filtered = ids.filter((id) => id !== tagId);
        if (filtered.length === 0) {
          delete store.chatTags[chatId];
        } else {
          store.chatTags[chatId] = filtered;
        }
      }

      if (this.spindle.permissions.has('characters')) {
        const removedNorm = normalizeTagName(removed.name);
        const anotherWithSameName = store.tags.some(
          (t) => normalizeTagName(t.name) === removedNorm,
        );
        if (!anotherWithSameName) {
          const characters = await this.listAllCharacters(userId);
          await this.syncAllCharactersTagOrder(
            store,
            characters,
            userId,
            undefined,
            new Set([removedNorm]),
          );
        }
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  deleteAllTags(userId?: string): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const characters = await this.listAllCharacters(userId);
      store.previousLayout = cloneBackup(store, characters);
      store.tags = [];
      store.chatTags = {};

      if (this.spindle.permissions.has('characters')) {
        const dirtyChars = characters.filter((c) => (c.tags ?? []).length > 0);
        for (let start = 0; start < dirtyChars.length; start += UPDATE_CONCURRENCY) {
          const chunk = dirtyChars.slice(start, start + UPDATE_CONCURRENCY);
          await Promise.all(
            chunk.map((char) => this.updateCharacterTags(char.id, [], userId)),
          );
        }
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  applyLayout(layout: TagLayoutDraft, userId?: string): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const characters = await this.listAllCharacters(userId);
      const previousTagsById = new Map(store.tags.map((t) => [t.id, t]));
      store.previousLayout = cloneBackup(store, characters);

      this.assertUuidCapability();
      const now = Date.now();

      // 1. Rebuild categories with stable IDs and unique names
      const nextCategories: TagCategory[] = [];
      const seenCatNames = new Set<string>();
      const draftCatIdToRealId = new Map<string, string>();
      const existingCatsById = new Map(store.categories.map((c) => [c.id, c]));

      const orderedDraftCats = [...layout.categories].sort((a, b) => a.order - b.order);
      for (let i = 0; i < orderedDraftCats.length; i += 1) {
        const draftCat = orderedDraftCats[i]!;
        const cleanName = cleanTagDisplayName(draftCat.name);
        if (!cleanName) continue;
        const norm = normalizeTagName(cleanName);
        if (seenCatNames.has(norm)) {
          throw new Error(`Duplicate category name "${cleanName}".`);
        }
        seenCatNames.add(norm);

        const existingCat = existingCatsById.get(draftCat.id);
        const realId = existingCat ? existingCat.id : await this.spindle.uuid.v7();
        draftCatIdToRealId.set(draftCat.id, realId);

        nextCategories.push({
          id: realId,
          name: cleanName,
          color: sanitizeOptionalHexColor(draftCat.color),
          order: nextCategories.length,
          createdAt: existingCat?.createdAt ?? now,
          updatedAt: now,
        });
      }

      // 2. Rebuild tags, tracking renames and deletions
      const nextTags: StoredTagRecord[] = [];
      const seenTagNames = new Set<string>();
      const renameMap = new Map<string, string>();
      const keptPreviousIds = new Set<string>();

      for (const draftTag of layout.tags) {
        const cleanName = cleanTagDisplayName(draftTag.name);
        if (!cleanName) continue;
        const norm = normalizeTagName(cleanName);
        if (seenTagNames.has(norm)) {
          throw new Error(`Duplicate tag name "${cleanName}".`);
        }
        seenTagNames.add(norm);

        const existingTag = previousTagsById.get(draftTag.id);
        const realId = existingTag ? existingTag.id : await this.spindle.uuid.v7();
        if (existingTag) {
          keptPreviousIds.add(existingTag.id);
          const oldNorm = normalizeTagName(existingTag.name);
          if (oldNorm !== norm || existingTag.name !== cleanName) {
            renameMap.set(oldNorm, cleanName);
          }
        }

        const mappedCatId = draftTag.categoryId
          ? draftCatIdToRealId.get(draftTag.categoryId) ?? null
          : null;

        nextTags.push({
          id: realId,
          name: cleanName,
          color: sanitizeOptionalHexColor(draftTag.color),
          categoryId: mappedCatId,
          description:
            typeof draftTag.description === 'string'
              ? draftTag.description.trim()
              : existingTag?.description ?? '',
          createdAt: existingTag?.createdAt ?? now,
          updatedAt: now,
        });
      }

      const removedNormNames = new Set<string>();
      const removedIds = new Set<string>();
      for (const prevTag of store.tags) {
        if (!keptPreviousIds.has(prevTag.id)) {
          removedIds.add(prevTag.id);
          const norm = normalizeTagName(prevTag.name);
          if (!seenTagNames.has(norm)) {
            removedNormNames.add(norm);
          }
        }
      }

      store.categories = nextCategories;
      store.tags = nextTags;
      store.settings.dividerSymbol = sanitizeDividerSymbol(layout.dividerSymbol);

      // Clean deleted tag IDs from chatTags
      for (const [chatId, ids] of Object.entries(store.chatTags)) {
        const filtered = ids.filter((id) => !removedIds.has(id));
        if (filtered.length === 0) {
          delete store.chatTags[chatId];
        } else {
          store.chatTags[chatId] = filtered;
        }
      }

      // Sync renames, removals, and category sort order to all Lumiverse character cards
      if (this.spindle.permissions.has('characters')) {
        await this.syncAllCharactersTagOrder(
          store,
          characters,
          userId,
          renameMap,
          removedNormNames,
        );
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  restorePreviousLayout(userId?: string): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      if (!store.previousLayout) {
        throw new Error('No previous layout is available to restore.');
      }

      const characters = await this.listAllCharacters(userId);
      const currentBackup = cloneBackup(store, characters);
      const prev = store.previousLayout;

      const currentTagsById = new Map(store.tags.map((t) => [t.id, t]));
      const prevTagsById = new Map(prev.tags.map((t) => [t.id, t]));
      const renameMap = new Map<string, string>();
      const removedNormNames = new Set<string>();
      const prevNormSet = new Set(prev.tags.map((t) => normalizeTagName(t.name)));

      for (const prevTag of prev.tags) {
        const cur = currentTagsById.get(prevTag.id);
        if (cur && cur.name !== prevTag.name) {
          renameMap.set(normalizeTagName(cur.name), prevTag.name);
        }
      }
      for (const curTag of store.tags) {
        if (!prevTagsById.has(curTag.id)) {
          const norm = normalizeTagName(curTag.name);
          if (!prevNormSet.has(norm)) {
            removedNormNames.add(norm);
          }
        }
      }

      store.categories = sortCategories(prev.categories.map((c) => ({ ...c })));
      store.tags = prev.tags.map((t) => ({ ...t }));
      store.chatTags = {};
      for (const [k, v] of Object.entries(prev.chatTags)) {
        store.chatTags[k] = [...v];
      }
      store.settings.dividerSymbol = sanitizeDividerSymbol(prev.dividerSymbol);
      store.previousLayout = currentBackup;

      if (this.spindle.permissions.has('characters')) {
        const { sortedCategories, tagByNorm } = this.resolveDefinitions(store);
        const updates: Array<{ charId: string; sortedNames: string[] }> = [];
        for (const char of characters) {
          const backedUpTags = prev.characterTags?.[char.id];
          if (backedUpTags) {
            const sortedNames = sortTagNamesByCategory(backedUpTags, tagByNorm, sortedCategories);
            if (!arraysEqual(char.tags ?? [], sortedNames)) {
              updates.push({ charId: char.id, sortedNames });
            }
          } else {
            await this.syncAllCharactersTagOrder(
              store,
              [char],
              userId,
              renameMap,
              removedNormNames,
            );
          }
        }
        for (let start = 0; start < updates.length; start += UPDATE_CONCURRENCY) {
          const chunk = updates.slice(start, start + UPDATE_CONCURRENCY);
          await Promise.all(
            chunk.map((item) => this.updateCharacterTags(item.charId, item.sortedNames, userId)),
          );
        }
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  setItemTags(
    target: ItemTargetRef,
    tagIds: readonly string[],
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const validIds = sortTagIdsByCategory(
        tagIds.filter((id) => tagsById.has(id)),
        tagsById,
        sortedCategories,
      );

      if (target.kind === 'chat') {
        if (!this.spindle.permissions.has('chats')) {
          throw new Error('Missing "chats" permission to tag chats.');
        }
        if (validIds.length === 0) {
          delete store.chatTags[target.id];
        } else {
          store.chatTags[target.id] = validIds;
        }
        await this.writeStore(store, userId);
      } else {
        if (!this.spindle.permissions.has('characters')) {
          throw new Error('Missing "characters" permission to tag characters.');
        }
        const char = await this.spindle.characters.get(target.id, userId);
        if (!char) {
          throw new Error('Character not found.');
        }
        const rawNames = validIds
          .map((id) => tagsById.get(id)?.name)
          .filter((name): name is string => Boolean(name));
        const tagNames = sortTagNamesByCategory(rawNames, tagByNorm, sortedCategories);
        await this.updateCharacterTags(char.id, tagNames, userId);
      }

      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  toggleItemTag(
    target: ItemTargetRef,
    tagId: string,
    assigned: boolean,
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const tag = tagsById.get(tagId);
      if (!tag) {
        throw new Error('Tag not found.');
      }

      if (target.kind === 'chat') {
        if (!this.spindle.permissions.has('chats')) {
          throw new Error('Missing "chats" permission to tag chats.');
        }
        const existing = store.chatTags[target.id] ?? [];
        const next = assigned
          ? dedupeStrings([...existing, tagId])
          : existing.filter((id) => id !== tagId);
        const sortedNext = sortTagIdsByCategory(next, tagsById, sortedCategories);
        if (sortedNext.length === 0) {
          delete store.chatTags[target.id];
        } else {
          store.chatTags[target.id] = sortedNext;
        }
        await this.writeStore(store, userId);
      } else {
        if (!this.spindle.permissions.has('characters')) {
          throw new Error('Missing "characters" permission to tag characters.');
        }
        const char = await this.spindle.characters.get(target.id, userId);
        if (!char) {
          throw new Error('Character not found.');
        }
        const targetNorm = normalizeTagName(tag.name);
        const current = char.tags ?? [];
        const rawNext = assigned
          ? [...current, tag.name]
          : current.filter((t) => normalizeTagName(t) !== targetNorm);
        const sortedNext = sortTagNamesByCategory(rawNext, tagByNorm, sortedCategories);
        await this.updateCharacterTags(char.id, sortedNext, userId);
      }

      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  bulkUpdateTags(
    targets: readonly ItemTargetRef[],
    tagIds: readonly string[],
    action: BulkTagAction,
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      if (targets.length === 0) {
        const store = await this.readStore(userId);
        return this.loadContextAndBuildSnapshot(store, userId);
      }

      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const validIds = dedupeStrings(tagIds.filter((id) => tagsById.has(id)));
      const actionTagSet = new Set(validIds);
      const actionTagNames = dedupeTagNamesCaseInsensitive(
        validIds
          .map((id) => tagsById.get(id)?.name)
          .filter((name): name is string => Boolean(name)),
      );
      const actionNormSet = new Set(actionTagNames.map((n) => normalizeTagName(n)));

      let chatMutated = false;
      const charTargets: string[] = [];

      for (const target of targets) {
        if (target.kind === 'chat') {
          if (!this.spindle.permissions.has('chats')) {
            throw new Error('Missing "chats" permission to bulk-tag chats.');
          }
          const existing = store.chatTags[target.id] ?? [];
          let next: string[];
          if (action === 'add') {
            next = dedupeStrings([...existing, ...validIds]);
          } else if (action === 'remove') {
            next = existing.filter((id) => !actionTagSet.has(id));
          } else {
            next = [...validIds];
          }
          const sortedNext = sortTagIdsByCategory(next, tagsById, sortedCategories);

          if (sortedNext.length === 0) {
            if (target.id in store.chatTags) {
              delete store.chatTags[target.id];
              chatMutated = true;
            }
          } else {
            store.chatTags[target.id] = sortedNext;
            chatMutated = true;
          }
        } else {
          charTargets.push(target.id);
        }
      }

      if (charTargets.length > 0) {
        if (!this.spindle.permissions.has('characters')) {
          throw new Error('Missing "characters" permission to bulk-tag characters.');
        }
        const allChars = await this.listAllCharacters(userId);
        const charById = new Map(allChars.map((c) => [c.id, c]));

        const uniqueCharIds = dedupeStrings(charTargets);
        for (let start = 0; start < uniqueCharIds.length; start += UPDATE_CONCURRENCY) {
          const chunk = uniqueCharIds.slice(start, start + UPDATE_CONCURRENCY);
          await Promise.all(
            chunk.map(async (charId) => {
              const char = charById.get(charId);
              if (!char) return;
              const existing = char.tags ?? [];
              let rawNext: string[];
              if (action === 'add') {
                rawNext = [...existing, ...actionTagNames];
              } else if (action === 'remove') {
                rawNext = existing.filter((n) => !actionNormSet.has(normalizeTagName(n)));
              } else {
                rawNext = [...actionTagNames];
              }
              const sortedNext = sortTagNamesByCategory(rawNext, tagByNorm, sortedCategories);
              await this.updateCharacterTags(char.id, sortedNext, userId);
            }),
          );
        }
      }

      if (chatMutated) {
        await this.writeStore(store, userId);
      }

      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  mergeTags(
    sourceTagIds: readonly string[],
    targetTagId: string,
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const targetTag = store.tags.find((t) => t.id === targetTagId);
      if (!targetTag) {
        throw new Error('Target tag not found.');
      }

      const sourceSet = new Set(sourceTagIds.filter((id) => id !== targetTagId));
      const sources = store.tags.filter((t) => sourceSet.has(t.id));
      if (sources.length === 0) {
        return this.loadContextAndBuildSnapshot(store, userId);
      }

      for (const [chatId, ids] of Object.entries(store.chatTags)) {
        let hadSource = false;
        const next: string[] = [];
        for (const id of ids) {
          if (sourceSet.has(id)) {
            hadSource = true;
          } else {
            next.push(id);
          }
        }
        if (hadSource) {
          next.push(targetTagId);
        }
        const deduped = dedupeStrings(next);
        if (deduped.length === 0) {
          delete store.chatTags[chatId];
        } else {
          store.chatTags[chatId] = deduped;
        }
      }

      const renameMap = new Map<string, string>();
      for (const s of sources) {
        renameMap.set(normalizeTagName(s.name), targetTag.name);
      }

      store.tags = store.tags.filter((t) => !sourceSet.has(t.id));
      targetTag.updatedAt = Date.now();

      if (this.spindle.permissions.has('characters')) {
        const characters = await this.listAllCharacters(userId);
        await this.syncAllCharactersTagOrder(store, characters, userId, renameMap);
      }

      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  cleanupTags(
    options: {
      deleteUnused?: boolean;
      mergeCaseDuplicates?: boolean;
      pruneOrphanedChats?: boolean;
    },
    userId?: string,
  ): Promise<{
    removedUnused: number;
    mergedDuplicates: number;
    prunedChats: number;
    snapshot: TagManagerSnapshot;
  }> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const permissions = this.getPermissionsState();
      const [rawCharacters, rawChats] = await Promise.all([
        this.listAllCharacters(userId, true),
        this.listAllChats(userId, true),
      ]);
      await this.syncNativeCharacterTags(store, rawCharacters);

      let removedUnused = 0;
      let mergedDuplicates = 0;
      let prunedChats = 0;
      let dirty = false;

      if (options.pruneOrphanedChats && permissions.chats) {
        const liveChatIds = new Set(rawChats.map((c) => c.id));
        for (const chatId of Object.keys(store.chatTags)) {
          if (!liveChatIds.has(chatId)) {
            delete store.chatTags[chatId];
            prunedChats += 1;
            dirty = true;
          }
        }
      }

      if (options.mergeCaseDuplicates) {
        const groups = new Map<string, StoredTagRecord[]>();
        for (const tag of store.tags) {
          const norm = normalizeTagName(tag.name);
          const list = groups.get(norm) ?? [];
          list.push(tag);
          groups.set(norm, list);
        }

        const removeIds = new Set<string>();
        const remap = new Map<string, string>();
        for (const group of groups.values()) {
          if (group.length <= 1) continue;
          group.sort((a, b) => a.createdAt - b.createdAt);
          const canonical = group[0];
          if (!canonical) continue;
          for (let i = 1; i < group.length; i += 1) {
            const dup = group[i];
            if (!dup) continue;
            removeIds.add(dup.id);
            remap.set(dup.id, canonical.id);
            mergedDuplicates += 1;
          }
        }

        if (removeIds.size > 0) {
          for (const [chatId, ids] of Object.entries(store.chatTags)) {
            store.chatTags[chatId] = dedupeStrings(ids.map((id) => remap.get(id) ?? id));
          }
          store.tags = store.tags.filter((t) => !removeIds.has(t.id));
          dirty = true;
        }
      }

      if (options.deleteUnused) {
        const interim = this.buildSnapshot(store, rawCharacters, rawChats, permissions);
        const unusedIds = new Set(interim.cleanupReport.unusedTagIds);
        if (unusedIds.size > 0) {
          store.tags = store.tags.filter((t) => !unusedIds.has(t.id));
          removedUnused = unusedIds.size;
          dirty = true;
        }
      }

      if (dirty) {
        await this.writeStore(store, userId);
      }

      const snapshot = this.buildSnapshot(store, rawCharacters, rawChats, permissions);
      return {
        removedUnused,
        mergedDuplicates,
        prunedChats,
        snapshot,
      };
    });
  }

  updateSettings(
    patch: Partial<TagManagerSettings>,
    userId?: string,
  ): Promise<TagManagerSnapshot> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      if (typeof patch.inheritTagsOnFork === 'boolean') {
        store.settings.inheritTagsOnFork = patch.inheritTagsOnFork;
      }
      if (typeof patch.dividerSymbol === 'string') {
        store.settings.dividerSymbol = sanitizeDividerSymbol(patch.dividerSymbol);
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }

  inheritChatTagsOnFork(
    sourceChatId: string,
    forkedChatId: string,
    userId?: string,
  ): Promise<TagManagerSnapshot | null> {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      if (!store.settings.inheritTagsOnFork) {
        return null;
      }
      const sourceTags = store.chatTags[sourceChatId];
      if (!sourceTags || sourceTags.length === 0) {
        return null;
      }
      store.chatTags[forkedChatId] = dedupeStrings(sourceTags);
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
}
