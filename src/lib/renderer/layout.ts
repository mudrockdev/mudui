/**
 * A small flexbox-like layout engine working in whole terminal cells.
 *
 * `<box>` elements are flex containers (column by default), `<txt>` elements hold
 * inline, wrapping text, `<bitmap>` elements show images, and loose text inside
 * a box becomes an anonymous text block. Each frame, the element tree is turned into a tree of layout nodes, which
 * is measured, positioned and finally painted.
 */
import type { Rect } from "./geometry.js";
import {
  DEFAULT_CELL_SIZE,
  isRgbaImage,
  naturalCells,
  rowsPerColumn,
  type CellSize,
  type ImageFit,
  type RgbaImage,
} from "./image.js";
import { TElement, TText } from "./nodes.js";
import {
  computeStyle,
  mergeTextStyle,
  normalizedAttributes,
  resolve,
  type ComputedStyle,
  type Dimension,
  type TextStyle,
} from "./style.js";
import {
  PreparedText,
  stringWidth,
  type TextLine,
  type TextRun,
} from "./text.js";

export interface LayoutNode {
  /** `null` for anonymous text blocks */
  element: TElement | null;
  style: ComputedStyle;
  text: boolean;
  runs: TextRun[];
  /** Text style inherited by this node's content */
  inherited: TextStyle;
  children: LayoutNode[];
  rect: Rect;
  inner: Rect;
  lines: TextLine[];
  contentWidth: number;
  contentHeight: number;
  /** Measured sizes by available width: the last one, then older ones */
  measuredFor: number;
  measuredSize: { width: number; height: number } | null;
  measured: Map<number, { width: number; height: number }> | null;
  /** Border and padding widths */
  chrome: Chrome;
  /** Children that aren't absolutely positioned (computed on first use) */
  inFlow: LayoutNode[] | null;
  /** For text nodes: the runs split into glyphs, with cached line layouts */
  prepared: PreparedText | null;
  /** For `<bitmap>` elements: the image and how to show it */
  bitmap: Bitmap | null;
}

/** What a `<bitmap>` element shows */
export interface Bitmap {
  /** `null` while there is no (valid) `src` */
  image: RgbaImage | null;
  fit: ImageFit;
  /** `false` keeps the image in half blocks, even when the terminal has a graphics protocol */
  graphics: boolean;
}

/**
 * The pixel size of a cell during the current layout pass. Image sizes depend
 * on it, and layout runs synchronously, so a module variable is enough.
 */
let cell_size: CellSize = DEFAULT_CELL_SIZE;

export function isTextElement(element: TElement): boolean {
  const name = element.name;
  return name === "txt" || name === "text" || name === "span";
}

/**
 * Prepared text from the previous frame, reused while the text is unchanged:
 * per `<txt>` element, and per box for its anonymous text blocks (in order).
 */
const text_cache = new WeakMap<TElement, PreparedText>();
const anonymous_cache = new WeakMap<TElement, PreparedText[]>();

function prepare(runs: TextRun[], previous: PreparedText | undefined) {
  return previous?.matches(runs) ? previous : new PreparedText(runs);
}

const NO_STYLE: TextStyle = {};
const NO_RECT: Rect = { x: 0, y: 0, width: 0, height: 0 };

const ANONYMOUS_STYLE: ComputedStyle = computeStyle(new TElement("txt"));

function node(
  element: TElement | null,
  style: ComputedStyle,
  inherited: TextStyle,
): LayoutNode {
  return {
    element,
    style,
    text: false,
    runs: [],
    inherited,
    children: [],
    // replaced (never modified) when the node is laid out
    rect: NO_RECT,
    inner: NO_RECT,
    lines: [],
    contentWidth: 0,
    contentHeight: 0,
    measuredFor: -1,
    measuredSize: null,
    measured: null,
    chrome: style.insets,
    inFlow: null,
    prepared: null,
    bitmap: null,
  };
}

function bitmap_of(element: TElement): Bitmap {
  const attrs = normalizedAttributes(element);
  const src = attrs.get("src");
  const fit = attrs.get("fit");
  const graphics = attrs.get("graphics");
  return {
    image: isRgbaImage(src) ? src : null,
    fit: fit === "cover" || fit === "fill" ? fit : "contain",
    graphics: graphics !== false && graphics !== "false",
  };
}

