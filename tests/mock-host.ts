import { Window } from 'happy-dom';
import type {
  CharacterDTO,
  ChatDTO,
  PermissionChangedDetail,
  SpindleAPI,
  SpindleCharacterEditorState,
  SpindleCharacterEditorTabHandle,
  SpindleCharacterEditorTabOptions,
  SpindleConfirmOptions,
  SpindleConfirmResult,
  SpindleDrawerTabHandle,
  SpindleDrawerTabOptions,
  SpindleFrontendContext,
  SpindleInputBarActionHandle,
  SpindleInputBarActionOptions,
  SpindleManifest,
  SpindleModalHandle,
  SpindleModalOptions,
  SpindleMountPoint,
  SpindleUIKeyboardState,
} from 'lumiverse-spindle-types';

let domInstalled = false;

export function ensureDomGlobals(): void {
  if (domInstalled) return;
  const win = new Window({ url: 'http://localhost:3000/' });
  const globals: Record<string, unknown> = {
    window: win,
    document: win.document,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLButtonElement: win.HTMLButtonElement,
    HTMLSelectElement: win.HTMLSelectElement,
    HTMLOptionElement: win.HTMLOptionElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    HTMLLabelElement: win.HTMLLabelElement,
    Node: win.Node,
    Event: win.Event,
    MouseEvent: win.MouseEvent,
    KeyboardEvent: win.KeyboardEvent,
  };
  for (const [k, v] of Object.entries(globals)) {
    (globalThis as Record<string, unknown>)[k] = v;
  }
  domInstalled = true;
}

export interface MockHostOptions {
  characters?: CharacterDTO[];
  chats?: ChatDTO[];
  activeChatId?: string | null;
  activeCharacterId?: string | null;
  permissions?: string[];
  backendCapabilities?: Record<string, number>;
  frontendCapabilities?: Record<string, number>;
  omitCharacterEditor?: boolean;
  omitInputBarAction?: boolean;
  omitUiEvents?: boolean;
  omitOnTeardown?: boolean;
  mountPointsInitiallyMissing?: boolean;
  confirmResult?: boolean;
}

export interface MockDrawerTabRecord {
  options: SpindleDrawerTabOptions;
  handle: SpindleDrawerTabHandle;
  badge: string | null;
  activatedCount: number;
  destroyed: boolean;
}

export interface MockInputBarActionRecord {
  options: SpindleInputBarActionOptions;
  label: string;
  subtitle?: string;
  enabled: boolean;
  destroyed: boolean;
  handle: SpindleInputBarActionHandle;
  click(): void;
}

export interface MockHostHarness {
  spindle: SpindleAPI;
  ctx: SpindleFrontendContext;
  characters: CharacterDTO[];
  chats: ChatDTO[];
  storageMap: Map<string, string>;
  drawerTabs: MockDrawerTabRecord[];
  charEditorTabs: Array<{ options: SpindleCharacterEditorTabOptions; handle: SpindleCharacterEditorTabHandle; destroyed: boolean }>;
  inputBarActions: MockInputBarActionRecord[];
  modals: Array<{ options: SpindleModalOptions; handle: SpindleModalHandle; dismissed: boolean }>;
  confirms: SpindleConfirmOptions[];
  injectedStyles: string[];
  mountNodes: Map<SpindleMountPoint, HTMLElement>;
  registeredCommands: string[];
  emitBackendEvent(event: string, payload: unknown, userId?: string): void;
  emitFrontendEvent(event: string, payload: unknown): void;
  invokeCommand(commandId: string, chatId?: string | null, characterId?: string | null): Promise<void>;
  setActiveChat(chatId: string | null, characterId: string | null): void;
  setMountPointAvailable(point: SpindleMountPoint, available: boolean): void;
  setKeyboardState(state: SpindleUIKeyboardState): void;
  setCharacterEditorState(state: Partial<SpindleCharacterEditorState>): void;
  grantPermissions(perms: string[]): void;
  revokePermissions(perms: string[]): void;
  getListenerCounts(): {
    backendEvents: number;
    frontendEvents: number;
    frontendMsgHandlers: number;
    backendMsgHandlers: number;
  };
  resetDom(): void;
}

