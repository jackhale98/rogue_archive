import {
  domKeyToInput,
  type GameInput,
  type GameSheet,
  type GameSheetAction,
  type GameSheetAnswer,
  type GameSheetFacts,
  type GameSheetItem,
} from '@rogue-archive/game-api';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { readableColor } from './readable-color.ts';
import { haptic } from './TouchControls.tsx';
import { plain, wrapColumns, type Text } from './wrap-columns.ts';

/**
 * A game's own screen (GameSheet in packages/game-api) as a native dialog.
 *
 * The engine drives it: what is shown is always the adapter's latest sheet,
 * and a tap only sends an answer. One dialog element serves every sheet, so
 * one screen following another swaps its contents instead of closing and
 * opening (no flicker).
 */

/** An engine often closes one screen and opens the next at once: wait this long before closing. */
const CLOSE_GRACE_MS = 90;
/** Touches this soon after a new screen appeared were meant for what was there before. */
const SETTLE_MS = 180;
/** The same answer twice within this time is a double tap. */
const REPEAT_MS = 350;
/** Counts (how many of a stack) are sent once the player stops changing them. */
const COUNT_DELAY_MS = 400;

/** Longer than this (letters), a fact takes two places beside each other; longer still, the whole line. */
const FACT_WIDE = 12.5;
const FACT_FULL = 30;

