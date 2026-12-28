import {
  SHEET_SETTING,
  type GameAdapter,
  type GameEvent,
  type GameHost,
  type GameInput,
  type GameSettingDescriptor,
  type GameSheet,
  type InitializeOptions,
  type SaveFile,
} from '@rogue-archive/game-api';

/**
 * A small game with no engine, for testing the platform's side of the contract
 * (packages/game-api) without building any game: it starts, records what it is
 * sent, shows what a test tells it to, and keeps its "saves" in memory.
 */
export class FakeAdapter implements GameAdapter {
  readonly apiVersion = 1 as const;
  readonly gameId = 'fake';
  readonly capabilities = {
    keyboard: true,
    pointer: true,
    touch: true,
    save: true,
    saveExport: true,
    offline: true,
    audio: false,
  };
  readonly commands = [
    { id: 'inventory', label: 'Inventory', shortcut: 'i', category: 'Items' },
    { id: 'rest', label: 'Rest a turn', shortcut: '.', category: 'Movement' },
    { id: 'north', label: 'North', shortcut: 'k', category: 'Movement' },
  ];
  readonly touchLayout = { actions: ['inventory', 'rest'], palette: ['inventory', 'rest'] };
  readonly settings: readonly GameSettingDescriptor[] = [
    SHEET_SETTING,
    {
      key: 'display',
      label: 'Display',
      default: 'tiles',
      options: [
        { value: 'tiles', label: 'Tiles' },
        { value: 'text', label: 'Text' },
      ],
      appliesOn: 'next-launch',
      lowMemory: 'text',
    },
  ];

  /** Everything sendInput was given. */
  readonly inputs: GameInput[] = [];
  /** Lifecycle and persistence calls, in order. */
  readonly calls: string[] = [];
  /** The settings it was started with. */
  startedWith: Record<string, unknown> = {};
  /** What exitPrompt answers: null for "nothing in progress". */
  inProgress = false;
  saves = new Map<string, SaveFile>();
  #host: GameHost | null = null;

  initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.calls.push('initialize');
    this.#host = host;
    this.startedWith = options.settings;
    const canvas = document.createElement('div');
    canvas.tabIndex = 0;
    canvas.className = 'fake-screen';
    options.mount.append(canvas);
    return Promise.resolve();
  }
  start(): Promise<void> {
    this.calls.push('start');
    return Promise.resolve();
  }
  sendInput(input: GameInput): void {
    this.inputs.push(input);
  }
  persist(): Promise<void> {
    this.calls.push('persist');
    return Promise.resolve();
  }
  setVisible(visible: boolean): void {
    this.calls.push(visible ? 'visible' : 'hidden');
  }
  applySetting(key: string, value: string | number): void {
    this.calls.push(`setting ${key}=${value}`);
  }
  exitPrompt() {
    if (!this.inProgress) return null;
    return {
      message: 'Save first?',
      options: [
        { id: 'save', label: 'Save and leave', primary: true },
        { id: 'abandon', label: 'Leave without saving', destructive: true },
      ],
    };
  }
  exitWith(optionId: string): Promise<void> {
    this.calls.push(`exit ${optionId}`);
    this.inProgress = false;
    return Promise.resolve();
  }
  exportSaves(): Promise<SaveFile[]> {
    return Promise.resolve([...this.saves.values()]);
  }
  importSaves(files: SaveFile[]): Promise<void> {
    this.calls.push(`import ${files.map((file) => file.path).join(' ')}`);
    for (const file of files) this.saves.set(file.path, file);
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    this.calls.push('shutdown');
    this.#host = null;
    return Promise.resolve();
  }

  /** For tests: what a real adapter does when its engine changes. */
  emit(event: GameEvent): void {
    this.#host?.emit(event);
  }
  show(sheet: GameSheet | null): void {
    this.emit({ type: 'sheet', sheet });
  }
}
