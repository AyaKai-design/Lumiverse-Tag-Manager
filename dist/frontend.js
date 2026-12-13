// src/shared/tags-utils.ts
var DEFAULT_TAG_COLOR = "#6366f1";
var DEFAULT_DIVIDER_SYMBOL = "•";
var TAG_COLOR_PALETTE = [
  "#6366f1",
  "#ec4899",
  "#10b981",
  "#f59e0b",
  "#3b82f6",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
  "#f97316",
  "#84cc16",
  "#06b6d4",
  "#a855f7"
];
var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
function normalizeTagName(name) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
function cleanTagDisplayName(name) {
  return name.trim().replace(/\s+/g, " ");
}
function sanitizeTagColor(color, fallbackSeed = "") {
  if (color && HEX_COLOR_RE.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  return pickPaletteColor(fallbackSeed);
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
function pickPaletteColor(seed) {
  let hash = 0;
  for (let i = 0;i < seed.length; i += 1) {
    hash = hash * 31 + seed.charCodeAt(i) >>> 0;
  }
  return TAG_COLOR_PALETTE[hash % TAG_COLOR_PALETTE.length] ?? DEFAULT_TAG_COLOR;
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
function groupTagsByCategory(tags, categories) {
  const sorted = sortTagsByCategory(tags, categories);
  const validCatIds = new Set(categories.map((c) => c.id));
  const groups = [];
  let currentKey = undefined;
  let currentGroup = null;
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
function toBrowseItems(characters, chats) {
  const charItems = characters.map((c) => ({
    kind: "character",
    id: c.id,
    title: c.name,
    subtitle: "Character",
    avatarUrl: c.avatarUrl,
    tagIds: c.tagIds,
    updatedAt: c.updatedAt
  }));
  const chatItems = chats.map((chat) => ({
    kind: "chat",
    id: chat.id,
    title: chat.name || "Untitled Chat",
    subtitle: chat.characterName ? `Chat · ${chat.characterName}` : "Chat",
    avatarUrl: null,
    tagIds: chat.tagIds,
    updatedAt: chat.updatedAt
  }));
  return [...charItems, ...chatItems].sort((a, b) => b.updatedAt - a.updatedAt);
}
function filterBrowseItems(items, tagsById, criteria) {
  const query = criteria.searchQuery.trim().toLowerCase();
  const selectedIds = criteria.selectedTagIds;
  return items.filter((item) => {
    if (criteria.entityKind !== "all" && item.kind !== criteria.entityKind) {
      return false;
    }
    if (criteria.tagFilterMode === "untagged") {
      if (item.tagIds.length > 0)
        return false;
    } else if (selectedIds.length > 0) {
      const itemTagSet = new Set(item.tagIds);
      if (criteria.tagFilterMode === "all") {
        for (const reqId of selectedIds) {
          if (!itemTagSet.has(reqId))
            return false;
        }
      } else {
        let anyMatch = false;
        for (const reqId of selectedIds) {
          if (itemTagSet.has(reqId)) {
            anyMatch = true;
            break;
          }
        }
        if (!anyMatch)
          return false;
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
function getContrastingTextColor(hexColor) {
  if (!HEX_COLOR_RE.test(hexColor))
    return "#ffffff";
  const r = parseInt(hexColor.slice(1, 3), 16);
  const g = parseInt(hexColor.slice(3, 5), 16);
  const b = parseInt(hexColor.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#111827" : "#ffffff";
}

// src/frontend/dom-utils.ts
class DisposerStack {
  items = [];
  disposed = false;
  add(fn) {
    if (!fn)
      return () => {};
    if (this.disposed) {
      try {
        fn();
      } catch {}
      return () => {};
    }
    this.items.push(fn);
    return fn;
  }
  disposeAll() {
    if (this.disposed)
      return;
    this.disposed = true;
    while (this.items.length > 0) {
      const fn = this.items.pop();
      if (!fn)
        continue;
      try {
        fn();
      } catch {}
    }
  }
  get isDisposed() {
    return this.disposed;
  }
}
function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    if (props.className !== undefined)
      node.className = props.className;
    if (props.id !== undefined)
      node.id = props.id;
    if (props.title !== undefined)
      node.title = props.title;
    if (props.ariaLabel !== undefined)
      node.setAttribute("aria-label", props.ariaLabel);
    if (props.role !== undefined)
      node.setAttribute("role", props.role);
    if (props.tabIndex !== undefined)
      node.tabIndex = props.tabIndex;
    if (node instanceof HTMLInputElement || node instanceof HTMLButtonElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) {
      if (props.disabled !== undefined)
        node.disabled = props.disabled;
    }
    if (node instanceof HTMLInputElement || node instanceof HTMLButtonElement) {
      if (props.type !== undefined)
        node.type = props.type;
    }
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
      if (props.placeholder !== undefined)
        node.placeholder = props.placeholder;
    }
    if (node instanceof HTMLLabelElement && props.htmlFor !== undefined) {
      node.htmlFor = props.htmlFor;
    }
    if (props.dataset) {
      for (const [k, v] of Object.entries(props.dataset)) {
        node.dataset[k] = v;
      }
    }
    if (props.style) {
      Object.assign(node.style, props.style);
    }
    if (props.onClick) {
      const handler = props.onClick;
      node.addEventListener("click", (e) => handler(e));
    }
    if (props.onInput)
      node.addEventListener("input", props.onInput);
    if (props.onChange)
      node.addEventListener("change", props.onChange);
    if (props.onKeyDown) {
      const handler = props.onKeyDown;
      node.addEventListener("keydown", (e) => handler(e));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false)
      continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  if (props) {
    if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLOptionElement || node instanceof HTMLTextAreaElement) {
      if (props.value !== undefined)
        node.value = props.value;
    }
    if (node instanceof HTMLInputElement && props.checked !== undefined) {
      node.checked = props.checked;
    }
  }
  return node;
}
function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}
var TAG_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>';

// src/frontend/category-manager.ts
function createDraftFromSnapshot(snap) {
  return {
    categories: snap.categories.map((c, idx) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      order: typeof c.order === "number" ? c.order : idx
    })).sort((a, b) => a.order - b.order),
    tags: snap.tags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      categoryId: t.categoryId,
      description: t.description,
      usageCount: snap.usageByTagId[t.id]?.total ?? 0
    })),
    dividerSymbol: snap.settings.dividerSymbol || DEFAULT_DIVIDER_SYMBOL
  };
}
function createCategoryManagerModalController(ctx, actions) {
  let activeModal = null;
  let latestSnapshot = null;
  let draft = null;
  let errorText = null;
  let tagSearchQuery = "";
  const perCategoryLimit = new Map;
  const CATEGORY_TAGS_PAGE_SIZE = 60;
  const render = () => {
    if (!activeModal)
      return;
    const root = activeModal.root;
    clearChildren(root);
    root.className = "ltm-modal ltm-cat-manager";
    if (!draft || !latestSnapshot) {
      root.appendChild(el("div", { className: "ltm-empty" }, "Loading tag categories..."));
      return;
    }
    const currentDraft = draft;
    const currentSnap = latestSnapshot;
    root.appendChild(el("p", { className: "ltm-cat-help" }, "Create categories, arrange the categories in card order, and rename tags. Tags are alphabetized inside each category. A tag color overrides its category color. Category names stay in this manager; the tag list and character cards show only tags with dividers between groups."));
    if (errorText) {
      root.appendChild(el("div", { className: "ltm-status-bar is-error", role: "alert" }, errorText));
    }
    const newCatInput = el("input", {
      type: "text",
      className: "ltm-input",
      placeholder: "New category name...",
      ariaLabel: "New category name"
    });
    const dividerInput = el("input", {
      type: "text",
      className: "ltm-input",
      value: currentDraft.dividerSymbol,
      placeholder: "Divider",
      ariaLabel: "Group divider symbol",
      title: "Divider symbol shown between tag groups",
      style: { width: "96px" },
      onInput: () => {
        currentDraft.dividerSymbol = dividerInput.value;
      }
    });
    const addCategory = () => {
      const name = cleanTagDisplayName(newCatInput.value);
      if (!name)
        return;
      const norm = normalizeTagName(name);
      if (currentDraft.categories.some((c) => normalizeTagName(c.name) === norm)) {
        errorText = `Category "${name}" already exists.`;
        render();
        return;
      }
      errorText = null;
      currentDraft.categories.push({
        id: `draft-cat-${actions.generateId()}`,
        name,
        color: null,
        order: currentDraft.categories.length
      });
      newCatInput.value = "";
      render();
    };
    newCatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addCategory();
      }
    });
    root.appendChild(el("div", { className: "ltm-cat-topbar" }, el("div", { style: { flex: "1", minWidth: "170px" } }, newCatInput), dividerInput, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary",
      onClick: addCategory
    }, "Add category")));
    const buildTagRows = (categoryId, fallbackColor) => {
      const list = el("div", { className: "ltm-cat-list" });
      const q = tagSearchQuery.trim().toLowerCase();
      const tagsInBucket = currentDraft.tags.filter((t) => {
        if (categoryId === null ? t.categoryId !== null : t.categoryId !== categoryId) {
          return false;
        }
        if (!q)
          return true;
        return t.name.toLowerCase().includes(q) || t.description && t.description.toLowerCase().includes(q);
      }).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      if (tagsInBucket.length === 0) {
        list.appendChild(el("div", { className: "ltm-item-subtitle" }, q ? "No matching tags in this category." : "No tags in this category yet."));
        return list;
      }
      const bucketKey = categoryId ?? "__uncategorized__";
      const limit = perCategoryLimit.get(bucketKey) ?? CATEGORY_TAGS_PAGE_SIZE;
      const shownTags = tagsInBucket.slice(0, limit);
      for (const tag of shownTags) {
        const effectiveHex = sanitizeOptionalHexColor(tag.color) ?? sanitizeOptionalHexColor(fallbackColor) ?? DEFAULT_TAG_COLOR;
        const nameInput = el("input", {
          type: "text",
          className: "ltm-input ltm-input-sm",
          value: tag.name,
          ariaLabel: `Tag name for ${tag.name}`,
          style: { flex: "1", minWidth: "120px" },
          onInput: () => {
            tag.name = nameInput.value;
          }
        });
        const colorPicker = el("input", {
          type: "color",
          className: "ltm-color-picker",
          value: effectiveHex,
          ariaLabel: `Color for tag ${tag.name}`,
          title: tag.color ? "Custom tag color" : "Inheriting category color",
          onInput: () => {
            tag.color = colorPicker.value.toLowerCase();
          }
        });
        const catSelect = el("select", {
          className: "ltm-select",
          ariaLabel: `Category for tag ${tag.name}`,
          style: { width: "auto", minWidth: "120px", minHeight: "30px", fontSize: "12px" },
          value: tag.categoryId ?? "",
          onChange: () => {
            tag.categoryId = catSelect.value || null;
            render();
          }
        }, el("option", { value: "" }, "Uncategorized"), ...currentDraft.categories.map((cat) => el("option", { value: cat.id }, cat.name)));
        const descInput = el("input", {
          type: "text",
          className: "ltm-input ltm-input-sm",
          value: tag.description ?? "",
          placeholder: "Add a short description for this tag...",
          ariaLabel: `Description for tag ${tag.name}`,
          onInput: () => {
            tag.description = descInput.value;
          }
        });
        list.appendChild(el("div", { className: "ltm-cat-tag-row" }, el("div", { className: "ltm-cat-tag-main" }, nameInput, el("span", { className: "ltm-cat-tag-count", title: "Assigned items" }, String(tag.usageCount)), colorPicker, el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          title: "Reset to category color",
          onClick: () => {
            tag.color = null;
            render();
          }
        }, categoryId === null ? "Default" : "Use category"), catSelect, el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-danger ltm-btn-sm",
          ariaLabel: `Delete tag ${tag.name}`,
          title: `Delete ${tag.name}`,
          onClick: () => {
            currentDraft.tags = currentDraft.tags.filter((t) => t.id !== tag.id);
            render();
          }
        }, "×")), descInput));
      }
      if (tagsInBucket.length > shownTags.length) {
        list.appendChild(el("div", { className: "ltm-load-more" }, el("span", { className: "ltm-item-subtitle" }, `Showing ${shownTags.length} of ${tagsInBucket.length} tags`), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          onClick: () => {
            perCategoryLimit.set(bucketKey, limit + CATEGORY_TAGS_PAGE_SIZE);
            render();
          }
        }, "Show more")));
      }
      return list;
    };
    const buildAddTagRow = (categoryId) => {
      const addInput = el("input", {
        type: "text",
        className: "ltm-input ltm-input-sm",
        placeholder: categoryId === null ? "Add an uncategorized tag..." : "Add a tag to this category...",
        ariaLabel: "Add tag to category"
      });
      const addTag = () => {
        const clean = cleanTagDisplayName(addInput.value);
        if (!clean)
          return;
        const norm = normalizeTagName(clean);
        const existing = currentDraft.tags.find((t) => normalizeTagName(t.name) === norm);
        if (existing) {
          existing.categoryId = categoryId;
          errorText = null;
          addInput.value = "";
          render();
          return;
        }
        errorText = null;
        currentDraft.tags.push({
          id: `draft-tag-${actions.generateId()}`,
          name: clean,
          color: null,
          categoryId,
          description: "",
          usageCount: 0
        });
        addInput.value = "";
        render();
      };
      addInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addTag();
        }
      });
      return el("div", { className: "ltm-row" }, el("div", { style: { flex: "1", minWidth: "150px" } }, addInput), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: addTag
      }, "Add tag"));
    };
    const catsContainer = el("div", { className: "ltm-cat-list" });
    const renderCategoryCards = () => {
      clearChildren(catsContainer);
      currentDraft.categories.forEach((cat, idx) => {
        const catColorHex = sanitizeOptionalHexColor(cat.color) ?? DEFAULT_TAG_COLOR;
        const catNameInput = el("input", {
          type: "text",
          className: "ltm-input ltm-input-sm",
          value: cat.name,
          ariaLabel: `Category name ${cat.name}`,
          style: { flex: "1", minWidth: "120px" },
          onInput: () => {
            cat.name = catNameInput.value;
          }
        });
        const catColorPicker = el("input", {
          type: "color",
          className: "ltm-color-picker",
          value: catColorHex,
          ariaLabel: `Category color for ${cat.name}`,
          onInput: () => {
            cat.color = catColorPicker.value.toLowerCase();
            render();
          }
        });
        const moveCategory = (delta) => {
          const swapIdx = idx + delta;
          if (swapIdx < 0 || swapIdx >= currentDraft.categories.length)
            return;
          const other = currentDraft.categories[swapIdx];
          currentDraft.categories[swapIdx] = cat;
          currentDraft.categories[idx] = other;
          currentDraft.categories.forEach((c, order) => {
            c.order = order;
          });
          render();
        };
        const card = el("section", { className: "ltm-cat-card" }, el("div", { className: "ltm-cat-head" }, catNameInput, catColorPicker, el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          onClick: () => {
            cat.color = null;
            render();
          }
        }, "Default"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          disabled: idx === 0,
          onClick: () => moveCategory(-1)
        }, "↑ Category"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          disabled: idx === currentDraft.categories.length - 1,
          onClick: () => moveCategory(1)
        }, "↓ Category"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-danger ltm-btn-sm",
          onClick: () => {
            currentDraft.tags = currentDraft.tags.filter((t) => t.categoryId !== cat.id);
            render();
          }
        }, "Delete all tags here"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-danger ltm-btn-sm",
          onClick: () => {
            currentDraft.categories = currentDraft.categories.filter((c) => c.id !== cat.id);
            currentDraft.categories.forEach((c, order) => {
              c.order = order;
            });
            for (const t of currentDraft.tags) {
              if (t.categoryId === cat.id)
                t.categoryId = null;
            }
            render();
          }
        }, "Delete category")), buildAddTagRow(cat.id), buildTagRows(cat.id, catColorHex));
        catsContainer.appendChild(card);
      });
      const uncategorizedTags = currentDraft.tags.filter((t) => t.categoryId === null);
      if (uncategorizedTags.length > 0 || currentDraft.categories.length === 0) {
        catsContainer.appendChild(el("section", { className: "ltm-cat-card" }, el("div", { className: "ltm-row-between" }, el("strong", null, "Uncategorized"), uncategorizedTags.length > 0 ? el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-danger ltm-btn-sm",
          onClick: () => {
            currentDraft.tags = currentDraft.tags.filter((t) => t.categoryId !== null);
            render();
          }
        }, "Delete all tags here") : null), buildAddTagRow(null), buildTagRows(null, DEFAULT_TAG_COLOR)));
      }
    };
    if (currentDraft.tags.length > 10 || tagSearchQuery.length > 0) {
      const searchTagsInput = el("input", {
        type: "search",
        className: "ltm-input ltm-input-sm",
        value: tagSearchQuery,
        placeholder: "Filter tags in manager...",
        ariaLabel: "Filter tags in category manager",
        onInput: () => {
          tagSearchQuery = searchTagsInput.value;
          perCategoryLimit.clear();
          renderCategoryCards();
        }
      });
      root.appendChild(searchTagsInput);
    }
    renderCategoryCards();
    root.appendChild(catsContainer);
    root.appendChild(el("div", { className: "ltm-cat-footer" }, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-danger ltm-btn-sm",
      disabled: currentDraft.tags.length === 0,
      onClick: async () => {
        const { confirmed } = await ctx.ui.showConfirm({
          title: "Delete All Tags",
          message: 'Remove every tag from all characters and chats? You can undo this afterward with "Restore previous layout".',
          variant: "danger",
          confirmLabel: "Delete All Tags"
        });
        if (confirmed) {
          await actions.onDeleteAllTags();
        }
      }
    }, "Delete all tags"), el("div", { className: "ltm-row" }, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      disabled: !currentSnap.hasPreviousLayout,
      onClick: async () => {
        const { confirmed } = await ctx.ui.showConfirm({
          title: "Restore Previous Layout",
          message: "Restore the categories, tag order, colors, and divider from your previous saved layout?",
          variant: "warning",
          confirmLabel: "Restore"
        });
        if (confirmed) {
          await actions.onRestorePreviousLayout();
        }
      }
    }, "Restore previous layout"), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        activeModal?.dismiss();
      }
    }, "Cancel"), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary ltm-btn-sm",
      onClick: async () => {
        const catNames = new Set;
        for (const c of currentDraft.categories) {
          const clean = cleanTagDisplayName(c.name);
          if (!clean) {
            errorText = "Category name cannot be empty.";
            render();
            return;
          }
          const norm = normalizeTagName(clean);
          if (catNames.has(norm)) {
            errorText = `Duplicate category name "${clean}".`;
            render();
            return;
          }
          catNames.add(norm);
        }
        const tagNames = new Set;
        for (const t of currentDraft.tags) {
          const clean = cleanTagDisplayName(t.name);
          if (!clean) {
            errorText = "Tag name cannot be empty.";
            render();
            return;
          }
          const norm = normalizeTagName(clean);
          if (tagNames.has(norm)) {
            errorText = `Duplicate tag name "${clean}".`;
            render();
            return;
          }
          tagNames.add(norm);
        }
        errorText = null;
        const payload = {
          categories: currentDraft.categories.map((c, order) => ({
            id: c.id,
            name: cleanTagDisplayName(c.name),
            color: sanitizeOptionalHexColor(c.color),
            order
          })),
          tags: currentDraft.tags.map((t) => ({
            id: t.id,
            name: cleanTagDisplayName(t.name),
            color: sanitizeOptionalHexColor(t.color),
            categoryId: t.categoryId,
            description: t.description
          })),
          dividerSymbol: sanitizeDividerSymbol(currentDraft.dividerSymbol)
        };
        await actions.onApplyLayout(payload);
        activeModal?.dismiss();
      }
    }, "Save & apply"))));
  };
  return {
    open(snapshot) {
      latestSnapshot = snapshot;
      draft = snapshot ? createDraftFromSnapshot(snapshot) : null;
      errorText = null;
      tagSearchQuery = "";
      perCategoryLimit.clear();
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }
      const modal = ctx.ui.showModal({
        title: "Manage tag categories",
        width: 760,
        maxHeight: 680
      });
      activeModal = modal;
      modal.onDismiss(() => {
        if (activeModal === modal) {
          activeModal = null;
          draft = null;
          errorText = null;
        }
      });
      render();
    },
    updateSnapshot(snapshot) {
      latestSnapshot = snapshot;
      if (activeModal) {
        draft = createDraftFromSnapshot(snapshot);
        render();
      }
    },
    close() {
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
        draft = null;
      }
    }
  };
}

