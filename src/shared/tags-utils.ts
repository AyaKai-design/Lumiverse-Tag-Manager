import type {
  EntityFilterKind,
  ItemEntityType,
  TagCategory,
  TagCleanupReport,
  TagDefinition,
  TagFilterMode,
  TaggedCharacterSummary,
  TaggedChatSummary,
  TagUsageCounts,
} from './protocol.js';

export const DEFAULT_TAG_COLOR = '#6366f1';
export const DEFAULT_DIVIDER_SYMBOL = '•';

export const TAG_COLOR_PALETTE: readonly string[] = [
  '#6366f1', // Indigo
  '#ec4899', // Pink
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#3b82f6', // Blue
  '#8b5cf6', // Violet
  '#ef4444', // Red
  '#14b8a6', // Teal
  '#f97316', // Orange
  '#84cc16', // Lime
  '#06b6d4', // Cyan
  '#a855f7', // Purple
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeTagName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function cleanTagDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export function sanitizeTagColor(color: string | null | undefined, fallbackSeed = ''): string {
  if (color && HEX_COLOR_RE.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  return pickPaletteColor(fallbackSeed);
}

export function sanitizeOptionalHexColor(color: string | null | undefined): string | null {
  if (!color) return null;
  const trimmed = color.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function sanitizeDividerSymbol(symbol: string | undefined): string {
  const cleaned = (symbol ?? '').trim();
  if (!cleaned) return DEFAULT_DIVIDER_SYMBOL;
  return cleaned.slice(0, 12);
}

export function pickPaletteColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return TAG_COLOR_PALETTE[hash % TAG_COLOR_PALETTE.length] ?? DEFAULT_TAG_COLOR;
}

export function resolveTagColor(
  tag: { color: string | null; categoryId: string | null; name: string },
  categoriesById: ReadonlyMap<string, TagCategory>,
): string {
  const own = sanitizeOptionalHexColor(tag.color);
  if (own) return own;
  if (tag.categoryId) {
    const cat = categoriesById.get(tag.categoryId);
    const catColor = sanitizeOptionalHexColor(cat?.color);
    if (catColor) return catColor;
  }
  return DEFAULT_TAG_COLOR;
}

export function sortCategories(categories: readonly TagCategory[]): TagCategory[] {
  return [...categories].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

/**
 * Sort tags by category order (ordered categories first, Uncategorized last),
 * then alphabetically (case-insensitive) within each category.
 */
export function sortTagsByCategory<
  T extends { id: string; name: string; categoryId: string | null },
>(tags: readonly T[], categories: readonly TagCategory[]): T[] {
  const orderByCategoryId = new Map<string, number>();
  const sortedCats = sortCategories(categories);
  sortedCats.forEach((cat, idx) => {
    orderByCategoryId.set(cat.id, idx);
  });

  const uncategorizedRank = sortedCats.length + 1;

  return [...tags].sort((a, b) => {
    const rankA =
      a.categoryId && orderByCategoryId.has(a.categoryId)
        ? orderByCategoryId.get(a.categoryId)!
        : uncategorizedRank;
    const rankB =
      b.categoryId && orderByCategoryId.has(b.categoryId)
        ? orderByCategoryId.get(b.categoryId)!
        : uncategorizedRank;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

export interface TagGroup<T = TagDefinition> {
  categoryId: string | null;
  tags: T[];
}

/**
 * Group tags into non-empty category buckets in canonical category order
 * (with Uncategorized last), alphabetized within each bucket.
 * Used to render divider symbols between groups without category headers.
 */
export function groupTagsByCategory<
  T extends { id: string; name: string; categoryId: string | null },
>(tags: readonly T[], categories: readonly TagCategory[]): TagGroup<T>[] {
  const sorted = sortTagsByCategory(tags, categories);
  const validCatIds = new Set(categories.map((c) => c.id));
  const groups: TagGroup<T>[] = [];
  let currentKey: string | null | undefined = undefined;
  let currentGroup: TagGroup<T> | null = null;

  for (const tag of sorted) {
    const bucketKey = tag.categoryId && validCatIds.has(tag.categoryId) ? tag.categoryId : null;
    if (!currentGroup || bucketKey !== currentKey) {
      currentKey = bucketKey;
      currentGroup = { categoryId: bucketKey, tags: [] };
      groups.push(currentGroup);
    }
    currentGroup.tags.push(tag);
  }

  return groups;
}

export function sortTagIdsByCategory(
  tagIds: readonly string[],
  tagsById: ReadonlyMap<string, TagDefinition>,
  categories: readonly TagCategory[],
): string[] {
  const resolved = dedupeStrings(tagIds)
    .map((id) => tagsById.get(id))
    .filter((t): t is TagDefinition => Boolean(t));
  return sortTagsByCategory(resolved, categories).map((t) => t.id);
}

export function sortTagNamesByCategory(
  names: readonly string[],
  tagByNormName: ReadonlyMap<string, TagDefinition>,
  categories: readonly TagCategory[],
): string[] {
  const cleanNames = dedupeTagNamesCaseInsensitive(names);
  const orderByCategoryId = new Map<string, number>();
  const sortedCats = sortCategories(categories);
  sortedCats.forEach((cat, idx) => orderByCategoryId.set(cat.id, idx));
  const uncategorizedRank = sortedCats.length + 1;

  return [...cleanNames].sort((a, b) => {
    const defA = tagByNormName.get(normalizeTagName(a));
    const defB = tagByNormName.get(normalizeTagName(b));
    const rankA =
      defA?.categoryId && orderByCategoryId.has(defA.categoryId)
        ? orderByCategoryId.get(defA.categoryId)!
        : uncategorizedRank;
    const rankB =
      defB?.categoryId && orderByCategoryId.has(defB.categoryId)
        ? orderByCategoryId.get(defB.categoryId)!
        : uncategorizedRank;
    if (rankA !== rankB) return rankA - rankB;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
}

export function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}

export function dedupeTagNamesCaseInsensitive(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const cleaned = cleanTagDisplayName(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export interface BrowseItem {
  kind: ItemEntityType;
  id: string;
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  tagIds: string[];
  updatedAt: number;
}

export function toBrowseItems(
  characters: readonly TaggedCharacterSummary[],
  chats: readonly TaggedChatSummary[],
): BrowseItem[] {
  const charItems: BrowseItem[] = characters.map((c) => ({
    kind: 'character',
    id: c.id,
    title: c.name,
    subtitle: 'Character',
    avatarUrl: c.avatarUrl,
    tagIds: c.tagIds,
    updatedAt: c.updatedAt,
  }));

  const chatItems: BrowseItem[] = chats.map((chat) => ({
    kind: 'chat',
    id: chat.id,
    title: chat.name || 'Untitled Chat',
    subtitle: chat.characterName ? `Chat · ${chat.characterName}` : 'Chat',
    avatarUrl: null,
    tagIds: chat.tagIds,
    updatedAt: chat.updatedAt,
  }));

  return [...charItems, ...chatItems].sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface BrowseFilterCriteria {
  entityKind: EntityFilterKind;
  tagFilterMode: TagFilterMode;
  selectedTagIds: readonly string[];
  searchQuery: string;
}

export function filterBrowseItems(
  items: readonly BrowseItem[],
  tagsById: ReadonlyMap<string, TagDefinition>,
  criteria: BrowseFilterCriteria,
): BrowseItem[] {
  const query = criteria.searchQuery.trim().toLowerCase();
  const selectedIds = criteria.selectedTagIds;

  return items.filter((item) => {
    if (criteria.entityKind !== 'all' && item.kind !== criteria.entityKind) {
      return false;
    }

    if (criteria.tagFilterMode === 'untagged') {
      if (item.tagIds.length > 0) return false;
    } else if (selectedIds.length > 0) {
      const itemTagSet = new Set(item.tagIds);
      if (criteria.tagFilterMode === 'all') {
        for (const reqId of selectedIds) {
          if (!itemTagSet.has(reqId)) return false;
        }
      } else {
        let anyMatch = false;
        for (const reqId of selectedIds) {
          if (itemTagSet.has(reqId)) {
            anyMatch = true;
            break;
          }
        }
        if (!anyMatch) return false;
      }
    }

    if (query.length > 0) {
      const titleMatch = item.title.toLowerCase().includes(query);
      const subtitleMatch = item.subtitle.toLowerCase().includes(query);
      const tagMatch = item.tagIds.some((tagId) => {
        const tag = tagsById.get(tagId);
        return tag ? tag.name.toLowerCase().includes(query) : false;
      });
      if (!titleMatch && !subtitleMatch && !tagMatch) {
        return false;
      }
    }

    return true;
  });
}

export function computeUsageByTagId(
  tags: readonly TagDefinition[],
  characters: readonly TaggedCharacterSummary[],
  chats: readonly TaggedChatSummary[],
): Record<string, TagUsageCounts> {
  const usage: Record<string, TagUsageCounts> = {};
  for (const tag of tags) {
    usage[tag.id] = { characters: 0, chats: 0, total: 0 };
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

  for (const chat of chats) {
    for (const tagId of new Set(chat.tagIds)) {
      const entry = usage[tagId];
      if (entry) {
        entry.chats += 1;
        entry.total += 1;
      }
    }
  }

  return usage;
}

export function computeCleanupReport(
  tags: readonly TagDefinition[],
  usageByTagId: Record<string, TagUsageCounts>,
  storedChatIds: readonly string[],
  liveChatIds: ReadonlySet<string>,
  chatsKnown: boolean,
): TagCleanupReport {
  const unusedTagIds = tags
    .filter((tag) => (usageByTagId[tag.id]?.total ?? 0) === 0)
    .map((tag) => tag.id);

  const byNormalized = new Map<string, string[]>();
  for (const tag of tags) {
    const norm = normalizeTagName(tag.name);
    if (!norm) continue;
    const list = byNormalized.get(norm) ?? [];
    list.push(tag.id);
    byNormalized.set(norm, list);
  }

  const duplicateGroups: TagCleanupReport['duplicateGroups'] = [];
  for (const [normalizedName, tagIds] of byNormalized.entries()) {
    if (tagIds.length > 1) {
      duplicateGroups.push({ normalizedName, tagIds });
    }
  }

  const orphanedChatIds = chatsKnown
    ? storedChatIds.filter((chatId) => !liveChatIds.has(chatId))
    : [];

  return {
    unusedTagIds,
    duplicateGroups,
    orphanedChatIds,
  };
}

export function getContrastingTextColor(hexColor: string): '#111827' | '#ffffff' {
  if (!HEX_COLOR_RE.test(hexColor)) return '#ffffff';
  const r = parseInt(hexColor.slice(1, 3), 16);
  const g = parseInt(hexColor.slice(3, 5), 16);
  const b = parseInt(hexColor.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#111827' : '#ffffff';
}
