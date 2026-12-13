export const TAG_MANAGER_CSS = `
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
.ltm-select:focus-visible,
.ltm-header-pill:focus-visible {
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

.ltm-header-pill {
  appearance: none;
  border: 1px solid var(--lumiverse-border, rgba(255, 255, 255, 0.14));
  background: var(--lumiverse-bg-elevated, rgba(27, 29, 38, 0.85));
  color: var(--lumiverse-text, #f3f4f6);
  padding: 4px 10px;
  min-height: 28px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ltm-header-pill:hover {
  border-color: var(--lumiverse-primary, #6366f1);
}

.ltm-header-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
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

  .ltm-btn {
    min-height: 36px;
  }

  .ltm-chip-btn {
    min-height: 32px;
  }
}
`;