function collect_runs(
  element: TElement,
  inherited: TextStyle,
  runs: TextRun[],
) {
  for (let child = element.first; child; child = child.next) {
    if (child instanceof TText) {
      if (child.data) runs.push({ text: child.data, style: inherited });
    } else if (child instanceof TElement) {
      const style = computeStyle(child);
      if (style.hidden) continue;
      collect_runs(child, mergeTextStyle(inherited, style.inlineText), runs);
    }
  }
}

function clear_layout(element: TElement) {
  element.layout = null;
  element.lines = null;
  for (let child = element.first; child; child = child.next)
    if (child instanceof TElement) clear_layout(child);
}

/** Builds the layout tree for `element` and its descendants */
export function build(
  element: TElement,
  inherited: TextStyle = NO_STYLE,
): LayoutNode | null {
  const style = computeStyle(element);

  if (style.hidden) {
    clear_layout(element);
    return null;
  }

  if (element.name === "bitmap") {
    const n = node(element, style, mergeTextStyle(inherited, style.text));
    n.bitmap = bitmap_of(element);
    // a bitmap has no content of its own besides the image
    for (let child = element.first; child; child = child.next)
      if (child instanceof TElement) clear_layout(child);
    return n;
  }

  if (isTextElement(element)) {
    const own = mergeTextStyle(inherited, style.inlineText);
    const n = node(element, style, own);
    n.text = true;
    collect_runs(element, own, n.runs);
    n.prepared = prepare(n.runs, text_cache.get(element));
    text_cache.set(element, n.prepared);
    // nested inline elements are part of this element's box
    for (let child = element.first; child; child = child.next)
      if (child instanceof TElement) clear_layout(child);
    return n;
  }

  const text_style = mergeTextStyle(inherited, style.text);
  const n = node(element, style, text_style);
  let pending = "";
  const previous = anonymous_cache.get(element);
  let anonymous: PreparedText[] | undefined;

  const flush = () => {
    const text = pending.trim();
    pending = "";
    if (!text) return;
    const anon = node(null, ANONYMOUS_STYLE, text_style);
    anon.text = true;
    anon.runs = [{ text, style: text_style }];
    anonymous ??= [];
    anon.prepared = prepare(anon.runs, previous?.[anonymous.length]);
    anonymous.push(anon.prepared);
    n.children.push(anon);
  };

  for (let child = element.first; child; child = child.next) {
    if (child instanceof TText) {
      pending += child.data;
    } else if (child instanceof TElement) {
      flush();
      const c = build(child, text_style);
      if (c) n.children.push(c);
    }
  }
  flush();
  if (anonymous) anonymous_cache.set(element, anonymous);
  else if (previous) anonymous_cache.delete(element);

  return n;
}