// src/frontend/tag-list.ts
function formatTagTooltip(tag) {
  return tag.description ? `${tag.name} — ${tag.description}` : tag.name;
}
function createTagPill(tag, onRemove) {
  const color = tag.effectiveColor;
  const fg = getContrastingTextColor(color);
  return el("span", {
    className: "ltm-tag-pill",
    style: {
      backgroundColor: color,
      color: fg
    },
    title: formatTagTooltip(tag)
  }, el("span", { className: "ltm-tag-pill-name" }, tag.name), onRemove ? el("button", {
    type: "button",
    className: "ltm-tag-pill-remove",
    ariaLabel: `Remove tag ${tag.name}`,
    title: `Remove ${tag.name}`,
    onClick: (e) => {
      e.stopPropagation();
      onRemove();
    }
  }, "×") : null);
}
function renderGroupedTagPills(itemTagIds, tagsById, categories, dividerSymbol, onRemoveTag) {
  const wrap = el("div", { className: "ltm-taglist-flow" });
  const itemTags = itemTagIds.map((id) => tagsById.get(id)).filter((t) => Boolean(t));
  if (itemTags.length === 0) {
    wrap.appendChild(el("span", { className: "ltm-item-subtitle" }, "Untagged"));
    return wrap;
  }
  const groups = groupTagsByCategory(itemTags, categories);
  const symbol = sanitizeDividerSymbol(dividerSymbol);
  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      wrap.appendChild(el("span", { className: "ltm-divider", ariaLabel: "Category divider" }, symbol));
    }
    for (const tag of group.tags) {
      wrap.appendChild(createTagPill(tag, onRemoveTag ? () => onRemoveTag(tag.id) : null));
    }
  });
  return wrap;
}