/** In letters of the usual width. */
const widthOf = (text: string) => text.length - (text.match(/[|.,:;'!iljtI1 ]/g)?.length ?? 0) / 2;

/** The facts on one subject. */
function Facts({ group }: { group: GameSheetFacts }) {
  return (
    <section className="sheet-facts" aria-label={group.heading}>
      {group.heading ? <h3>{group.heading}</h3> : null}
      <dl>
        {group.facts.map(({ label, value }, i) => {
          const text = plain(value);
          const drawn = text.includes('\n');
          const length = widthOf(`${label ? `${plain(label)} ` : ''}${text}`);
          return (
            <div
              key={i}
              className="sheet-fact"
              data-size={drawn || length > FACT_FULL ? 'full' : length > FACT_WIDE ? 'wide' : undefined}
              data-drawn={drawn || undefined}
            >
              {label ? (
                <dt>
                  <Runs text={label} />{' '}
                </dt>
              ) : null}
              <dd>
                <Runs text={value} />
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function Runs({ text }: { text: Text }) {
  if (typeof text === 'string') return <>{text}</>;
  return (
    <>
      {text.map((run, i) => (
        <span key={i} style={run.color ? { color: readableColor(run.color) } : undefined}>
          {run.text}
        </span>
      ))}
    </>
  );
}

/** Items that follow each other with the same heading, as one group. */
export function groupItems(items: readonly GameSheetItem[]): { group?: string; items: GameSheetItem[] }[] {
  const groups: { group?: string; items: GameSheetItem[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.group === item.group) last.items.push(item);
    else groups.push({ group: item.group, items: [item] });
  }
  return groups;
}

interface Props {
  /** The engine's open screen, or null. */
  sheet: GameSheet | null;
  hapticsEnabled: boolean;
  onAnswer(sheetId: string, answer: GameSheetAnswer): void;
  /** A key of a physical keyboard the dialog has no use for: the game's own. */
  onKey(input: GameInput): void;
  /** Opens the shell's menu: offered when the game itself gives no way out. */
  onMenu(): void;
  /** The dialog closed (the engine left its screen). */
  onClosed(): void;
}

export function GameSheetDialog({ sheet, hapticsEnabled, onAnswer, onKey, onMenu, onClosed }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Keeps the last sheet up for a moment after the engine closed it.
  const [shown, setShown] = useState<GameSheet | null>(sheet);
  if (sheet && sheet !== shown) setShown(sheet);
  useEffect(() => {
    if (sheet || !shown) return;
    const timer = setTimeout(() => setShown(null), CLOSE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [sheet, shown]);

  const live = useRef<GameSheet | null>(null);
  const callbacks = useRef({ onAnswer, onKey, onClosed });
  useLayoutEffect(() => {
    live.current = sheet;
    callbacks.current = { onAnswer, onKey, onClosed };
  });

  const open = shown !== null;
  const shownId = shown?.id ?? null;
  /** Where lists with the same title were scrolled to, while sheets follow each other. */
  const scrolls = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (shownId !== null) {
      if (!dialog.open) dialog.showModal();
      focusSheet(dialog, scrolls.current);
    } else {
      scrolls.current.clear();
      if (!dialog.open) return;
      dialog.close();
      callbacks.current.onClosed();
    }
  }, [shownId]);

  // Counts being changed, by item: shown at once, sent when the player pauses
  // (or before any other answer).
  const [counts, setCounts] = useState<Record<string, number>>({});
  const pending = useRef(new Map<string, number>());
  const countTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef({ key: '', screen: '', at: 0 });

  const flushCounts = useCallback(() => {
    clearTimeout(countTimer.current);
    const current = live.current;
    const waiting = [...pending.current];
    pending.current.clear();
    if (!current) return;
    for (const [id, count] of waiting) callbacks.current.onAnswer(current.id, { type: 'item', id, count });
  }, []);

  const answer = useCallback(
    (sheetId: string, reply: GameSheetAnswer) => {
      const current = live.current;
      if (!current || current.id !== sheetId) return;
      const key = `${sheetId} ${JSON.stringify(reply)}`;
      const now = performance.now();
      const marking = reply.type === 'item' && current.select === 'many';
      // The same dialog can turn into another screen (Back, then Close): then only a touch meant for
      // what was there before is ignored, as with a new dialog.
      const screen = `${current.title}\n${current.cancel}`;
      const again = last.current.screen === screen ? REPEAT_MS : SETTLE_MS;
      if (!marking && last.current.key === key && now - last.current.at < again) return;
      last.current = { key, screen, at: now };
      flushCounts();
      haptic(hapticsEnabled);
      callbacks.current.onAnswer(sheetId, reply);
    },
    [flushCounts, hapticsEnabled],
  );

  const setCount = (item: GameSheetItem, count: number) => {
    const next = Math.max(0, Math.min(item.max ?? 0, count));
    pending.current.set(item.id, next);
    setCounts((current) => ({ ...current, [item.id]: next }));
    clearTimeout(countTimer.current);
    countTimer.current = setTimeout(flushCounts, COUNT_DELAY_MS);
  };

  // The engine's own numbers replace the ones being changed as soon as it has them.
  const [countsFor, setCountsFor] = useState(shown);
  if (countsFor !== shown) {
    setCountsFor(shown);
    const kept =
      countsFor?.id === shown?.id
        ? Object.entries(counts).filter(
            ([id, count]) => shown?.items?.find((item) => item.id === id)?.count !== count,
          )
        : [];
    if (kept.length !== Object.keys(counts).length) setCounts(Object.fromEntries(kept));
  }
  useEffect(() => {
    const waiting = pending.current;
    return () => {
      clearTimeout(countTimer.current);
      waiting.clear();
    };
  }, [shown?.id]);

  const cancel = useCallback(() => {
    const current = live.current;
    if (current && current.cancel !== null) answer(current.id, { type: 'cancel' });
  }, [answer]);

  // A new screen: ignore touches meant for the previous one.
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (shownId === null) return;
    const timer = setTimeout(() => setSettled(shownId), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [shownId]);

  useSheetKeys(dialogRef, open, live, { cancel, key: (input) => callbacks.current.onKey(input) });
  useKeyboardInset(dialogRef, open && shown?.input !== undefined);

  const onBackdrop = (event: ReactMouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || event.target !== dialog || settled !== shownId) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) cancel();
  };

  const titleId = useId();
  const textId = useId();

  return (
    <dialog
      ref={dialogRef}
      className="game-sheet"
      data-size={shown?.size ?? 'list'}
      data-settling={settled === shownId ? undefined : 'true'}
      data-sheet-id={shown?.id}
      aria-labelledby={titleId}
      aria-describedby={shown?.size === 'question' && shown.text ? textId : undefined}
      tabIndex={-1}
      onClick={onBackdrop}
      onCancel={(event) => {
        // Android's Back, or an Escape the key handler didn't see.
        event.preventDefault();
        cancel();
      }}
      onClose={() => {
        // The browser closed it itself (a second Back): the engine decides, so it stays until then.
        const dialog = dialogRef.current;
        if (!dialog || dialog.open || !shown) return;
        dialog.showModal();
        cancel();
      }}
    >
      {shown ? (
        <SheetContents
          key={shown.id}
          sheet={shown}
          titleId={titleId}
          textId={textId}
          counts={counts}
          scrolls={scrolls}
          onAnswer={(reply) => answer(shown.id, reply)}
          onCount={setCount}
          onMenu={onMenu}
        />
      ) : null}
    </dialog>
  );
}

/**
 * A sheet's first focus: the field to type in, else the game's cursor, else
 * the dialog itself, so that Enter and Space are still the game's own.
 */
function focusSheet(dialog: HTMLDialogElement, scrolls: Map<string, number>): void {
  const field = dialog.querySelector<HTMLInputElement>('.sheet-input__field');
  const row = dialog.querySelector<HTMLElement>('[aria-current="true"]');
  if (field) {
    field.focus({ preventScroll: true });
    field.select();
  } else if (row && row.tagName === 'BUTTON') {
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
  } else {
    dialog.focus({ preventScroll: true });
    const body = dialog.querySelector('.game-sheet__body');
    const title = dialog.querySelector('h2')?.textContent ?? '';
    if (row) row.scrollIntoView({ block: 'center' });
    else if (body) body.scrollTop = scrolls.get(title) ?? 0;
  }
}

/** Where keys are typed text. */
const FIELD = 'input, textarea, select, [contenteditable="true"]';

/**
 * Physical keyboards: arrows, Page up/down, Home, End and Tab move in the
 * dialog, Enter and Space press what has the focus; everything else is the
 * game's own key and goes to it.
 */
function useSheetKeys(
  dialogRef: RefObject<HTMLDialogElement | null>,
  open: boolean,
  live: RefObject<GameSheet | null>,
  handlers: { cancel(): void; key(input: GameInput): void },
) {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  // In the step that opens the dialog: it has the focus from then on, and a key pressed
  // before a later effect ran would reach nobody.
  useLayoutEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      const target = event.target;
      if (!dialog || !(target instanceof Node)) return;
      // Not ours: a game's own key events, sent to its element (as some adapters do).
      if (!dialog.contains(target) && target !== document.body && target !== document.documentElement) return;
      const element = target instanceof HTMLElement ? target : dialog;
      const take = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      // The engine has closed this screen, which only fades: every key is the game's already.
      if (!live.current) {
        const input = domKeyToInput(event);
        if (!input) return;
        take();
        latest.current.key(input);
        return;
      }
      if (event.key === 'Escape') {
        take();
        latest.current.cancel();
        return;
      }
      if (event.key === 'Tab' || event.isComposing) return;
      if (element.matches(FIELD)) return;
      const control = element.closest<HTMLElement>('button');
      const plainKey = !event.ctrlKey && !event.altKey && !event.metaKey;
      if (control && plainKey && (event.key === 'Enter' || event.key === ' ')) {
        event.stopPropagation();
        return;
      }
      const body = dialog.querySelector<HTMLElement>('.game-sheet__body');
      if (plainKey && body) {
        const rows = [...dialog.querySelectorAll<HTMLElement>('.sheet-row__main')];
        const choices =
          rows.length > 0 ? rows : [...dialog.querySelectorAll<HTMLElement>('.game-sheet__actions button')];
        const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
        const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
        const scrollable = body.scrollHeight > body.clientHeight + 1;
        // Text to read scrolls; a list moves its cursor; a question's buttons take the arrows.
        if (step && vertical && rows.length === 0 && scrollable) {
          take();
          body.scrollBy({ top: step * 48 });
          return;
        }
        if (step && choices.length > 0 && (vertical || rows.length === 0)) {
          take();
          const at = choices.indexOf(document.activeElement as HTMLElement);
          const next = at < 0 ? (step > 0 ? 0 : choices.length - 1) : at + step;
          choices[Math.max(0, Math.min(choices.length - 1, next))]?.focus();
          return;
        }
        const end = body.scrollHeight - body.clientHeight;
        const page = body.clientHeight * 0.85;
        const to = {
          PageDown: body.scrollTop + page,
          PageUp: body.scrollTop - page,
          Home: 0,
          End: end,
          // As in a pager: the next page, and at the end the game's own Space.
          ...(rows.length === 0 && body.scrollTop < end - 1 ? { ' ': body.scrollTop + page } : {}),
        }[event.key];
        if (to !== undefined) {
          take();
          body.scrollTo({ top: to });
          return;
        }
      }
      const input = domKeyToInput(event);
      if (!input) return;
      take();
      latest.current.key(input);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dialogRef, live, open]);
}

/** Keeps a typed answer above the on-screen keyboard, which covers the page without resizing it. */
function useKeyboardInset(dialogRef: RefObject<HTMLDialogElement | null>, enabled: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const dialog = dialogRef.current;
    if (!enabled || !viewport || !dialog) return;
    const measure = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      dialog.style.setProperty('--keyboard', `${Math.round(covered)}px`);
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      dialog.style.removeProperty('--keyboard');
    };
  }, [dialogRef, enabled]);
}

interface ContentsProps {
  sheet: GameSheet;
  titleId: string;
  textId: string;
  counts: Record<string, number>;
  scrolls: RefObject<Map<string, number>>;
  onAnswer(answer: GameSheetAnswer): void;
  onCount(item: GameSheetItem, count: number): void;
  onMenu(): void;
}

function SheetContents({
  sheet,
  titleId,
  textId,
  counts,
  scrolls,
  onAnswer,
  onCount,
  onMenu,
}: ContentsProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const items = sheet.items ?? [];
  const select = sheet.select ?? (items.length > 0 ? 'one' : 'none');
  const current = items.find((item) => item.current)?.id;
  const [chosen, setChosen] = useState<string | null>(null);
  const [chosenFor, setChosenFor] = useState(sheet);
  if (chosenFor !== sheet) {
    setChosenFor(sheet);
    setChosen(null);
  }

  // Remember where this list was scrolled to, for the next one with its title.
  const { title } = sheet;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const positions = scrolls.current;
    return () => {
      if (body) positions.set(title, body.scrollTop);
    };
  }, [scrolls, title]);

  // The engine moved its cursor in the same screen: follow it.
  const before = useRef(current);
  useLayoutEffect(() => {
    if (before.current === current) return;
    before.current = current;
    if (!current || document.activeElement?.matches(FIELD)) return;
    const row = bodyRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const actions = sheet.actions ?? [];

  return (
    <div className="game-sheet__frame">
      <div className="game-sheet__header">
        <h2 id={titleId}>{sheet.title}</h2>
        {sheet.subtitle ? (
          <p className="game-sheet__subtitle">
            <Runs text={sheet.subtitle} />
          </p>
        ) : null}
        {sheet.cancel === null ? (
          <button type="button" className="game-sheet__menu" aria-label="Menu" onClick={onMenu}>
            <span aria-hidden="true">⋯</span>
          </button>
        ) : null}
      </div>

      <div className="game-sheet__body" ref={bodyRef}>
        {sheet.text && sheet.text.length > 0 ? (
          sheet.preformatted ? (
            <ColumnsText id={textId} lines={sheet.text} />
          ) : (
            <div id={textId} className="game-sheet__text">
              {sheet.text.map((line, i) => (
                <p key={i}>{plain(line).trim() === '' ? '\u00a0' : <Runs text={line} />}</p>
              ))}
            </div>
          )
        ) : null}

        {sheet.facts && sheet.facts.length > 0 ? (
          <div className="game-sheet__facts">
            {sheet.facts.map((group, i) => (
              <Facts key={i} group={group} />
            ))}
          </div>
        ) : null}

        {items.length > 0 ? (
          <div className="game-sheet__list" role="group" aria-labelledby={titleId}>
            {groupItems(items).map((group, i) => (
              <section key={`${i} ${group.group ?? ''}`} aria-label={group.group}>
                {group.group ? <h3 className="game-sheet__group">{group.group}</h3> : null}
                <ul>
                  {group.items.map((item) => (
                    <SheetRow
                      key={item.id}
                      item={item}
                      select={select}
                      count={counts[item.id] ?? item.count}
                      chosen={chosen === item.id}
                      onChoose={() => {
                        if (select === 'one') setChosen(item.id);
                        onAnswer({ type: 'item', id: item.id });
                      }}
                      onCount={(count) => onCount(item, count)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : null}

        {sheet.input ? (
          // A value the engine changed (a random name) replaces what is in the field.
          <SheetInput
            key={sheet.input.value ?? ''}
            input={sheet.input}
            onSubmit={(text) => onAnswer({ type: 'text', text })}
          />
        ) : null}
      </div>

      {actions.length > 0 || sheet.cancel !== null ? (
        <div className="game-sheet__actions" role="group" aria-label="Actions">
          {sheet.cancel !== null ? (
            <button
              type="button"
              className="button button--quiet game-sheet__cancel"
              onClick={() => onAnswer({ type: 'cancel' })}
            >
              {sheet.cancel}
            </button>
          ) : null}
          {actions.map((action) => (
            <SheetActionButton
              key={action.id}
              action={action}
              onPress={() => onAnswer({ type: 'action', id: action.id })}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Sizes of text in columns, in rem: the smallest that is easy to read, and that of text wrapped instead. */
const SMALLEST = 0.72;
const WRAPPED = 0.82;
/** A character's width in the monospace font, in ems; the text's margins, in rem. */
const CHARACTER = 0.61;
const MARGINS = 2;

/** Text whose columns matter: as written where it fits at a readable size, else wrapped (wrap-columns.ts). */
function ColumnsText({ id, lines }: { id: string; lines: readonly Text[] }) {
  const ref = useRef<HTMLDivElement>(null);
  // The dialog's width in rem (0: not known yet).
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const body = ref.current!.parentElement!;
    const measure = () =>
      setWidth(body.clientWidth / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, ...lines.map((line) => plain(line).trimEnd().length));
  const room = (size: number) => Math.floor((width - MARGINS) / (size * CHARACTER));
  if (width === 0 || columns <= room(SMALLEST))
    return (
      <div
        ref={ref}
        id={id}
        className="game-sheet__text game-sheet__text--pre"
        style={{ '--columns': columns } as CSSProperties}
      >
        {lines.map((line, i) => (
          <p key={i}>{plain(line).trim() === '' ? '\u00a0' : <Runs text={line} />}</p>
        ))}
      </div>
    );
  return (
    <div ref={ref} id={id} className="game-sheet__text game-sheet__text--wrapped">
      {wrapColumns(lines, room(WRAPPED)).map(({ kind, text, indent }, i) => (
        <p key={i} data-kind={kind} style={indent ? ({ '--indent': indent } as CSSProperties) : undefined}>
          {kind === 'blank' ? '\u00a0' : <Runs text={text} />}
        </p>
      ))}
    </div>
  );
}

function SheetActionButton({ action, onPress }: { action: GameSheetAction; onPress(): void }) {
  const disabled = action.disabled !== undefined;
  const style = action.primary ? 'button--primary' : action.destructive ? 'button--danger' : 'button--quiet';
  return (
    <button
      type="button"
      className={`button ${style}`}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onPress();
      }}
    >
      <span className="sheet-action__label">
        {action.label}
        {action.disabled ? <span className="sheet-action__reason">{action.disabled}</span> : null}
      </span>
      {action.key ? <kbd aria-hidden="true">{action.key}</kbd> : null}
    </button>
  );
}

interface RowProps {
  item: GameSheetItem;
  select: 'one' | 'many' | 'none';
  count: number | undefined;
  /** Tapped, and the engine hasn't answered yet. */
  chosen: boolean;
  onChoose(): void;
  onCount(count: number): void;
}

function SheetRow({ item, select, count, chosen, onChoose, onCount }: RowProps) {
  const disabled = item.disabled !== undefined;
  const stack = select === 'many' && (item.max ?? 1) > 1 && !disabled;
  const marked = count !== undefined ? count > 0 : item.selected === true;
  const contents = (
    <>
      {item.key ? (
        <kbd className="sheet-row__key" aria-hidden="true">
          {item.key}
        </kbd>
      ) : (
        <span className="sheet-row__key" />
      )}
      {select === 'many' ? (
        <span className="sheet-row__mark" aria-hidden="true">
          {marked ? '✓' : ''}
        </span>
      ) : null}
      <span className="sheet-row__text">
        <span className="sheet-row__label">
          <Runs text={item.label} />
        </span>
        {item.detail ? (
          <span className="sheet-row__detail">
            <Runs text={item.detail} />
          </span>
        ) : null}
        {item.disabled ? <span className="sheet-row__reason">{item.disabled}</span> : null}
      </span>
    </>
  );
  return (
    <li
      className={`sheet-row${select === 'many' && marked ? ' sheet-row--marked' : ''}${chosen ? ' sheet-row--chosen' : ''}`}
    >
      {select === 'none' ? (
        <div className="sheet-row__main sheet-row__main--static" aria-current={item.current || undefined}>
          {contents}
        </div>
      ) : (
        <button
          type="button"
          className="sheet-row__main"
          role={select === 'many' ? 'checkbox' : undefined}
          aria-checked={select === 'many' ? marked : undefined}
          aria-current={item.current || undefined}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onChoose();
          }}
        >
          {contents}
        </button>
      )}
      {stack ? (
        <span className="sheet-row__stepper" role="group" aria-label={`How many: ${plain(item.label)}`}>
          <button
            type="button"
            aria-label="Fewer"
            aria-disabled={(count ?? 0) <= 0 || undefined}
            onClick={() => onCount((count ?? 0) - 1)}
          >
            −
          </button>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Count"
            value={count ?? 0}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => onCount(Number(event.currentTarget.value.replace(/\D/g, '')) || 0)}
          />
          <button
            type="button"
            aria-label="More"
            aria-disabled={(count ?? 0) >= (item.max ?? 0) || undefined}
            onClick={() => onCount((count ?? 0) + 1)}
          >
            +
          </button>
          <span className="sheet-row__max">of {item.max}</span>
        </span>
      ) : item.count !== undefined && item.max !== undefined && item.max > 1 ? (
        <span className="sheet-row__max">
          {item.count} of {item.max}
        </span>
      ) : null}
    </li>
  );
}

function SheetInput({
  input,
  onSubmit,
}: {
  input: NonNullable<GameSheet['input']>;
  onSubmit(text: string): void;
}) {
  const [value, setValue] = useState(input.value ?? '');
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <form
      className="sheet-input"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(value);
      }}
    >
      <label htmlFor={id}>{input.label}</label>
      <div className="sheet-input__row">
        <input
          ref={field}
          id={id}
          className="sheet-input__field"
          type="text"
          inputMode={input.numeric ? 'numeric' : undefined}
          maxLength={input.maxLength}
          value={value}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(event) => setValue(event.currentTarget.value)}
        />
        <button type="submit" className="button button--primary">
          {input.submit ?? 'OK'}
        </button>
      </div>
      {input.suggestions && input.suggestions.length > 0 ? (
        <div className="sheet-input__suggestions" role="group" aria-label="Suggestions">
          {input.suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="button button--quiet"
              onClick={() => {
                setValue(suggestion);
                field.current?.focus();
              }}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
}