export interface Chrome {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function clamp(
  value: number,
  min: Dimension,
  max: Dimension,
  base: number,
): number {
  const lo = resolve(min, base);
  const hi = resolve(max, base);
  if (hi !== undefined) value = Math.min(value, hi);
  if (lo !== undefined) value = Math.max(value, lo);
  return Math.max(0, value);
}

function flow(n: LayoutNode): LayoutNode[] {
  if (n.inFlow) return n.inFlow;
  let all = true;
  for (const c of n.children) if (c.style.absolute) all = false;
  return (n.inFlow = all
    ? n.children
    : n.children.filter((c) => !c.style.absolute));
}

/** Natural size of the node when given `available` columns (and an optional definite height base) */
export function measure(
  n: LayoutNode,
  available: number,
): { width: number; height: number } {
  available = Math.max(0, Math.floor(available));
  if (n.measuredFor === available) return n.measuredSize!;
  const cached = n.measured?.get(available);
  if (cached) return cached;

  const s = n.style;
  const c = n.chrome;
  const cx = c.left + c.right;
  const cy = c.top + c.bottom;
  const fixed_width = resolve(s.width, available);
  const fixed_height =
    s.height && !s.height.percent ? s.height.value : undefined;

  let result: { width: number; height: number };

  if (n.bitmap) {
    result = measure_bitmap(
      n,
      n.bitmap.image,
      available,
      fixed_width,
      fixed_height,
    );
  } else if (n.text) {
    const outer = fixed_width ?? available;
    const inner = Math.max(0, outer - cx);
    const prepared = n.prepared ?? new PreparedText(n.runs);
    const width = Math.min(prepared.natural, inner);
    const lines = prepared.layout(
      s.wrap === "wrap" ? Math.max(1, width) : width,
      s.wrap,
    );
    const empty = n.runs.length === 0 && !s.fill;
    result = {
      width: clamp(
        fixed_width ?? width + cx,
        s.minWidth,
        s.maxWidth,
        available,
      ),
      height: clamp(
        fixed_height ?? (empty ? 0 : lines.length) + cy,
        s.minHeight,
        s.maxHeight,
        0,
      ),
    };
  } else {
    const outer = fixed_width ?? available;
    const inner = Math.max(0, outer - cx);
    const content = measure_content(n, inner);
    result = {
      width: clamp(
        fixed_width ?? Math.min(content.width + cx, available),
        s.minWidth,
        s.maxWidth,
        available,
      ),
      height: clamp(
        fixed_height ?? content.height + cy,
        s.minHeight,
        s.maxHeight,
        0,
      ),
    };
  }

  if (n.measuredSize) {
    n.measured ??= new Map();
    n.measured.set(n.measuredFor, n.measuredSize);
  }
  n.measuredFor = available;
  n.measuredSize = result;
  return result;
}

/**
 * The size of a `<bitmap>`: a fixed width or height, with the other side
 * following the image's aspect ratio, or else the image's own size in cells,
 * at most as wide as the available space.
 */
function measure_bitmap(
  n: LayoutNode,
  image: RgbaImage | null,
  available: number,
  fixed_width: number | undefined,
  fixed_height: number | undefined,
): { width: number; height: number } {
  const s = n.style;
  const c = n.chrome;
  const cx = c.left + c.right;
  const cy = c.top + c.bottom;
  const finish = (width: number, height: number) => ({
    width: clamp(width, s.minWidth, s.maxWidth, available),
    height: clamp(height, s.minHeight, s.maxHeight, 0),
  });

  if (!image) return finish(fixed_width ?? cx, fixed_height ?? cy);
  if (fixed_width !== undefined && fixed_height !== undefined)
    return finish(fixed_width, fixed_height);

  const ratio = rowsPerColumn(image, cell_size);
  if (fixed_width !== undefined) {
    const inner = Math.max(0, fixed_width - cx);
    return finish(fixed_width, Math.round(inner * ratio) + cy);
  }
  if (fixed_height !== undefined) {
    const inner = Math.max(0, fixed_height - cy);
    return finish(
      Math.min(Math.round(inner / ratio) + cx, available),
      fixed_height,
    );
  }

  let width = Math.min(naturalCells(image, cell_size).width + cx, available);
  // a maximum height also limits the width, so the image keeps its shape
  const max_height = resolve(s.maxHeight, 0);
  if (max_height !== undefined && s.maxHeight && !s.maxHeight.percent) {
    const widest = Math.round(Math.max(0, max_height - cy) / ratio) + cx;
    width = Math.min(width, widest);
  }
  return finish(width, Math.round(Math.max(0, width - cx) * ratio) + cy);
}

/**
 * The starting size of a scroll container that grows along its parent's main
 * axis and scrolls on that axis (or of a growing `<bitmap>`): just its padding
 * and border. Its content is
 * scrolled, so it takes its size from the free space; if it started from its
 * content size it could never be smaller than its content, and never scroll.
 * `undefined` for other items (and ones with an explicit size).
 */
function viewport_basis(item: LayoutNode, column: boolean): number | undefined {
  const s = item.style;
  if (s.grow <= 0) return undefined;
  // a growing image fits into the free space too, instead of pushing for its own size
  const fits = item.bitmap !== null;
  if (
    column
      ? !(s.scrollsY || fits) || s.height
      : !(s.scrollsX || fits) || s.width
  )
    return undefined;
  const c = item.chrome;
  return column ? c.top + c.bottom : c.left + c.right;
}

const margin_x = (n: LayoutNode) => n.style.margin[1] + n.style.margin[3];
const margin_y = (n: LayoutNode) => n.style.margin[0] + n.style.margin[2];

function measure_content(
  n: LayoutNode,
  inner_width: number,
): { width: number; height: number } {
  const items = flow(n);
  if (items.length === 0) return { width: 0, height: 0 };
  const gaps = n.style.gap * (items.length - 1);

  if (n.style.direction === "column") {
    let width = 0;
    let height = gaps;
    for (const item of items) {
      const m = measure(item, inner_width - margin_x(item));
      width = Math.max(width, m.width + margin_x(item));
      height += (viewport_basis(item, true) ?? m.height) + margin_y(item);
    }
    return { width, height };
  }

  const widths = row_widths(n, items, inner_width);
  let width = gaps;
  let height = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    width += widths[i] + margin_x(item);
    height = Math.max(height, measure(item, widths[i]).height + margin_y(item));
  }
  return { width, height };
}