class TagListWidget {
  callbacks;
  element;
  hidden = false;
  expanded = false;
  tagFilterQuery = "";
  lastState = null;
  headerButtonsArea;
  bodyArea;
  searchWrap;
  searchInput;
  activeRow;
  flowWrap;
  descArea;
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.element = el("div", { className: "ltm-taglist" });
    this.headerButtonsArea = el("div", { className: "ltm-row" });
    this.element.appendChild(el("div", { className: "ltm-taglist-header" }, el("h3", { className: "ltm-taglist-title" }, "Tag List"), this.headerButtonsArea));
    this.bodyArea = el("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } });
    this.searchInput = el("input", {
      type: "search",
      className: "ltm-input ltm-input-sm",
      placeholder: "Filter tags...",
      ariaLabel: "Filter tag list",
      onInput: () => {
        this.tagFilterQuery = this.searchInput.value;
        this.renderDynamic();
      }
    });
    this.searchWrap = el("div", null, this.searchInput);
    this.activeRow = el("div", { className: "ltm-filter-pills" });
    this.flowWrap = el("div");
    this.descArea = el("div");
    this.bodyArea.appendChild(this.searchWrap);
    this.bodyArea.appendChild(this.activeRow);
    this.bodyArea.appendChild(this.flowWrap);
    this.bodyArea.appendChild(this.descArea);
    this.element.appendChild(this.bodyArea);
  }
  update(state) {
    this.lastState = state;
    this.renderHeader(state);
    this.renderDynamic();
  }
  isHidden() {
    return this.hidden;
  }
  renderHeader(state) {
    clearChildren(this.headerButtonsArea);
    if (state.showClear) {
      this.headerButtonsArea.appendChild(el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          this.tagFilterQuery = "";
          this.searchInput.value = "";
          this.callbacks.onClearSelection?.();
        }
      }, "Clear"));
    }
    if (!this.hidden && state.tags.length > 8) {
      this.headerButtonsArea.appendChild(el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          this.expanded = !this.expanded;
          this.renderHeader(state);
          this.renderDynamic();
        }
      }, this.expanded ? "Compact" : "Expand"));
    }
    this.headerButtonsArea.appendChild(el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        this.hidden = !this.hidden;
        this.renderHeader(state);
        this.renderDynamic();
        this.callbacks.onVisibilityChange?.(this.hidden);
      }
    }, this.hidden ? "Show" : "Hide"));
    this.headerButtonsArea.appendChild(el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: this.callbacks.onManageTags
    }, "Manage tags"));
  }
  renderDynamic() {
    const state = this.lastState;
    if (!state)
      return;
    this.bodyArea.style.display = this.hidden ? "none" : "flex";
    if (this.hidden) {
      clearChildren(this.activeRow);
      clearChildren(this.flowWrap);
      clearChildren(this.descArea);
      return;
    }
    const showSearch = state.tags.length > 10 || this.tagFilterQuery.length > 0;
    this.searchWrap.style.display = showSearch ? "block" : "none";
    const tagsById = new Map(state.tags.map((t) => [t.id, t]));
    clearChildren(this.activeRow);
    const selectedWithDesc = [];
    if (state.selectedTagIds.size > 0 && state.tags.length > 10) {
      this.activeRow.style.display = "flex";
      this.activeRow.appendChild(el("span", { className: "ltm-item-subtitle" }, "Active:"));
      for (const id of state.selectedTagIds) {
        const tag = tagsById.get(id);
        if (!tag)
          continue;
        this.activeRow.appendChild(createTagPill(tag, () => this.callbacks.onToggleTag(tag.id)));
      }
    } else {
      this.activeRow.style.display = "none";
    }
    clearChildren(this.flowWrap);
    this.flowWrap.className = `ltm-taglist-flow ltm-taglist-scroll ${this.expanded ? "is-expanded" : ""}`;
    if (state.tags.length === 0) {
      this.flowWrap.appendChild(el("span", { className: "ltm-item-subtitle" }, 'No tags yet. Click "Manage tags" to create categories and tags.'));
      clearChildren(this.descArea);
      return;
    }
    const q = this.tagFilterQuery.trim().toLowerCase();
    const visibleTags = q ? state.tags.filter((t) => t.name.toLowerCase().includes(q) || t.description && t.description.toLowerCase().includes(q)) : state.tags;
    for (const id of state.selectedTagIds) {
      const tag = tagsById.get(id);
      if (tag && tag.description)
        selectedWithDesc.push(tag);
    }
    if (visibleTags.length === 0) {
      this.flowWrap.appendChild(el("span", { className: "ltm-item-subtitle" }, "No tags match your filter."));
    } else {
      const groups = groupTagsByCategory(visibleTags, state.categories);
      const symbol = sanitizeDividerSymbol(state.dividerSymbol);
      groups.forEach((group, groupIndex) => {
        if (groupIndex > 0) {
          this.flowWrap.appendChild(el("span", { className: "ltm-divider", ariaLabel: "Category divider" }, symbol));
        }
        for (const tag of group.tags) {
          const selected = state.selectedTagIds.has(tag.id);
          const bg = selected ? "var(--ltm-bg)" : tag.effectiveColor;
          const fg = selected ? "var(--ltm-text)" : getContrastingTextColor(tag.effectiveColor);
          this.flowWrap.appendChild(el("button", {
            type: "button",
            className: `ltm-taglist-pill ${selected ? "is-selected" : ""}`,
            disabled: state.disabled,
            title: formatTagTooltip(tag),
            style: {
              backgroundColor: bg,
              color: fg
            },
            onClick: () => this.callbacks.onToggleTag(tag.id)
          }, tag.name));
        }
      });
    }
    clearChildren(this.descArea);
    if (selectedWithDesc.length > 0) {
      const descBox = el("div", { className: "ltm-desc-preview" });
      for (const tag of selectedWithDesc) {
        descBox.appendChild(el("div", null, el("strong", null, `${tag.name}: `), tag.description));
      }
      this.descArea.appendChild(descBox);
    }
  }
}

// src/frontend/quick-tag-modal.ts
function buildTargetTagSection(opts) {
  const section = el("section", { className: "ltm-card" });
  const assignedSet = new Set(opts.assignedTagIds);
  const tagsById = new Map(opts.tags.map((t) => [t.id, t]));
  const header = el("div", { className: "ltm-row-between" }, el("div", null, el("div", { className: "ltm-item-title" }, opts.title), opts.subtitle ? el("div", { className: "ltm-item-subtitle" }, opts.subtitle) : null), el("span", { className: "ltm-item-subtitle" }, `${opts.assignedTagIds.length} assigned`));
  section.appendChild(header);
  if (opts.disabledReason) {
    section.appendChild(el("div", { className: "ltm-status-bar" }, opts.disabledReason));
    return section;
  }
  const assignedRow = el("div", { className: "ltm-filter-pills" });
  const assignedWithDesc = [];
  if (opts.assignedTagIds.length === 0) {
    assignedRow.appendChild(el("span", { className: "ltm-item-subtitle" }, "No tags assigned yet."));
  } else {
    for (const tagId of opts.assignedTagIds) {
      const tag = tagsById.get(tagId);
      if (!tag)
        continue;
      if (tag.description) {
        assignedWithDesc.push(tag);
      }
      assignedRow.appendChild(createTagPill(tag, () => {
        opts.onToggleTag(opts.target, tag.id, false);
      }));
    }
  }
  section.appendChild(assignedRow);
  if (assignedWithDesc.length > 0) {
    const descBox = el("div", { className: "ltm-desc-preview" });
    for (const tag of assignedWithDesc) {
      descBox.appendChild(el("div", null, el("strong", null, `${tag.name}: `), tag.description));
    }
    section.appendChild(descBox);
  }
  const toggleWrap = el("div", { className: "ltm-filter-pills ltm-chip-scroll" });
  let filterText = "";
  const renderToggleChips = () => {
    clearChildren(toggleWrap);
    if (opts.tags.length === 0) {
      toggleWrap.appendChild(el("span", { className: "ltm-item-subtitle" }, "Create your first tag below."));
      return;
    }
    const q = filterText.trim().toLowerCase();
    const visible = q ? opts.tags.filter((t) => t.name.toLowerCase().includes(q) || t.description && t.description.toLowerCase().includes(q)) : opts.tags;
    if (visible.length === 0) {
      toggleWrap.appendChild(el("span", { className: "ltm-item-subtitle" }, "No tags match your filter."));
      return;
    }
    for (const tag of visible) {
      const isSelected = assignedSet.has(tag.id);
      toggleWrap.appendChild(el("button", {
        type: "button",
        className: `ltm-chip-btn ${isSelected ? "is-selected" : ""}`,
        ariaLabel: `${isSelected ? "Remove" : "Add"} tag ${tag.name}`,
        title: formatTagTooltip(tag),
        onClick: () => {
          opts.onToggleTag(opts.target, tag.id, !isSelected);
        }
      }, el("span", {
        className: "ltm-swatch",
        style: { backgroundColor: tag.effectiveColor }
      }), tag.name));
    }
  };
  if (opts.tags.length > 12) {
    const filterInput = el("input", {
      type: "search",
      className: "ltm-input ltm-input-sm",
      placeholder: "Filter tags...",
      ariaLabel: `Filter tags for ${opts.title}`,
      onInput: () => {
        filterText = filterInput.value;
        renderToggleChips();
      }
    });
    section.appendChild(filterInput);
  }
  renderToggleChips();
  section.appendChild(toggleWrap);
  const createInput = el("input", {
    type: "text",
    className: "ltm-input ltm-input-sm",
    placeholder: "Create & attach new tag...",
    ariaLabel: `Create new tag for ${opts.title}`
  });
  const submitNewTag = () => {
    const val = createInput.value.trim();
    if (!val)
      return;
    createInput.value = "";
    opts.onCreateAndAssign(opts.target, val, pickPaletteColor(val));
  };
  createInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitNewTag();
    }
  });
  const createRow = el("div", { className: "ltm-row" }, el("div", { style: { flex: "1", minWidth: "140px" } }, createInput), el("button", {
    type: "button",
    className: "ltm-btn ltm-btn-primary ltm-btn-sm",
    onClick: submitNewTag
  }, "+ Add"));
  section.appendChild(createRow);
  return section;
}
function createQuickTagModalController(ctx, actions) {
  let activeModal = null;
  let currentChatId = null;
  let currentCharacterId = null;
  let latestSnapshot = null;
  const renderBody = () => {
    if (!activeModal)
      return;
    const root = activeModal.root;
    clearChildren(root);
    root.className = "ltm-modal";
    const snap = latestSnapshot;
    if (!snap) {
      root.appendChild(el("div", { className: "ltm-empty" }, "Loading tags..."));
      return;
    }
    const missing = [];
    if (!snap.permissions.characters)
      missing.push("characters");
    if (!snap.permissions.chats)
      missing.push("chats");
    if (missing.length > 0) {
      root.appendChild(el("div", { className: "ltm-banner" }, el("span", null, `Missing permissions: ${missing.join(", ")}`), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-primary ltm-btn-sm",
        onClick: () => {
          actions.onRequestPermissions(missing);
        }
      }, "Grant Permissions")));
    }
    let renderedAny = false;
    if (currentChatId) {
      const chat = snap.chats.find((c) => c.id === currentChatId);
      renderedAny = true;
      root.appendChild(buildTargetTagSection({
        title: chat ? chat.name || "Untitled Chat" : "Active Chat",
        subtitle: chat?.characterName ? `Chat · ${chat.characterName}` : "Current Chat",
        target: { kind: "chat", id: currentChatId },
        assignedTagIds: chat?.tagIds ?? [],
        tags: snap.tags,
        disabledReason: !snap.permissions.chats ? 'Grant "chats" permission to tag chats.' : null,
        onToggleTag: actions.onToggleTag,
        onCreateAndAssign: actions.onCreateAndAssign
      }));
    }
    if (currentCharacterId) {
      const char = snap.characters.find((c) => c.id === currentCharacterId);
      renderedAny = true;
      root.appendChild(buildTargetTagSection({
        title: char ? char.name : "Active Character",
        subtitle: "Character Card",
        target: { kind: "character", id: currentCharacterId },
        assignedTagIds: char?.tagIds ?? [],
        tags: snap.tags,
        disabledReason: !snap.permissions.characters ? 'Grant "characters" permission to tag characters.' : null,
        onToggleTag: actions.onToggleTag,
        onCreateAndAssign: actions.onCreateAndAssign
      }));
    }
    if (!renderedAny) {
      root.appendChild(el("div", { className: "ltm-empty" }, "No active chat or character selected. Open the full Tag Manager to browse and organize your library."));
    }
    root.appendChild(el("div", { className: "ltm-row-between" }, el("span", { className: "ltm-item-subtitle" }, `${snap.tags.length} total tags`), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        activeModal?.dismiss();
        actions.onOpenFullManager();
      }
    }, "Open Full Tag Manager")));
  };
  return {
    open({ chatId, characterId, getSnapshot }) {
      currentChatId = chatId;
      currentCharacterId = characterId;
      latestSnapshot = getSnapshot();
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }
      const modal = ctx.ui.showModal({
        title: "Quick Tag",
        width: 460,
        maxHeight: 560
      });
      activeModal = modal;
      modal.onDismiss(() => {
        if (activeModal === modal) {
          activeModal = null;
        }
      });
      renderBody();
    },
    update(snapshot) {
      latestSnapshot = snapshot;
      if (activeModal) {
        renderBody();
      }
    },
    close() {
      if (activeModal) {
        activeModal.dismiss();
        activeModal = null;
      }
    }
  };
}