function makeUuidFactory() {
  let counter = 0;
  return {
    v4(): string {
      counter += 1;
      const hex = counter.toString(16).padStart(12, '0');
      return `00000000-0000-4000-8000-${hex}`;
    },
    v7(): string {
      counter += 1;
      const ts = (1700000000000 + counter).toString(16).padStart(12, '0');
      return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7000-8000-${counter.toString(16).padStart(12, '0')}`;
    },
  };
}

export function createMockLumiverseHost(options: MockHostOptions = {}): MockHostHarness {
  ensureDomGlobals();
  document.head.innerHTML = '';
  document.body.innerHTML = '';

  const manifest: SpindleManifest = {
    version: '1.0.0',
    name: 'Tag Manager',
    identifier: 'lumiverse_tag_manager',
    author: 'Test',
    github: 'https://example.com',
    homepage: 'https://example.com',
    permissions: ['characters', 'chats'],
  };

  const characters: CharacterDTO[] = (options.characters ?? []).map((c) => ({
    ...c,
    tags: [...c.tags],
    alternate_greetings: [...c.alternate_greetings],
    world_book_ids: [...c.world_book_ids],
    extensions: { ...c.extensions },
  }));
  const chats: ChatDTO[] = (options.chats ?? []).map((c) => ({
    ...c,
    metadata: { ...c.metadata },
  }));

  const grantedPerms = new Set<string>(options.permissions ?? ['characters', 'chats']);
  const storageMap = new Map<string, string>();
  const uuidGen = makeUuidFactory();

  let activeChatId: string | null = options.activeChatId ?? null;
  let activeCharacterId: string | null = options.activeCharacterId ?? null;

  const backendEventHandlers = new Map<string, Set<(payload: unknown, userId?: string) => void>>();
  const permissionChangedHandlers = new Set<(detail: PermissionChangedDetail) => void>();
  const frontendEventHandlers = new Map<string, Set<(payload: unknown) => void>>();
  const frontendMsgHandlers = new Set<(payload: unknown) => void>();
  const backendMsgHandlers = new Set<(payload: unknown, userId: string, frontendSessionId?: string) => void>();
  const commandHandlers = new Set<(commandId: string, context: any, origin?: any) => void | Promise<void>>();
  const registeredCommands: string[] = [];

  const drawerTabs: MockDrawerTabRecord[] = [];
  const charEditorTabs: Array<{ options: SpindleCharacterEditorTabOptions; handle: SpindleCharacterEditorTabHandle; destroyed: boolean }> = [];
  const inputBarActions: MockInputBarActionRecord[] = [];
  const modals: Array<{ options: SpindleModalOptions; handle: SpindleModalHandle; dismissed: boolean }> = [];
  const confirms: SpindleConfirmOptions[] = [];
  const injectedStyles: string[] = [];
  const mountNodes = new Map<SpindleMountPoint, HTMLElement>();
  const availableMounts = new Set<SpindleMountPoint>();
  if (!options.mountPointsInitiallyMissing) {
    availableMounts.add('chat_header_right');
    availableMounts.add('landing_characters');
  }

  let keyboardState: SpindleUIKeyboardState = {
    visible: false,
    insetBottom: 0,
    viewportWidth: 1024,
    viewportHeight: 768,
  };
  const keyboardHandlers = new Set<(state: SpindleUIKeyboardState) => void>();

  let charEditorState: SpindleCharacterEditorState = {
    open: false,
    characterId: null,
    activeTabId: null,
    extensions: {},
  };
  const charEditorHandlers = new Set<(state: SpindleCharacterEditorState) => void>();

  const teardownHandlers = new Set<() => void>();

  const backendCaps = options.backendCapabilities ?? {
    'uuid-v1': 1,
    'frontend-session-routing-v1': 1,
  };
  const frontendCaps = options.frontendCapabilities ?? {
    'frontend-uuid-v1': 1,
  };

  const notifyPermissionChanged = (permission: string, granted: boolean) => {
    const allGranted = Array.from(grantedPerms);
    for (const h of permissionChangedHandlers) {
      h({
        extensionId: manifest.identifier,
        permission,
        granted,
        allGranted,
      });
    }
  };

  const makeStorage = () => ({
    async read(path: string) {
      const val = storageMap.get(path);
      if (val === undefined) throw new Error(`File not found: ${path}`);
      return val;
    },
    async write(path: string, data: string) {
      storageMap.set(path, data);
    },
    async readBinary() {
      return new Uint8Array();
    },
    async writeBinary() {},
    async delete(path: string) {
      storageMap.delete(path);
    },
    async list(prefix = '') {
      return Array.from(storageMap.keys()).filter((k) => k.startsWith(prefix));
    },
    async exists(path: string) {
      return storageMap.has(path);
    },
    async mkdir() {},
    async move(from: string, to: string) {
      const val = storageMap.get(from);
      if (val !== undefined) {
        storageMap.set(to, val);
        storageMap.delete(from);
      }
    },
    async stat(path: string) {
      const val = storageMap.get(path);
      return {
        exists: val !== undefined,
        isFile: val !== undefined,
        isDirectory: false,
        sizeBytes: val?.length ?? 0,
        modifiedAt: new Date().toISOString(),
      };
    },
    async getJson<T>(path: string, opts?: { fallback?: T }): Promise<T> {
      const val = storageMap.get(path);
      if (val === undefined) return opts?.fallback as T;
      return JSON.parse(val) as T;
    },
    async setJson(path: string, value: unknown, opts?: { indent?: number }) {
      storageMap.set(path, JSON.stringify(value, null, opts?.indent));
    },
  });

  const requirePerm = (perm: string) => {
    if (!grantedPerms.has(perm)) {
      throw new Error(`PERMISSION_DENIED:${perm}`);
    }
  };

  const spindle = {
    manifest,
    host: {
      descriptorVersion: 1 as const,
      lumiverseVersion: '1.0.0',
      capabilities: backendCaps,
      extensionInstallationId: 'inst-1',
    },
    uuid: {
      async v4() {
        return uuidGen.v4();
      },
      async v7() {
        return uuidGen.v7();
      },
    },
    log: {
      info() {},
      warn() {},
      error() {},
    },
    storage: makeStorage(),
    userStorage: makeStorage(),
    permissions: {
      async getGranted() {
        return Array.from(grantedPerms);
      },
      has(perm: string) {
        return grantedPerms.has(perm);
      },
      onDenied() {
        return () => {};
      },
      onChanged(handler: (detail: PermissionChangedDetail) => void) {
        permissionChangedHandlers.add(handler);
        return () => permissionChangedHandlers.delete(handler);
      },
    },
    characters: {
      async list(opts?: { limit?: number; offset?: number }) {
        requirePerm('characters');
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 50;
        return {
          data: characters.slice(offset, offset + limit).map((c) => ({ ...c, tags: [...c.tags] })),
          total: characters.length,
        };
      },
      async get(id: string) {
        requirePerm('characters');
        const found = characters.find((c) => c.id === id);
        return found ? { ...found, tags: [...found.tags] } : null;
      },
      async create(input: any) {
        requirePerm('characters');
        const created: CharacterDTO = {
          id: uuidGen.v7(),
          name: input.name,
          description: input.description ?? '',
          personality: '',
          scenario: '',
          first_mes: '',
          mes_example: '',
          creator_notes: '',
          system_prompt: '',
          post_history_instructions: '',
          tags: [...(input.tags ?? [])],
          alternate_greetings: [],
          creator: '',
          image_id: null,
          world_book_ids: [],
          extensions: {},
          created_at: Date.now(),
          updated_at: Date.now(),
        };
        characters.push(created);
        return { ...created };
      },
      async setAvatar() {
        throw new Error('Not implemented');
      },
      async update(id: string, input: any) {
        requirePerm('characters');
        const found = characters.find((c) => c.id === id);
        if (!found) throw new Error('Character not found');
        if (input.name !== undefined) found.name = input.name;
        if (input.tags !== undefined) found.tags = [...input.tags];
        if (input.extensions !== undefined) {
          found.extensions = { ...found.extensions, ...input.extensions };
        }
        found.updated_at = Date.now();
        return { ...found, tags: [...found.tags] };
      },
      async delete(id: string) {
        requirePerm('characters');
        const idx = characters.findIndex((c) => c.id === id);
        if (idx === -1) return false;
        characters.splice(idx, 1);
        return true;
      },
    },
    chats: {
      async list(opts?: { characterId?: string; limit?: number; offset?: number }) {
        requirePerm('chats');
        const filtered = opts?.characterId
          ? chats.filter((c) => c.character_id === opts.characterId)
          : chats;
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 50;
        return {
          data: filtered.slice(offset, offset + limit).map((c) => ({ ...c, metadata: { ...c.metadata } })),
          total: filtered.length,
        };
      },
      async get(id: string) {
        requirePerm('chats');
        const found = chats.find((c) => c.id === id);
        return found ? { ...found, metadata: { ...found.metadata } } : null;
      },
      async getActive() {
        requirePerm('chats');
        const found = chats.find((c) => c.id === activeChatId);
        return found ? { ...found, metadata: { ...found.metadata } } : null;
      },
      async update(id: string, input: any) {
        requirePerm('chats');
        const found = chats.find((c) => c.id === id);
        if (!found) throw new Error('Chat not found');
        if (input.name !== undefined) found.name = input.name;
        if (input.metadata !== undefined) found.metadata = { ...input.metadata };
        found.updated_at = Date.now();
        return { ...found };
      },
      async compareAndSetMetadata() {
        return null;
      },
      async delete(id: string) {
        requirePerm('chats');
        const idx = chats.findIndex((c) => c.id === id);
        if (idx === -1) return false;
        chats.splice(idx, 1);
        return true;
      },
      async getMemories() {
        return { chunks: [] } as any;
      },
    },
    on(event: string, handler: (payload: unknown, userId?: string) => void) {
      const set = backendEventHandlers.get(event) ?? new Set();
      set.add(handler);
      backendEventHandlers.set(event, set);
      return () => set.delete(handler);
    },
    sendToFrontend(payload: unknown) {
      queueMicrotask(() => {
        for (const handler of Array.from(frontendMsgHandlers)) {
          handler(payload);
        }
      });
    },
    onFrontendMessage(handler: (payload: unknown, userId: string, frontendSessionId?: string) => void) {
      backendMsgHandlers.add(handler);
      return () => backendMsgHandlers.delete(handler);
    },
    commands: {
      register(cmds: Array<{ id: string }>) {
        registeredCommands.length = 0;
        for (const c of cmds) registeredCommands.push(c.id);
      },
      unregister() {
        registeredCommands.length = 0;
      },
      onInvoked(handler: (commandId: string, context: any, origin?: any) => void | Promise<void>) {
        commandHandlers.add(handler);
        return () => commandHandlers.delete(handler);
      },
    },
    ui: {
      async getDrawerTabs() {
        return [];
      },
      async getSettingsTabs() {
        return [];
      },
      async openDrawerTab(tabId: string) {
        const rec = drawerTabs.find((t) => t.options.id === tabId);
        rec?.handle.activate();
      },
      async closeDrawer() {},
      async openSettings() {},
      async closeSettings() {},
      async openCommandPalette() {},
      async closeCommandPalette() {},
    },
  } as unknown as SpindleAPI;

  const domElementsCreated: Element[] = [];

  const ctx: SpindleFrontendContext = {
    manifest,
    frontendSessionId: 'session-1',
    host: {
      descriptorVersion: 1,
      lumiverseVersion: '1.0.0',
      capabilities: frontendCaps,
      extensionInstallationId: 'inst-1',
    },
    locale: {
      get: () => 'en',
      subscribe: () => () => {},
    },
    theme: {} as any,
    uuid: frontendCaps['frontend-uuid-v1']
      ? {
          v4: () => uuidGen.v4(),
          v7: () => uuidGen.v7(),
        }
      : undefined,
    files: {} as any,
    dom: {
      inject(target, html) {
        const hostEl = typeof target === 'string' ? document.querySelector(target) : target;
        if (!hostEl) throw new Error(`Target not found: ${String(target)}`);
        const wrap = document.createElement('div');
        wrap.innerHTML = html;
        hostEl.appendChild(wrap);
        domElementsCreated.push(wrap);
        return wrap;
      },
      uninject(el) {
        el.remove();
      },
      addStyle(css: string) {
        injectedStyles.push(css);
        const styleEl = document.createElement('style');
        styleEl.textContent = css;
        document.head.appendChild(styleEl);
        return () => {
          styleEl.remove();
          const idx = injectedStyles.indexOf(css);
          if (idx !== -1) injectedStyles.splice(idx, 1);
        };
      },
      createElement(tag, attrs) {
        const el = document.createElement(tag);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) {
            el.setAttribute(k, v);
          }
        }
        domElementsCreated.push(el);
        return el;
      },
      createSandboxFrame() {
        throw new Error('Not needed');
      },
      query: (s) => document.querySelector(s),
      queryAll: (s) => Array.from(document.querySelectorAll(s)),
      getMessageId: () => null,
      findMessageElement: () => null,
      listMessageElements: () => [],
      cleanup() {
        for (const el of domElementsCreated) el.remove();
        domElementsCreated.length = 0;
      },
    },
    events: {
      on(event: string, handler: (payload: any) => void) {
        const set = frontendEventHandlers.get(event) ?? new Set();
        set.add(handler);
        frontendEventHandlers.set(event, set);
        return () => set.delete(handler);
      },
      emit(event: string, payload: unknown) {
        for (const h of frontendEventHandlers.get(event) ?? []) h(payload);
      },
    },
    ui: {
      events: options.omitUiEvents
        ? (undefined as any)
        : {
            getKeyboardState: () => ({ ...keyboardState }),
            onKeyboardChange(handler) {
              keyboardHandlers.add(handler);
              return () => keyboardHandlers.delete(handler);
            },
            getDrawerState: () => ({ open: true, tabId: 'tag-manager' }),
            onDrawerChange: () => () => {},
            getSettingsState: () => ({ open: false, view: 'display' }),
            onSettingsChange: () => () => {},
            bindActionHandlers: () => () => {},
          },
      mount(point: SpindleMountPoint) {
        if (!availableMounts.has(point)) {
          throw new Error(`Mount point ${point} not currently rendered`);
        }
        const hostEl = document.createElement('div');
        hostEl.dataset.mountPoint = point;
        document.body.appendChild(hostEl);
        mountNodes.set(point, hostEl);
        return hostEl;
      },
      registerDrawerTab(tabOpts) {
        const root = document.createElement('div');
        root.dataset.drawerTab = tabOpts.id;
        document.body.appendChild(root);
        const activateListeners = new Set<() => void>();
        const record: MockDrawerTabRecord = {
          options: tabOpts,
          badge: null,
          activatedCount: 0,
          destroyed: false,
          handle: {
            root,
            tabId: tabOpts.id,
            setTitle() {},
            setShortName() {},
            setBadge(text) {
              record.badge = text;
            },
            activate() {
              record.activatedCount += 1;
              for (const fn of activateListeners) fn();
            },
            destroy() {
              record.destroyed = true;
              activateListeners.clear();
              root.remove();
            },
            onActivate(fn) {
              activateListeners.add(fn);
              return () => activateListeners.delete(fn);
            },
          },
        };
        drawerTabs.push(record);
        return record.handle;
      },
      registerCharacterEditorTab: options.omitCharacterEditor
        ? (undefined as any)
        : (tabOpts) => {
            const root = document.createElement('div');
            root.dataset.charTab = tabOpts.id;
            document.body.appendChild(root);
            const activateListeners = new Set<() => void>();
            const entry = {
              options: tabOpts,
              destroyed: false,
              handle: {
                root,
                tabId: tabOpts.id,
                setTitle() {},
                activate() {
                  for (const fn of activateListeners) fn();
                },
                destroy() {
                  entry.destroyed = true;
                  activateListeners.clear();
                  root.remove();
                },
                onActivate(fn) {
                  activateListeners.add(fn);
                  return () => activateListeners.delete(fn);
                },
              } as SpindleCharacterEditorTabHandle,
            };
            charEditorTabs.push(entry);
            return entry.handle;
          },
      characterEditor: options.omitCharacterEditor
        ? (undefined as any)
        : {
            getState: () => ({ ...charEditorState }),
            onChange(fn) {
              charEditorHandlers.add(fn);
              return () => charEditorHandlers.delete(fn);
            },
            setExtensions() {},
            updateExtensions() {},
            async flush() {},
          },
      registerPresetEditorTab: (() => {}) as any,
      registerPresetEditorToolbarItem: (() => {}) as any,
      presetEditor: {} as any,
      createFloatWidget: (() => {}) as any,
      requestDockPanel: (() => {}) as any,
      mountApp: (() => {}) as any,
      registerInputBarAction: options.omitInputBarAction
        ? (undefined as any)
        : (actionOpts: SpindleInputBarActionOptions): SpindleInputBarActionHandle => {
            const clickHandlers = new Set<() => void>();
            const rec: MockInputBarActionRecord = {
              options: actionOpts,
              label: actionOpts.label,
              subtitle: actionOpts.subtitle,
              enabled: actionOpts.enabled ?? true,
              destroyed: false,
              click() {
                for (const fn of clickHandlers) fn();
              },
              handle: {
                actionId: actionOpts.id,
                setLabel(label: string) {
                  rec.label = label;
                },
                setSubtitle(subtitle?: string) {
                  rec.subtitle = subtitle;
                },
                setEnabled(enabled: boolean) {
                  rec.enabled = enabled;
                },
                onClick(fn: () => void) {
                  clickHandlers.add(fn);
                  return () => clickHandlers.delete(fn);
                },
                destroy() {
                  rec.destroyed = true;
                  clickHandlers.clear();
                },
              },
            };
            inputBarActions.push(rec);
            return rec.handle;
          },
      async showContextMenu() {
        return { selectedKey: null };
      },
      showModal(modalOpts: SpindleModalOptions): SpindleModalHandle {
        const root = document.createElement('div');
        root.dataset.modalTitle = modalOpts.title;
        document.body.appendChild(root);
        const dismissListeners = new Set<() => void>();
        const rec = {
          options: modalOpts,
          dismissed: false,
          handle: {
            root,
            modalId: uuidGen.v4(),
            dismiss() {
              if (rec.dismissed) return;
              rec.dismissed = true;
              root.remove();
              for (const fn of dismissListeners) fn();
              dismissListeners.clear();
            },
            setTitle() {},
            onDismiss(fn) {
              dismissListeners.add(fn);
              return () => dismissListeners.delete(fn);
            },
          } as SpindleModalHandle,
        };
        modals.push(rec);
        return rec.handle;
      },
      async showConfirm(confirmOpts: SpindleConfirmOptions): Promise<SpindleConfirmResult> {
        confirms.push(confirmOpts);
        return { confirmed: options.confirmResult ?? true };
      },
      requestTabLocation() {},
      getTabLocation: () => ({ kind: 'main-drawer' }),
      getBuiltInTabTitle: () => undefined,
      getBuiltInTabRoot: () => undefined,
    },
    components: {} as any,
    containers: {
      registerContainer() {},
      unregisterContainer() {},
    },
    uploads: {
      async pickFile() {
        return [];
      },
    },
    permissions: {
      async getGranted() {
        return Array.from(grantedPerms);
      },
      async request(perms: string[]) {
        for (const p of perms) grantedPerms.add(p);
        for (const p of perms) {
          notifyPermissionChanged(p, true);
        }
        return Array.from(grantedPerms);
      },
    },
    getActiveChat: () => ({
      chatId: activeChatId,
      characterId: activeCharacterId,
    }),
    ready() {},
    deferReady() {},
    sendToBackend(payload: unknown) {
      queueMicrotask(() => {
        for (const handler of Array.from(backendMsgHandlers)) {
          handler(payload, 'user-1', 'session-1');
        }
      });
    },
    onBackendMessage(handler: (payload: unknown) => void) {
      frontendMsgHandlers.add(handler);
      return () => frontendMsgHandlers.delete(handler);
    },
    processes: {
      register: () => () => {},
    },
    messages: {
      registerTagInterceptor: () => () => {},
      renderWidget: () => () => {},
      removeWidget() {},
      getLatestMessageId: () => null,
      getMessageIdAtIndex: () => null,
      listMessageIds: () => [],
    },
    characters: {
      async get(id: string) {
        return characters.find((c) => c.id === id) ?? null;
      },
    },
    chats: {
      async updateMessage() {
        return {};
      },
    },
    onTeardown: options.omitOnTeardown
      ? undefined
      : (fn: () => void) => {
          teardownHandlers.add(fn);
          return () => teardownHandlers.delete(fn);
        },
  };

  return {
    spindle,
    ctx,
    characters,
    chats,
    storageMap,
    drawerTabs,
    charEditorTabs,
    inputBarActions,
    modals,
    confirms,
    injectedStyles,
    mountNodes,
    registeredCommands,
    emitBackendEvent(event, payload, userId) {
      for (const h of backendEventHandlers.get(event) ?? []) {
        h(payload, userId);
      }
    },
    emitFrontendEvent(event, payload) {
      for (const h of frontendEventHandlers.get(event) ?? []) {
        h(payload);
      }
    },
    async invokeCommand(commandId, chatId = activeChatId, characterId = activeCharacterId) {
      for (const h of commandHandlers) {
        await h(commandId, { chatId, characterId }, { userId: 'user-1', frontendSessionId: 'session-1' });
      }
    },
    setActiveChat(chatId, characterId) {
      activeChatId = chatId;
      activeCharacterId = characterId;
      for (const h of frontendEventHandlers.get('CHAT_SWITCHED') ?? []) {
        h({ chatId });
      }
    },
    setMountPointAvailable(point, available) {
      if (available) {
        availableMounts.add(point);
      } else {
        availableMounts.delete(point);
        const existing = mountNodes.get(point);
        existing?.remove();
        mountNodes.delete(point);
      }
    },
    setKeyboardState(state) {
      keyboardState = { ...state };
      for (const h of keyboardHandlers) h(keyboardState);
    },
    setCharacterEditorState(patch) {
      charEditorState = { ...charEditorState, ...patch };
      for (const h of charEditorHandlers) h(charEditorState);
    },
    grantPermissions(perms) {
      for (const p of perms) grantedPerms.add(p);
      for (const p of perms) {
        notifyPermissionChanged(p, true);
      }
    },
    revokePermissions(perms) {
      for (const p of perms) grantedPerms.delete(p);
      for (const p of perms) {
        notifyPermissionChanged(p, false);
      }
    },
    getListenerCounts() {
      let backendEvents = 0;
      for (const s of backendEventHandlers.values()) backendEvents += s.size;
      let frontendEvents = 0;
      for (const s of frontendEventHandlers.values()) frontendEvents += s.size;
      return {
        backendEvents,
        frontendEvents,
        frontendMsgHandlers: frontendMsgHandlers.size,
        backendMsgHandlers: backendMsgHandlers.size,
      };
    },
    resetDom() {
      document.head.innerHTML = '';
      document.body.innerHTML = '';
    },
  };
}
