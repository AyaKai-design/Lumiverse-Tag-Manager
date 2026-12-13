// @bun
// src/shared/tags-utils.ts
var DEFAULT_TAG_COLOR = "#6366f1";
var DEFAULT_DIVIDER_SYMBOL = "\u2022";
var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
function normalizeTagName(name) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
function cleanTagDisplayName(name) {
  return name.trim().replace(/\s+/g, " ");
}
function sanitizeOptionalHexColor(color) {
  if (!color)
    return null;
  const trimmed = color.trim();
  if (!HEX_COLOR_RE.test(trimmed))
    return null;
  return trimmed.toLowerCase();
}
function sanitizeDividerSymbol(symbol) {
  const cleaned = (symbol ?? "").trim();
  if (!cleaned)
    return DEFAULT_DIVIDER_SYMBOL;
  return cleaned.slice(0, 12);
}
function resolveTagColor(tag, categoriesById) {
  const own = sanitizeOptionalHexColor(tag.color);
  if (own)
    return own;
  if (tag.categoryId) {
    const cat = categoriesById.get(tag.categoryId);
    const catColor = sanitizeOptionalHexColor(cat?.color);
    if (catColor)
      return catColor;
  }
  return DEFAULT_TAG_COLOR;
}
function sortCategories(categories) {
  return [...categories].sort((a, b) => {
    if (a.order !== b.order)
      return a.order - b.order;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}
function sortTagsByCategory(tags, categories) {
  const orderByCategoryId = new Map;
  const sortedCats = sortCategories(categories);
  sortedCats.forEach((cat, idx) => {
    orderByCategoryId.set(cat.id, idx);
  });
  const uncategorizedRank = sortedCats.length + 1;
  return [...tags].sort((a, b) => {
    const rankA = a.categoryId && orderByCategoryId.has(a.categoryId) ? orderByCategoryId.get(a.categoryId) : uncategorizedRank;
    const rankB = b.categoryId && orderByCategoryId.has(b.categoryId) ? orderByCategoryId.get(b.categoryId) : uncategorizedRank;
    if (rankA !== rankB)
      return rankA - rankB;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}
function sortTagNamesByCategory(names, tagByNormName, categories) {
  const cleanNames = dedupeTagNamesCaseInsensitive(names);
  const orderByCategoryId = new Map;
  const sortedCats = sortCategories(categories);
  sortedCats.forEach((cat, idx) => orderByCategoryId.set(cat.id, idx));
  const uncategorizedRank = sortedCats.length + 1;
  return [...cleanNames].sort((a, b) => {
    const defA = tagByNormName.get(normalizeTagName(a));
    const defB = tagByNormName.get(normalizeTagName(b));
    const rankA = defA?.categoryId && orderByCategoryId.has(defA.categoryId) ? orderByCategoryId.get(defA.categoryId) : uncategorizedRank;
    const rankB = defB?.categoryId && orderByCategoryId.has(defB.categoryId) ? orderByCategoryId.get(defB.categoryId) : uncategorizedRank;
    if (rankA !== rankB)
      return rankA - rankB;
    return a.localeCompare(b, undefined, { sensitivity: "base" });
  });
}
function dedupeStrings(values) {
  const seen = new Set;
  const out = [];
  for (const raw of values) {
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}
function dedupeTagNamesCaseInsensitive(names) {
  const seen = new Set;
  const out = [];
  for (const raw of names) {
    const cleaned = cleanTagDisplayName(raw);
    if (!cleaned)
      continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}
function computeUsageByTagId(tags, characters) {
  const usage = {};
  for (const tag of tags) {
    usage[tag.id] = { characters: 0, total: 0 };
  }
  for (const char of characters) {
    for (const tagId of new Set(char.tagIds)) {
      const entry = usage[tagId];
      if (entry) {
        entry.characters += 1;
        entry.total += 1;
      }
    }
  }
  return usage;
}
function computeCleanupReport(tags, usageByTagId) {
  const unusedTagIds = tags.filter((tag) => (usageByTagId[tag.id]?.total ?? 0) === 0).map((tag) => tag.id);
  const byNormalized = new Map;
  for (const tag of tags) {
    const norm = normalizeTagName(tag.name);
    if (!norm)
      continue;
    const list = byNormalized.get(norm) ?? [];
    list.push(tag.id);
    byNormalized.set(norm, list);
  }
  const duplicateGroups = [];
  for (const [normalizedName, tagIds] of byNormalized.entries()) {
    if (tagIds.length > 1) {
      duplicateGroups.push({ normalizedName, tagIds });
    }
  }
  return {
    unusedTagIds,
    duplicateGroups
  };
}

// src/backend/tag-store.ts
var STORE_PATH = "tag-manager-store.json";
var PAGE_SIZE = 50;
var PAGE_CONCURRENCY = 2;
var UPDATE_CONCURRENCY = 6;
var CACHE_TTL_MS = 120000;
var RPC_TIMEOUT_MS = 30000;
var SELF_EVENT_TAIL_MS = 2000;
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms.`));
    }, ms);
    promise.then((val) => {
      clearTimeout(timer);
      resolve(val);
    }, (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
var DEFAULT_SETTINGS = {
  dividerSymbol: DEFAULT_DIVIDER_SYMBOL
};
function createEmptyStore() {
  return {
    version: 3,
    revision: 1,
    categories: [],
    tags: [],
    settings: { ...DEFAULT_SETTINGS },
    previousLayout: null
  };
}
function cloneBackup(store, characters) {
  const characterTagsCopy = characters ? Object.fromEntries(characters.map((c) => [c.id, [...c.tags ?? []]])) : undefined;
  return {
    categories: store.categories.map((c) => ({ ...c })),
    tags: store.tags.map((t) => ({ ...t })),
    characterTags: characterTagsCopy,
    dividerSymbol: store.settings.dividerSymbol
  };
}
function arraysEqual(a, b) {
  if (a.length !== b.length)
    return false;
  for (let i = 0;i < a.length; i += 1) {
    if (a[i] !== b[i])
      return false;
  }
  return true;
}
function toCachedCharacter(c) {
  return {
    id: c.id,
    name: c.name,
    tags: [...c.tags ?? []],
    updated_at: c.updated_at
  };
}

class TagStoreService {
  spindle;
  queues = new Map;
  hostCache = new Map;
  activeCharUpdates = new Map;
  suppressCharEventsUntil = new Map;
  constructor(spindle2) {
    this.spindle = spindle2;
  }
  isSelfCharacterEventSuppressed(userId) {
    const keys = userId ? [userId, "__default__"] : Array.from(new Set([
      ...this.activeCharUpdates.keys(),
      ...this.suppressCharEventsUntil.keys()
    ]));
    const now = Date.now();
    for (const key of keys) {
      if ((this.activeCharUpdates.get(key) ?? 0) > 0)
        return true;
      if ((this.suppressCharEventsUntil.get(key) ?? 0) > now)
        return true;
    }
    return false;
  }
  invalidateCache(userId) {
    if (userId === undefined) {
      this.hostCache.clear();
      return;
    }
    this.hostCache.delete(userId);
  }
  getOrCreateCache(userId) {
    const key = userId ?? "__default__";
    let entry = this.hostCache.get(key);
    if (!entry) {
      entry = {
        characters: [],
        charsLoaded: false,
        charsFetchedAt: 0
      };
      this.hostCache.set(key, entry);
    }
    return entry;
  }
  upsertCachedCharacter(updated, userId) {
    const cache = this.getOrCreateCache(userId);
    if (!cache.charsLoaded)
      return;
    const idx = cache.characters.findIndex((c) => c.id === updated.id);
    if (idx >= 0) {
      cache.characters[idx] = updated;
    } else {
      cache.characters.push(updated);
    }
  }
  async updateCharacterTags(charId, tags, userId) {
    const key = userId ?? "__default__";
    this.activeCharUpdates.set(key, (this.activeCharUpdates.get(key) ?? 0) + 1);
    try {
      const updated = await withTimeout(this.spindle.characters.update(charId, { tags }, userId), RPC_TIMEOUT_MS, "Character tag update");
      const cached = toCachedCharacter(updated);
      this.upsertCachedCharacter(cached, userId);
      return cached;
    } finally {
      const nextCount = Math.max(0, (this.activeCharUpdates.get(key) ?? 1) - 1);
      this.activeCharUpdates.set(key, nextCount);
      this.suppressCharEventsUntil.set(key, Date.now() + SELF_EVENT_TAIL_MS);
    }
  }
  assertUuidCapability() {
    const cap = this.spindle.host?.capabilities?.["uuid-v1"] ?? 0;
    if (cap < 1 || !this.spindle.uuid || typeof this.spindle.uuid.v7 !== "function") {
      throw new Error("Tag Manager requires host capability uuid-v1. Update Lumiverse.");
    }
  }
  enqueue(userId, task) {
    const key = userId ?? "__default__";
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    this.queues.set(key, next.catch(() => {
      return;
    }));
    return next;
  }
  normalizeStoredTag(raw) {
    if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string")
      return null;
    const name = cleanTagDisplayName(raw.name);
    if (!name)
      return null;
    return {
      id: raw.id,
      name,
      color: sanitizeOptionalHexColor(raw.color ?? null),
      categoryId: typeof raw.categoryId === "string" && raw.categoryId ? raw.categoryId : null,
      description: typeof raw.description === "string" ? raw.description.trim() : "",
      createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now()
    };
  }
  normalizeStoredCategory(raw, fallbackOrder) {
    if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string")
      return null;
    const name = cleanTagDisplayName(raw.name);
    if (!name)
      return null;
    return {
      id: raw.id,
      name,
      color: sanitizeOptionalHexColor(raw.color ?? null),
      order: typeof raw.order === "number" ? raw.order : fallbackOrder,
      createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now()
    };
  }
  async readStore(userId) {
    const fallback = createEmptyStore();
    const raw = this.spindle.userStorage ? await withTimeout(this.spindle.userStorage.getJson(STORE_PATH, {
      fallback,
      userId
    }), RPC_TIMEOUT_MS, "Read tag store") : await withTimeout(this.spindle.storage.getJson(STORE_PATH, {
      fallback
    }), RPC_TIMEOUT_MS, "Read tag store");
    const categories = Array.isArray(raw?.categories) ? raw.categories.map((c, idx) => this.normalizeStoredCategory(c, idx)).filter((c) => c !== null) : [];
    const validCatIds = new Set(categories.map((c) => c.id));
    const tags = Array.isArray(raw?.tags) ? raw.tags.map((t) => this.normalizeStoredTag(t)).filter((t) => t !== null).map((t) => ({
      ...t,
      categoryId: t.categoryId && validCatIds.has(t.categoryId) ? t.categoryId : null
    })) : [];
    let previousLayout = null;
    if (raw?.previousLayout && typeof raw.previousLayout === "object") {
      const prevCats = Array.isArray(raw.previousLayout.categories) ? raw.previousLayout.categories.map((c, idx) => this.normalizeStoredCategory(c, idx)).filter((c) => c !== null) : [];
      const prevTags = Array.isArray(raw.previousLayout.tags) ? raw.previousLayout.tags.map((t) => this.normalizeStoredTag(t)).filter((t) => t !== null) : [];
      const prevCharTags = raw.previousLayout.characterTags && typeof raw.previousLayout.characterTags === "object" ? Object.fromEntries(Object.entries(raw.previousLayout.characterTags).filter(([, ids]) => Array.isArray(ids)).map(([charId, ids]) => [
        charId,
        ids.filter((name) => typeof name === "string")
      ])) : undefined;
      previousLayout = {
        categories: prevCats,
        tags: prevTags,
        characterTags: prevCharTags,
        dividerSymbol: sanitizeDividerSymbol(raw.previousLayout.dividerSymbol)
      };
    }
    return {
      version: 3,
      revision: typeof raw?.revision === "number" && raw.revision >= 1 ? raw.revision : 1,
      categories: sortCategories(categories),
      tags,
      settings: {
        dividerSymbol: sanitizeDividerSymbol(raw?.settings?.dividerSymbol)
      },
      previousLayout
    };
  }
  async writeStore(store, userId) {
    store.revision += 1;
    if (this.spindle.userStorage) {
      await withTimeout(this.spindle.userStorage.setJson(STORE_PATH, store, { indent: 2, userId }), RPC_TIMEOUT_MS, "Write tag store");
    } else {
      await withTimeout(this.spindle.storage.setJson(STORE_PATH, store, { indent: 2 }), RPC_TIMEOUT_MS, "Write tag store");
    }
  }
  getPermissionsState() {
    return {
      characters: this.spindle.permissions.has("characters")
    };
  }
  async listAllCharacters(userId, forceRefresh = false) {
    if (!this.spindle.permissions.has("characters")) {
      const cache2 = this.getOrCreateCache(userId);
      cache2.characters = [];
      cache2.charsLoaded = false;
      return [];
    }
    const cache = this.getOrCreateCache(userId);
    const isFresh = cache.charsLoaded && Date.now() - cache.charsFetchedAt < CACHE_TTL_MS;
    if (!forceRefresh && isFresh) {
      return cache.characters;
    }
    const firstPage = await withTimeout(this.spindle.characters.list({ limit: PAGE_SIZE, offset: 0, userId }), RPC_TIMEOUT_MS, "List characters");
    const results = firstPage.data.map(toCachedCharacter);
    const step = firstPage.data.length;
    if (step > 0 && results.length < firstPage.total) {
      const offsets = [];
      for (let offset = step;offset < firstPage.total; offset += step) {
        offsets.push(offset);
      }
      for (let start = 0;start < offsets.length; start += PAGE_CONCURRENCY) {
        const batch = offsets.slice(start, start + PAGE_CONCURRENCY);
        const pages = await Promise.all(batch.map((offset) => withTimeout(this.spindle.characters.list({ limit: PAGE_SIZE, offset, userId }), RPC_TIMEOUT_MS, "List characters")));
        for (const page of pages) {
          for (const row of page.data) {
            results.push(toCachedCharacter(row));
          }
        }
      }
    }
    cache.characters = results;
    cache.charsLoaded = true;
    cache.charsFetchedAt = Date.now();
    return results;
  }
  resolveDefinitions(store) {
    const sortedCategories = sortCategories(store.categories);
    const categoriesById = new Map(sortedCategories.map((c) => [c.id, c]));
    const resolved = store.tags.map((t) => ({
      ...t,
      effectiveColor: resolveTagColor(t, categoriesById)
    }));
    const sortedTags = sortTagsByCategory(resolved, sortedCategories);
    const tagsById = new Map;
    const tagByNorm = new Map;
    for (const tag of sortedTags) {
      tagsById.set(tag.id, tag);
      const norm = normalizeTagName(tag.name);
      if (!tagByNorm.has(norm)) {
        tagByNorm.set(norm, tag);
      }
    }
    return { sortedCategories, sortedTags, tagsById, tagByNorm };
  }
  async syncNativeCharacterTags(store, characters) {
    const byNorm = new Map;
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
        if (!display)
          continue;
        const norm = normalizeTagName(display);
        if (!byNorm.has(norm)) {
          this.assertUuidCapability();
          const id = await this.spindle.uuid.v7();
          const newTag = {
            id,
            name: display,
            color: null,
            categoryId: null,
            description: "",
            createdAt: now,
            updatedAt: now
          };
          store.tags.push(newTag);
          byNorm.set(norm, newTag);
          mutated = true;
        }
      }
    }
    return mutated;
  }
  async syncAllCharactersTagOrder(store, characters, userId, renameMap, removedNormNames) {
    if (!this.spindle.permissions.has("characters")) {
      return [...characters];
    }
    const { sortedCategories, tagByNorm } = this.resolveDefinitions(store);
    const updatedChars = [...characters];
    const pendingUpdates = [];
    for (let i = 0;i < characters.length; i += 1) {
      const char = characters[i];
      const rawTags = char.tags ?? [];
      const transformed = [];
      for (const raw of rawTags) {
        const norm = normalizeTagName(raw);
        if (removedNormNames?.has(norm))
          continue;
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
    for (let start = 0;start < pendingUpdates.length; start += UPDATE_CONCURRENCY) {
      const chunk = pendingUpdates.slice(start, start + UPDATE_CONCURRENCY);
      await Promise.all(chunk.map(async (item) => {
        updatedChars[item.index] = await this.updateCharacterTags(item.charId, item.sortedNames, userId);
      }));
    }
    return updatedChars;
  }
  buildSnapshot(store, rawCharacters, permissions) {
    const { sortedCategories, sortedTags, tagByNorm } = this.resolveDefinitions(store);
    const characters = rawCharacters.map((c) => {
      const sortedNames = sortTagNamesByCategory(c.tags ?? [], tagByNorm, sortedCategories);
      const tagIds = [];
      for (const name of sortedNames) {
        const match = tagByNorm.get(normalizeTagName(name));
        if (match) {
          tagIds.push(match.id);
        }
      }
      return {
        id: c.id,
        name: c.name,
        tagIds: dedupeStrings(tagIds),
        updatedAt: c.updated_at
      };
    });
    const usageByTagId = computeUsageByTagId(sortedTags, characters);
    const cleanupReport = computeCleanupReport(sortedTags, usageByTagId);
    return {
      revision: store.revision,
      categories: sortedCategories,
      tags: sortedTags,
      characters,
      usageByTagId,
      cleanupReport,
      settings: { ...store.settings },
      hasPreviousLayout: store.previousLayout !== null,
      permissions
    };
  }
  async loadContextAndBuildSnapshot(store, userId, forceRefresh = false) {
    const permissions = this.getPermissionsState();
    const rawCharacters = await this.listAllCharacters(userId, forceRefresh);
    const discovered = await this.syncNativeCharacterTags(store, rawCharacters);
    if (discovered) {
      await this.writeStore(store, userId);
    }
    return this.buildSnapshot(store, rawCharacters, permissions);
  }
  getSnapshot(userId, options) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      return this.loadContextAndBuildSnapshot(store, userId, Boolean(options?.forceRefresh));
    });
  }
  createTag(input, userId) {
    return this.enqueue(userId, async () => {
      const display = cleanTagDisplayName(input.name);
      if (!display) {
        throw new Error("Tag name cannot be empty.");
      }
      const norm = normalizeTagName(display);
      const store = await this.readStore(userId);
      const existing = store.tags.find((t) => normalizeTagName(t.name) === norm);
      if (existing) {
        const snapshot2 = await this.loadContextAndBuildSnapshot(store, userId);
        const resolved2 = snapshot2.tags.find((t) => t.id === existing.id);
        return { tag: resolved2, created: false, snapshot: snapshot2 };
      }
      this.assertUuidCapability();
      const now = Date.now();
      const validCategoryId = input.categoryId && store.categories.some((c) => c.id === input.categoryId) ? input.categoryId : null;
      const newRecord = {
        id: await this.spindle.uuid.v7(),
        name: display,
        color: sanitizeOptionalHexColor(input.color),
        categoryId: validCategoryId,
        description: (input.description ?? "").trim(),
        createdAt: now,
        updatedAt: now
      };
      store.tags.push(newRecord);
      await this.writeStore(store, userId);
      const snapshot = await this.loadContextAndBuildSnapshot(store, userId);
      const resolved = snapshot.tags.find((t) => t.id === newRecord.id);
      return { tag: resolved, created: true, snapshot };
    });
  }
  updateTag(tagId, patch, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const target = store.tags.find((t) => t.id === tagId);
      if (!target) {
        throw new Error("Tag not found.");
      }
      const oldName = target.name;
      let renamed = false;
      let categoryChanged = false;
      if (typeof patch.name === "string") {
        const display = cleanTagDisplayName(patch.name);
        if (!display) {
          throw new Error("Tag name cannot be empty.");
        }
        const norm = normalizeTagName(display);
        const conflict = store.tags.find((t) => t.id !== tagId && normalizeTagName(t.name) === norm);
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
        const nextCatId = patch.categoryId && store.categories.some((c) => c.id === patch.categoryId) ? patch.categoryId : null;
        if (nextCatId !== target.categoryId) {
          target.categoryId = nextCatId;
          categoryChanged = true;
        }
      }
      if (typeof patch.description === "string") {
        target.description = patch.description.trim();
      }
      target.updatedAt = Date.now();
      if ((renamed || categoryChanged) && this.spindle.permissions.has("characters")) {
        const characters = await this.listAllCharacters(userId);
        const renameMap = renamed ? new Map([[normalizeTagName(oldName), target.name]]) : undefined;
        await this.syncAllCharactersTagOrder(store, characters, userId, renameMap);
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  deleteTag(tagId, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const idx = store.tags.findIndex((t) => t.id === tagId);
      if (idx === -1) {
        throw new Error("Tag not found.");
      }
      const [removed] = store.tags.splice(idx, 1);
      if (!removed) {
        throw new Error("Tag not found.");
      }
      if (this.spindle.permissions.has("characters")) {
        const removedNorm = normalizeTagName(removed.name);
        const anotherWithSameName = store.tags.some((t) => normalizeTagName(t.name) === removedNorm);
        if (!anotherWithSameName) {
          const characters = await this.listAllCharacters(userId);
          await this.syncAllCharactersTagOrder(store, characters, userId, undefined, new Set([removedNorm]));
        }
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  deleteAllTags(userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const characters = await this.listAllCharacters(userId);
      store.previousLayout = cloneBackup(store, characters);
      store.tags = [];
      if (this.spindle.permissions.has("characters")) {
        const dirtyChars = characters.filter((c) => (c.tags ?? []).length > 0);
        for (let start = 0;start < dirtyChars.length; start += UPDATE_CONCURRENCY) {
          const chunk = dirtyChars.slice(start, start + UPDATE_CONCURRENCY);
          await Promise.all(chunk.map((char) => this.updateCharacterTags(char.id, [], userId)));
        }
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  applyLayout(layout, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const characters = await this.listAllCharacters(userId);
      const previousTagsById = new Map(store.tags.map((t) => [t.id, t]));
      store.previousLayout = cloneBackup(store, characters);
      this.assertUuidCapability();
      const now = Date.now();
      const nextCategories = [];
      const seenCatNames = new Set;
      const draftCatIdToRealId = new Map;
      const existingCatsById = new Map(store.categories.map((c) => [c.id, c]));
      const orderedDraftCats = [...layout.categories].sort((a, b) => a.order - b.order);
      for (let i = 0;i < orderedDraftCats.length; i += 1) {
        const draftCat = orderedDraftCats[i];
        const cleanName = cleanTagDisplayName(draftCat.name);
        if (!cleanName)
          continue;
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
          updatedAt: now
        });
      }
      const nextTags = [];
      const seenTagNames = new Set;
      const renameMap = new Map;
      const keptPreviousIds = new Set;
      for (const draftTag of layout.tags) {
        const cleanName = cleanTagDisplayName(draftTag.name);
        if (!cleanName)
          continue;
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
        const mappedCatId = draftTag.categoryId ? draftCatIdToRealId.get(draftTag.categoryId) ?? null : null;
        nextTags.push({
          id: realId,
          name: cleanName,
          color: sanitizeOptionalHexColor(draftTag.color),
          categoryId: mappedCatId,
          description: typeof draftTag.description === "string" ? draftTag.description.trim() : existingTag?.description ?? "",
          createdAt: existingTag?.createdAt ?? now,
          updatedAt: now
        });
      }
      const removedNormNames = new Set;
      for (const prevTag of store.tags) {
        if (!keptPreviousIds.has(prevTag.id)) {
          const norm = normalizeTagName(prevTag.name);
          if (!seenTagNames.has(norm)) {
            removedNormNames.add(norm);
          }
        }
      }
      store.categories = nextCategories;
      store.tags = nextTags;
      store.settings.dividerSymbol = sanitizeDividerSymbol(layout.dividerSymbol);
      if (this.spindle.permissions.has("characters")) {
        await this.syncAllCharactersTagOrder(store, characters, userId, renameMap, removedNormNames);
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  restorePreviousLayout(userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      if (!store.previousLayout) {
        throw new Error("No previous layout is available to restore.");
      }
      const characters = await this.listAllCharacters(userId);
      const currentBackup = cloneBackup(store, characters);
      const prev = store.previousLayout;
      const currentTagsById = new Map(store.tags.map((t) => [t.id, t]));
      const prevTagsById = new Map(prev.tags.map((t) => [t.id, t]));
      const renameMap = new Map;
      const removedNormNames = new Set;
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
      store.settings.dividerSymbol = sanitizeDividerSymbol(prev.dividerSymbol);
      store.previousLayout = currentBackup;
      if (this.spindle.permissions.has("characters")) {
        const { sortedCategories, tagByNorm } = this.resolveDefinitions(store);
        const updates = [];
        for (const char of characters) {
          const backedUpTags = prev.characterTags?.[char.id];
          if (backedUpTags) {
            const sortedNames = sortTagNamesByCategory(backedUpTags, tagByNorm, sortedCategories);
            if (!arraysEqual(char.tags ?? [], sortedNames)) {
              updates.push({ charId: char.id, sortedNames });
            }
          } else {
            await this.syncAllCharactersTagOrder(store, [char], userId, renameMap, removedNormNames);
          }
        }
        for (let start = 0;start < updates.length; start += UPDATE_CONCURRENCY) {
          const chunk = updates.slice(start, start + UPDATE_CONCURRENCY);
          await Promise.all(chunk.map((item) => this.updateCharacterTags(item.charId, item.sortedNames, userId)));
        }
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  setItemTags(target, tagIds, userId) {
    return this.enqueue(userId, async () => {
      if (!this.spindle.permissions.has("characters")) {
        throw new Error('Missing "characters" permission to tag characters.');
      }
      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const validIds = tagIds.filter((id) => tagsById.has(id));
      const char = await withTimeout(this.spindle.characters.get(target.id, userId), RPC_TIMEOUT_MS, "Get character");
      if (!char) {
        throw new Error("Character not found.");
      }
      const rawNames = validIds.map((id) => tagsById.get(id)?.name).filter((name) => Boolean(name));
      const tagNames = sortTagNamesByCategory(rawNames, tagByNorm, sortedCategories);
      await this.updateCharacterTags(char.id, tagNames, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  toggleItemTag(target, tagId, assigned, userId) {
    return this.enqueue(userId, async () => {
      if (!this.spindle.permissions.has("characters")) {
        throw new Error('Missing "characters" permission to tag characters.');
      }
      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const tag = tagsById.get(tagId);
      if (!tag) {
        throw new Error("Tag not found.");
      }
      const char = await withTimeout(this.spindle.characters.get(target.id, userId), RPC_TIMEOUT_MS, "Get character");
      if (!char) {
        throw new Error("Character not found.");
      }
      const targetNorm = normalizeTagName(tag.name);
      const current = char.tags ?? [];
      const rawNext = assigned ? [...current, tag.name] : current.filter((t) => normalizeTagName(t) !== targetNorm);
      const sortedNext = sortTagNamesByCategory(rawNext, tagByNorm, sortedCategories);
      await this.updateCharacterTags(char.id, sortedNext, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  bulkUpdateTags(targets, tagIds, action, userId) {
    return this.enqueue(userId, async () => {
      if (targets.length === 0) {
        const store2 = await this.readStore(userId);
        return this.loadContextAndBuildSnapshot(store2, userId);
      }
      if (!this.spindle.permissions.has("characters")) {
        throw new Error('Missing "characters" permission to bulk-tag characters.');
      }
      const store = await this.readStore(userId);
      const { sortedCategories, tagsById, tagByNorm } = this.resolveDefinitions(store);
      const validIds = dedupeStrings(tagIds.filter((id) => tagsById.has(id)));
      const actionTagNames = dedupeTagNamesCaseInsensitive(validIds.map((id) => tagsById.get(id)?.name).filter((name) => Boolean(name)));
      const actionNormSet = new Set(actionTagNames.map((n) => normalizeTagName(n)));
      const allChars = await this.listAllCharacters(userId);
      const charById = new Map(allChars.map((c) => [c.id, c]));
      const uniqueCharIds = dedupeStrings(targets.map((t) => t.id));
      for (let start = 0;start < uniqueCharIds.length; start += UPDATE_CONCURRENCY) {
        const chunk = uniqueCharIds.slice(start, start + UPDATE_CONCURRENCY);
        await Promise.all(chunk.map(async (charId) => {
          const char = charById.get(charId);
          if (!char)
            return;
          const existing = char.tags ?? [];
          let rawNext;
          if (action === "add") {
            rawNext = [...existing, ...actionTagNames];
          } else if (action === "remove") {
            rawNext = existing.filter((n) => !actionNormSet.has(normalizeTagName(n)));
          } else {
            rawNext = [...actionTagNames];
          }
          const sortedNext = sortTagNamesByCategory(rawNext, tagByNorm, sortedCategories);
          await this.updateCharacterTags(char.id, sortedNext, userId);
        }));
      }
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  mergeTags(sourceTagIds, targetTagId, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const targetTag = store.tags.find((t) => t.id === targetTagId);
      if (!targetTag) {
        throw new Error("Target tag not found.");
      }
      const sourceSet = new Set(sourceTagIds.filter((id) => id !== targetTagId));
      const sources = store.tags.filter((t) => sourceSet.has(t.id));
      if (sources.length === 0) {
        return this.loadContextAndBuildSnapshot(store, userId);
      }
      const renameMap = new Map;
      for (const s of sources) {
        renameMap.set(normalizeTagName(s.name), targetTag.name);
      }
      store.tags = store.tags.filter((t) => !sourceSet.has(t.id));
      targetTag.updatedAt = Date.now();
      if (this.spindle.permissions.has("characters")) {
        const characters = await this.listAllCharacters(userId);
        await this.syncAllCharactersTagOrder(store, characters, userId, renameMap);
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
  cleanupTags(options, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      const permissions = this.getPermissionsState();
      const rawCharacters = await this.listAllCharacters(userId, true);
      await this.syncNativeCharacterTags(store, rawCharacters);
      let removedUnused = 0;
      let mergedDuplicates = 0;
      let dirty = false;
      if (options.mergeCaseDuplicates) {
        const groups = new Map;
        for (const tag of store.tags) {
          const norm = normalizeTagName(tag.name);
          const list = groups.get(norm) ?? [];
          list.push(tag);
          groups.set(norm, list);
        }
        const removeIds = new Set;
        for (const group of groups.values()) {
          if (group.length <= 1)
            continue;
          group.sort((a, b) => a.createdAt - b.createdAt);
          for (let i = 1;i < group.length; i += 1) {
            const dup = group[i];
            if (!dup)
              continue;
            removeIds.add(dup.id);
            mergedDuplicates += 1;
          }
        }
        if (removeIds.size > 0) {
          store.tags = store.tags.filter((t) => !removeIds.has(t.id));
          dirty = true;
        }
      }
      if (options.deleteUnused) {
        const interim = this.buildSnapshot(store, rawCharacters, permissions);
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
      const snapshot = this.buildSnapshot(store, rawCharacters, permissions);
      return {
        removedUnused,
        mergedDuplicates,
        snapshot
      };
    });
  }
  updateSettings(patch, userId) {
    return this.enqueue(userId, async () => {
      const store = await this.readStore(userId);
      if (typeof patch.dividerSymbol === "string") {
        store.settings.dividerSymbol = sanitizeDividerSymbol(patch.dividerSymbol);
      }
      await this.writeStore(store, userId);
      return this.loadContextAndBuildSnapshot(store, userId);
    });
  }
}

// src/backend/index.ts
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
function isFrontendMessage(payload) {
  return isRecord(payload) && typeof payload.type === "string" && payload.type.startsWith("ltm:");
}
function initTagManagerBackend(spindle2) {
  const store = new TagStoreService(spindle2);
  const disposers = [];
  const refreshTimers = new Map;
  const sendReply = (msg, userId, frontendSessionId) => {
    const canRouteSession = (spindle2.host?.capabilities?.["frontend-session-routing-v1"] ?? 0) >= 1;
    if (frontendSessionId && canRouteSession) {
      spindle2.sendToFrontend(msg, userId, { frontendSessionId });
    } else {
      spindle2.sendToFrontend(msg, userId);
    }
  };
  const replyAction = (requestId, snapshot, message, userId, frontendSessionId) => {
    sendReply({
      type: "ltm:action_result",
      requestId,
      ok: true,
      message,
      snapshot
    }, userId, frontendSessionId);
  };
  const pushSnapshot = async (userId) => {
    try {
      const snapshot = await store.getSnapshot(userId);
      sendReply({ type: "ltm:snapshot", snapshot }, userId);
    } catch (error) {
      spindle2.log.warn(`Tag Manager snapshot refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const scheduleRefresh = (userId) => {
    store.invalidateCache(userId);
    const key = userId ?? "__default__";
    const existing = refreshTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      refreshTimers.delete(key);
      pushSnapshot(userId);
    }, 500);
    refreshTimers.set(key, timer);
  };
  disposers.push(spindle2.onFrontendMessage(async (payload, userId, frontendSessionId) => {
    if (!isFrontendMessage(payload))
      return;
    const requestId = typeof payload.requestId === "string" ? payload.requestId : "";
    try {
      switch (payload.type) {
        case "ltm:get_snapshot": {
          const snapshot = await store.getSnapshot(userId, {
            forceRefresh: Boolean(payload.forceRefresh)
          });
          sendReply({ type: "ltm:snapshot", requestId, snapshot }, userId, frontendSessionId);
          break;
        }
        case "ltm:create_tag": {
          const result = await store.createTag({
            name: payload.name,
            color: payload.color,
            categoryId: payload.categoryId,
            description: payload.description
          }, userId);
          replyAction(requestId, result.snapshot, result.created ? `Created tag "${result.tag.name}".` : `Tag "${result.tag.name}" already exists.`, userId, frontendSessionId);
          break;
        }
        case "ltm:update_tag": {
          const snapshot = await store.updateTag(payload.tagId, payload.patch, userId);
          replyAction(requestId, snapshot, "Tag updated.", userId, frontendSessionId);
          break;
        }
        case "ltm:delete_tag": {
          const snapshot = await store.deleteTag(payload.tagId, userId);
          replyAction(requestId, snapshot, "Tag deleted.", userId, frontendSessionId);
          break;
        }
        case "ltm:delete_all_tags": {
          const snapshot = await store.deleteAllTags(userId);
          replyAction(requestId, snapshot, "All tags deleted.", userId, frontendSessionId);
          break;
        }
        case "ltm:apply_layout": {
          const snapshot = await store.applyLayout(payload.layout, userId);
          replyAction(requestId, snapshot, "Categories and tag order saved.", userId, frontendSessionId);
          break;
        }
        case "ltm:restore_previous_layout": {
          const snapshot = await store.restorePreviousLayout(userId);
          replyAction(requestId, snapshot, "Previous layout restored.", userId, frontendSessionId);
          break;
        }
        case "ltm:set_item_tags": {
          const snapshot = await store.setItemTags(payload.target, payload.tagIds, userId);
          replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
          break;
        }
        case "ltm:toggle_item_tag": {
          const snapshot = await store.toggleItemTag(payload.target, payload.tagId, payload.assigned, userId);
          replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
          break;
        }
        case "ltm:bulk_update_tags": {
          const snapshot = await store.bulkUpdateTags(payload.targets, payload.tagIds, payload.action, userId);
          replyAction(requestId, snapshot, `Updated ${payload.targets.length} character(s).`, userId, frontendSessionId);
          break;
        }
        case "ltm:merge_tags": {
          const snapshot = await store.mergeTags(payload.sourceTagIds, payload.targetTagId, userId);
          replyAction(requestId, snapshot, `Merged ${payload.sourceTagIds.length} tag(s).`, userId, frontendSessionId);
          break;
        }
        case "ltm:cleanup_tags": {
          const res = await store.cleanupTags(payload.options, userId);
          const parts = [];
          if (res.removedUnused > 0)
            parts.push(`${res.removedUnused} unused`);
          if (res.mergedDuplicates > 0)
            parts.push(`${res.mergedDuplicates} duplicate(s) merged`);
          replyAction(requestId, res.snapshot, parts.length > 0 ? `Cleanup: ${parts.join(", ")}.` : "Nothing to clean up.", userId, frontendSessionId);
          break;
        }
        case "ltm:update_settings": {
          const snapshot = await store.updateSettings(payload.settings, userId);
          replyAction(requestId, snapshot, undefined, userId, frontendSessionId);
          break;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendReply({
        type: "ltm:action_result",
        requestId,
        ok: false,
        message
      }, userId, frontendSessionId);
    }
  }));
  disposers.push(spindle2.permissions.onChanged(() => {
    scheduleRefresh(undefined);
  }));
  disposers.push(spindle2.on("CHARACTER_EDITED", (_payload, userId) => {
    if (store.isSelfCharacterEventSuppressed(userId)) {
      return;
    }
    scheduleRefresh(userId);
  }));
  disposers.push(spindle2.on("CHARACTER_DELETED", (_payload, userId) => {
    scheduleRefresh(userId);
  }));
  disposers.push(spindle2.on("CHARACTER_DUPLICATED", (_payload, userId) => {
    scheduleRefresh(userId);
  }));
  disposers.push(spindle2.on("USER_LOGGED_OUT", (payload) => {
    if (isRecord(payload) && typeof payload.userId === "string") {
      store.invalidateCache(payload.userId);
    } else {
      store.invalidateCache(undefined);
    }
  }));
  if (spindle2.commands) {
    spindle2.commands.register([
      {
        id: "open-tag-manager",
        label: "Open Tag Manager",
        description: "Browse, filter, and organize character tags",
        keywords: ["tags", "filter", "organize", "characters"],
        scope: "global"
      },
      {
        id: "manage-tag-categories",
        label: "Manage Tag Categories",
        description: "Sort tags into ordered categories and configure group dividers",
        keywords: ["tags", "categories", "order", "divider", "sort"],
        scope: "global"
      },
      {
        id: "quick-tag-active-character",
        label: "Quick-Tag Active Character",
        description: "Add or remove tags on the active character",
        keywords: ["tag", "quick", "character"],
        scope: "chat"
      }
    ]);
    disposers.push(spindle2.commands.onInvoked(async (commandId, context, origin) => {
      const userId = origin?.userId;
      const frontendSessionId = origin?.frontendSessionId;
      if (commandId === "open-tag-manager") {
        if (spindle2.ui?.openDrawerTab) {
          await spindle2.ui.openDrawerTab("tag-manager", { userId });
        } else {
          sendReply({ type: "ltm:ui_command", command: "open_manager" }, userId, frontendSessionId);
        }
      } else if (commandId === "manage-tag-categories") {
        sendReply({ type: "ltm:ui_command", command: "open_category_manager" }, userId, frontendSessionId);
      } else if (commandId === "quick-tag-active-character") {
        sendReply({
          type: "ltm:ui_command",
          command: "open_quick_tag",
          characterId: context.characterId ?? null
        }, userId, frontendSessionId);
      }
    }));
  }
  sendReply({ type: "ltm:backend_ready" });
  spindle2.log.info("Tag Manager backend initialized.");
  return () => {
    for (const timer of refreshTimers.values()) {
      clearTimeout(timer);
    }
    refreshTimers.clear();
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {}
    }
    spindle2.commands?.unregister();
  };
}

// src/backend.ts
initTagManagerBackend(spindle);
