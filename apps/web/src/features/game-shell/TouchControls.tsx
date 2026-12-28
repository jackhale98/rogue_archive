import type {
  GameAdapter,
  GameCommandDescriptor,
  TouchAction,
  TouchControlLayout,
} from '@rogue-archive/game-api';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * Game-agnostic touch controls. The adapter supplies command ids and labels
 * (and changes them with the game's context); these components only decide
 * how fingers pick them. Every control is also a real, labelled button so it
 * works with screen readers and keyboards.
 */

const REPEAT_DELAY_MS = 380;
const REPEAT_INTERVAL_MS = 150;
const LONG_PRESS_MS = 340;

/** Room kept between an open fan and the edges of the screen. */
const FAN_MARGIN = 8;

/** Moves a fan that would reach past the edge of the screen back onto it. */
function keepOnScreen(fan: HTMLElement): void {
  fan.style.translate = '';
  const origin = fan.offsetParent?.getBoundingClientRect();
  // The options themselves (they can wrap into a second column outside the
  // list's own box), where they will be once they have grown into place.
  const options = [...fan.children] as HTMLElement[];
  if (!origin || options.length === 0) return;
  const x0 = origin.left + fan.offsetLeft;
  const y0 = origin.top + fan.offsetTop;
  const left = x0 + Math.min(...options.map((option) => option.offsetLeft));
  const right = x0 + Math.max(...options.map((option) => option.offsetLeft + option.offsetWidth));
  const top = y0 + Math.min(...options.map((option) => option.offsetTop));
  const bottom = y0 + Math.max(...options.map((option) => option.offsetTop + option.offsetHeight));
  // (Not window.innerWidth: on Android that grows with whatever sticks out.)
  const { clientWidth, clientHeight } = document.documentElement;
  const shift = (low: number, high: number, size: number) =>
    low < FAN_MARGIN ? FAN_MARGIN - low : Math.min(0, size - FAN_MARGIN - high);
  const x = Math.round(shift(left, right, clientWidth));
  const y = Math.round(shift(top, bottom, clientHeight));
  if (x !== 0 || y !== 0) fan.style.translate = `${x}px ${y}px`;
}

type Slot = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';
/** Clockwise from east, matching Math.atan2 sectors (screen y grows downwards). */
const SECTORS: Slot[] = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];
const ARROWS: Record<Slot, string> = { nw: '↖', n: '↑', ne: '↗', w: '←', e: '→', sw: '↙', s: '↓', se: '↘' };

/** Capture a pointer if the browser allows it (it refuses for pointers it doesn't know). */
function capture(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // Not capturable (e.g. already released); input still works without capture.
  }
}

