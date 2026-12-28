/**
 * Games choose their colours for a black terminal (dark blue, plain black...).
 * On the shell's own panels a run keeps its hue but is lightened until it can
 * be read: WCAG 4.5:1 against the panel.
 */

type Rgb = readonly [number, number, number];

/** The panels game text is shown on (tokens.css, --ink-2: the lightest of them). */
const PANEL: Rgb = [0x15, 0x18, 0x1a];
const MIN_CONTRAST = 4.5;

function parse(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as unknown as Rgb;
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(color.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function luminance([r, g, b]: Rgb): number {
  const linear = (value: number) => {
    const c = Math.min(255, value) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const cache = new Map<string, string>();

/** `color` as given if it reads well on the shell's panels (or isn't one we can parse), else a lighter one. */
export function readableColor(color: string): string {
  const known = cache.get(color);
  if (known !== undefined) return known;
  const rgb = parse(color);
  let result = color;
  if (rgb && contrast(rgb, PANEL) < MIN_CONTRAST) {
    for (let mix = 0.05; mix <= 1; mix += 0.05) {
      const lighter = rgb.map((c) => Math.round(c + (255 - c) * mix)) as unknown as Rgb;
      if (contrast(lighter, PANEL) < MIN_CONTRAST) continue;
      result = `rgb(${lighter.join(' ')})`;
      break;
    }
  }
  if (cache.size > 500) cache.clear();
  cache.set(color, result);
  return result;
}
