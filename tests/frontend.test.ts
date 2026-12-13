import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CharacterDTO, ChatDTO } from 'lumiverse-spindle-types';
import { initTagManagerBackend } from '../src/backend/index.js';
import { setup } from '../src/frontend.js';
import { createMockLumiverseHost } from './mock-host.js';

function tick(ms = 25): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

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

describe('Tag Manager frontend + mock Lumiverse host', () => {
  test('requires frontend-uuid-v1 capability and never references crypto.randomUUID', () => {
    const missingUuidHost = createMockLumiverseHost({
      frontendCapabilities: {},
    });
    expect(() => setup(missingUuidHost.ctx)).toThrow('requires frontend-uuid-v1');

    const rootDir = join(import.meta.dir, '..');
    for (const rel of ['src/frontend.ts', 'src/frontend/app.ts', 'src/backend/tag-store.ts']) {
      const text = readFileSync(join(rootDir, rel), 'utf8');
      expect(text.includes('randomUUID')).toBe(false);
    }

    const distFrontend = join(rootDir, 'dist', 'frontend.js');
    if (existsSync(distFrontend)) {
      expect(readFileSync(distFrontend, 'utf8').includes('randomUUID')).toBe(false);
    }
  });

  test('registers drawer tab, input bar Extras action, landing Tag List, and character editor tab on initial load', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra', ['Fantasy'])],
      chats: [makeChat('ch1', 'c1', 'Moonlit Inn')],
      activeChatId: 'ch1',
      activeCharacterId: 'c1',
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    expect(host.drawerTabs).toHaveLength(1);
    expect(host.charEditorTabs).toHaveLength(1);
    expect(host.inputBarActions).toHaveLength(1);
    expect(host.inputBarActions[0]!.label).toBe('Chat Tags (1)');
    expect(host.inputBarActions[0]!.subtitle).toBe('Fantasy');
    expect(host.inputBarActions[0]!.enabled).toBe(true);
    expect(host.injectedStyles).toHaveLength(1);
    expect(host.mountNodes.has('chat_header_right')).toBe(false);
    expect(host.registeredCommands).toEqual([
      'open-tag-manager',
      'manage-tag-categories',
      'quick-tag-active-chat',
    ]);

    const landingMount = host.mountNodes.get('landing_characters');
    expect(landingMount).toBeDefined();
    expect(landingMount?.textContent).toContain('Tag List');
    expect(landingMount?.textContent).toContain('Manage tags');

    const drawerRoot = host.drawerTabs[0]!.handle.root;
    expect(drawerRoot.textContent).toContain('Lyra');
    expect(drawerRoot.textContent).toContain('Moonlit Inn');
    expect(drawerRoot.textContent).toContain('Fantasy');

    disposeFrontend();
    disposeBackend();
  });

  test('handles late-arriving landing_characters mount point and missing optional host primitives', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra', ['Sci-Fi'])],
      chats: [makeChat('ch1', 'c1', 'Orbital Station')],
      activeChatId: null,
      activeCharacterId: null,
      mountPointsInitiallyMissing: true,
      omitCharacterEditor: true,
      omitInputBarAction: true,
      omitUiEvents: true,
      omitOnTeardown: true,
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    expect(host.mountNodes.has('landing_characters')).toBe(false);

    // Host navigates to landing and renders landing_characters late
    host.setMountPointAvailable('landing_characters', true);
    host.setActiveChat('ch1', 'c1');
    await tick();

    const landingMount = host.mountNodes.get('landing_characters');
    expect(landingMount?.textContent).toContain('Tag List');

    disposeFrontend();
    disposeBackend();
  });

  test('tears down cleanly and re-initializes without duplicate listeners or orphaned DOM', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra', ['Mystery'])],
      chats: [makeChat('ch1', 'c1', 'Case 1')],
      activeChatId: 'ch1',
      activeCharacterId: 'c1',
    });

    const disposeBackend1 = initTagManagerBackend(host.spindle);
    const disposeFrontend1 = setup(host.ctx);
    await tick();

    const activeCounts = host.getListenerCounts();
    expect(activeCounts.frontendMsgHandlers).toBe(1);
    expect(activeCounts.backendMsgHandlers).toBe(1);

    disposeFrontend1();
    disposeBackend1();

    const afterTeardown = host.getListenerCounts();
    expect(afterTeardown.frontendMsgHandlers).toBe(0);
    expect(afterTeardown.backendMsgHandlers).toBe(0);
    expect(afterTeardown.frontendEvents).toBe(0);
    expect(afterTeardown.backendEvents).toBe(0);
    expect(host.injectedStyles).toHaveLength(0);
    expect(host.drawerTabs[0]!.destroyed).toBe(true);
    expect(host.charEditorTabs[0]!.destroyed).toBe(true);
    expect(host.inputBarActions[0]!.destroyed).toBe(true);

    // Second init works identically without duplicate handlers
    const disposeBackend2 = initTagManagerBackend(host.spindle);
    const disposeFrontend2 = setup(host.ctx);
    await tick();

    expect(host.getListenerCounts().frontendMsgHandlers).toBe(1);
    expect(host.drawerTabs).toHaveLength(2);
    expect(host.drawerTabs[1]!.destroyed).toBe(false);

    disposeFrontend2();
    disposeBackend2();
  });

  test('supports full UI flow: quick-tag modal, character editor tab, tag creation, bulk tag, and keyboard safe-area inset', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra'), makeChar('c2', 'Kael')],
      chats: [makeChat('ch1', 'c1', 'Session A')],
      activeChatId: 'ch1',
      activeCharacterId: 'c1',
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    // 1. Mobile virtual keyboard state updates CSS custom property
    host.setKeyboardState({
      visible: true,
      insetBottom: 280,
      viewportWidth: 390,
      viewportHeight: 560,
    });
    const shell = host.drawerTabs[0]!.handle.root.querySelector('.ltm-root') as HTMLElement;
    expect(shell.style.getPropertyValue('--ltm-keyboard-inset')).toBe('280px');

    // 2. Click Chat Tags option in the chat input Extras menu -> opens Quick Tag modal -> create & assign tag
    host.inputBarActions[0]!.click();
    await tick();

    expect(host.modals).toHaveLength(1);
    const modalRoot = host.modals[0]!.handle.root;
    const quickInput = modalRoot.querySelector('input[placeholder="Create & attach new tag..."]') as HTMLInputElement;
    quickInput.value = 'Pinned';
    const addBtn = modalRoot.querySelector('button.ltm-btn-primary') as HTMLButtonElement;
    addBtn.click();
    await tick(40);

    expect(host.drawerTabs[0]!.badge).toBe('1');
    expect(host.inputBarActions[0]!.label).toBe('Chat Tags (1)');
    expect(host.inputBarActions[0]!.subtitle).toContain('Pinned');

    host.modals[0]!.handle.dismiss();

    // 3. Character Editor "Tags" tab shows and toggles tags for selected character
    host.setCharacterEditorState({ open: true, characterId: 'c2', activeTabId: 'character-tags' });
    await tick();
    const charTabRoot = host.charEditorTabs[0]!.handle.root;
    expect(charTabRoot.textContent).toContain('Kael');
    const pinnedChip = Array.from(charTabRoot.querySelectorAll('button.ltm-chip-btn')).find((b) =>
      b.textContent?.includes('Pinned'),
    ) as HTMLButtonElement;
    pinnedChip.click();
    await tick(40);

    expect(host.characters.find((c) => c.id === 'c2')?.tags).toEqual(['Pinned']);

    // 4. Search input in Browse view filters items while preserving focus/value
    const drawerRoot = host.drawerTabs[0]!.handle.root;
    const searchInput = drawerRoot.querySelector('input[type="search"]') as HTMLInputElement;
    searchInput.value = 'Kael';
    searchInput.dispatchEvent(new Event('input'));
    await tick();
    expect(drawerRoot.querySelectorAll('.ltm-item-card')).toHaveLength(1);
    expect(drawerRoot.querySelector('.ltm-item-card')?.textContent).toContain('Kael');

    // 5. USER_LOGGED_OUT clears badge and closes any open modal
    await host.invokeCommand('quick-tag-active-chat');
    await tick(30);
    expect(host.modals.filter((m) => !m.dismissed)).toHaveLength(1);
    host.emitFrontendEvent('USER_LOGGED_OUT', { userId: 'user-1', reason: 'logout' });
    await tick();
    expect(host.modals.filter((m) => !m.dismissed)).toHaveLength(0);
    expect(host.drawerTabs[0]!.badge).toBeNull();

    disposeFrontend();
    disposeBackend();
  });

  test('handles missing permissions and grants them via permission banner', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra', ['HiddenTag'])],
      chats: [makeChat('ch1', 'c1', 'Secret Chat')],
      permissions: [],
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    const drawerRoot = host.drawerTabs[0]!.handle.root;
    expect(drawerRoot.textContent).toContain('Permissions needed: characters, chats');
    const grantBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Grant Permissions'),
    ) as HTMLButtonElement;
    grantBtn.click();
    await tick(40);

    expect(drawerRoot.textContent).not.toContain('Permissions needed');
    expect(drawerRoot.textContent).toContain('Lyra');
    expect(drawerRoot.textContent).toContain('Secret Chat');

    disposeFrontend();
    disposeBackend();
  });

  test('exercises Manage Tags tab (create, edit, merge, cleanup, delete) and bulk selection in Browse', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Lyra', ['Alpha']), makeChar('c2', 'Kael', ['Beta'])],
      chats: [makeChat('ch1', 'c1', 'Intro')],
      activeChatId: 'ch1',
      activeCharacterId: 'c1',
      confirmResult: true,
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    const drawerRoot = host.drawerTabs[0]!.handle.root;

    // 1. Switch to Manage Tags tab
    const manageTabBtn = Array.from(drawerRoot.querySelectorAll('button.ltm-tab-btn')).find((b) =>
      b.textContent?.includes('Manage Tags'),
    ) as HTMLButtonElement;
    manageTabBtn.click();
    await tick();

    // Create an unused tag "Temp"
    const nameInput = drawerRoot.querySelector('input[aria-label="New tag name"]') as HTMLInputElement;
    nameInput.value = 'Temp';
    const createBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Create Tag',
    ) as HTMLButtonElement;
    createBtn.click();
    await tick(40);
    expect(drawerRoot.textContent).toContain('Temp');

    // Merge Alpha into Beta
    const mergeChips = Array.from(drawerRoot.querySelectorAll('button.ltm-chip-btn')).filter((b) =>
      b.textContent?.includes('Alpha'),
    );
    (mergeChips[0] as HTMLButtonElement).click();
    await tick();

    const mergeSelect = drawerRoot.querySelector('select[aria-label="Merge target tag"]') as HTMLSelectElement;
    const betaOption = Array.from(mergeSelect.options).find((o) => o.textContent === 'Beta')!;
    mergeSelect.value = betaOption.value;
    mergeSelect.dispatchEvent(new Event('change'));
    await tick();

    const mergeBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Merge 1 Tag(s)'),
    ) as HTMLButtonElement;
    mergeBtn.click();
    await tick(40);

    expect(host.characters.find((c) => c.id === 'c1')?.tags).toEqual(['Beta']);

    // Run Cleanup to delete unused "Temp"
    const cleanupBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Run Cleanup',
    ) as HTMLButtonElement;
    cleanupBtn.click();
    await tick(40);
    expect(drawerRoot.textContent).not.toContain('Temp');

    // 2. Switch back to Browse & Filter, select visible items, bulk-add Beta
    const browseTabBtn = Array.from(drawerRoot.querySelectorAll('button.ltm-tab-btn')).find((b) =>
      b.textContent?.includes('Browse & Filter'),
    ) as HTMLButtonElement;
    browseTabBtn.click();
    await tick();

    const selectVisibleBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Select Visible',
    ) as HTMLButtonElement;
    selectVisibleBtn.click();
    await tick();

    const bulkBetaChip = Array.from(drawerRoot.querySelectorAll('.ltm-bulk-bar button.ltm-chip-btn')).find((b) =>
      b.textContent?.includes('Beta'),
    ) as HTMLButtonElement;
    bulkBetaChip.click();
    await tick();

    const bulkAddBtn = Array.from(drawerRoot.querySelectorAll('.ltm-bulk-bar button')).find((b) =>
      b.textContent === 'Add Selected Tags',
    ) as HTMLButtonElement;
    bulkAddBtn.click();
    await tick(40);

    expect(drawerRoot.textContent).toContain('Updated 3 item(s).');

    disposeFrontend();
    disposeBackend();
  });

  test('opens Manage tag categories modal from Tag List, sorts categories & tags, updates character cards, and renders dividers', async () => {
    const host = createMockLumiverseHost({
      characters: [makeChar('c1', 'Aria', ['Husband', 'OC'])],
      chats: [],
      confirmResult: true,
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick();

    const landingMount = host.mountNodes.get('landing_characters')!;
    const manageTagsBtn = Array.from(landingMount.querySelectorAll('button')).find((b) =>
      b.textContent === 'Manage tags',
    ) as HTMLButtonElement;
    manageTagsBtn.click();
    await tick();

    expect(host.modals).toHaveLength(1);
    expect(host.modals[0]!.options.title).toBe('Manage tag categories');
    const modalRoot = host.modals[0]!.handle.root;

    // Set divider symbol to "ϑϱ" and create two categories: "Relation" then "Main"
    const dividerInput = modalRoot.querySelector('input[aria-label="Group divider symbol"]') as HTMLInputElement;
    dividerInput.value = 'ϑϱ';
    dividerInput.dispatchEvent(new Event('input'));

    const newCatInput = modalRoot.querySelector('input[aria-label="New category name"]') as HTMLInputElement;
    const addCatBtn = Array.from(modalRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Add category',
    ) as HTMLButtonElement;

    newCatInput.value = 'Relation';
    addCatBtn.click();
    newCatInput.value = 'Main';
    addCatBtn.click();
    await tick();

    // Move "Main" above "Relation" using "↑ Category"
    const upButtons = Array.from(modalRoot.querySelectorAll('button')).filter(
      (b) => b.textContent === '↑ Category' && !(b as HTMLButtonElement).disabled,
    ) as HTMLButtonElement[];
    upButtons[0]!.click();
    await tick();

    // Assign OC -> Main and Husband -> Relation, and add a 1-sentence description to OC
    const ocDescInput = modalRoot.querySelector('input[aria-label="Description for tag OC"]') as HTMLInputElement;
    ocDescInput.value = 'Original character created by the user.';
    ocDescInput.dispatchEvent(new Event('input'));

    const ocCatSelect = modalRoot.querySelector('select[aria-label="Category for tag OC"]') as HTMLSelectElement;
    const mainOpt = Array.from(ocCatSelect.options).find((o) => o.textContent === 'Main')!;
    ocCatSelect.value = mainOpt.value;
    ocCatSelect.dispatchEvent(new Event('change'));
    await tick();

    const husbandCatSelect = modalRoot.querySelector('select[aria-label="Category for tag Husband"]') as HTMLSelectElement;
    const relOpt = Array.from(husbandCatSelect.options).find((o) => o.textContent === 'Relation')!;
    husbandCatSelect.value = relOpt.value;
    husbandCatSelect.dispatchEvent(new Event('change'));
    await tick();

    // Save & apply
    const saveBtn = Array.from(modalRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Save & apply',
    ) as HTMLButtonElement;
    saveBtn.click();
    await tick(50);

    // Native character card tags updated in Main -> Relation order!
    expect(host.characters[0]?.tags).toEqual(['OC', 'Husband']);

    // Tag List on landing_characters shows divider symbol "ϑϱ" without category names
    expect(landingMount.textContent).toContain('ϑϱ');
    expect(landingMount.textContent).not.toContain('Main');
    expect(landingMount.textContent).not.toContain('Relation');

    // Selecting OC in Tag List displays its saved description in the preview box & tooltip
    const ocPill = Array.from(landingMount.querySelectorAll('.ltm-taglist-pill')).find((b) =>
      b.textContent === 'OC',
    ) as HTMLButtonElement;
    expect(ocPill.title).toContain('Original character created by the user.');
    ocPill.click();
    await tick();
    expect(landingMount.textContent).toContain('Original character created by the user.');

    // Toggle Hide/Show in Tag List
    const hideBtn = Array.from(landingMount.querySelectorAll('button')).find((b) =>
      b.textContent === 'Hide',
    ) as HTMLButtonElement;
    hideBtn.click();
    await tick();
    expect(landingMount.querySelectorAll('.ltm-taglist-pill')).toHaveLength(0);

    const showBtn = Array.from(landingMount.querySelectorAll('button')).find((b) =>
      b.textContent === 'Show',
    ) as HTMLButtonElement;
    showBtn.click();
    await tick();
    expect(landingMount.querySelectorAll('.ltm-taglist-pill')).toHaveLength(2);

    disposeFrontend();
    disposeBackend();
  });

  test('paginates large character/chat lists and provides Tag List filter + Expand/Compact controls for mobile', async () => {
    const manyChars = Array.from({ length: 55 }, (_, i) =>
      makeChar(`c-${i}`, `Character ${i}`, i < 14 ? [`Tag-${i}`] : []),
    );
    const host = createMockLumiverseHost({
      characters: manyChars,
      chats: [],
    });

    const disposeBackend = initTagManagerBackend(host.spindle);
    const disposeFrontend = setup(host.ctx);
    await tick(40);

    const drawerRoot = host.drawerTabs[0]!.handle.root;
    // Browse caps initial render at 40 cards instead of all 55
    expect(drawerRoot.querySelectorAll('.ltm-item-card')).toHaveLength(40);
    expect(drawerRoot.textContent).toContain('Showing 40 of 55 matching items');

    const showMoreBtn = Array.from(drawerRoot.querySelectorAll('button')).find((b) =>
      b.textContent === 'Show more',
    ) as HTMLButtonElement;
    showMoreBtn.click();
    await tick();
    expect(drawerRoot.querySelectorAll('.ltm-item-card')).toHaveLength(55);

    // Landing Tag List with >10 tags has Filter tags... and Expand/Compact toggle
    const landingMount = host.mountNodes.get('landing_characters')!;
    const expandBtn = Array.from(landingMount.querySelectorAll('button')).find((b) =>
      b.textContent === 'Expand',
    ) as HTMLButtonElement;
    expect(expandBtn).toBeDefined();
    expandBtn.click();
    await tick();
    expect(landingMount.querySelector('.ltm-taglist-scroll.is-expanded')).not.toBeNull();

    const tagFilterInput = landingMount.querySelector('input[aria-label="Filter tag list"]') as HTMLInputElement;
    tagFilterInput.value = 'Tag-12';
    tagFilterInput.dispatchEvent(new Event('input'));
    await tick();
    const visiblePills = Array.from(landingMount.querySelectorAll('.ltm-taglist-pill'));
    expect(visiblePills.map((p) => p.textContent)).toEqual(['Tag-12']);

    disposeFrontend();
    disposeBackend();
  });
});