export function haptic(enabled: boolean, pattern: number | number[] = 8): void {
  if (enabled && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
}

/**
 * Whether a key beside the label would break the label's longest word on the
 * narrow rails of a phone held sideways (about ten characters in all).
 */
function crowds(label: string, key: string): boolean {
  return Math.max(...label.split(/\s+/).map((word) => word.length)) + key.length >= 10;
}

/** A label longer than this has the dock's whole width: beside another button it would take four lines. */
const LONG_LABEL = 24;

/** "Shift+direction" is how it is done with a keyboard or a mouse: not a key to show on a button. */
const isKey = (shortcut: string) => !/direction|click/i.test(shortcut);

function describe(commands: readonly GameCommandDescriptor[], id: string) {
  return commands.find((command) => command.id === id);
}

export function normalizeAction(action: string | TouchAction): TouchAction {
  return typeof action === 'string' ? { command: action } : action;
}

/** Direction from a point relative to the pad center, or 'center' inside the dead zone. */
export function padSector(dx: number, dy: number, radius: number): Slot | 'center' {
  if (Math.hypot(dx, dy) < radius * 0.28) return 'center';
  const angle = Math.atan2(dy, dx);
  const index = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return SECTORS[index]!;
}

// ---------------------------------------------------------------------------

interface PadProps {
  adapter: GameAdapter;
  pad: NonNullable<TouchControlLayout['directionPad']>;
  hapticsEnabled: boolean;
}

/** A dialog is open over the element: it can't be touched, and the browser may not say that a touch ended. */
const covered = (element: Element) =>
  [...document.querySelectorAll('dialog[open]')].some((dialog) => !dialog.contains(element));

/** Circular thumb pad: press and slide toward a direction; hold to keep moving. */
export function ThumbPad({ adapter, pad, hapticsEnabled }: PadProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Slot | 'center' | null>(null);
  /** The touch that steers: the latest one on the pad. */
  const gesture = useRef<{ pointer: number; slot: Slot | 'center'; moved: boolean } | null>(null);
  /** The direction being repeated. There is only ever one, however many touches there were. */
  const repeat = useRef<ReturnType<typeof setTimeout>>(undefined);

  const send = useCallback(
    (slot: Slot | 'center') => {
      const command = slot === 'center' ? pad.center : pad[slot];
      if (!command) return;
      adapter.sendInput({ type: 'command', commandId: command });
      haptic(hapticsEnabled);
    },
    [adapter, pad, hapticsEnabled],
  );
  // What the pad does now: a repeat outlives the render it started in.
  const latest = useRef({ pad, send });
  useLayoutEffect(() => {
    latest.current = { pad, send };
  });

  const stopRepeat = useCallback(() => clearTimeout(repeat.current), []);
  const release = useCallback(() => {
    stopRepeat();
    gesture.current = null;
    setActive(null);
  }, [stopRepeat]);

  const startDirection = (slot: Slot) => {
    const g = gesture.current!;
    g.slot = slot;
    g.moved = true;
    setActive(slot);
    send(slot);
    const command = pad[slot];
    const next = (delay: number) => {
      clearTimeout(repeat.current);
      repeat.current = setTimeout(() => {
        // Held into another screen of the game: the finger meant what was there before.
        if (latest.current.pad[slot] !== command || !ref.current || covered(ref.current)) {
          release();
          return;
        }
        latest.current.send(slot);
        next(REPEAT_INTERVAL_MS);
      }, delay);
    };
    next(REPEAT_DELAY_MS);
  };

  const sectorAt = (clientX: number, clientY: number) => {
    const rect = ref.current!.getBoundingClientRect();
    return padSector(
      clientX - (rect.left + rect.width / 2),
      clientY - (rect.top + rect.height / 2),
      rect.width / 2,
    );
  };

  // A touch can end without a word to the pad (a dialog opened, another app came to the front).
  useEffect(() => {
    const lifted = (event: TouchEvent) => {
      if (event.touches.length > 0) return;
      stopRepeat();
      // (The pad's own pointerup, if there is one, comes first: a tap on the center is sent then.)
      setTimeout(release, 0);
    };
    window.addEventListener('touchend', lifted, true);
    window.addEventListener('touchcancel', lifted, true);
    window.addEventListener('blur', release);
    window.addEventListener('pagehide', release);
    document.addEventListener('visibilitychange', release);
    return () => {
      stopRepeat();
      window.removeEventListener('touchend', lifted, true);
      window.removeEventListener('touchcancel', lifted, true);
      window.removeEventListener('blur', release);
      window.removeEventListener('pagehide', release);
      document.removeEventListener('visibilitychange', release);
    };
  }, [release, stopRepeat]);

  const releaseIf = (pointer: number) => {
    if (gesture.current?.pointer === pointer) release();
  };

  return (
    <div
      ref={ref}
      className="thumb-pad"
      role="group"
      aria-label="Movement"
      data-active={active ?? undefined}
      onPointerDown={(event) => {
        event.preventDefault();
        stopRepeat();
        capture(ref.current!, event.pointerId);
        const slot = sectorAt(event.clientX, event.clientY);
        gesture.current = { pointer: event.pointerId, slot, moved: false };
        if (slot === 'center') setActive('center');
        else startDirection(slot);
      }}
      onPointerMove={(event) => {
        const g = gesture.current;
        if (!g || g.pointer !== event.pointerId) return;
        const slot = sectorAt(event.clientX, event.clientY);
        if (slot === g.slot) return;
        if (slot === 'center') {
          // Sliding back to the middle stops walking without sending anything.
          stopRepeat();
          g.slot = 'center';
          setActive('center');
        } else {
          startDirection(slot);
        }
      }}
      onPointerUp={(event) => {
        const g = gesture.current;
        if (!g || g.pointer !== event.pointerId) return;
        release();
        if (g.slot === 'center' && !g.moved) send('center');
      }}
      onPointerCancel={(event) => releaseIf(event.pointerId)}
      onLostPointerCapture={(event) => releaseIf(event.pointerId)}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className="thumb-pad__ring" aria-hidden="true" />
      {SECTORS.map((slot) => {
        const command = describe(adapter.commands, pad[slot]);
        return (
          <button
            key={slot}
            type="button"
            tabIndex={0}
            className={`thumb-pad__dir thumb-pad__dir--${slot}`}
            aria-label={
              command ? `${command.label}${command.shortcut ? ` (${command.shortcut})` : ''}` : slot
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                send(slot);
              }
            }}
          >
            <span aria-hidden="true">{ARROWS[slot]}</span>
          </button>
        );
      })}
      {pad.center ? (
        <button
          type="button"
          className="thumb-pad__center"
          aria-label={(() => {
            const command = describe(adapter.commands, pad.center);
            return command ? `${command.label}${command.shortcut ? ` (${command.shortcut})` : ''}` : 'Center';
          })()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              send('center');
            }
          }}
        >
          <span aria-hidden="true">{describe(adapter.commands, pad.center)?.shortcut ?? '•'}</span>
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface DockProps {
  adapter: GameAdapter;
  actions: (string | TouchAction)[];
  context: string;
  hapticsEnabled: boolean;
  /** Commands the shell handles itself (command list, keyboard). */
  onShellCommand(command: string): boolean;
  orientation: 'vertical' | 'horizontal';
  /** Reading order (menus, lettered choices) rather than stacked from the thumb. */
  reading?: boolean;
}

interface FanState {
  owner: string;
  options: string[];
  highlighted: string | null;
}

/** Context-aware action buttons; long-press a button with alternates to fan them out. */
export function ActionDock({
  adapter,
  actions,
  context,
  hapticsEnabled,
  onShellCommand,
  orientation,
  reading = false,
}: DockProps) {
  const [fan, setFan] = useState<FanState | null>(null);
  /** The buttons being pressed, by touch: two thumbs can tap in turn. */
  const presses = useRef(new Map<number, { timer?: ReturnType<typeof setTimeout>; opened: boolean }>());

  const run = (command: string) => {
    haptic(hapticsEnabled);
    if (onShellCommand(command)) return;
    adapter.sendInput({ type: 'command', commandId: command });
  };

  const optionAt = (x: number, y: number): string | null => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-fan-option]');
    return element?.dataset.fanOption ?? null;
  };

  const fanRef = useRef<HTMLUListElement>(null);
  const fanOwner = fan?.owner;
  useLayoutEffect(() => {
    if (fanOwner !== undefined && fanRef.current) keepOnScreen(fanRef.current);
  }, [fanOwner]);

  useEffect(() => {
    if (!fan) return;
    // Tapping anywhere outside an open fan closes it.
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.('.action-fan, .dock-button--open')) setFan(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [fan]);

  // The shell remounts the dock (key = context) when the game's context changes,
  // which also closes any open fan; clear a pending long-press timer on unmount.
  useEffect(() => {
    const pressed = presses.current;
    return () => pressed.forEach(({ timer }) => clearTimeout(timer));
  }, []);

  const labelFor = (action: TouchAction) => {
    const command = describe(adapter.commands, action.command);
    return action.label ?? command?.shortLabel ?? command?.label ?? action.command;
  };

  return (
    <div
      className={`action-dock action-dock--${orientation}${reading ? ' action-dock--reading' : ''}`}
      role="group"
      aria-label="Actions"
      data-context={context}
    >
      {actions.map(normalizeAction).map((action, index) => {
        const command = describe(adapter.commands, action.command);
        const label = labelFor(action);
        const alternates = action.alternates ?? [];
        const isOpen = fan?.owner === action.command;
        return (
          <div
            key={`${action.command}-${index}`}
            className={`action-dock__slot${action.wide || label.length > LONG_LABEL ? ' action-dock__slot--wide' : ''}`}
          >
            <button
              type="button"
              className={`dock-button${action.emphasis === 'primary' ? ' dock-button--primary' : ''}${isOpen ? ' dock-button--open' : ''}${action.active ? ' dock-button--active' : ''}`}
              aria-pressed={action.active === undefined ? undefined : action.active}
              aria-label={`${label}${command?.shortcut ? ` (${command.shortcut})` : ''}`}
              aria-haspopup={alternates.length > 0 ? 'menu' : undefined}
              aria-expanded={alternates.length > 0 ? isOpen : undefined}
              onPointerDown={(event) => {
                event.preventDefault();
                capture(event.currentTarget, event.pointerId);
                // (Another button's long press ends here.)
                presses.current.forEach(({ timer }) => clearTimeout(timer));
                const { pointerId } = event;
                presses.current.set(pointerId, { opened: false });
                if (alternates.length > 0) {
                  const timer = setTimeout(() => {
                    presses.current.set(pointerId, { opened: true });
                    setFan({ owner: action.command, options: alternates, highlighted: null });
                    haptic(hapticsEnabled, 12);
                  }, LONG_PRESS_MS);
                  presses.current.set(pointerId, { timer, opened: false });
                }
              }}
              onPointerMove={(event) => {
                if (!presses.current.get(event.pointerId)?.opened) return;
                const option = optionAt(event.clientX, event.clientY);
                setFan((current) => {
                  if (!current || current.highlighted === option) return current;
                  if (option) haptic(hapticsEnabled, 4);
                  return { ...current, highlighted: option };
                });
              }}
              onPointerUp={(event) => {
                const state = presses.current.get(event.pointerId);
                if (!state) return;
                presses.current.delete(event.pointerId);
                clearTimeout(state.timer);
                if (!state.opened) {
                  run(action.command);
                  return;
                }
                // Released over an option: choose it. Released on the button itself:
                // keep the fan open so an option can be tapped. Anywhere else: cancel.
                const option = optionAt(event.clientX, event.clientY);
                if (option) {
                  setFan(null);
                  run(option);
                } else if (
                  event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))
                ) {
                  setFan((current) => (current ? { ...current, highlighted: null } : current));
                } else {
                  setFan(null);
                }
              }}
              onPointerCancel={(event) => {
                clearTimeout(presses.current.get(event.pointerId)?.timer);
                presses.current.delete(event.pointerId);
                setFan(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  run(action.command);
                }
              }}
              onContextMenu={(event) => event.preventDefault()}
              // The action runs on pointerup. Cancelling the touch stops the browser's
              // follow-up click, which would otherwise land on whatever the action
              // opened under the finger (e.g. a command in the menu "More" opens).
              onTouchEnd={(event) => event.preventDefault()}
            >
              <span className="dock-button__label">{label}</span>
              {command?.shortcut && isKey(command.shortcut) ? (
                <kbd
                  className={`dock-button__key${crowds(label, command.shortcut) ? ' dock-button__key--crowds' : ''}`}
                >
                  {command.shortcut}
                </kbd>
              ) : null}
              {alternates.length > 0 ? <span className="dock-button__more" aria-hidden="true" /> : null}
            </button>
            {isOpen ? (
              <ul ref={fanRef} className="action-fan" role="menu" aria-label={`${label} options`}>
                {fan.options.map((option, i) => {
                  const optionCommand = describe(adapter.commands, option);
                  return (
                    <li key={option} role="none" style={{ '--i': i } as CSSProperties}>
                      <button
                        type="button"
                        role="menuitem"
                        data-fan-option={option}
                        className={`fan-option${fan.highlighted === option ? ' fan-option--hot' : ''}`}
                        onClick={() => {
                          setFan(null);
                          run(option);
                        }}
                      >
                        <span>{optionCommand?.label ?? option}</span>
                        {optionCommand?.shortcut ? <kbd>{optionCommand.shortcut}</kbd> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