/** Main-axis sizes of a row's items, after growing/shrinking into `inner_width` */
function row_widths(
  n: LayoutNode,
  items: LayoutNode[],
  inner_width: number,
): number[] {
  const gaps = n.style.gap * (items.length - 1);
  const basis: number[] = new Array(items.length);
  let margins = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    margins += margin_x(item);
    basis[i] =
      resolve(item.style.width, inner_width) ??
      viewport_basis(item, false) ??
      measure(item, Math.max(0, inner_width - margin_x(item))).width;
  }
  const available = inner_width - gaps - margins;
  return distribute(
    items,
    basis,
    available,
    // items with a fixed width keep it unless they explicitly allow shrinking
    (item) =>
      item.style.shrink ??
      (item.style.width && !item.style.width.percent ? 0 : 1),
    (item) => resolve(item.style.minWidth, inner_width) ?? 0,
    (item) => resolve(item.style.maxWidth, inner_width) ?? Infinity,
  );
}

/** Grows or shrinks `basis` so that it fills `available`, in whole cells */
function distribute(
  items: LayoutNode[],
  basis: number[],
  available: number,
  shrink_of: (item: LayoutNode) => number,
  min_of: (item: LayoutNode) => number,
  max_of: (item: LayoutNode) => number,
): number[] {
  const sizes = basis;
  let total_size = 0;
  for (let i = 0; i < items.length; i++) {
    sizes[i] = Math.min(Math.max(basis[i], min_of(items[i])), max_of(items[i]));
    total_size += sizes[i];
  }
  let free = available - total_size;
  if (Math.abs(free) <= 0.001) return round_preserving_sum(sizes);
  const frozen = new Set<number>();

  for (let pass = 0; pass < 4 && Math.abs(free) > 0.001; pass++) {
    const growing = free > 0;
    const weights = items.map((item, i) => {
      if (frozen.has(i)) return 0;
      return growing
        ? item.style.grow
        : shrink_of(item) * Math.max(sizes[i], 1);
    });
    const total = weights.reduce((a, b) => a + b, 0);
    if (total === 0) break;

    let used = 0;
    items.forEach((item, i) => {
      if (weights[i] === 0) return;
      let size = sizes[i] + (free * weights[i]) / total;
      const lo = min_of(item);
      const hi = max_of(item);
      if (size <= lo) {
        size = lo;
        frozen.add(i);
      } else if (size >= hi) {
        size = hi;
        frozen.add(i);
      }
      used += size - sizes[i];
      sizes[i] = size;
    });
    free -= used;
  }

  return round_preserving_sum(sizes);
}