// src/frontend/inline-controls.ts
var LANDING_RESULTS_PAGE_SIZE = 30;
function createInlineControls(ctx, options) {
  let latestSnapshot = null;
  let landingContainer = null;
  let landingMountAttempted = false;
  let landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
  const landingSelectedTagIds = new Set;
  let landingResultsBox = null;
  const landingTagList = new TagListWidget({
    onToggleTag: (tagId) => {
      if (landingSelectedTagIds.has(tagId)) {
        landingSelectedTagIds.delete(tagId);
      } else {
        landingSelectedTagIds.add(tagId);
      }
      landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
      renderLandingTagList();
    },
    onManageTags: options.onOpenCategoryManager,
    onClearSelection: () => {
      landingSelectedTagIds.clear();
      landingVisibleLimit = LANDING_RESULTS_PAGE_SIZE;
      renderLandingTagList();
    },
    onVisibilityChange: () => {
      if (latestSnapshot)
        renderLandingResults(latestSnapshot);
    }
  });
  let inputBarAction = null;
  let inputBarClickUnsub = null;
  let charEditorTab = null;
  let charEditorUnsub = null;
  let charTabActivateUnsub = null;
  let disposed = false;
  const tryMount = (point, current) => {
    if (disposed)
      return null;
    if (current && current.isConnected)
      return current;
    if (typeof ctx.ui.mount !== "function")
      return null;
    try {
      return ctx.ui.mount(point) ?? null;
    } catch {
      return null;
    }
  };
  const syncInputBarAction = () => {
    if (disposed || !inputBarAction)
      return;
    const { chatId, characterId } = ctx.getActiveChat();
    const hasTarget = Boolean(chatId || characterId);
    inputBarAction.setEnabled(hasTarget);
    if (!hasTarget) {
      inputBarAction.setLabel("Chat Tags");
      inputBarAction.setSubtitle("Open a chat to quick-tag it");
      return;
    }
    const snap = latestSnapshot;
    const chatTags = snap && chatId ? snap.chats.find((c) => c.id === chatId)?.tagIds ?? [] : [];
    const charTags = snap && characterId ? snap.characters.find((c) => c.id === characterId)?.tagIds ?? [] : [];
    const combinedIds = chatTags.length > 0 ? chatTags : charTags;
    if (!snap || combinedIds.length === 0) {
      inputBarAction.setLabel("Chat Tags");
      inputBarAction.setSubtitle("Add or edit tags for this chat & character");
      return;
    }
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const names = combinedIds.map((id) => tagsById.get(id)?.name).filter((name) => Boolean(name));
    const preview = names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} +${names.length - 3}`;
    inputBarAction.setLabel(`Chat Tags (${combinedIds.length})`);
    inputBarAction.setSubtitle(preview || `${combinedIds.length} tag(s) assigned`);
  };
  const renderLandingResults = (snap) => {
    if (!landingResultsBox)
      return;
    clearChildren(landingResultsBox);
    if (landingTagList.isHidden() || landingSelectedTagIds.size === 0) {
      landingResultsBox.style.display = "none";
      return;
    }
    landingResultsBox.style.display = "flex";
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const items = filterBrowseItems(toBrowseItems(snap.characters, []), tagsById, {
      entityKind: "character",
      tagFilterMode: "all",
      selectedTagIds: Array.from(landingSelectedTagIds),
      searchQuery: ""
    });
    if (items.length === 0) {
      landingResultsBox.appendChild(el("div", { className: "ltm-empty" }, "No characters match all selected tags."));
      return;
    }
    const shown = items.slice(0, landingVisibleLimit);
    for (const item of shown) {
      landingResultsBox.appendChild(el("div", { className: "ltm-item-card" }, el("div", { className: "ltm-row-between" }, el("strong", null, item.title), el("span", { className: "ltm-item-subtitle" }, `${item.tagIds.length} tag(s)`)), renderGroupedTagPills(item.tagIds, tagsById, snap.categories, snap.settings.dividerSymbol)));
    }
    if (items.length > shown.length) {
      landingResultsBox.appendChild(el("div", { className: "ltm-load-more" }, el("span", { className: "ltm-item-subtitle" }, `Showing ${shown.length} of ${items.length} characters`), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          landingVisibleLimit += LANDING_RESULTS_PAGE_SIZE;
          renderLandingResults(snap);
        }
      }, "Show more")));
    }
  };
  const renderLandingTagList = () => {
    if (disposed || !landingContainer)
      return;
    const snap = latestSnapshot;
    if (!snap)
      return;
    const validIds = new Set(snap.tags.map((t) => t.id));
    for (const id of Array.from(landingSelectedTagIds)) {
      if (!validIds.has(id))
        landingSelectedTagIds.delete(id);
    }
    if (!landingResultsBox || !landingContainer.contains(landingTagList.element)) {
      clearChildren(landingContainer);
      landingResultsBox = el("div", { className: "ltm-item-list" });
      const wrap = el("div", { className: "ltm-landing-wrap" }, landingTagList.element, landingResultsBox);
      landingContainer.appendChild(wrap);
    }
    landingTagList.update({
      tags: snap.tags,
      categories: snap.categories,
      dividerSymbol: snap.settings.dividerSymbol,
      selectedTagIds: landingSelectedTagIds,
      showClear: landingSelectedTagIds.size > 0
    });
    renderLandingResults(snap);
  };
  const ensureMounts = () => {
    const nextLanding = tryMount("landing_characters", landingContainer);
    landingMountAttempted = true;
    if (nextLanding !== landingContainer) {
      landingContainer = nextLanding;
      renderLandingTagList();
    }
  };
  const renderCharacterEditorTab = (state) => {
    if (disposed || !charEditorTab)
      return;
    const root = charEditorTab.root;
    clearChildren(root);
    root.className = "ltm-char-tab";
    const editorState = state ?? ctx.ui.characterEditor?.getState();
    if (!editorState?.open || !editorState.characterId) {
      root.appendChild(el("div", { className: "ltm-empty" }, "Select a character to edit its tags."));
      return;
    }
    const snap = latestSnapshot;
    if (!snap) {
      root.appendChild(el("div", { className: "ltm-empty" }, "Loading tags..."));
      return;
    }
    if (!snap.permissions.characters) {
      root.appendChild(el("div", { className: "ltm-banner" }, el("span", null, 'Grant "characters" permission to edit character tags.'), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-primary ltm-btn-sm",
        onClick: () => {
          options.onRequestPermissions(["characters"]);
        }
      }, "Grant Permission")));
      return;
    }
    const char = snap.characters.find((c) => c.id === editorState.characterId);
    root.appendChild(buildTargetTagSection({
      title: char ? char.name : "Character Tags",
      subtitle: "Synced in category order with character card tags",
      target: { kind: "character", id: editorState.characterId },
      assignedTagIds: char?.tagIds ?? [],
      tags: snap.tags,
      onToggleTag: options.onToggleTag,
      onCreateAndAssign: options.onCreateAndAssign
    }));
  };
  if (typeof ctx.ui.registerInputBarAction === "function") {
    try {
      inputBarAction = ctx.ui.registerInputBarAction({
        id: "quick-tag-chat",
        label: "Chat Tags",
        subtitle: "Add or edit tags for this chat & character",
        iconSvg: TAG_ICON_SVG,
        enabled: true
      });
      inputBarClickUnsub = inputBarAction.onClick(() => {
        options.onOpenQuickTag();
      });
      syncInputBarAction();
    } catch {
      inputBarAction = null;
    }
  }
  ensureMounts();
  if (typeof ctx.ui.registerCharacterEditorTab === "function") {
    try {
      charEditorTab = ctx.ui.registerCharacterEditorTab({
        id: "character-tags",
        title: "Tags",
        guide: {
          title: "Character Tags",
          markdown: "Assign, remove, or create colored tags for this character. Changes sync directly to the character card in category order."
        }
      });
      charTabActivateUnsub = charEditorTab.onActivate(() => {
        renderCharacterEditorTab();
      });
      if (ctx.ui.characterEditor) {
        charEditorUnsub = ctx.ui.characterEditor.onChange((state) => {
          renderCharacterEditorTab(state);
        });
      }
      renderCharacterEditorTab();
    } catch {
      charEditorTab = null;
    }
  }
  return {
    updateSnapshot(snapshot) {
      latestSnapshot = snapshot;
      if (!landingContainer && !landingMountAttempted) {
        ensureMounts();
      }
      syncInputBarAction();
      renderLandingTagList();
      renderCharacterEditorTab();
    },
    refreshActiveContext() {
      ensureMounts();
      syncInputBarAction();
      renderLandingTagList();
    },
    ensureHeaderMounted: ensureMounts,
    destroy() {
      if (disposed)
        return;
      disposed = true;
      inputBarClickUnsub?.();
      inputBarAction?.destroy();
      inputBarAction = null;
      charTabActivateUnsub?.();
      charEditorUnsub?.();
      charEditorTab?.destroy();
      if (landingContainer) {
        clearChildren(landingContainer);
        landingContainer = null;
      }
    }
  };
}

// src/frontend/styles.ts
var TAG_MANAGER_CSS = `
.ltm-root {
  --ltm-bg: var(--lumiverse-bg, #13141a);
  --ltm-surface: var(--lumiverse-bg-elevated, #1b1d26);
  --ltm-surface-hover: var(--lumiverse-surface-hover, rgba(255, 255, 255, 0.06));
  --ltm-border: var(--lumiverse-border, rgba(255, 255, 255, 0.12));
  --ltm-text: var(--lumiverse-text, #f3f4f6);
  --ltm-muted: var(--lumiverse-text-muted, #9ca3af);
  --ltm-primary: var(--lumiverse-primary, #6366f1);
  --ltm-danger: var(--lumiverse-danger, #ef4444);
  --ltm-warning: var(--lumiverse-warning, #f59e0b);
  --ltm-success: var(--lumiverse-success, #10b981);
  --ltm-radius: var(--lumiverse-radius, 10px);
  --ltm-keyboard-inset: 0px;

  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--ltm-text);
  font-size: 13px;
  line-height: 1.45;
  padding: calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(var(--ltm-keyboard-inset) + 14px);
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
}

.ltm-root *,
.ltm-modal *,
.ltm-char-tab * {
  box-sizing: border-box;
}

.ltm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ltm-tabs {
  display: inline-flex;
  background: var(--ltm-surface);
  border: 1px solid var(--ltm-border);
  border-radius: 9px;
  padding: 3px;
  gap: 3px;
}

.ltm-tab-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ltm-muted);
  padding: 6px 11px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background 140ms ease, color 140ms ease;
}

.ltm-tab-btn:hover {
  color: var(--ltm-text);
  background: var(--ltm-surface-hover);
}

.ltm-tab-btn.is-active {
  background: var(--ltm-primary);
  color: #ffffff;
}

.ltm-tab-btn:focus-visible,
.ltm-btn:focus-visible,
.ltm-chip-btn:focus-visible,
.ltm-input:focus-visible,
.ltm-select:focus-visible {
  outline: 2px solid var(--ltm-primary);
  outline-offset: 2px;
}

.ltm-count-pill {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
}

.ltm-btn {
  appearance: none;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-surface);
  color: var(--ltm-text);
  padding: 6px 10px;
  min-height: 32px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 140ms ease, border-color 140ms ease, opacity 140ms ease;
}

.ltm-btn:hover:not(:disabled) {
  background: var(--ltm-surface-hover);
  border-color: var(--ltm-primary);
}

.ltm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ltm-btn-primary {
  background: var(--ltm-primary);
  border-color: var(--ltm-primary);
  color: #ffffff;
}

.ltm-btn-primary:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--ltm-primary);
}

.ltm-btn-danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.ltm-btn-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.16);
  border-color: var(--ltm-danger);
}

.ltm-btn-sm {
  min-height: 26px;
  padding: 3px 8px;
  font-size: 11px;
  border-radius: 6px;
}

.ltm-input,
.ltm-select {
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-bg);
  color: var(--ltm-text);
  font-size: 13px;
}

.ltm-input-sm {
  min-height: 30px;
  padding: 4px 8px;
  font-size: 12px;
}

.ltm-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: var(--ltm-radius);
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.12);
  font-size: 12px;
}

.ltm-status-bar {
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 12px;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-surface);
  color: var(--ltm-muted);
}

.ltm-status-bar.is-error {
  border-color: rgba(239, 68, 68, 0.5);
  background: rgba(239, 68, 68, 0.12);
  color: #fecaca;
}

.ltm-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px;
  border-radius: var(--ltm-radius);
  border: 1px solid var(--ltm-border);
  background: var(--ltm-surface);
}

.ltm-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ltm-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ltm-section-title {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ltm-muted);
}

.ltm-filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ltm-chip-btn {
  appearance: none;
  border: 1px solid var(--ltm-border);
  background: transparent;
  color: var(--ltm-text);
  padding: 4px 9px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: transform 100ms ease, background 120ms ease, border-color 120ms ease;
}

.ltm-chip-btn:hover {
  background: var(--ltm-surface-hover);
}

