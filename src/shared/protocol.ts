export type TagColor = string;

export interface TagCategory {
  id: string;
  name: string;
  /** Hex color override for the category; null uses host/default color. */
  color: TagColor | null;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface TagDefinition {
  id: string;
  name: string;
  /** Explicit per-tag color override; null inherits from its category. */
  color: TagColor | null;
  /** Resolved color (tag override -> category color -> default color). */
  effectiveColor: TagColor;
  /** Assigned category ID, or null if uncategorized. */
  categoryId: string | null;
  description: string;
  createdAt: number;
  updatedAt: number;
}

export interface TaggedCharacterSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  tags: string[]; // Tag names in category-then-alphabetical order (synced with CharacterDTO.tags)
  tagIds: string[]; // Resolved TagDefinition IDs in category-then-alphabetical order
  updatedAt: number;
}

export interface TaggedChatSummary {
  id: string;
  characterId: string;
  characterName: string;
  name: string;
  tagIds: string[];
  updatedAt: number;
}

export interface TagManagerSettings {
  inheritTagsOnFork: boolean;
  dividerSymbol: string;
}

export interface TagUsageCounts {
  characters: number;
  chats: number;
  total: number;
}

export interface TagCleanupReport {
  unusedTagIds: string[];
  duplicateGroups: Array<{
    normalizedName: string;
    tagIds: string[];
  }>;
  orphanedChatIds: string[];
}

export interface TagPermissionsState {
  characters: boolean;
  chats: boolean;
}

export interface TagManagerSnapshot {
  revision: number;
  categories: TagCategory[];
  tags: TagDefinition[];
  characters: TaggedCharacterSummary[];
  chats: TaggedChatSummary[];
  usageByTagId: Record<string, TagUsageCounts>;
  cleanupReport: TagCleanupReport;
  settings: TagManagerSettings;
  hasPreviousLayout: boolean;
  permissions: TagPermissionsState;
}

export interface TagLayoutDraftCategory {
  id: string;
  name: string;
  color: TagColor | null;
  order: number;
}

export interface TagLayoutDraftTag {
  id: string;
  name: string;
  color: TagColor | null;
  categoryId: string | null;
  description?: string;
}

export interface TagLayoutDraft {
  categories: TagLayoutDraftCategory[];
  tags: TagLayoutDraftTag[];
  dividerSymbol: string;
}

export type ItemEntityType = 'character' | 'chat';

export interface ItemTargetRef {
  kind: ItemEntityType;
  id: string;
}

export type TagFilterMode = 'any' | 'all' | 'untagged';

export type EntityFilterKind = 'all' | ItemEntityType;

export type BulkTagAction = 'add' | 'remove' | 'replace';

export type FrontendToBackendMessage =
  | {
      type: 'ltm:get_snapshot';
      requestId: string;
      forceRefresh?: boolean;
    }
  | {
      type: 'ltm:create_tag';
      requestId: string;
      name: string;
      color?: string | null;
      categoryId?: string | null;
      description?: string;
    }
  | {
      type: 'ltm:update_tag';
      requestId: string;
      tagId: string;
      patch: {
        name?: string;
        color?: string | null;
        categoryId?: string | null;
        description?: string;
      };
    }
  | {
      type: 'ltm:delete_tag';
      requestId: string;
      tagId: string;
    }
  | {
      type: 'ltm:delete_all_tags';
      requestId: string;
    }
  | {
      type: 'ltm:apply_layout';
      requestId: string;
      layout: TagLayoutDraft;
    }
  | {
      type: 'ltm:restore_previous_layout';
      requestId: string;
    }
  | {
      type: 'ltm:set_item_tags';
      requestId: string;
      target: ItemTargetRef;
      tagIds: string[];
    }
  | {
      type: 'ltm:toggle_item_tag';
      requestId: string;
      target: ItemTargetRef;
      tagId: string;
      assigned: boolean;
    }
  | {
      type: 'ltm:bulk_update_tags';
      requestId: string;
      targets: ItemTargetRef[];
      tagIds: string[];
      action: BulkTagAction;
    }
  | {
      type: 'ltm:merge_tags';
      requestId: string;
      sourceTagIds: string[];
      targetTagId: string;
    }
  | {
      type: 'ltm:cleanup_tags';
      requestId: string;
      options: {
        deleteUnused?: boolean;
        mergeCaseDuplicates?: boolean;
        pruneOrphanedChats?: boolean;
      };
    }
  | {
      type: 'ltm:update_settings';
      requestId: string;
      settings: Partial<TagManagerSettings>;
    }
  | {
      type: 'ltm:open_quick_tag';
      requestId: string;
      chatId?: string | null;
      characterId?: string | null;
    };

export type BackendToFrontendMessage =
  | {
      type: 'ltm:snapshot';
      requestId?: string;
      snapshot: TagManagerSnapshot;
    }
  | {
      type: 'ltm:action_result';
      requestId: string;
      ok: boolean;
      message?: string;
      snapshot?: TagManagerSnapshot;
    }
  | {
      type: 'ltm:error';
      requestId?: string;
      error: string;
    }
  | {
      type: 'ltm:ui_command';
      command: 'open_manager' | 'open_quick_tag' | 'open_category_manager';
      chatId?: string | null;
      characterId?: string | null;
    };