/** Rounds to integers while keeping the (rounded) total */
function round_preserving_sum(values: number[]): number[] {
  // usually everything is whole already
  let whole = true;
  for (const v of values)
    if (v < 0 || !Number.isInteger(v)) {
      whole = false;
      break;
    }
  if (whole) return values;
  const floors = values.map((v) => Math.floor(Math.max(0, v) + 1e-9));
  let remainder =
    Math.round(values.reduce((a, b) => a + Math.max(0, b), 0)) -
    floors.reduce((a, b) => a + b, 0);
  const order = values
    .map((v, i) => ({ i, frac: Math.max(0, v) - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i]++;
    remainder--;
  }
  return floors;
}

function justify_offsets(
  justify: ComputedStyle["justify"],
  free: number,
  count: number,
): { start: number; between: number } {
  if (free <= 0 || count === 0) return { start: 0, between: 0 };
  switch (justify) {
    case "center":
      return { start: Math.floor(free / 2), between: 0 };
    case "end":
      return { start: free, between: 0 };
    case "between":
      return { start: 0, between: count > 1 ? free / (count - 1) : 0 };
    case "around":
      return { start: free / count / 2, between: free / count };
    case "evenly":
      return { start: free / (count + 1), between: free / (count + 1) };
    default:
      return { start: 0, between: 0 };
  }
}

function align_offset(align: ComputedStyle["align"], free: number): number {
  if (free <= 0) return 0;
  if (align === "center") return Math.floor(free / 2);
  if (align === "end") return free;
  return 0;
}

/** Pads each line with the fill character(s) up to the available width */
function fill_lines(n: LayoutNode) {
  const fill = n.style.fill!;
  const fill_width = stringWidth(fill);
  if (fill_width === 0) return;
  // the lines are shared with the text cache: copy before changing them
  n.lines = n.lines.map((line) => ({
    segments: [...line.segments],
    width: line.width,
  }));
  for (const line of n.lines) {
    const count = Math.floor((n.inner.width - line.width) / fill_width);
    if (count <= 0) continue;
    line.segments.push({
      text: fill.repeat(count),
      style: n.inherited,
      width: count * fill_width,
    });
    line.width += count * fill_width;
  }
}

/**
 * How an item is aligned on its parent's cross axis. Images keep their own
 * size instead of stretching (stretching would only add empty space around
 * them), unless they ask for it with `alignSelf`.
 */
function cross_align(
  item: LayoutNode,
  parent: ComputedStyle,
): ComputedStyle["align"] {
  const own = item.style.alignSelf;
  if (own) return own;
  if (item.bitmap && parent.align === "stretch") return "start";
  return parent.align;
}

/** Positions `n` at `rect` and lays out its descendants */
export function layout(n: LayoutNode, rect: Rect): void {
  n.rect = rect;
  const c = n.chrome;
  n.inner = {
    x: rect.x + c.left,
    y: rect.y + c.top,
    width: Math.max(0, rect.width - c.left - c.right),
    height: Math.max(0, rect.height - c.top - c.bottom),
  };

  if (n.bitmap) {
    n.contentWidth = n.inner.width;
    n.contentHeight = n.inner.height;
    return;
  }

  if (n.text) {
    n.prepared ??= new PreparedText(n.runs);
    n.lines = n.prepared.layout(n.inner.width, n.style.wrap);
    if (n.style.fill) fill_lines(n);
    n.contentWidth = n.lines.reduce(
      (max, line) => Math.max(max, line.width),
      0,
    );
    n.contentHeight = n.lines.length;
    return;
  }

  const inner = n.inner;
  const items = flow(n);
  const s = n.style;
  const gaps = s.gap * Math.max(0, items.length - 1);
  const scroll_x = s.scrollX;
  const scroll_y = s.scrollY;

  if (s.direction === "column") {
    const widths: number[] = new Array(items.length);
    const basis: number[] = new Array(items.length);
    let margins = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const st = item.style;
      margins += margin_y(item);
      const avail = Math.max(0, inner.width - margin_x(item));
      const fixed = resolve(st.width, inner.width);
      const align = cross_align(item, s);
      widths[i] =
        fixed !== undefined
          ? clamp(fixed, st.minWidth, st.maxWidth, inner.width)
          : align === "stretch"
            ? clamp(avail, st.minWidth, st.maxWidth, inner.width)
            : Math.min(measure(item, avail).width, avail);
      basis[i] =
        resolve(st.height, inner.height) ??
        viewport_basis(item, true) ??
        measure(item, widths[i]).height;
    }
    const available = inner.height - gaps - margins;
    const heights = distribute(
      items,
      basis,
      available,
      (item) => item.style.shrink ?? 0,
      (item) => resolve(item.style.minHeight, inner.height) ?? 0,
      (item) => resolve(item.style.maxHeight, inner.height) ?? Infinity,
    );

    let used = gaps + margins;
    for (const h of heights) used += h;
    const { start, between } = justify_offsets(
      s.justify,
      inner.height - used,
      items.length,
    );
    let y = inner.y + start - scroll_y;
    let content_width = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const margin = item.style.margin;
      const mt = margin[0];
      const align = cross_align(item, s);
      const free = inner.width - margin_x(item) - widths[i];
      const x = inner.x + margin[3] + align_offset(align, free) - scroll_x;
      const top = Math.round(y + mt);
      layout(item, { x, y: top, width: widths[i], height: heights[i] });
      content_width = Math.max(content_width, widths[i] + margin_x(item));
      y +=
        mt +
        heights[i] +
        margin[2] +
        s.gap +
        (i < items.length - 1 ? between : 0);
    }

    n.contentWidth = content_width;
    n.contentHeight = used;
  } else {
    const widths = row_widths(n, items, inner.width);
    let used = gaps;
    for (let i = 0; i < items.length; i++)
      used += widths[i] + margin_x(items[i]);
    const { start, between } = justify_offsets(
      s.justify,
      inner.width - used,
      items.length,
    );
    let x = inner.x + start - scroll_x;
    let content_height = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const [mt, mr, , ml] = item.style.margin;
      const align = cross_align(item, s);
      const avail = Math.max(0, inner.height - margin_y(item));
      const fixed = resolve(item.style.height, inner.height);
      let height: number;
      if (fixed !== undefined) height = fixed;
      else if (align === "stretch") height = avail;
      else height = measure(item, widths[i]).height;
      height = clamp(
        height,
        item.style.minHeight,
        item.style.maxHeight,
        inner.height,
      );

      const free = avail - height;
      const y = inner.y + mt + align_offset(align, free) - scroll_y;
      const left = Math.round(x + ml);
      layout(item, { x: left, y, width: widths[i], height });
      content_height = Math.max(content_height, height + margin_y(item));
      x += ml + widths[i] + mr + s.gap + (i < items.length - 1 ? between : 0);
    }

    n.contentWidth = used;
    n.contentHeight = content_height;
  }

  // absolutely positioned children are placed relative to the padding box
  const pb = {
    x: rect.x + (s.border && s.borderSides.left ? 1 : 0),
    y: rect.y + (s.border && s.borderSides.top ? 1 : 0),
    width:
      rect.width -
      (s.border
        ? (s.borderSides.left ? 1 : 0) + (s.borderSides.right ? 1 : 0)
        : 0),
    height:
      rect.height -
      (s.border
        ? (s.borderSides.top ? 1 : 0) + (s.borderSides.bottom ? 1 : 0)
        : 0),
  };

  for (const item of n.children) {
    if (!item.style.absolute) continue;
    const st = item.style;
    const left = resolve(st.left, pb.width);
    const right = resolve(st.right, pb.width);
    const top = resolve(st.top, pb.height);
    const bottom = resolve(st.bottom, pb.height);

    let width = resolve(st.width, pb.width);
    if (width === undefined) {
      width =
        left !== undefined && right !== undefined
          ? Math.max(0, pb.width - left - right)
          : measure(item, Math.max(0, pb.width - (left ?? 0) - (right ?? 0)))
              .width;
    }
    let height = resolve(st.height, pb.height);
    if (height === undefined) {
      height =
        top !== undefined && bottom !== undefined
          ? Math.max(0, pb.height - top - bottom)
          : measure(item, width).height;
    }

    const x =
      pb.x + (left ?? (right !== undefined ? pb.width - right - width : 0));
    const y =
      pb.y + (top ?? (bottom !== undefined ? pb.height - bottom - height : 0));
    layout(item, { x, y, width, height });
  }
}

/**
 * Builds, measures and lays out the tree under `root`. `cellSize` is the size
 * of a cell in pixels, which images use to keep their aspect ratio.
 */
export function computeLayout(
  root: TElement,
  width: number,
  height: number | undefined,
  cellSize: CellSize = DEFAULT_CELL_SIZE,
): LayoutNode | null {
  cell_size = cellSize;
  const tree = build(root);
  if (!tree) return null;
  const h = height ?? measure(tree, width).height;
  layout(tree, { x: 0, y: 0, width, height: h });
  return tree;
}