.ltm-chip-btn.is-selected {
  border-color: var(--ltm-primary);
  background: rgba(99, 102, 241, 0.22);
}

.ltm-swatch {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  flex-shrink: 0;
  display: inline-block;
}

.ltm-tag-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  max-width: 100%;
}

.ltm-tag-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ltm-tag-pill-remove {
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
  opacity: 0.8;
}

.ltm-tag-pill-remove:hover {
  opacity: 1;
}

.ltm-item-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ltm-item-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: var(--ltm-radius);
  border: 1px solid var(--ltm-border);
  background: var(--ltm-surface);
}

.ltm-item-card.is-selected {
  border-color: var(--ltm-primary);
  background: rgba(99, 102, 241, 0.08);
}

.ltm-item-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ltm-item-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.ltm-item-title {
  font-weight: 600;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ltm-item-subtitle {
  font-size: 11px;
  color: var(--ltm-muted);
}

.ltm-kind-badge {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid var(--ltm-border);
  color: var(--ltm-muted);
  flex-shrink: 0;
}

.ltm-bulk-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: var(--ltm-radius);
  border: 1px solid var(--ltm-primary);
  background: rgba(99, 102, 241, 0.1);
}

.ltm-palette-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.ltm-palette-btn {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
}

.ltm-palette-btn.is-active {
  border-color: #ffffff;
  box-shadow: 0 0 0 2px var(--ltm-primary);
}

.ltm-empty {
  padding: 22px 12px;
  text-align: center;
  color: var(--ltm-muted);
  border: 1px dashed var(--ltm-border);
  border-radius: var(--ltm-radius);
}

.ltm-modal,
.ltm-char-tab,
.ltm-landing-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--lumiverse-text, #f3f4f6);
  font-size: 13px;
  --ltm-bg: var(--lumiverse-bg, #13141a);
  --ltm-surface: var(--lumiverse-bg-elevated, #1b1d26);
  --ltm-surface-hover: var(--lumiverse-surface-hover, rgba(255, 255, 255, 0.06));
  --ltm-border: var(--lumiverse-border, rgba(255, 255, 255, 0.12));
  --ltm-text: var(--lumiverse-text, #f3f4f6);
  --ltm-muted: var(--lumiverse-text-muted, #9ca3af);
  --ltm-primary: var(--lumiverse-primary, #6366f1);
  --ltm-danger: var(--lumiverse-danger, #ef4444);
  --ltm-radius: var(--lumiverse-radius, 10px);
}

.ltm-taglist {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ltm-taglist-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.ltm-taglist-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ltm-text);
}

.ltm-taglist-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ltm-taglist-scroll {
  max-height: 152px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 4px 2px;
}

.ltm-taglist-scroll.is-expanded {
  max-height: none;
  overflow-y: visible;
}

.ltm-chip-scroll {
  max-height: 184px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 2px 0;
}

.ltm-load-more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 2px;
}

.ltm-divider {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ltm-muted);
  user-select: none;
}

.ltm-taglist-pill {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 4px 11px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: transform 100ms ease, box-shadow 120ms ease, filter 120ms ease;
}

.ltm-taglist-pill:hover:not(:disabled) {
  filter: brightness(1.08);
}

.ltm-taglist-pill.is-selected {
  box-shadow: 0 0 0 2px var(--ltm-text), 0 0 0 4px var(--ltm-primary);
}

.ltm-taglist-pill:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ltm-cat-manager {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ltm-cat-help {
  margin: 0;
  font-size: 12px;
  color: var(--ltm-muted);
  line-height: 1.5;
}

.ltm-cat-topbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ltm-cat-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: var(--ltm-radius);
  border: 1px solid var(--ltm-border);
  background: var(--ltm-surface);
}

.ltm-cat-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ltm-cat-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ltm-cat-tag-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-bg);
}

.ltm-cat-tag-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ltm-desc-preview {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-bg);
  font-size: 12px;
  color: var(--ltm-muted);
}

.ltm-desc-preview strong {
  color: var(--ltm-text);
  font-weight: 600;
}

.ltm-cat-tag-count {
  min-width: 24px;
  text-align: right;
  font-size: 12px;
  color: var(--ltm-muted);
  font-variant-numeric: tabular-nums;
}

.ltm-color-picker {
  width: 30px;
  height: 30px;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--ltm-border);
  background: var(--ltm-bg);
  cursor: pointer;
  flex-shrink: 0;
}

.ltm-cat-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 8px;
  border-top: 1px solid var(--ltm-border);
}

