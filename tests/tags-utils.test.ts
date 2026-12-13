import { describe, expect, test } from 'bun:test';
import type {
  TagCategory,
  TagDefinition,
  TaggedCharacterSummary,
  TaggedChatSummary,
} from '../src/shared/protocol.js';
import {
  cleanTagDisplayName,
  computeCleanupReport,
  computeUsageByTagId,
  filterBrowseItems,
  getContrastingTextColor,
  groupTagsByCategory,
  normalizeTagName,
  resolveTagColor,
  sanitizeTagColor,
  sortTagNamesByCategory,
  toBrowseItems,
} from '../src/shared/tags-utils.js';

describe('tags-utils', () => {
  test('normalizes and cleans tag display names', () => {
    expect(normalizeTagName('  Sci-Fi   Adventure  ')).toBe('sci-fi adventure');
    expect(cleanTagDisplayName('  Sci-Fi   Adventure  ')).toBe('Sci-Fi Adventure');
  });

  test('validates hex colors and computes contrasting text', () => {
    expect(sanitizeTagColor('#AABBCC')).toBe('#aabbcc');
    expect(sanitizeTagColor('not-a-color', 'seed')).toMatch(/^#[0-9a-f]{6}$/);
    expect(getContrastingTextColor('#ffffff')).toBe('#111827');
    expect(getContrastingTextColor('#111827')).toBe('#ffffff');
  });

  test('filters items by entityKind, ANY/ALL/UNTAGGED, and searchQuery', () => {
    const tags: TagDefinition[] = [
      { id: 't1', name: 'Fantasy', color: '#6366f1', effectiveColor: '#6366f1', categoryId: null, description: '', createdAt: 1, updatedAt: 1 },
      { id: 't2', name: 'Cozy', color: '#10b981', effectiveColor: '#10b981', categoryId: null, description: '', createdAt: 2, updatedAt: 2 },
    ];
    const tagsById = new Map(tags.map((t) => [t.id, t]));

    const chars: TaggedCharacterSummary[] = [
      { id: 'c1', name: 'Aria', avatarUrl: null, tags: ['Fantasy', 'Cozy'], tagIds: ['t1', 't2'], updatedAt: 100 },
      { id: 'c2', name: 'Bram', avatarUrl: null, tags: ['Fantasy'], tagIds: ['t1'], updatedAt: 90 },
      { id: 'c3', name: 'Cyra', avatarUrl: null, tags: [], tagIds: [], updatedAt: 80 },
    ];
    const chats: TaggedChatSummary[] = [
      { id: 'ch1', characterId: 'c1', characterName: 'Aria', name: 'Tavern Night', tagIds: ['t2'], updatedAt: 110 },
    ];

    const items = toBrowseItems(chars, chats);

    expect(
      filterBrowseItems(items, tagsById, {
        entityKind: 'all',
        tagFilterMode: 'any',
        selectedTagIds: ['t1', 't2'],
        searchQuery: '',
      }).map((i) => i.id),
    ).toEqual(['ch1', 'c1', 'c2']);

    expect(
      filterBrowseItems(items, tagsById, {
        entityKind: 'all',
        tagFilterMode: 'all',
        selectedTagIds: ['t1', 't2'],
        searchQuery: '',
      }).map((i) => i.id),
    ).toEqual(['c1']);

    expect(
      filterBrowseItems(items, tagsById, {
        entityKind: 'all',
        tagFilterMode: 'untagged',
        selectedTagIds: [],
        searchQuery: '',
      }).map((i) => i.id),
    ).toEqual(['c3']);

    expect(
      filterBrowseItems(items, tagsById, {
        entityKind: 'chat',
        tagFilterMode: 'any',
        selectedTagIds: [],
        searchQuery: 'aria',
      }).map((i) => i.id),
    ).toEqual(['ch1']);
  });

  test('computes usage counts and cleanup report', () => {
    const tags: TagDefinition[] = [
      { id: 't1', name: 'Hero', color: '#6366f1', effectiveColor: '#6366f1', categoryId: null, description: '', createdAt: 1, updatedAt: 1 },
      { id: 't2', name: 'hero', color: '#ec4899', effectiveColor: '#ec4899', categoryId: null, description: '', createdAt: 2, updatedAt: 2 },
      { id: 't3', name: 'Unused', color: '#10b981', effectiveColor: '#10b981', categoryId: null, description: '', createdAt: 3, updatedAt: 3 },
    ];
    const chars: TaggedCharacterSummary[] = [
      { id: 'c1', name: 'Aria', avatarUrl: null, tags: ['Hero'], tagIds: ['t1'], updatedAt: 100 },
    ];
    const chats: TaggedChatSummary[] = [
      { id: 'ch1', characterId: 'c1', characterName: 'Aria', name: 'Session', tagIds: ['t1'], updatedAt: 100 },
    ];

    const usage = computeUsageByTagId(tags, chars, chats);
    expect(usage.t1).toEqual({ characters: 1, chats: 1, total: 2 });
    expect(usage.t3).toEqual({ characters: 0, chats: 0, total: 0 });

    const report = computeCleanupReport(
      tags,
      usage,
      ['ch1', 'ch-deleted'],
      new Set(['ch1']),
      true,
    );
    expect(report.unusedTagIds).toEqual(['t2', 't3']);
    expect(report.duplicateGroups).toEqual([{ normalizedName: 'hero', tagIds: ['t1', 't2'] }]);
    expect(report.orphanedChatIds).toEqual(['ch-deleted']);
  });

  test('sorts and groups tags by category order and resolves inherited colors', () => {
    const categories: TagCategory[] = [
      { id: 'cat-rel', name: 'Relation', color: '#ec4899', order: 1, createdAt: 1, updatedAt: 1 },
      { id: 'cat-main', name: 'Main', color: '#6366f1', order: 0, createdAt: 1, updatedAt: 1 },
    ];
    const catsById = new Map(categories.map((c) => [c.id, c]));
    const tags: TagDefinition[] = [
      { id: 't-z', name: 'Zebra', color: null, effectiveColor: '#6366f1', categoryId: null, description: '', createdAt: 1, updatedAt: 1 },
      { id: 't-rel2', name: 'Husband', color: '#10b981', effectiveColor: '#10b981', categoryId: 'cat-rel', description: '', createdAt: 1, updatedAt: 1 },
      { id: 't-rel1', name: 'Childhood Friend', color: null, effectiveColor: '#ec4899', categoryId: 'cat-rel', description: '', createdAt: 1, updatedAt: 1 },
      { id: 't-main2', name: 'OC', color: null, effectiveColor: '#6366f1', categoryId: 'cat-main', description: '', createdAt: 1, updatedAt: 1 },
      { id: 't-main1', name: 'Fanfic', color: null, effectiveColor: '#6366f1', categoryId: 'cat-main', description: '', createdAt: 1, updatedAt: 1 },
    ];

    expect(resolveTagColor(tags[2]!, catsById)).toBe('#ec4899');
    expect(resolveTagColor(tags[1]!, catsById)).toBe('#10b981');

    const groups = groupTagsByCategory(tags, categories);
    expect(groups.map((g) => g.categoryId)).toEqual(['cat-main', 'cat-rel', null]);
    expect(groups[0]!.tags.map((t) => t.name)).toEqual(['Fanfic', 'OC']);
    expect(groups[1]!.tags.map((t) => t.name)).toEqual(['Childhood Friend', 'Husband']);
    expect(groups[2]!.tags.map((t) => t.name)).toEqual(['Zebra']);

    const byNorm = new Map(tags.map((t) => [normalizeTagName(t.name), t]));
    expect(
      sortTagNamesByCategory(['Zebra', 'Husband', 'OC', 'Childhood Friend', 'Fanfic'], byNorm, categories),
    ).toEqual(['Fanfic', 'OC', 'Childhood Friend', 'Husband', 'Zebra']);
  });
});