@media (max-width: 480px) {
  .ltm-root {
    padding: calc(env(safe-area-inset-top, 0px) + 8px) 8px calc(var(--ltm-keyboard-inset) + 12px);
  }

  .ltm-taglist-scroll {
    max-height: 132px;
  }

  .ltm-btn {
    min-height: 36px;
  }

  .ltm-chip-btn {
    min-height: 32px;
  }
}
`;

// src/frontend/tag-manager-panel.ts
var BROWSE_PAGE_SIZE = 40;
var MANAGE_TAGS_PAGE_SIZE = 50;
function itemKey(ref) {
  return `${ref.kind}:${ref.id}`;
}
function parseItemKey(key) {
  const idx = key.indexOf(":");
  if (idx <= 0)
    return null;
  const kind = key.slice(0, idx);
  const id = key.slice(idx + 1);
  if ((kind === "character" || kind === "chat") && id) {
    return { kind, id };
  }
  return null;
}

class TagManagerPanelView {
  root;
  ctx;
  actions;
  activeTab = "browse";
  entityKind = "all";
  tagFilterMode = "any";
  selectedFilterTagIds = new Set;
  searchQuery = "";
  browseVisibleLimit = BROWSE_PAGE_SIZE;
  manageTagSearch = "";
  manageTagVisibleLimit = MANAGE_TAGS_PAGE_SIZE;
  selectedItemKeys = new Set;
  bulkTagIds = new Set;
  mergeSourceIds = new Set;
  mergeTargetId = "";
  cleanupDeleteUnused = true;
  cleanupMergeDuplicates = true;
  cleanupPruneChats = true;
  snapshot = null;
  statusMessage = null;
  activeItemModal = null;
  activeItemModalTarget = null;
  activeTagModal = null;
  shell;
  statusArea;
  bodyArea;
  browseTagList;
  browseListArea = null;
  bulkBarArea = null;
  constructor(root, ctx, actions) {
    this.root = root;
    this.ctx = ctx;
    this.actions = actions;
    this.shell = el("div", { className: "ltm-root" });
    this.statusArea = el("div");
    this.bodyArea = el("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } });
    this.shell.appendChild(this.statusArea);
    this.shell.appendChild(this.bodyArea);
    this.root.appendChild(this.shell);
    this.browseTagList = new TagListWidget({
      onToggleTag: (tagId) => {
        if (this.selectedFilterTagIds.has(tagId)) {
          this.selectedFilterTagIds.delete(tagId);
        } else {
          this.selectedFilterTagIds.add(tagId);
        }
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.updateBrowseDynamicRegions();
      },
      onManageTags: () => this.actions.onOpenCategoryManager(),
      onClearSelection: () => {
        this.selectedFilterTagIds.clear();
        this.tagFilterMode = "any";
        this.searchQuery = "";
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.renderAll();
      }
    });
    this.renderAll();
  }
  setKeyboardInset(insetBottom) {
    this.shell.style.setProperty("--ltm-keyboard-inset", `${Math.max(0, insetBottom)}px`);
  }
  setStatus(text, isError = false) {
    this.statusMessage = text ? { text, isError } : null;
    this.renderStatusAndPermissions();
  }
  setSnapshot(snapshot) {
    this.snapshot = snapshot;
    const validTagIds = new Set(snapshot.tags.map((t) => t.id));
    for (const id of Array.from(this.selectedFilterTagIds)) {
      if (!validTagIds.has(id))
        this.selectedFilterTagIds.delete(id);
    }
    for (const id of Array.from(this.bulkTagIds)) {
      if (!validTagIds.has(id))
        this.bulkTagIds.delete(id);
    }
    for (const id of Array.from(this.mergeSourceIds)) {
      if (!validTagIds.has(id))
        this.mergeSourceIds.delete(id);
    }
    if (this.mergeTargetId && !validTagIds.has(this.mergeTargetId)) {
      this.mergeTargetId = "";
    }
    const validItemKeys = new Set;
    for (const c of snapshot.characters)
      validItemKeys.add(itemKey({ kind: "character", id: c.id }));
    for (const c of snapshot.chats)
      validItemKeys.add(itemKey({ kind: "chat", id: c.id }));
    for (const key of Array.from(this.selectedItemKeys)) {
      if (!validItemKeys.has(key))
        this.selectedItemKeys.delete(key);
    }
    this.renderAll();
    this.refreshItemModal();
  }
  destroy() {
    this.activeItemModal?.dismiss();
    this.activeItemModal = null;
    this.activeTagModal?.dismiss();
    this.activeTagModal = null;
    clearChildren(this.root);
  }
  renderStatusAndPermissions() {
    clearChildren(this.statusArea);
    if (this.snapshot) {
      const missing = [];
      if (!this.snapshot.permissions.characters)
        missing.push("characters");
      if (!this.snapshot.permissions.chats)
        missing.push("chats");
      if (missing.length > 0) {
        this.statusArea.appendChild(el("div", { className: "ltm-banner" }, el("span", null, `Permissions needed: ${missing.join(", ")}`), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-primary ltm-btn-sm",
          onClick: () => {
            this.actions.onRequestPermissions(missing);
          }
        }, "Grant Permissions")));
      }
    }
    if (this.statusMessage) {
      this.statusArea.appendChild(el("div", {
        className: `ltm-status-bar ${this.statusMessage.isError ? "is-error" : ""}`,
        role: "status"
      }, this.statusMessage.text));
    }
  }
  renderAll() {
    this.renderStatusAndPermissions();
    clearChildren(this.bodyArea);
    this.browseListArea = null;
    this.bulkBarArea = null;
    const cleanupIssueCount = this.snapshot ? this.snapshot.cleanupReport.unusedTagIds.length + this.snapshot.cleanupReport.duplicateGroups.length + this.snapshot.cleanupReport.orphanedChatIds.length : 0;
    const header = el("div", { className: "ltm-header" }, el("div", { className: "ltm-tabs", role: "tablist", ariaLabel: "Tag Manager views" }, el("button", {
      type: "button",
      role: "tab",
      className: `ltm-tab-btn ${this.activeTab === "browse" ? "is-active" : ""}`,
      onClick: () => {
        if (this.activeTab === "browse")
          return;
        this.activeTab = "browse";
        this.renderAll();
      }
    }, "Browse & Filter"), el("button", {
      type: "button",
      role: "tab",
      className: `ltm-tab-btn ${this.activeTab === "manage" ? "is-active" : ""}`,
      onClick: () => {
        if (this.activeTab === "manage")
          return;
        this.activeTab = "manage";
        this.renderAll();
      }
    }, "Manage Tags", cleanupIssueCount > 0 ? el("span", { className: "ltm-count-pill", title: "Cleanup suggestions" }, String(cleanupIssueCount)) : null)), el("div", { className: "ltm-row" }, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary ltm-btn-sm",
      onClick: () => this.actions.onOpenCategoryManager()
    }, "Categories"), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      title: "Refresh characters, chats, and tags",
      onClick: () => {
        this.actions.onRefresh();
      }
    }, "Refresh")));
    this.bodyArea.appendChild(header);
    if (!this.snapshot) {
      this.bodyArea.appendChild(el("div", { className: "ltm-empty" }, "Loading Tag Manager..."));
      return;
    }
    if (this.activeTab === "browse") {
      this.renderBrowseView(this.snapshot);
    } else {
      this.renderManageView(this.snapshot);
    }
  }
  getFilteredItems(snap) {
    const allItems = toBrowseItems(snap.characters, snap.chats);
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    return filterBrowseItems(allItems, tagsById, {
      entityKind: this.entityKind,
      tagFilterMode: this.tagFilterMode,
      selectedTagIds: Array.from(this.selectedFilterTagIds),
      searchQuery: this.searchQuery
    });
  }
  renderBrowseView(snap) {
    const controlsCard = el("div", { className: "ltm-card" });
    const entityTabs = el("div", { className: "ltm-row-between" }, el("div", { className: "ltm-filter-pills" }, ...["all", "character", "chat"].map((kind) => {
      const label = kind === "all" ? `All (${snap.characters.length + snap.chats.length})` : kind === "character" ? `Characters (${snap.characters.length})` : `Chats (${snap.chats.length})`;
      return el("button", {
        type: "button",
        className: `ltm-chip-btn ${this.entityKind === kind ? "is-selected" : ""}`,
        onClick: () => {
          this.entityKind = kind;
          this.browseVisibleLimit = BROWSE_PAGE_SIZE;
          this.renderAll();
        }
      }, label);
    })), el("select", {
      className: "ltm-select",
      ariaLabel: "Tag filter mode",
      style: { width: "auto", minWidth: "122px", minHeight: "30px", fontSize: "12px" },
      value: this.tagFilterMode,
      onChange: (e) => {
        const val = e.target.value;
        this.tagFilterMode = val;
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.updateBrowseDynamicRegions();
      }
    }, el("option", { value: "any" }, "Match: Any tag"), el("option", { value: "all" }, "Match: All tags"), el("option", { value: "untagged" }, "Untagged only")));
    controlsCard.appendChild(entityTabs);
    const searchInput = el("input", {
      type: "search",
      className: "ltm-input",
      placeholder: "Search characters, chats, or tag names...",
      ariaLabel: "Search characters, chats, or tags",
      value: this.searchQuery,
      onInput: (e) => {
        this.searchQuery = e.target.value;
        this.browseVisibleLimit = BROWSE_PAGE_SIZE;
        this.updateBrowseDynamicRegions();
      }
    });
    controlsCard.appendChild(searchInput);
    controlsCard.appendChild(this.browseTagList.element);
    this.bodyArea.appendChild(controlsCard);
    this.bulkBarArea = el("div");
    this.bodyArea.appendChild(this.bulkBarArea);
    this.browseListArea = el("div", { className: "ltm-item-list" });
    this.bodyArea.appendChild(this.browseListArea);
    this.updateBrowseDynamicRegions();
  }
  updateBrowseDynamicRegions() {
    const snap = this.snapshot;
    if (!snap || !this.browseListArea || !this.bulkBarArea)
      return;
    this.browseTagList.update({
      tags: snap.tags,
      categories: snap.categories,
      dividerSymbol: snap.settings.dividerSymbol,
      selectedTagIds: this.selectedFilterTagIds,
      disabled: this.tagFilterMode === "untagged",
      showClear: this.selectedFilterTagIds.size > 0 || this.tagFilterMode === "untagged" || this.searchQuery.trim().length > 0
    });
    const filtered = this.getFilteredItems(snap);
    clearChildren(this.bulkBarArea);
    const bulkWrap = el("div", {
      className: this.selectedItemKeys.size > 0 ? "ltm-bulk-bar" : "ltm-row-between"
    });
    const selectionControls = el("div", { className: "ltm-row" }, el("span", { className: "ltm-item-subtitle" }, this.selectedItemKeys.size > 0 ? `${this.selectedItemKeys.size} selected · ${filtered.length} shown` : `${filtered.length} item(s) shown`), filtered.length > 0 ? el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        for (const item of filtered) {
          this.selectedItemKeys.add(itemKey({ kind: item.kind, id: item.id }));
        }
        this.updateBrowseDynamicRegions();
      }
    }, "Select Visible") : null, this.selectedItemKeys.size > 0 ? el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        this.selectedItemKeys.clear();
        this.updateBrowseDynamicRegions();
      }
    }, "Clear Selection") : null);
    bulkWrap.appendChild(selectionControls);
    if (this.selectedItemKeys.size > 0) {
      const bulkTagRow = el("div", { className: "ltm-filter-pills ltm-chip-scroll" });
      for (const tag of snap.tags) {
        const active = this.bulkTagIds.has(tag.id);
        bulkTagRow.appendChild(el("button", {
          type: "button",
          className: `ltm-chip-btn ${active ? "is-selected" : ""}`,
          onClick: () => {
            if (active)
              this.bulkTagIds.delete(tag.id);
            else
              this.bulkTagIds.add(tag.id);
            this.updateBrowseDynamicRegions();
          }
        }, el("span", { className: "ltm-swatch", style: { backgroundColor: tag.effectiveColor } }), tag.name));
      }
      bulkWrap.appendChild(bulkTagRow);
      const selectedTargets = Array.from(this.selectedItemKeys).map(parseItemKey).filter((ref) => ref !== null);
      const selectedTagIds = Array.from(this.bulkTagIds);
      bulkWrap.appendChild(el("div", { className: "ltm-row" }, el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-primary ltm-btn-sm",
        disabled: selectedTagIds.length === 0,
        onClick: () => {
          this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, "add");
        }
      }, "Add Selected Tags"), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        disabled: selectedTagIds.length === 0,
        onClick: () => {
          this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, "remove");
        }
      }, "Remove Selected Tags"), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-danger ltm-btn-sm",
        onClick: async () => {
          const { confirmed } = await this.ctx.ui.showConfirm({
            title: "Replace Tags on Selected Items",
            message: `Replace existing tags on ${selectedTargets.length} item(s) with ${selectedTagIds.length} selected tag(s)?`,
            variant: "warning",
            confirmLabel: "Replace"
          });
          if (confirmed) {
            await this.actions.onBulkUpdateTags(selectedTargets, selectedTagIds, "replace");
          }
        }
      }, "Replace Tags")));
    }
    this.bulkBarArea.appendChild(bulkWrap);
    clearChildren(this.browseListArea);
    if (filtered.length === 0) {
      this.browseListArea.appendChild(el("div", { className: "ltm-empty" }, "No characters or chats match your filters."));
      return;
    }
    const tagsById = new Map(snap.tags.map((t) => [t.id, t]));
    const shownItems = filtered.slice(0, this.browseVisibleLimit);
    for (const item of shownItems) {
      const ref = { kind: item.kind, id: item.id };
      const key = itemKey(ref);
      const isChecked = this.selectedItemKeys.has(key);
      const checkbox = el("input", {
        type: "checkbox",
        checked: isChecked,
        ariaLabel: `Select ${item.title}`,
        onChange: () => {
          if (checkbox.checked)
            this.selectedItemKeys.add(key);
          else
            this.selectedItemKeys.delete(key);
          this.updateBrowseDynamicRegions();
        }
      });
      const pillsRow = renderGroupedTagPills(item.tagIds, tagsById, snap.categories, snap.settings.dividerSymbol, (tagId) => {
        this.actions.onToggleItemTag(ref, tagId, false);
      });
      const card = el("article", { className: `ltm-item-card ${isChecked ? "is-selected" : ""}` }, el("div", { className: "ltm-item-head" }, el("div", { className: "ltm-item-title-wrap" }, checkbox, el("div", { style: { minWidth: "0", flex: "1" } }, el("div", { className: "ltm-item-title", title: item.title }, item.title), el("div", { className: "ltm-item-subtitle" }, item.subtitle))), el("div", { className: "ltm-row" }, el("span", { className: "ltm-kind-badge" }, item.kind === "character" ? "Char" : "Chat"), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          this.openItemTagModal(ref);
        }
      }, "+ Tag"))), pillsRow);
      this.browseListArea.appendChild(card);
    }
    if (filtered.length > shownItems.length) {
      this.browseListArea.appendChild(el("div", { className: "ltm-load-more" }, el("span", { className: "ltm-item-subtitle" }, `Showing ${shownItems.length} of ${filtered.length} matching items`), el("div", { className: "ltm-row" }, el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          this.browseVisibleLimit += BROWSE_PAGE_SIZE;
          this.updateBrowseDynamicRegions();
        }
      }, "Show more"), el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-sm",
        onClick: () => {
          this.browseVisibleLimit = filtered.length;
          this.updateBrowseDynamicRegions();
        }
      }, "Show all"))));
    }
  }
  openItemTagModal(ref) {
    this.activeItemModal?.dismiss();
    this.activeItemModalTarget = ref;
    const modal = this.ctx.ui.showModal({
      title: ref.kind === "character" ? "Edit Character Tags" : "Edit Chat Tags",
      width: 440,
      maxHeight: 520
    });
    this.activeItemModal = modal;
    modal.onDismiss(() => {
      if (this.activeItemModal === modal) {
        this.activeItemModal = null;
        this.activeItemModalTarget = null;
      }
    });
    this.refreshItemModal();
  }
  refreshItemModal() {
    if (!this.activeItemModal || !this.activeItemModalTarget || !this.snapshot)
      return;
    const root = this.activeItemModal.root;
    clearChildren(root);
    root.className = "ltm-modal";
    const ref = this.activeItemModalTarget;
    if (ref.kind === "character") {
      const char = this.snapshot.characters.find((c) => c.id === ref.id);
      if (!char) {
        root.appendChild(el("div", { className: "ltm-empty" }, "Character no longer exists."));
        return;
      }
      root.appendChild(buildTargetTagSection({
        title: char.name,
        subtitle: "Character Card",
        target: ref,
        assignedTagIds: char.tagIds,
        tags: this.snapshot.tags,
        onToggleTag: this.actions.onToggleItemTag,
        onCreateAndAssign: this.actions.onCreateAndAssign
      }));
    } else {
      const chat = this.snapshot.chats.find((c) => c.id === ref.id);
      if (!chat) {
        root.appendChild(el("div", { className: "ltm-empty" }, "Chat no longer exists."));
        return;
      }
      root.appendChild(buildTargetTagSection({
        title: chat.name || "Untitled Chat",
        subtitle: chat.characterName ? `Chat · ${chat.characterName}` : "Chat Session",
        target: ref,
        assignedTagIds: chat.tagIds,
        tags: this.snapshot.tags,
        onToggleTag: this.actions.onToggleItemTag,
        onCreateAndAssign: this.actions.onCreateAndAssign
      }));
    }
  }
  renderManageView(snap) {
    const categoriesById = new Map(snap.categories.map((c) => [c.id, c]));
    this.bodyArea.appendChild(el("section", { className: "ltm-card" }, el("div", { className: "ltm-row-between" }, el("div", { style: { flex: "1", minWidth: "180px" } }, el("h3", { className: "ltm-section-title" }, "Categories & Card Order"), el("div", { className: "ltm-item-subtitle", style: { marginTop: "4px" } }, `${snap.categories.length} category(s) · Divider "${snap.settings.dividerSymbol}" · Tags sync in category order onto character cards.`)), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary ltm-btn-sm",
      onClick: () => this.actions.onOpenCategoryManager()
    }, "Manage tag categories"))));
    let chosenColor = TAG_COLOR_PALETTE[0] ?? "#6366f1";
    let selectedCategoryId = "";
    const nameInput = el("input", {
      type: "text",
      className: "ltm-input",
      placeholder: "New tag name (e.g. Fantasy, Comfort, WIP)",
      ariaLabel: "New tag name"
    });
    const descInput = el("input", {
      type: "text",
      className: "ltm-input ltm-input-sm",
      placeholder: "Optional description...",
      ariaLabel: "New tag description"
    });
    const colorInput = el("input", {
      type: "text",
      className: "ltm-input ltm-input-sm",
      value: chosenColor,
      ariaLabel: "Custom hex color",
      style: { width: "92px" }
    });
    const categorySelect = el("select", {
      className: "ltm-select",
      ariaLabel: "New tag category",
      value: selectedCategoryId,
      onChange: () => {
        selectedCategoryId = categorySelect.value;
      }
    }, el("option", { value: "" }, "Category: Uncategorized"), ...snap.categories.map((c) => el("option", { value: c.id }, `Category: ${c.name}`)));
    const paletteWrap = el("div", { className: "ltm-palette-grid" });
    const paletteButtons = [];
    const syncPaletteSelection = (hex) => {
      chosenColor = hex ? sanitizeTagColor(hex, chosenColor ?? "") : null;
      colorInput.value = chosenColor ?? "";
      for (const btn of paletteButtons) {
        btn.classList.toggle("is-active", btn.dataset.color === (chosenColor ?? ""));
      }
    };
    for (const hex of TAG_COLOR_PALETTE) {
      const btn = el("button", {
        type: "button",
        className: `ltm-palette-btn ${hex === chosenColor ? "is-active" : ""}`,
        ariaLabel: `Select color ${hex}`,
        dataset: { color: hex },
        style: { backgroundColor: hex },
        onClick: () => syncPaletteSelection(hex)
      });
      paletteButtons.push(btn);
      paletteWrap.appendChild(btn);
    }
    colorInput.addEventListener("change", () => {
      const cleaned = sanitizeOptionalHexColor(colorInput.value);
      syncPaletteSelection(cleaned);
    });
    const handleCreate = () => {
      const name = nameInput.value.trim();
      if (!name)
        return;
      const color = sanitizeOptionalHexColor(colorInput.value);
      const description = descInput.value.trim();
      nameInput.value = "";
      descInput.value = "";
      this.actions.onCreateTag(name, color, selectedCategoryId || null, description);
    };
    nameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleCreate();
      }
    });
    this.bodyArea.appendChild(el("section", { className: "ltm-card" }, el("h3", { className: "ltm-section-title" }, "Create Tag"), nameInput, categorySelect, descInput, el("div", { className: "ltm-row-between" }, paletteWrap, colorInput), el("div", { className: "ltm-row-between" }, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => syncPaletteSelection(null)
    }, "Use category color"), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary ltm-btn-sm",
      onClick: handleCreate
    }, "Create Tag"))));
    const directoryCard = el("section", { className: "ltm-card" }, el("div", { className: "ltm-row-between" }, el("h3", { className: "ltm-section-title" }, `All Tags (${snap.tags.length})`)));
    const directoryList = el("div", { className: "ltm-item-list" });
    const renderDirectoryList = () => {
      clearChildren(directoryList);
      if (snap.tags.length === 0) {
        directoryList.appendChild(el("div", { className: "ltm-empty" }, "No tags created yet."));
        return;
      }
      const q = this.manageTagSearch.trim().toLowerCase();
      const matchingTags = q ? snap.tags.filter((t) => t.name.toLowerCase().includes(q) || t.description && t.description.toLowerCase().includes(q)) : snap.tags;
      if (matchingTags.length === 0) {
        directoryList.appendChild(el("div", { className: "ltm-empty" }, "No tags match your search."));
        return;
      }
      const shownTags = matchingTags.slice(0, this.manageTagVisibleLimit);
      for (const tag of shownTags) {
        const usage = snap.usageByTagId[tag.id] ?? { characters: 0, chats: 0, total: 0 };
        const catName = tag.categoryId ? categoriesById.get(tag.categoryId)?.name : null;
        directoryList.appendChild(el("div", { className: "ltm-item-card" }, el("div", { className: "ltm-row-between" }, el("div", { className: "ltm-row", style: { minWidth: "0", flex: "1" } }, createTagPill(tag, null), catName ? el("span", { className: "ltm-kind-badge" }, catName) : null, el("span", { className: "ltm-item-subtitle" }, `${usage.characters} char · ${usage.chats} chat`)), el("div", { className: "ltm-row" }, el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          onClick: () => {
            this.selectedFilterTagIds.clear();
            this.selectedFilterTagIds.add(tag.id);
            this.tagFilterMode = "any";
            this.browseVisibleLimit = BROWSE_PAGE_SIZE;
            this.activeTab = "browse";
            this.renderAll();
          }
        }, "Filter"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          onClick: () => {
            this.openEditTagModal(tag, snap);
          }
        }, "Edit"), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-danger ltm-btn-sm",
          onClick: async () => {
            const { confirmed } = await this.ctx.ui.showConfirm({
              title: `Delete "${tag.name}"`,
              message: `Remove "${tag.name}" from ${usage.characters} character(s) and ${usage.chats} chat(s)?`,
              variant: "danger",
              confirmLabel: "Delete Tag"
            });
            if (confirmed) {
              await this.actions.onDeleteTag(tag.id);
            }
          }
        }, "Delete"))), tag.description ? el("div", { className: "ltm-item-subtitle" }, tag.description) : null));
      }
      if (matchingTags.length > shownTags.length) {
        directoryList.appendChild(el("div", { className: "ltm-load-more" }, el("span", { className: "ltm-item-subtitle" }, `Showing ${shownTags.length} of ${matchingTags.length} tags`), el("button", {
          type: "button",
          className: "ltm-btn ltm-btn-sm",
          onClick: () => {
            this.manageTagVisibleLimit += MANAGE_TAGS_PAGE_SIZE;
            renderDirectoryList();
          }
        }, "Show more")));
      }
    };
    if (snap.tags.length > 10 || this.manageTagSearch.length > 0) {
      const tagSearchInput = el("input", {
        type: "search",
        className: "ltm-input ltm-input-sm",
        value: this.manageTagSearch,
        placeholder: "Search tags...",
        ariaLabel: "Search all tags",
        onInput: () => {
          this.manageTagSearch = tagSearchInput.value;
          this.manageTagVisibleLimit = MANAGE_TAGS_PAGE_SIZE;
          renderDirectoryList();
        }
      });
      directoryCard.appendChild(tagSearchInput);
    }
    renderDirectoryList();
    directoryCard.appendChild(directoryList);
    this.bodyArea.appendChild(directoryCard);
    if (snap.tags.length >= 2) {
      const mergeCard = el("section", { className: "ltm-card" }, el("h3", { className: "ltm-section-title" }, "Merge Tags"), el("div", { className: "ltm-item-subtitle" }, "Select source tags to fold into a single target tag."));
      const sourcePills = el("div", { className: "ltm-filter-pills ltm-chip-scroll" });
      for (const tag of snap.tags) {
        const selected = this.mergeSourceIds.has(tag.id);
        sourcePills.appendChild(el("button", {
          type: "button",
          className: `ltm-chip-btn ${selected ? "is-selected" : ""}`,
          disabled: tag.id === this.mergeTargetId,
          onClick: () => {
            if (selected)
              this.mergeSourceIds.delete(tag.id);
            else
              this.mergeSourceIds.add(tag.id);
            this.renderAll();
          }
        }, el("span", { className: "ltm-swatch", style: { backgroundColor: tag.effectiveColor } }), tag.name));
      }
      mergeCard.appendChild(sourcePills);
      const targetSelect = el("select", {
        className: "ltm-select",
        ariaLabel: "Merge target tag",
        value: this.mergeTargetId,
        onChange: (e) => {
          this.mergeTargetId = e.target.value;
          this.mergeSourceIds.delete(this.mergeTargetId);
          this.renderAll();
        }
      }, el("option", { value: "" }, "Choose target tag..."), ...snap.tags.map((t) => el("option", { value: t.id }, t.name)));
      mergeCard.appendChild(targetSelect);
      mergeCard.appendChild(el("button", {
        type: "button",
        className: "ltm-btn ltm-btn-primary ltm-btn-sm",
        disabled: this.mergeSourceIds.size === 0 || !this.mergeTargetId,
        onClick: async () => {
          const target = snap.tags.find((t) => t.id === this.mergeTargetId);
          if (!target || this.mergeSourceIds.size === 0)
            return;
          const { confirmed } = await this.ctx.ui.showConfirm({
            title: "Merge Tags",
            message: `Merge ${this.mergeSourceIds.size} selected tag(s) into "${target.name}"? Source tags will be deleted.`,
            variant: "warning",
            confirmLabel: "Merge"
          });
          if (confirmed) {
            const sources = Array.from(this.mergeSourceIds);
            this.mergeSourceIds.clear();
            await this.actions.onMergeTags(sources, target.id);
          }
        }
      }, `Merge ${this.mergeSourceIds.size} Tag(s)`));
      this.bodyArea.appendChild(mergeCard);
    }
    const { unusedTagIds, duplicateGroups, orphanedChatIds } = snap.cleanupReport;
    const makeToggle = (label, checked, onChange) => {
      const input = el("input", {
        type: "checkbox",
        checked,
        onChange: () => onChange(input.checked)
      });
      return el("label", { className: "ltm-row", style: { cursor: "pointer" } }, input, el("span", null, label));
    };
    const dividerSettingInput = el("input", {
      type: "text",
      className: "ltm-input ltm-input-sm",
      value: snap.settings.dividerSymbol,
      ariaLabel: "Group divider symbol setting",
      style: { width: "76px" }
    });
    const cleanupCard = el("section", { className: "ltm-card" }, el("h3", { className: "ltm-section-title" }, "Cleanup & Preferences"), makeToggle(`Delete unused tags (${unusedTagIds.length} detected)`, this.cleanupDeleteUnused, (v) => {
      this.cleanupDeleteUnused = v;
    }), makeToggle(`Merge case-duplicate tags (${duplicateGroups.length} group(s))`, this.cleanupMergeDuplicates, (v) => {
      this.cleanupMergeDuplicates = v;
    }), makeToggle(`Prune deleted chat records (${orphanedChatIds.length} orphaned)`, this.cleanupPruneChats, (v) => {
      this.cleanupPruneChats = v;
    }), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: async () => {
        const { confirmed } = await this.ctx.ui.showConfirm({
          title: "Run Tag Cleanup",
          message: "Apply the selected cleanup actions to your tag library?",
          variant: "warning",
          confirmLabel: "Run Cleanup"
        });
        if (confirmed) {
          await this.actions.onCleanupTags({
            deleteUnused: this.cleanupDeleteUnused,
            mergeCaseDuplicates: this.cleanupMergeDuplicates,
            pruneOrphanedChats: this.cleanupPruneChats
          });
        }
      }
    }, "Run Cleanup"), el("hr", { style: { border: "none", borderTop: "1px solid var(--ltm-border)", margin: "4px 0" } }), el("div", { className: "ltm-row-between" }, el("span", null, "Group divider symbol"), el("div", { className: "ltm-row" }, dividerSettingInput, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => {
        this.actions.onUpdateSettings({
          dividerSymbol: sanitizeDividerSymbol(dividerSettingInput.value)
        });
      }
    }, "Apply"))), makeToggle("Inherit chat tags when a chat is forked", snap.settings.inheritTagsOnFork, (v) => {
      this.actions.onUpdateSettings({ inheritTagsOnFork: v });
    }));
    this.bodyArea.appendChild(cleanupCard);
  }
  openEditTagModal(tag, snap) {
    this.activeTagModal?.dismiss();
    const modal = this.ctx.ui.showModal({
      title: `Edit Tag · ${tag.name}`,
      width: 420,
      maxHeight: 460
    });
    this.activeTagModal = modal;
    modal.onDismiss(() => {
      if (this.activeTagModal === modal) {
        this.activeTagModal = null;
      }
    });
    const root = modal.root;
    root.className = "ltm-modal";
    let chosenColor = tag.color;
    let chosenCategoryId = tag.categoryId ?? "";
    const nameInput = el("input", {
      type: "text",
      className: "ltm-input",
      value: tag.name,
      ariaLabel: "Tag name"
    });
    const catSelect = el("select", {
      className: "ltm-select",
      ariaLabel: "Tag category",
      value: chosenCategoryId,
      onChange: () => {
        chosenCategoryId = catSelect.value;
      }
    }, el("option", { value: "" }, "Uncategorized"), ...snap.categories.map((c) => el("option", { value: c.id }, c.name)));
    const descInput = el("input", {
      type: "text",
      className: "ltm-input",
      value: tag.description,
      placeholder: "Optional description",
      ariaLabel: "Tag description"
    });
    const colorInput = el("input", {
      type: "text",
      className: "ltm-input ltm-input-sm",
      value: chosenColor ?? "",
      placeholder: "Inherit",
      ariaLabel: "Tag hex color",
      style: { width: "96px" }
    });
    const paletteWrap = el("div", { className: "ltm-palette-grid" });
    const paletteButtons = [];
    const syncColor = (hex) => {
      chosenColor = hex ? sanitizeTagColor(hex, pickPaletteColor(tag.name)) : null;
      colorInput.value = chosenColor ?? "";
      for (const btn of paletteButtons) {
        btn.classList.toggle("is-active", btn.dataset.color === (chosenColor ?? ""));
      }
    };
    for (const hex of TAG_COLOR_PALETTE) {
      const btn = el("button", {
        type: "button",
        className: `ltm-palette-btn ${hex === chosenColor ? "is-active" : ""}`,
        dataset: { color: hex },
        style: { backgroundColor: hex },
        onClick: () => syncColor(hex)
      });
      paletteButtons.push(btn);
      paletteWrap.appendChild(btn);
    }
    colorInput.addEventListener("change", () => syncColor(sanitizeOptionalHexColor(colorInput.value)));
    root.appendChild(el("label", null, el("span", { className: "ltm-item-subtitle" }, "Name"), nameInput));
    root.appendChild(el("label", null, el("span", { className: "ltm-item-subtitle" }, "Category"), catSelect));
    root.appendChild(el("label", null, el("span", { className: "ltm-item-subtitle" }, "Description"), descInput));
    root.appendChild(el("div", { className: "ltm-row-between" }, paletteWrap, el("div", { className: "ltm-row" }, colorInput, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => syncColor(null)
    }, "Use category"))));
    root.appendChild(el("div", { className: "ltm-row-between" }, el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-sm",
      onClick: () => modal.dismiss()
    }, "Cancel"), el("button", {
      type: "button",
      className: "ltm-btn ltm-btn-primary ltm-btn-sm",
      onClick: async () => {
        const nextName = nameInput.value.trim();
        if (!nextName)
          return;
        modal.dismiss();
        await this.actions.onUpdateTag(tag.id, {
          name: nextName,
          color: sanitizeOptionalHexColor(colorInput.value),
          categoryId: chosenCategoryId || null,
          description: descInput.value.trim()
        });
      }
    }, "Save Changes")));
  }
}

// src/frontend/app.ts
var REQUEST_TIMEOUT_MS = 90000;
function isBackendMessage(payload) {
  return typeof payload === "object" && payload !== null && "type" in payload && typeof payload.type === "string" && payload.type.startsWith("ltm:");
}
function initTagManagerFrontend(ctx) {
  if (!ctx.uuid || (ctx.host.capabilities["frontend-uuid-v1"] ?? 0) < 1) {
    throw new Error("Tag Manager requires frontend-uuid-v1. Update Lumiverse.");
  }
  const frontendUuid = ctx.uuid;
  const disposers = new DisposerStack;
  const pending = new Map;
  let latestSnapshot = null;
  let latestRevision = 0;
  let inFlightSnapshotPromise = null;
  disposers.add(() => {
    for (const req of pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error("Tag Manager unloaded."));
    }
    pending.clear();
  });
  disposers.add(ctx.dom.addStyle(TAG_MANAGER_CSS));
  const drawerTab = ctx.ui.registerDrawerTab({
    id: "tag-manager",
    title: "Tag Manager",
    shortName: "Tags",
    headerTitle: "Tag Manager",
    description: "Organize characters and chats with colored tags, filters, and bulk tools.",
    keywords: ["tags", "organize", "filter", "characters", "chats", "bulk", "cleanup"],
    iconSvg: TAG_ICON_SVG,
    guide: {
      title: "Tag Manager Guide",
      markdown: [
        "### Tag Manager",
        "- **Browse & Filter:** Filter characters and chats by tag (`Any`, `All`, or `Untagged`) and search by name.",
        "- **Bulk Actions:** Select multiple items to add, remove, or replace tags in one operation.",
        "- **Manage Tags:** Create colored tags, edit descriptions, merge duplicates, and clean up unused tags or deleted chat links.",
        "- **Quick Tag:** Use the `Tags` pill in the chat header, the `Tags` tab in the Character Editor, or the Command Palette."
      ].join(`
`)
    }
  });
  disposers.add(() => drawerTab.destroy());
  const sendRequest = (build) => {
    if (disposers.isDisposed) {
      return Promise.reject(new Error("Tag Manager is disposed."));
    }
    const requestId = frontendUuid.v4();
    const message = build(requestId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("Tag Manager request timed out."));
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
  const applySnapshot = (snapshot, force = false, clearStatus = false) => {
    if (disposers.isDisposed)
      return;
    if (!force && snapshot.revision < latestRevision) {
      return;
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
  const updateTabBadge = () => {
    if (disposers.isDisposed)
      return;
    const { chatId } = ctx.getActiveChat();
    if (!chatId || !latestSnapshot) {
      drawerTab.setBadge(null);
      return;
    }
    const chat = latestSnapshot.chats.find((c) => c.id === chatId);
    const count = chat?.tagIds.length ?? 0;
    drawerTab.setBadge(count > 0 ? String(count) : null);
  };
  const runAction = async (build) => {
    try {
      const reply = await sendRequest(build);
      if (disposers.isDisposed)
        return;
      if (reply.type === "ltm:action_result") {
        if (!reply.ok) {
          panel.setStatus(reply.message ?? "Operation failed.", true);
          return;
        }
        panel.setStatus(reply.message ?? null, false);
        if (reply.snapshot) {
          applySnapshot(reply.snapshot, true);
        }
      } else if (reply.type === "ltm:snapshot") {
        applySnapshot(reply.snapshot, true, true);
      }
    } catch (error) {
      if (!disposers.isDisposed) {
        panel.setStatus(error instanceof Error ? error.message : String(error), true);
      }
    }
  };
  const fetchSnapshot = (forceRefresh = false) => {
    if (!forceRefresh && inFlightSnapshotPromise) {
      return inFlightSnapshotPromise;
    }
    const p = runAction((requestId) => ({
      type: "ltm:get_snapshot",
      requestId,
      forceRefresh
    })).finally(() => {
      if (inFlightSnapshotPromise === p) {
        inFlightSnapshotPromise = null;
      }
    });
    inFlightSnapshotPromise = p;
    return p;
  };
  const handleToggleItemTag = async (target, tagId, assigned) => {
    await runAction((requestId) => ({
      type: "ltm:toggle_item_tag",
      requestId,
      target,
      tagId,
      assigned
    }));
  };
  const handleCreateAndAssign = async (target, name, color) => {
    try {
      const createReply = await sendRequest((requestId) => ({
        type: "ltm:create_tag",
        requestId,
        name,
        color
      }));
      if (disposers.isDisposed)
        return;
      if (createReply.type === "ltm:action_result") {
        if (!createReply.ok) {
          panel.setStatus(createReply.message ?? "Could not create tag.", true);
          return;
        }
        const snap = createReply.snapshot;
        if (snap) {
          applySnapshot(snap, true);
          const created = snap.tags.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase());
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
  const handleRequestPermissions = async (missing) => {
    if (missing.length === 0)
      return;
    try {
      await ctx.permissions.request(missing, {
        reason: "Tag Manager needs access to list and update tags on your characters and chats."
      });
      await runAction((requestId) => ({ type: "ltm:get_snapshot", requestId }));
    } catch (error) {
      if (!disposers.isDisposed) {
        panel.setStatus(error instanceof Error ? error.message : "Permission request declined.", true);
      }
    }
  };
  const categoryModal = createCategoryManagerModalController(ctx, {
    generateId: () => frontendUuid.v7(),
    onApplyLayout: (layout) => runAction((requestId) => ({
      type: "ltm:apply_layout",
      requestId,
      layout
    })),
    onRestorePreviousLayout: () => runAction((requestId) => ({
      type: "ltm:restore_previous_layout",
      requestId
    })),
    onDeleteAllTags: () => runAction((requestId) => ({
      type: "ltm:delete_all_tags",
      requestId
    }))
  });
  disposers.add(() => categoryModal.close());
  const panel = new TagManagerPanelView(drawerTab.root, ctx, {
    onRefresh: () => fetchSnapshot(true),
    onOpenCategoryManager: () => categoryModal.open(latestSnapshot),
    onCreateTag: (name, color, categoryId, description) => runAction((requestId) => ({
      type: "ltm:create_tag",
      requestId,
      name,
      color,
      categoryId,
      description
    })),
    onUpdateTag: (tagId, patch) => runAction((requestId) => ({
      type: "ltm:update_tag",
      requestId,
      tagId,
      patch
    })),
    onDeleteTag: (tagId) => runAction((requestId) => ({
      type: "ltm:delete_tag",
      requestId,
      tagId
    })),
    onToggleItemTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onBulkUpdateTags: (targets, tagIds, action) => runAction((requestId) => ({
      type: "ltm:bulk_update_tags",
      requestId,
      targets,
      tagIds,
      action
    })),
    onMergeTags: (sourceTagIds, targetTagId) => runAction((requestId) => ({
      type: "ltm:merge_tags",
      requestId,
      sourceTagIds,
      targetTagId
    })),
    onCleanupTags: (options) => runAction((requestId) => ({
      type: "ltm:cleanup_tags",
      requestId,
      options
    })),
    onUpdateSettings: (settings) => runAction((requestId) => ({
      type: "ltm:update_settings",
      requestId,
      settings
    })),
    onRequestPermissions: handleRequestPermissions
  });
  disposers.add(() => panel.destroy());
  const quickModal = createQuickTagModalController(ctx, {
    onToggleTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onOpenFullManager: () => drawerTab.activate(),
    onRequestPermissions: handleRequestPermissions
  });
  disposers.add(() => quickModal.close());
  const openQuickTag = (overrideChatId, overrideCharacterId) => {
    const active = ctx.getActiveChat();
    const chatId = overrideChatId !== undefined ? overrideChatId : active.chatId;
    const characterId = overrideCharacterId !== undefined ? overrideCharacterId : active.characterId;
    quickModal.open({
      chatId,
      characterId,
      getSnapshot: () => latestSnapshot
    });
  };
  const inlineControls = createInlineControls(ctx, {
    onOpenQuickTag: () => openQuickTag(),
    onOpenCategoryManager: () => categoryModal.open(latestSnapshot),
    onToggleTag: handleToggleItemTag,
    onCreateAndAssign: handleCreateAndAssign,
    onRequestPermissions: handleRequestPermissions
  });
  disposers.add(() => inlineControls.destroy());
  disposers.add(ctx.onBackendMessage((payload) => {
    if (disposers.isDisposed || !isBackendMessage(payload))
      return;
    if ("requestId" in payload && payload.requestId) {
      const req = pending.get(payload.requestId);
      if (req) {
        clearTimeout(req.timer);
        pending.delete(payload.requestId);
        req.resolve(payload);
        return;
      }
    }
    if (payload.type === "ltm:snapshot") {
      applySnapshot(payload.snapshot, false, true);
    } else if (payload.type === "ltm:error") {
      panel.setStatus(payload.error, true);
    } else if (payload.type === "ltm:ui_command") {
      if (payload.command === "open_manager") {
        drawerTab.activate();
      } else if (payload.command === "open_category_manager") {
        categoryModal.open(latestSnapshot);
      } else if (payload.command === "open_quick_tag") {
        openQuickTag(payload.chatId, payload.characterId);
      }
    }
  }));
  disposers.add(drawerTab.onActivate(() => {
    if (!latestSnapshot) {
      fetchSnapshot(false);
    }
  }));
  disposers.add(ctx.events.on("CHAT_SWITCHED", () => {
    inlineControls.refreshActiveContext();
    updateTabBadge();
    const { chatId, characterId } = ctx.getActiveChat();
    if (latestSnapshot) {
      const missingChat = chatId && !latestSnapshot.chats.some((c) => c.id === chatId);
      const missingChar = characterId && !latestSnapshot.characters.some((c) => c.id === characterId);
      if (missingChat || missingChar) {
        fetchSnapshot(true);
      }
    }
  }));
  disposers.add(ctx.events.on("CHAT_CHANGED", () => {
    inlineControls.refreshActiveContext();
    updateTabBadge();
  }));
  disposers.add(ctx.events.on("USER_LOGGED_OUT", () => {
    latestSnapshot = null;
    latestRevision = 0;
    quickModal.close();
    categoryModal.close();
    drawerTab.setBadge(null);
    panel.setStatus("Signed out.", false);
  }));
  if (ctx.ui.events) {
    const kb = ctx.ui.events.getKeyboardState();
    panel.setKeyboardInset(kb.visible ? kb.insetBottom : 0);
    disposers.add(ctx.ui.events.onKeyboardChange((state) => {
      panel.setKeyboardInset(state.visible ? state.insetBottom : 0);
    }));
  }
  const teardown = () => {
    disposers.disposeAll();
  };
  if (typeof ctx.onTeardown === "function") {
    ctx.onTeardown(teardown);
  }
  fetchSnapshot(false);
  return teardown;
}

// src/frontend.ts
function setup(ctx) {
  return initTagManagerFrontend(ctx);
}
export {
  setup
};
