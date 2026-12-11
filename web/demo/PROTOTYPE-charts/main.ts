// PROTOTYPE (#468, #476), throwaway: a bar chart, a time series and a state
// timeline on a canvas, for the Map: charts over row sources (#457). The
// chart core and the described source are both faked here: about 300 convoys
// with a `status`, an `updated_at` and a `latency_ms` sampled per event, a
// `convoys.log` table with one row per event, and a timer upserting a few
// rows four times a second. Marks are computed in device pixels (the host's
// resolution is the device pixel ratio) and drawn with plain canvas calls.
// #476 adds three dressings (`?variant=a|b|c`), each in light and dark, over
// the palette of #475 and the level-of-detail policy of #478. Nothing here is
// in the core. The ratatui half is
// crates/binnacle-ratatui/src/bin/prototype-charts/main.rs.

const STEP_MS = 250;
const START = (14 * 3600 + 30 * 60) * 1000;
const HISTORY = 30 * 60_000;
const DAY = "2026-12-10 UTC";
const DEFAULT_LAST = 10 * 60_000;
const N = 300;

// ------------------------------------------------------------------ the fake source

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry(0x5eedc0f);
const below = (n: number) => Math.floor(rnd() * n);
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-9))) * Math.cos(2 * Math.PI * rnd());

const STATUS = ["queued", "running", "blocked", "delivered", "failed"] as const;
const [Q, R, B, D, F] = [0, 1, 2, 3, 4];
function nextStatus(s: number, r: number): number {
  if (s === Q && r < 0.6) return R;
  if (s === R && r < 0.15) return B;
  if (s === R && r < 0.4) return D;
  if (s === R && r < 0.46) return F;
  if (s === B && r < 0.6) return R;
  if (s === B && r < 0.75) return F;
  if (s === D && r < 0.35) return Q;
  if (s === F && r < 0.5) return Q;
  return s;
}
/** Nine hosts, so `series: host` passes six series and shows the dash channel. */
const HOSTS = ["harwich", "leith", "bristol", "hull", "oban", "dover", "whitby", "falmouth", "cardiff"];
const HOST_BASE = [140, 180, 260, 110, 330, 150, 200, 240, 170];
const REGIONS = ["north", "east", "west"];
const HOST_REGION = [1, 0, 2, 1, 0, 1, 0, 2, 2];
const ADJ = "amber brisk cobalt dusky eager fallow gilded hazel ivory jade keen lunar misty noble ochre pale quiet russet slate tawny".split(" ");
const ANIMAL = "otter heron gannet seal puffin tern skua eider curlew plover osprey dunlin godwit petrel fulmar".split(" ");

interface Convoy {
  key: string;
  name: string;
  host: number;
  status: number;
  statusSince: number;
  updatedAt: number;
  latency: number;
  /** State runs: [start, status, seq of the log row that started it]. */
  runs: [number, number, number][];
  seq: number;
}
/** A row of `convoys.log`, keyed by convoy and seq. */
interface Ev {
  convoy: number;
  seq: number;
  t: number;
  status: number;
  host: number;
  latency: number;
}

const src = {
  convoys: [] as Convoy[],
  log: [] as Ev[],
  pending: [] as [number, number][],
  generation: 0,
  notice: "",
};

function evKey(e: Ev): string {
  return `${src.convoys[e.convoy]!.key}#${e.seq}`;
}

function apply(t: number, c: number) {
  const r = rnd();
  const cv = src.convoys[c]!;
  const s = nextStatus(cv.status, r);
  cv.seq++;
  if (s !== cv.status) {
    cv.status = s;
    cv.statusSince = t;
    cv.runs.push([t, s, cv.seq]);
    if (s === B) src.pending.push([t + 600 + ((r * 9000) % 3500), c]);
  }
  const base = HOST_BASE[cv.host]!;
  const factor = [0.5, 1, 2.6, 0.8, 1.8][s]!;
  const spike = cv.host === 4 && Math.floor(t / 60_000) % 7 === 3 ? 2.5 : 1;
  const latency = Math.round(base * factor * spike * Math.exp(0.3 * gauss()));
  cv.updatedAt = t;
  cv.latency = latency;
  src.log.push({ convoy: c, seq: cv.seq, t, status: s, host: cv.host, latency });
}

function step(tEnd: number) {
  const evs: [number, number][] = [];
  const n = 2 + below(3);
  for (let i = 0; i < n; i++) evs.push([tEnd - STEP_MS + 1 + below(STEP_MS), below(N)]);
  src.pending = src.pending.filter(([t, c]) => (t <= tEnd ? (evs.push([t, c]), false) : true));
  evs.sort((a, b) => a[0] - b[0]);
  for (const [t, c] of evs) apply(t, c);
  src.generation++;
  src.notice = `ContentChanged convoys [${evs.map(([, c]) => src.convoys[c]!.key).join(", ")}]; Inserted convoys.log x${evs.length}`;
}

for (let i = 0; i < N; i++) {
  const status = below(5);
  const t0 = START - HISTORY - below(60_000);
  src.convoys.push({
    key: `cv-${String(i).padStart(3, "0")}`,
    name: `${ADJ[i % 20]}-${ANIMAL[Math.floor(i / 20)]}`,
    host: below(HOSTS.length),
    status,
    statusSince: t0,
    updatedAt: t0,
    latency: 0,
    runs: [[t0, status, 0]],
    seq: 0,
  });
}
for (let t = START - HISTORY + STEP_MS; t <= START; t += STEP_MS) step(t);
let now = START;
let nextStep = START + STEP_MS;

// ------------------------------------------------------------------ formatting and ticks

const p2 = (n: number) => String(n).padStart(2, "0");
function hms(t: number): string {
  const s = Math.floor(t / 1000);
  return `${p2(Math.floor(s / 3600) % 24)}:${p2(Math.floor(s / 60) % 60)}:${p2(((s % 60) + 60) % 60)}`;
}
const hmsf = (t: number) => `${hms(t)}.${Math.floor(t / 100) % 10}`;
function isoDur(ms: number): string {
  const s = Math.round(ms / 1000);
  const [h, m, r] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  let out = "PT";
  if (h) out += `${h}H`;
  if (m) out += `${m}M`;
  if (r || out === "PT") out += `${r}S`;
  return out;
}
function secs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 120_000) return `${Math.round(ms / 1000)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}
const thousands = (n: number) => n.toLocaleString("en-GB");
function niceStep(max: number, n: number): number {
  const raw = Math.max(max / n, 1e-9);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
}
/** Round clock steps, chosen so measured labels fit. */
function timeTicks(x0: number, x1: number, widthPx: number, measure: (s: string) => number, gap: number): { ticks: number[]; sec: boolean } {
  const STEPS = [1e3, 2e3, 5e3, 10e3, 15e3, 30e3, 60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3];
  let chosen = STEPS[STEPS.length - 1]!;
  for (const s of STEPS) {
    const lw = measure(s >= 60e3 ? "00:00" : "00:00:00");
    if ((s / (x1 - x0)) * widthPx >= lw + gap) {
      chosen = s;
      break;
    }
  }
  const ticks: number[] = [];
  for (let t = Math.ceil(x0 / chosen) * chosen; t < x1; t += chosen) ticks.push(t);
  return { ticks, sec: chosen < 60e3 };
}

// ------------------------------------------------------------------ the shared palette (#475)

type Level = "ok" | "warn" | "critical" | "neutral";
/**
 * Semantic paint, as the Snapshot carries it. `series` and `category` index
 * the same six colours (`i mod 6`); past six a second channel varies (dash for
 * lines, hatch for fills). `level` is a threshold step or a levelled
 * category, already resolved to its level by the core. `mixed` is a run
 * narrower than a column: neutral with a hatch.
 */
type Paint = { kind: "series" | "category"; i: number } | { kind: "level"; level: Level } | { kind: "mixed" };

/** The shared default table, as `binnacle-format` would export it: [light, dark]. */
const SERIES_COLOURS: [string, string][] = [
  ["#0072B2", "#3D8FD1"], // blue
  ["#E69F00", "#E69F00"], // orange
  ["#009E73", "#1AAF84"], // bluish green
  ["#CC79A7", "#D98CB8"], // reddish purple
  ["#D55E00", "#E8743B"], // vermilion
  ["#56B4E9", "#8CCBF2"], // sky blue
];
const LEVEL_COLOURS: Record<Level, [string, string]> = {
  ok: ["#00876C", "#2DBE8C"],
  warn: ["#E8A317", "#F2C14E"],
  critical: ["#D93A2B", "#FF6B5B"],
  neutral: ["#98A2B3", "#7F8796"],
};
/** Statuses as levelled categories, for `paint: level`. */
const STATUS_LEVEL: Level[] = ["neutral", "ok", "warn", "ok", "critical"];
/** Two thresholds on latency, each carrying its level. */
const THRESHOLDS: { value: number; level: Level }[] = [
  { value: 800, level: "warn" },
  { value: 1500, level: "critical" },
];

// ------------------------------------------------------------------ the fake chart core

interface Win {
  last: number;
  abs: [number, number] | null;
}
const live = (): Win => ({ last: DEFAULT_LAST, abs: null });
/** A live window's edges snap to column edges, so columns stay fixed in time. */
function range(w: Win, cols: number): [number, number, number] {
  if (w.abs) return [w.abs[0], w.abs[1], (w.abs[1] - w.abs[0]) / cols];
  const col = w.last / cols;
  const end = Math.ceil(now / col) * col;
  return [end - w.last, end, col];
}
const winJson = (w: Win) => (w.abs ? { from: hmsf(w.abs[0]), to: hmsf(w.abs[1]) } : { last: isoDur(w.last) });

interface SMark {
  x: number;
  yFirst: number;
  yLast: number;
  yMin: number;
  yMax: number;
  brk: boolean;
  key: string;
  t0: number;
  t1: number;
  /** Last, first, minimum and maximum value; n rows. */
  v: number;
  vfirst: number;
  vmin: number;
  vmax: number;
  n: number;
}
interface SSeries {
  name: string;
  paint: Paint;
  marks: SMark[];
}
interface SeriesSnap {
  x0: number;
  x1: number;
  col: number;
  cols: number;
  logical: number;
  rows: number;
  raw: boolean;
  ymax: number;
  ystep: number;
  series: SSeries[];
}

function lowerBound(t: number): number {
  let lo = 0;
  let hi = src.log.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (src.log[m]!.t < t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

type SeriesBy = "status" | "host" | "region";
const SERIES_NAMES: Record<SeriesBy, readonly string[]> = { status: STATUS, host: HOSTS, region: REGIONS };
const seriesOf = (by: SeriesBy, e: Ev) => (by === "status" ? e.status : by === "host" ? e.host : HOST_REGION[e.host]!);

/**
 * #478: count rows in the window, across all series, against logical (CSS px)
 * columns. Bucket above 1.0 rows per logical column, back to rows below 0.7,
 * decided once per frame.
 */
function lodStep(rows: number, logical: number, bucketed: boolean): boolean {
  const r = rows / Math.max(1, logical);
  return bucketed ? r >= 0.7 : r > 1.0;
}

/** Marks in device pixels: x from the plot's left, y down from its top. */
function buildSeries(by: SeriesBy, win: Win, cols: number, logical: number, rowsPx: number, bucketed: boolean): SeriesSnap {
  const [x0, x1, col] = range(win, cols);
  const evs = src.log.slice(lowerBound(x0), lowerBound(x1));
  const raw = !bucketed;
  const vmax = evs.reduce((m, e) => Math.max(m, e.latency), 100) * 1.05;
  const ystep = niceStep(vmax, 5);
  const ymax = Math.ceil(vmax / ystep) * ystep;
  const ydot = (v: number) => (1 - v / ymax) * (rowsPx - 1);
  const series: SSeries[] = SERIES_NAMES[by].map((name, i) => ({ name, paint: statusPaint(by, i), marks: [] }));
  if (raw) {
    for (const e of evs) {
      const y = ydot(e.latency);
      series[seriesOf(by, e)]!.marks.push({
        x: (e.t - x0) / col, yFirst: y, yLast: y, yMin: y, yMax: y, brk: false, key: evKey(e),
        t0: e.t, t1: e.t, v: e.latency, vfirst: e.latency, vmin: e.latency, vmax: e.latency, n: 1,
      });
    }
    // Lines break where neighbours are over twice the median spacing apart.
    for (const s of series) {
      const gaps = s.marks.slice(1).map((m, i) => m.t0 - s.marks[i]!.t0).sort((a, b) => a - b);
      const median = gaps[gaps.length >> 1] ?? Infinity;
      s.marks.forEach((m, i) => (m.brk = i === 0 || m.t0 - s.marks[i - 1]!.t0 > 2 * median));
    }
  } else {
    // M4 at device resolution: first, last, minimum and maximum per device pixel column.
    for (const e of evs) {
      const c = Math.max(0, Math.floor((e.t - x0) / col));
      const s = series[seriesOf(by, e)]!;
      const t0 = x0 + c * col;
      const last = s.marks[s.marks.length - 1];
      if (last && last.t0 === t0) {
        last.v = e.latency;
        last.vmin = Math.min(last.vmin, e.latency);
        last.vmax = Math.max(last.vmax, e.latency);
        last.n++;
      } else {
        s.marks.push({
          x: c + 0.5, yFirst: ydot(e.latency), yLast: 0, yMin: 0, yMax: 0, brk: !last || last.t0 < t0 - col * 1.5,
          key: `${by}=${s.name}/t@${hmsf(t0)}`, t0, t1: t0 + col,
          v: e.latency, vfirst: e.latency, vmin: e.latency, vmax: e.latency, n: 1,
        });
      }
    }
    for (const s of series)
      for (const m of s.marks) {
        m.yLast = ydot(m.v);
        m.yMin = ydot(m.vmax);
        m.yMax = ydot(m.vmin);
      }
  }
  return { x0, x1, col, cols, logical, rows: evs.length, raw, ymax, ystep, series };
}

function statusPaint(by: SeriesBy | "status", i: number): Paint {
  if (by !== "status") return { kind: "series", i };
  return app.levels ? { kind: "level", level: STATUS_LEVEL[i]! } : { kind: "category", i };
}

interface Bar {
  key: string;
  label: string;
  short: string;
  count: number;
  paint: Paint;
}
function buildBars(many: boolean): Bar[] {
  if (many)
    return src.convoys.map((c) => ({
      key: `convoy=${c.key}`, label: `${c.key} ${c.name}`, short: c.key.slice(3), count: c.seq,
      paint: { kind: "series", i: 0 } as Paint,
    }));
  return STATUS.map((s, i) => ({
    key: `status=${s}`, label: s, short: s, count: src.convoys.filter((c) => c.status === i).length,
    paint: statusPaint("status", i),
  }));
}

interface TRect {
  c0: number;
  c1: number;
  paint: Paint;
  key: string;
  t0: number;
  t1: number;
  status: number;
  changes: number;
  mixed: boolean;
}
function runsIn(c: number, x0: number, x1: number): number {
  const runs = src.convoys[c]!.runs;
  let n = 0;
  for (let k = 0; k < runs.length; k++) {
    const end = runs[k + 1]?.[0] ?? now;
    if (end > x0 && runs[k]![0] < x1) n++;
  }
  return n;
}
/** Raw: every run in the window, at its exact (fractional) device pixel edges. */
function buildRowRaw(c: number, x0: number, x1: number, col: number): TRect[] {
  const cv = src.convoys[c]!;
  const out: TRect[] = [];
  const end = Math.min(x1, now);
  cv.runs.forEach(([rs, st, seq], k) => {
    const re = cv.runs[k + 1]?.[0] ?? now;
    if (re <= x0 || rs >= end) return;
    out.push({
      c0: (Math.max(rs, x0) - x0) / col, c1: (Math.min(re, end) - x0) / col, paint: statusPaint("status", st),
      key: `${cv.key}#${seq}`, t0: rs, t1: re, status: st, changes: 0, mixed: false,
    });
  });
  return out;
}
/** Buckets: the last state per device pixel column; a column wholly containing a run is mixed. */
function buildRow(c: number, x0: number, col: number, cols: number): TRect[] {
  const cv = src.convoys[c]!;
  const runs = cv.runs;
  const out: TRect[] = [];
  let first = 0;
  for (let k = 0; k < cols; k++) {
    const a = x0 + k * col;
    const b = a + col;
    if (a >= now) break;
    while (first + 1 < runs.length && runs[first + 1]![0] <= a) first++;
    let last = first;
    while (last < runs.length && runs[last]![0] < b) last++;
    if (last === 0) continue;
    const n = last - first;
    const [rs, st, seq] = runs[last - 1]!;
    const mixed = n >= 3;
    const paint: Paint = mixed ? { kind: "mixed" } : statusPaint("status", st);
    const runEnd = runs[last]?.[0] ?? now;
    const prev = out[out.length - 1];
    const same = prev && prev.c1 === k && prev.mixed === mixed && (mixed || prev.key.endsWith(`#${seq}`));
    if (prev && same) {
      prev.c1 = k + 1;
      prev.changes += n - 1;
      prev.status = st;
      prev.t1 = mixed ? b : runEnd;
    } else {
      out.push({
        c0: k, c1: k + 1, paint, key: mixed ? `convoy=${cv.key}/t@${hmsf(a)}` : `${cv.key}#${seq}`,
        t0: mixed ? a : rs, t1: mixed ? b : runEnd, status: st, changes: n - 1, mixed,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ the dressings (#476)

type Variant = "a" | "b" | "c";
type ThemeName = "light" | "dark";
type Detail = "auto" | "rows" | "buckets";

/** Frame colours per theme. Data colours come from the shared table above. */
interface Chrome {
  /** Page behind the chart, and the chart's card when the dressing draws one. */
  bg: string;
  card: string;
  /** Primary text; gridlines and rules are this at low alpha. */
  text: string;
  /** Secondary text: ticks, names in tooltips. */
  sub: string;
  tipBg: string;
  tipBorder: string;
  focus: string;
}

interface Dress {
  name: string;
  family: string;
  /** Tick label size and weight. */
  tick: number;
  label: number;
  /** A chart header (title and caption) above the plot, in px; 0 for none. */
  title: number;
  legend: "top" | "direct" | "bottom";
  swatch: "pill" | "square" | "circle";
  /** Outer padding around the plot inside the card, CSS px. */
  pad: { t: number; r: number; b: number; l: number };
  /** Draw the chart in an inset rounded card (radius) on the page colour. */
  card: number;
  ySide: "left" | "right";
  /** Unit above the value axis, Plot style ("↑ latency_ms"), else top left. */
  unitArrow: boolean;
  gridY: number;
  gridX: number;
  /** Dash for time-axis gridlines (Swift Charts draws them dashed). */
  gridXDash: number[];
  /** Tick marks under the time axis, px; 0 for none. */
  tickX: number;
  /** Label alignment on the time axis. */
  xAlign: CanvasTextAlign;
  /** Zero baseline under bars: alpha of text colour, 0 for none. */
  baseline: number;
  lineBase: number;
  pointRing: boolean;
  area: "none" | "flat" | "gradient";
  barRatio: number;
  barRadius: number;
  barGradient: boolean;
  barValues: boolean;
  rowH: number;
  runRatio: number;
  runRadius: number;
  /** Gap between adjacent runs, device px. */
  runGap: number;
  runGradient: boolean;
  tip: { radius: number; pad: number; border: boolean; blur: number; offY: number; shadow: number; arrow: boolean; gap: number };
}

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const DRESS: Record<Variant, Dress> = {
  // (a) Quiet and precise, after Grafana and uPlot.
  a: {
    name: "quiet", family: SANS, tick: 11, label: 12, title: 0, legend: "top", swatch: "pill",
    pad: { t: 34, r: 16, b: 30, l: 52 }, card: 0, ySide: "left", unitArrow: false,
    gridY: 0.09, gridX: 0.09, gridXDash: [], tickX: 0, xAlign: "center", baseline: 0, lineBase: 1.5, pointRing: false,
    area: "flat", barRatio: 0.7, barRadius: 0, barGradient: false, barValues: false,
    rowH: 18, runRatio: 0.85, runRadius: 0, runGap: 1, runGradient: false,
    tip: { radius: 4, pad: 8, border: true, blur: 8, offY: 2, shadow: 0.2, arrow: false, gap: 12 },
  },
  // (b) Editorial, after Observable Plot and Vega-Lite.
  b: {
    name: "editorial", family: SANS, tick: 12, label: 13, title: 18, legend: "direct", swatch: "square",
    pad: { t: 40, r: 40, b: 44, l: 64 }, card: 0, ySide: "left", unitArrow: true,
    gridY: 0.1, gridX: 0, gridXDash: [], tickX: 6, xAlign: "center", baseline: 0.6, lineBase: 1.5, pointRing: true,
    area: "none", barRatio: 0.85, barRadius: 0, barGradient: false, barValues: true,
    rowH: 22, runRatio: 0.8, runRadius: 0, runGap: 2, runGradient: false,
    tip: { radius: 0, pad: 10, border: true, blur: 4, offY: 3, shadow: 0.2, arrow: true, gap: 12 },
  },
  // (c) Soft and native-feeling, after Swift Charts.
  c: {
    name: "soft", family: '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif', tick: 11, label: 12, title: 15,
    legend: "bottom", swatch: "circle",
    pad: { t: 24, r: 20, b: 52, l: 20 }, card: 14, ySide: "right", unitArrow: false,
    gridY: 0.12, gridX: 0.16, gridXDash: [2, 2], tickX: 0, xAlign: "left", baseline: 0, lineBase: 2, pointRing: false,
    area: "gradient", barRatio: 0.6, barRadius: 6, barGradient: true, barValues: false,
    rowH: 20, runRatio: 0.7, runRadius: 4, runGap: 2, runGradient: true,
    tip: { radius: 10, pad: 10, border: false, blur: 24, offY: 6, shadow: 0.18, arrow: false, gap: 14 },
  },
};

const CHROME: Record<Variant, Record<ThemeName, Chrome>> = {
  a: {
    light: { bg: "#ffffff", card: "#ffffff", text: "#24292e", sub: "#6a737d", tipBg: "#ffffff", tipBorder: "rgba(36,41,46,0.15)", focus: "#2563eb" },
    dark: { bg: "#111217", card: "#111217", text: "#ccccdc", sub: "#8e8ea0", tipBg: "#22252b", tipBorder: "rgba(204,204,220,0.15)", focus: "#89b4fa" },
  },
  b: {
    light: { bg: "#fcfbf8", card: "#fcfbf8", text: "#1b1b1b", sub: "#686868", tipBg: "#fcfbf8", tipBorder: "#1b1b1b", focus: "#2563eb" },
    dark: { bg: "#18181a", card: "#18181a", text: "#ececec", sub: "#a2a2a2", tipBg: "#18181a", tipBorder: "#ececec", focus: "#89b4fa" },
  },
  c: {
    light: { bg: "#f2f2f7", card: "#ffffff", text: "#000000", sub: "rgba(60,60,67,0.6)", tipBg: "#ffffff", tipBorder: "transparent", focus: "#007aff" },
    dark: { bg: "#000000", card: "#1c1c1e", text: "#ffffff", sub: "rgba(235,235,245,0.6)", tipBg: "#2c2c2e", tipBorder: "transparent", focus: "#0a84ff" },
  },
};

// ------------------------------------------------------------------ the app

type Tab = "bar" | "series" | "timeline";
const app = {
  tab: "bar" as Tab,
  barMany: false,
  seriesBy: "status" as SeriesBy,
  levels: false,
  detail: "auto" as Detail,
  variant: "a" as Variant,
  theme: "dark" as ThemeName,
  /** Hysteresis state: whether the time series and each timeline row are bucketed. */
  tsBucketed: false,
  tlBucketed: new Map<number, boolean>(),
  /** Keyboard was the last input: focus dims the other series. */
  kbd: false,
  wins: [live(), live()] as Win[],
  barFocus: 1,
  barScroll: 0,
  tsFocus: null as { si: number; key: string; t: number } | null,
  tlRow: 0,
  tlScroll: 0,
  tlFocus: null as { key: string; t: number } | null,
  picks: new Set<string>(),
  slices: new Set<string>(),
  hover: null as { x: number; y: number } | null,
  drag: null as { x0: number; x: number; shift: boolean } | null,
  lastAction: "start",
  lastEffect: "none",
};

const params = new URLSearchParams(location.search);
if (params.get("tab") === "series" || params.get("tab") === "timeline") app.tab = params.get("tab") as Tab;
if (params.get("many")) app.barMany = true;
if (params.get("host")) app.seriesBy = "host";
const sb = params.get("series");
if (sb === "status" || sb === "host" || sb === "region") app.seriesBy = sb;
if (params.get("levels")) app.levels = true;
const dp = params.get("detail");
if (dp === "rows" || dp === "buckets") app.detail = dp;
const vp = params.get("variant");
if (vp === "a" || vp === "b" || vp === "c") app.variant = vp;
if (params.get("theme") === "light") app.theme = "light";

const canvas = document.getElementById("chart") as HTMLCanvasElement;
const viewport = document.getElementById("viewport") as HTMLDivElement;
const statePane = document.getElementById("state") as HTMLPreElement;
const statusBar = document.getElementById("status") as HTMLElement;
const harness = document.getElementById("harness") as HTMLDivElement;
const dressBar = document.getElementById("dress") as HTMLDivElement;
const ctx = canvas.getContext("2d")!;
let dpr = 1;
let W = 0;
let H = 0;

const dress = () => DRESS[app.variant];
const chrome = () => CHROME[app.variant][app.theme];
const dark = () => app.theme === "dark";
const rowH = () => dress().rowH;

function paintColour(p: Paint): string {
  const k = dark() ? 1 : 0;
  if (p.kind === "mixed") return LEVEL_COLOURS.neutral[k];
  if (p.kind === "level") return LEVEL_COLOURS[p.level][k];
  return SERIES_COLOURS[p.i % 6]![k];
}
/** Past six series a line takes a dash; each dash at least twice the stroke width (#475 follow-up). */
function dashFor(p: Paint, w: number): number[] {
  if (p.kind !== "series" && p.kind !== "category") return [];
  const pass = Math.floor(p.i / 6);
  if (pass === 0) return [];
  if (pass === 1) return [3 * w, 1.5 * w];
  return [2 * w, 2 * w];
}
/** Over about four line series, strokes are 2 px. */
function lineWidth(n: number): number {
  return n > 4 ? 2 : dress().lineBase;
}
function alpha(c: string, a: number): string {
  if (c.startsWith("#") && c.length === 7) {
    const n = parseInt(c.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b, a0] = m[1]!.split(",").map((s) => parseFloat(s));
    return `rgba(${r},${g},${b},${(a0 ?? 1) * a})`;
  }
  return c;
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
/** Text on a filled mark: black or white, whichever reads. */
const onColour = (hex: string) => (luminance(hex) > 0.28 ? "rgba(0,0,0,0.82)" : "#ffffff");

interface Plot {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The card the chart sits in, and the plot inside it. */
function cardRect(): Plot {
  const c = dress().card;
  return { x: c, y: c, w: W - 2 * c, h: H - 2 * c - 34 };
}
function plotRect(): Plot {
  const d = dress();
  const c = cardRect();
  let top = d.pad.t + (d.title ? d.title + 26 : 0);
  if (d.legend === "top") top += 8;
  let left = d.pad.l;
  let right = d.pad.r;
  let bottom = d.pad.b;
  if (app.tab === "timeline") left = 180;
  else if (d.ySide === "right") right += 44;
  if (app.tab === "series" && d.legend === "direct") right += directLabelWidth();
  if (app.tab === "bar") bottom += app.barMany ? 28 : 8;
  if (d.legend === "bottom") bottom += 10;
  return { x: c.x + left, y: c.y + top, w: Math.max(50, c.w - left - right), h: Math.max(50, c.h - top - bottom) };
}
function directLabelWidth(): number {
  ctx.font = font(dress().label, 600);
  return Math.max(...SERIES_NAMES[app.seriesBy].map((s) => measure(s))) + 16;
}
const cols = (p: Plot) => Math.round(p.w * dpr);
const winIdx = (): number => (app.tab === "series" ? 0 : app.tab === "timeline" ? 1 : -1);

function tsBucketed(): boolean {
  return app.detail === "buckets" || (app.detail === "auto" && app.tsBucketed);
}
function seriesSnap(): SeriesSnap {
  const p = plotRect();
  return buildSeries(app.seriesBy, app.wins[0]!, cols(p), p.w, Math.round(p.h * dpr), tsBucketed());
}
function tlRange(): [number, number, number] {
  return range(app.wins[1]!, cols(plotRect()));
}
function tlRowBucketed(row: number): boolean {
  if (app.detail !== "auto") return app.detail === "buckets";
  const known = app.tlBucketed.get(row);
  if (known !== undefined) return known;
  const [x0, x1] = tlRange();
  return lodStep(runsIn(row, x0, x1), plotRect().w, false);
}
function tlRects(row: number): TRect[] {
  const [x0, x1, col] = tlRange();
  return tlRowBucketed(row) ? buildRow(row, x0, col, cols(plotRect())) : buildRowRaw(row, x0, x1, col);
}
/** At a frame boundary: update the hysteresis state from the current window. */
function lodFrame() {
  const p = plotRect();
  if (app.tab === "series") {
    const [x0, x1] = range(app.wins[0]!, cols(p));
    app.tsBucketed = lodStep(lowerBound(x1) - lowerBound(x0), p.w, app.tsBucketed);
  } else if (app.tab === "timeline") {
    const [x0, x1] = tlRange();
    const vis = Math.floor(p.h / rowH());
    for (let r = app.tlScroll; r < Math.min(N, app.tlScroll + vis); r++)
      app.tlBucketed.set(r, lodStep(runsIn(r, x0, x1), p.w, app.tlBucketed.get(r) ?? false));
  }
}
function nearest(ts: number[], t: number): number {
  let best = 0;
  let bd = Infinity;
  ts.forEach((x, i) => {
    const d = Math.abs(x - t);
    if (d <= bd) [best, bd] = [i, d];
  });
  return best;
}
/** Focus by Key, else the nearest mark on x in the same series. */
function resolveTs(snap: SeriesSnap): [number, number] | null {
  const f = app.tsFocus ?? { si: 1, key: "", t: Infinity };
  const s = snap.series[f.si];
  if (!s || !s.marks.length) return null;
  let mi = s.marks.findIndex((m) => m.key === f.key);
  if (mi < 0) mi = nearest(s.marks.map((m) => m.t0), f.t);
  const m = s.marks[mi]!;
  app.tsFocus = { si: f.si, key: m.key, t: m.t0 };
  return [f.si, mi];
}
function resolveTl(): [TRect[], number] | null {
  const rects = tlRects(app.tlRow);
  if (!rects.length) return null;
  const f = app.tlFocus ?? { key: "", t: Infinity };
  let i = rects.findIndex((r) => r.key === f.key);
  if (i < 0) i = nearest(rects.map((r) => (r.t0 + r.t1) / 2), f.t);
  app.tlFocus = { key: rects[i]!.key, t: (rects[i]!.t0 + rects[i]!.t1) / 2 };
  return [rects, i];
}
/** Band geometry: bands fill the plot when the categories fit, else scroll at a fixed width. */
function barGeom(): { band: number; bw: number; vis: number } {
  const p = plotRect();
  const n = buildBars(app.barMany).length;
  const minBand = app.barMany ? 14 : 48;
  const fits = n * minBand <= p.w;
  const band = fits ? p.w / n : minBand;
  const vis = fits ? n : Math.max(1, Math.floor(p.w / band));
  return { band, bw: Math.min(band * dress().barRatio, app.barMany ? 12 : 160), vis };
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function stepX(d: number) {
  if (app.tab === "bar") {
    const n = buildBars(app.barMany).length;
    app.barFocus = clamp(app.barFocus + d, 0, n - 1);
    keepBarInView();
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const marks = snap.series[f[0]]!.marks;
    const m = marks[clamp(f[1] + d, 0, marks.length - 1)]!;
    app.tsFocus = { si: f[0], key: m.key, t: m.t0 };
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][clamp(f[1] + d, 0, f[0].length - 1)]!;
    app.tlFocus = { key: r.key, t: (r.t0 + r.t1) / 2 };
  }
}
function keepBarInView() {
  const vis = barGeom().vis;
  if (app.barFocus < app.barScroll) app.barScroll = app.barFocus;
  else if (app.barFocus >= app.barScroll + vis) app.barScroll = app.barFocus + 1 - vis;
}
function stepY(d: number) {
  if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const t = app.tsFocus!.t;
    const n = snap.series.length;
    let s = f[0];
    for (let k = 0; k < n; k++) {
      s = (s + Math.sign(d) + n) % n;
      if (snap.series[s]!.marks.length) break;
    }
    const marks = snap.series[s]!.marks;
    const m = marks[nearest(marks.map((m) => m.t0), t)]!;
    app.tsFocus = { si: s, key: m.key, t: m.t0 };
  } else if (app.tab === "timeline") {
    app.tlRow = clamp(app.tlRow + d, 0, N - 1);
    if (app.tlFocus) app.tlFocus.key = "";
    const vis = Math.floor(plotRect().h / rowH());
    if (app.tlRow < app.tlScroll) app.tlScroll = app.tlRow;
    else if (app.tlRow >= app.tlScroll + vis) app.tlScroll = app.tlRow + 1 - vis;
  }
}
function curRange(): [number, number] {
  if (app.tab === "series") {
    const s = seriesSnap();
    return [s.x0, s.x1];
  }
  const [a, b] = tlRange();
  return [a, b];
}
function focusT(): number | null {
  if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    return f ? snap.series[f[0]]!.marks[f[1]]!.t0 : null;
  }
  const f = resolveTl();
  return f ? (f[0][f[1]]!.t0 + f[0][f[1]]!.t1) / 2 : null;
}
function setAbs(a: number, b: number) {
  const w = winIdx();
  if (w < 0) return;
  app.wins[w]!.abs = [a, b];
  app.lastEffect = JSON.stringify({ WindowChanged: winJson(app.wins[w]!), paused: true });
}
function zoomAt(f: number, c: number | null) {
  if (winIdx() < 0) return;
  const [x0, x1] = curRange();
  const centre = clamp(c ?? focusT() ?? (x0 + x1) / 2, x0, x1);
  const len = clamp((x1 - x0) * f, 10_000, 3 * 3600e3);
  const a = centre - ((centre - x0) * len) / (x1 - x0);
  setAbs(a, a + len);
}
function pan(fr: number) {
  if (winIdx() < 0) return;
  const [x0, x1] = curRange();
  const d = (x1 - x0) * fr;
  setAbs(x0 + d, x1 + d);
}
function goLive() {
  const w = winIdx();
  if (w < 0) return;
  app.wins[w] = live();
  app.lastEffect = JSON.stringify({ WindowChanged: winJson(app.wins[w]!), paused: false });
}
function toggle(set: Set<string>, key: string) {
  if (!set.delete(key)) set.add(key);
}
function pick() {
  if (app.tab === "bar") {
    toggle(app.slices, buildBars(app.barMany)[app.barFocus]!.key);
    app.lastEffect = JSON.stringify({ SlicesChanged: [...app.slices] });
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const key = snap.series[f[0]]!.marks[f[1]]!.key;
    toggle(snap.raw ? app.picks : app.slices, key);
    app.lastEffect = snap.raw ? JSON.stringify({ PicksChanged: [...app.picks] }) : JSON.stringify({ SlicesChanged: [...app.slices] });
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][f[1]]!;
    toggle(r.mixed ? app.slices : app.picks, r.key);
    app.lastEffect = r.mixed ? JSON.stringify({ SlicesChanged: [...app.slices] }) : JSON.stringify({ PicksChanged: [...app.picks] });
  }
}
function pickRange(ta: number, tb: number) {
  if (app.tab !== "series") return;
  const snap = seriesSnap();
  for (const s of snap.series) for (const m of s.marks) if (m.t0 >= ta && m.t0 < tb) (snap.raw ? app.picks : app.slices).add(m.key);
  app.lastEffect = snap.raw ? JSON.stringify({ PicksChanged: app.picks.size }) : JSON.stringify({ SlicesChanged: app.slices.size });
}
function activate() {
  let eff: unknown = null;
  if (app.tab === "bar") {
    const b = buildBars(app.barMany)[app.barFocus]!;
    eff = app.barMany
      ? { Activated: { drill_down: { source: "convoys.log", conditions: [{ field: "convoy", one_of: [b.label.slice(0, 6)] }] } } }
      : { Activated: { drill_down: { source: "convoys", conditions: [{ field: "status", one_of: [b.label] }] } } };
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const m = snap.series[f[0]]!.marks[f[1]]!;
    eff = snap.raw
      ? { Activated: { row: m.key, action: "default" } }
      : { Activated: { drill_down: { source: "convoys.log", conditions: [
          { field: app.seriesBy, one_of: [snap.series[f[0]]!.name] },
          { field: "time", range: [hmsf(m.t0), hmsf(m.t1)] }] } } };
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][f[1]]!;
    eff = r.mixed
      ? { Activated: { drill_down: { source: "convoys.log", conditions: [
          { field: "convoy", one_of: [src.convoys[app.tlRow]!.key] }, { field: "time", range: [hmsf(r.t0), hmsf(r.t1)] }] } } }
      : { Activated: { row: r.key, action: "default" } };
  }
  app.lastEffect = JSON.stringify(eff);
}
function spec(): unknown {
  const detail = app.detail === "auto" ? {} : { detail: app.detail };
  if (app.tab === "bar")
    return app.barMany
      ? { id: "by-convoy", type: "bar", x: { field: "convoy" }, y: [{ aggregate: "count" }] }
      : { id: "by-status", type: "bar", x: { field: "status" }, y: [{ aggregate: "count" }] };
  if (app.tab === "series")
    return { id: "latency", type: "time-series", x: { field: "time" }, y: [{ field: "latency_ms" }],
      series: { field: app.seriesBy }, window: { last: isoDur(DEFAULT_LAST) },
      thresholds: THRESHOLDS, options: { style: "line", ...detail } };
  return { id: "runs", type: "state-timeline", time: { field: "time" }, row: { field: "convoy" }, state: { field: "status" },
    window: { last: isoDur(DEFAULT_LAST) }, options: detail };
}

// ------------------------------------------------------------------ drawing primitives

const font = (size: number, weight = 400) => `${weight} ${size}px ${dress().family}`;
const measure = (s: string) => ctx.measureText(s).width;
/** A hairline: one device pixel, aligned to the device grid. */
const hair = () => 1 / dpr;
const snap = (v: number) => (Math.round(v * dpr) + 0.5) / dpr;

function text(s: string, x: number, y: number, col: string, size: number, weight = 400, align: CanvasTextAlign = "left") {
  ctx.font = font(size, weight);
  ctx.fillStyle = col;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(s, x, y);
}
function hline(x0: number, x1: number, y: number, col: string, w = hair(), dash: number[] = []) {
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.setLineDash([]);
}
function vline(x: number, y0: number, y1: number, col: string, w = hair(), dash: number[] = []) {
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x, y0);
  ctx.lineTo(x, y1);
  ctx.stroke();
  ctx.setLineDash([]);
}
function rrect(x: number, y: number, w: number, h: number, r: number | number[]) {
  ctx.beginPath();
  const rr = typeof r === "number" ? Math.min(r, w / 2, h / 2) : r.map((v) => Math.min(v, w / 2, h / 2));
  ctx.roundRect(x, y, w, h, rr);
}
/** Neutral with a 45 degree hatch, clipped to the current path. */
function hatchFill(x: number, y: number, w: number, h: number) {
  const n = paintColour({ kind: "mixed" });
  ctx.save();
  ctx.clip();
  ctx.fillStyle = alpha(n, 0.35);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = n;
  ctx.lineWidth = 1;
  for (let k = -h - ((x * dpr) % 4); k < w; k += 4) {
    ctx.beginPath();
    ctx.moveTo(x + k, y + h);
    ctx.lineTo(x + k + h, y);
    ctx.stroke();
  }
  ctx.restore();
}
/** Fill the current path with a paint, flat or with the dressing's soft vertical gradient. */
function fillPaint(p: Paint, x: number, y: number, w: number, h: number, gradient: boolean) {
  if (p.kind === "mixed") return hatchFill(x, y, w, h);
  const c = paintColour(p);
  if (gradient) {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, c);
    g.addColorStop(1, alpha(c, 0.72));
    ctx.fillStyle = g;
  } else ctx.fillStyle = c;
  ctx.fill();
  // Past six categories a fill takes a hatch as its second channel.
  if ((p.kind === "series" || p.kind === "category") && p.i >= 6) {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1.5;
    for (let k = -h; k < w; k += 6) {
      ctx.beginPath();
      ctx.moveTo(x + k, y + h);
      ctx.lineTo(x + k + h, y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** Legend and tooltip swatch: echoes the mark (a short bar for lines, a square or circle for fills). */
function swatch(p: Paint, x: number, y: number, line: boolean) {
  const d = dress();
  const c = paintColour(p);
  if (line) {
    const w = lineWidth(app.tab === "series" ? SERIES_NAMES[app.seriesBy].length : 1);
    ctx.strokeStyle = c;
    ctx.lineWidth = d.swatch === "pill" ? 3 : Math.max(2, w);
    ctx.lineCap = d.swatch === "pill" ? "round" : "butt";
    ctx.setLineDash(dashFor(p, ctx.lineWidth));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 14, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = "butt";
    if (d.swatch === "circle" && !dashFor(p, 2).length) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x + 7, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    return 14;
  }
  if (d.swatch === "circle") {
    ctx.beginPath();
    ctx.arc(x + 4.5, y, 4.5, 0, Math.PI * 2);
    fillPaint(p, x, y - 4.5, 9, 9, false);
    return 9;
  }
  rrect(x, y - 5, 10, 10, d.swatch === "pill" ? 2 : 0);
  fillPaint(p, x, y - 5, 10, 10, false);
  return 10;
}

/** A legend row; returns nothing. Hidden for a single series. */
function legendRow(items: [string, Paint][], x: number, y: number, line: boolean) {
  if (items.length < 2) return;
  const d = dress();
  for (const [name, p] of items) {
    const w = swatch(p, x, y, line);
    text(name, x + w + 6, y, chrome().sub, d.label);
    ctx.font = font(d.label);
    x += w + 6 + measure(name) + 14;
  }
}

/** The quiet mode note (#478): rows, or buckets with their width. */
function metaNote(s: string) {
  const c = cardRect();
  const d = dress();
  const y = c.y + d.pad.t / 2 + (d.title ? 4 : 2);
  text(s, c.x + c.w - d.pad.r, y, chrome().sub, d.tick, 400, "right");
}

/** The chart header: title and caption, for the dressings that have one. */
function header(title: string, caption: string | [string, Paint | null][]) {
  const d = dress();
  if (!d.title) return;
  const c = cardRect();
  const x = c.x + (app.tab === "timeline" ? 16 : d.pad.l > 30 ? 16 : d.pad.l);
  const y = c.y + d.pad.t / 2 + 4;
  text(title, x, y, chrome().text, d.title, app.variant === "b" ? 700 : 600);
  const cy = y + d.title / 2 + 12;
  if (typeof caption === "string") return text(caption, x, cy, chrome().sub, d.label);
  // Editorial: the legend as coloured words in the caption.
  let cx = x;
  ctx.font = font(d.label);
  for (const [s, p] of caption) {
    const col = p ? paintColour(p) : chrome().sub;
    text(s, cx, cy, col, d.label, p ? 600 : 400);
    ctx.font = font(d.label, p ? 600 : 400);
    cx += measure(s);
  }
}

function yAxis(p: Plot, ymax: number, ystep: number, unit: string, fmt: (v: number) => string) {
  const d = dress();
  const ch = chrome();
  for (let v = 0; v <= ymax + 1e-9; v += ystep) {
    const y = snap(p.y + (1 - v / ymax) * p.h);
    if (v > 0 || app.tab !== "bar" || !d.baseline) hline(p.x, p.x + p.w, y, alpha(ch.text, d.gridY));
    if (d.ySide === "left") text(fmt(v), p.x - 6, y, ch.sub, d.tick, 400, "right");
    else text(fmt(v), p.x + p.w + 6, y, ch.sub, d.tick, 400, "left");
  }
  if (d.unitArrow) text(`↑ ${unit}`, p.x - d.pad.l + 16, p.y - 16, ch.sub, d.tick, 400, "left");
  else if (d.ySide === "left") text(unit, p.x - 6, p.y - 14, ch.sub, d.tick, 400, "right");
  else text(unit, p.x + p.w + 6, p.y - 14, ch.sub, d.tick, 400, "left");
}

function xAxis(p: Plot, x0: number, x1: number) {
  const d = dress();
  const ch = chrome();
  ctx.font = font(d.tick);
  const { ticks, sec } = timeTicks(x0, x1, p.w, measure, d.xAlign === "left" ? 30 : 24);
  for (const t of ticks) {
    const x = snap(p.x + ((t - x0) / (x1 - x0)) * p.w);
    if (d.gridX) vline(x, p.y, p.y + p.h, alpha(ch.text, d.gridX), hair(), d.gridXDash);
    if (d.tickX) vline(x, p.y + p.h, p.y + p.h + d.tickX, alpha(ch.text, 0.5));
    const lx = d.xAlign === "left" ? x + 3 : x;
    const lab = sec ? hms(t) : hms(t).slice(0, 5);
    if (d.xAlign === "left" && lx + measure(lab) > p.x + p.w) continue;
    text(sec ? hms(t) : hms(t).slice(0, 5), lx, p.y + p.h + (d.tickX ? d.tickX + 9 : 12), ch.sub, d.tick, 400, d.xAlign);
  }
  if (d.tickX) hline(p.x, p.x + p.w, snap(p.y + p.h), alpha(ch.text, 0.5));
}

// ------------------------------------------------------------------ tooltips

interface TipRow {
  paint?: Paint;
  line?: boolean;
  name: string;
  cells: string[];
  emph?: boolean;
}
interface Tip {
  title: string;
  sub?: string;
  head?: string[];
  rows: TipRow[];
  foot?: string[];
}
/**
 * The host draws the box from the core's tooltip model: title, rows of
 * swatch, name and values (names quiet, values loud), then notes.
 */
function tooltip(ax: number, ay: number, tip: Tip) {
  const d = dress();
  const ch = chrome();
  const t = d.tip;
  const LH = 18;
  const nameW = (r: TipRow) => {
    ctx.font = font(12, r.emph ? 600 : 400);
    return (r.paint ? 20 : 0) + measure(r.name);
  };
  const nCells = Math.max(0, ...tip.rows.map((r) => r.cells.length), tip.head?.length ?? 0);
  const cellW: number[] = [];
  for (let k = 0; k < nCells; k++) {
    ctx.font = font(12, 600);
    let w = 0;
    for (const r of tip.rows) w = Math.max(w, measure(r.cells[k] ?? ""));
    ctx.font = font(10, 500);
    w = Math.max(w, measure(tip.head?.[k] ?? ""));
    cellW.push(w);
  }
  const col0 = Math.max(0, ...tip.rows.map(nameW));
  const tableW = col0 + cellW.reduce((s, w) => s + w + 16, 0);
  ctx.font = font(12, 600);
  let w = Math.max(tableW, measure(tip.title));
  ctx.font = font(11);
  if (tip.sub) w = Math.max(w, measure(tip.sub));
  for (const f of tip.foot ?? []) w = Math.max(w, measure(f));
  w = Math.min(w + 2 * t.pad, 420);
  const lines = 1 + (tip.sub ? 1 : 0) + (tip.head ? 1 : 0) + tip.rows.length + (tip.foot?.length ?? 0);
  const h = lines * LH + 2 * t.pad - 2 + (tip.foot?.length ? 4 : 0);
  let x: number;
  let y: number;
  let arrowUp = true;
  if (t.arrow) {
    x = clamp(ax - w / 2, 4, W - w - 4);
    y = ay + t.gap;
    if (y + h > H - 40) {
      y = ay - t.gap - h;
      arrowUp = false;
    }
  } else {
    x = ax + t.gap;
    if (x + w > W - 4) x = ax - w - t.gap;
    y = clamp(ay - h / 2, 4, H - h - 40);
  }
  ctx.save();
  // Canvas shadows ignore the transform: give them in device pixels.
  ctx.shadowColor = `rgba(0,0,0,${dark() ? Math.min(0.6, t.shadow * 2.5) : t.shadow})`;
  ctx.shadowBlur = t.blur * dpr;
  ctx.shadowOffsetY = t.offY * dpr;
  ctx.beginPath();
  if (t.arrow) {
    const tipX = clamp(ax, x + 10, x + w - 10);
    ctx.moveTo(x, y);
    if (arrowUp) {
      ctx.lineTo(tipX - 6, y);
      ctx.lineTo(tipX, y - 8);
      ctx.lineTo(tipX + 6, y);
    }
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    if (!arrowUp) {
      ctx.lineTo(tipX + 6, y + h);
      ctx.lineTo(tipX, y + h + 8);
      ctx.lineTo(tipX - 6, y + h);
    }
    ctx.lineTo(x, y + h);
    ctx.closePath();
  } else ctx.roundRect(x, y, w, h, t.radius);
  ctx.fillStyle = ch.tipBg;
  ctx.fill();
  ctx.restore();
  if (t.border) {
    ctx.strokeStyle = ch.tipBorder;
    ctx.lineWidth = hair() * (app.variant === "b" ? dpr : 1);
    ctx.stroke();
  }
  let ly = y + t.pad + LH / 2 - 1;
  const left = x + t.pad;
  text(tip.title, left, ly, ch.text, 12, 600);
  ly += LH;
  if (tip.sub) {
    text(tip.sub, left, ly, ch.sub, 11);
    ly += LH;
  }
  const cellX = (k: number) => left + col0 + cellW.slice(0, k + 1).reduce((s, w) => s + w + 16, 0);
  if (tip.head) {
    tip.head.forEach((s, k) => text(s, cellX(k), ly, ch.sub, 10, 500, "right"));
    ly += LH;
  }
  for (const r of tip.rows) {
    let nx = left;
    if (r.paint) {
      swatch(r.paint, nx, ly, r.line ?? false);
      nx += 20;
    }
    text(r.name, nx, ly, r.emph ? ch.text : ch.sub, 12, r.emph ? 600 : 400);
    r.cells.forEach((s, k) => text(s, cellX(k), ly, ch.text, 12, 600, "right"));
    ly += LH;
  }
  if (tip.foot?.length) ly += 4;
  for (const f of tip.foot ?? []) {
    text(f, left, ly, ch.sub, 11);
    ly += LH;
  }
}

// ------------------------------------------------------------------ marks

function focusRing(x: number, y: number, w: number, h: number, r: number) {
  ctx.strokeStyle = chrome().focus;
  ctx.lineWidth = 2;
  rrect(x - 3, y - 3, w + 6, h + 6, r ? r + 3 : 2);
  ctx.stroke();
}
/** Picks: a 2 px border in the primary text colour, inside the mark. */
function pickBorder(x: number, y: number, w: number, h: number, r: number | number[]) {
  ctx.strokeStyle = chrome().text;
  ctx.lineWidth = 2;
  rrect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2), r);
  ctx.stroke();
}
/** Hover on a filled mark: white 20 percent in dark, black 8 percent in light. */
function hoverWash() {
  ctx.fillStyle = dark() ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.08)";
  ctx.fill();
}
function ring(x: number, y: number, r: number, col: string, lw = 2) {
  ctx.strokeStyle = col;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}
/** A hovered point: a dot twice the point size with a half-alpha halo. */
function halo(x: number, y: number, c: string, pt: number) {
  ctx.fillStyle = alpha(c, 0.35);
  ctx.beginPath();
  ctx.arc(x, y, pt + 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(x, y, pt, 0, Math.PI * 2);
  ctx.fill();
}

function draw() {
  const r = viewport.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1;
  if (W !== r.width || H !== r.height || canvas.width !== Math.round(r.width * dpr)) {
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
  }
  document.body.dataset.theme = app.theme;
  document.body.dataset.variant = app.variant;
  lodFrame();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ch = chrome();
  ctx.fillStyle = ch.bg;
  ctx.fillRect(0, 0, W, H);
  const d = dress();
  if (d.card) {
    const c = cardRect();
    ctx.save();
    ctx.shadowColor = dark() ? "transparent" : "rgba(0,0,0,0.06)";
    ctx.shadowBlur = 12 * dpr;
    ctx.shadowOffsetY = 2 * dpr;
    rrect(c.x, c.y, c.w, c.h, d.card);
    ctx.fillStyle = ch.card;
    ctx.fill();
    ctx.restore();
  }
  if (app.tab === "bar") drawBars();
  else if (app.tab === "series") drawSeries();
  else drawTimeline();
  drawState();
  renderDressBar();
}

function drawBars() {
  const d = dress();
  const ch = chrome();
  const p = plotRect();
  const bars = buildBars(app.barMany);
  const { band, bw, vis } = barGeom();
  app.barScroll = clamp(app.barScroll, 0, Math.max(0, bars.length - vis));
  const end = Math.min(bars.length, app.barScroll + vis);
  // The y domain spans every category, so scrolling never rescales.
  const max = Math.max(1, ...bars.map((b) => b.count)) * (d.barValues ? 1.15 : 1.05);
  const ystep = niceStep(max, 5);
  const ymax = Math.ceil(max / ystep) * ystep;
  const items: [string, Paint][] = app.barMany ? [] : STATUS.map((s, i) => [s, statusPaint("status", i)]);
  header(
    app.barMany ? "Log rows per convoy" : "Convoys by status",
    app.barMany ? "count of convoys.log rows, 300 convoys, scrolling" : `count of convoys, live, generation ${src.generation}`,
  );
  if (d.legend === "top") legendRow(items, p.x, p.y - 22, false);
  if (d.legend === "bottom") legendRow(items, p.x, cardRect().y + cardRect().h - 18, false);
  metaNote(app.barMany ? `bars ${app.barScroll + 1}-${end} of ${bars.length}` : d.title ? "" : `generation ${src.generation}`);
  yAxis(p, ymax, ystep, "count", (v) => (v >= 1000 ? `${v / 1000}k` : `${v}`));
  let hovered = -1;
  if (app.hover && app.hover.y >= p.y && app.hover.y < p.y + p.h + 30) {
    const k = Math.floor((app.hover.x - p.x) / band);
    if (k >= 0 && k < end - app.barScroll && app.hover.x >= p.x) hovered = app.barScroll + k;
  }
  const geo = (pos: number) => {
    const b = bars[pos]!;
    const x = p.x + (pos - app.barScroll) * band + (band - bw) / 2;
    // Heights in device pixels: the host's resolution.
    const h = Math.round((b.count / ymax) * p.h * dpr) / dpr;
    return { b, x, y: p.y + p.h - h, h };
  };
  const radius = (h: number) => (d.barRadius ? [Math.min(d.barRadius, bw / 4, h), Math.min(d.barRadius, bw / 4, h), 0, 0] : 0);
  for (let pos = app.barScroll; pos < end; pos++) {
    const { b, x, y, h } = geo(pos);
    if (h <= 0) continue;
    rrect(x, y, bw, h, radius(h));
    fillPaint(b.paint, x, y, bw, h, d.barGradient);
    if (pos === hovered) hoverWash();
    if (app.slices.has(b.key)) pickBorder(x, y, bw, h, radius(h));
    if (d.barValues && !app.barMany) text(thousands(b.count), x + bw / 2, y - 10, ch.text, d.label, 600, "center");
    const lab = !app.barMany || pos % 10 === 0 || pos === app.barFocus;
    if (lab) {
      const ly = p.y + p.h + 14 + (app.barMany && pos === app.barFocus && pos % 10 ? 14 : 0);
      const lx = d.xAlign === "left" && !app.barMany ? x : x + bw / 2;
      text(b.short, lx, ly, pos === app.barFocus ? ch.text : ch.sub, app.barMany ? d.tick : d.label, pos === app.barFocus ? 600 : 400, d.xAlign === "left" && !app.barMany ? "left" : "center");
    }
    if (b.paint.kind === "level" && b.paint.level === "critical" && bw >= 14 && h >= 18)
      text("!", x + bw / 2, y + 10, onColour(paintColour(b.paint)), 12, 700, "center");
  }
  if (d.baseline) hline(p.x, p.x + p.w, snap(p.y + p.h), alpha(ch.text, d.baseline));
  const f = app.barFocus >= app.barScroll && app.barFocus < end ? geo(app.barFocus) : null;
  if (f && f.h > 0) focusRing(f.x, f.y, bw, f.h, d.barRadius);
  if (app.barMany) {
    // The band axis's scroll state, as a grid scrollbar.
    const y = p.y + p.h + 34;
    rrect(p.x, y, p.w, 4, 2);
    ctx.fillStyle = alpha(ch.text, 0.08);
    ctx.fill();
    rrect(p.x + (app.barScroll / bars.length) * p.w, y, Math.max(6, (vis / bars.length) * p.w), 4, 2);
    ctx.fillStyle = alpha(ch.text, 0.35);
    ctx.fill();
  }
  const tipIdx = hovered >= 0 ? hovered : -1;
  if (tipIdx >= 0) {
    const { b, x, y } = geo(tipIdx);
    const total = bars.reduce((s, b) => s + b.count, 0);
    const foot = [`key ${b.key}`];
    if (app.slices.has(b.key)) foot.push("picked (slice)");
    tooltip(d.tip.arrow ? x + bw / 2 : x + bw, d.tip.arrow ? y + Math.min(20, (p.y + p.h - y) / 2) : y + (p.y + p.h - y) / 2, {
      title: b.label,
      rows: [
        { paint: b.paint, name: app.barMany ? "log rows" : "convoys", cells: [thousands(b.count)] },
        { name: "share", cells: [`${((b.count * 100) / Math.max(1, total)).toFixed(1)}%`] },
      ],
      foot,
    });
  }
}

function drawSeries() {
  const d = dress();
  const ch = chrome();
  const p = plotRect();
  const snap_ = seriesSnap();
  const focus = resolveTs(snap_);
  const paused = app.wins[0]!.abs !== null;
  const lw = lineWidth(snap_.series.length);
  const ratio = snap_.rows / snap_.logical;
  const dense = app.detail === "rows" && ratio > 1;
  const mode = snap_.raw ? `rows${dense ? " (dense)" : ""}` : `buckets of ${secs(snap_.col)}`;
  metaNote(`${mode} · ${paused ? "paused" : "live"}`);
  const items: [string, Paint][] = snap_.series.map((s) => [s.name, s.paint]);
  header("Latency", d.legend === "direct" ? `latency_ms by ${app.seriesBy}, ${paused ? "paused" : "last 10 minutes, live"}` : `ms, by ${app.seriesBy}`);
  if (d.legend === "top") legendRow(items, p.x, p.y - 22, true);
  if (d.legend === "bottom") legendRow(items, p.x, cardRect().y + cardRect().h - 18, true);
  yAxis(p, snap_.ymax, snap_.ystep, d.unitArrow ? "latency_ms" : "ms", (v) => (v >= 1000 ? `${v / 1000}k` : `${v}`));
  xAxis(p, snap_.x0, snap_.x1);
  const X = (m: number) => p.x + m / dpr;
  const Y = (m: number) => p.y + m / dpr;

  // Which series is emphasised: the one under the pointer (within 30 px), or the keyboard focus.
  let tipT: number | null = null;
  let emph: number | null = null;
  // Nearest-x reaches 30 CSS px either side of the pointer.
  const tol = (30 / p.w) * (snap_.x1 - snap_.x0);
  const inPlot = app.hover && app.hover.x >= p.x && app.hover.x < p.x + p.w && app.hover.y >= p.y && app.hover.y < p.y + p.h;
  if (inPlot && app.hover) {
    tipT = snap_.x0 + ((app.hover.x - p.x) / p.w) * (snap_.x1 - snap_.x0);
    let best = 30;
    snap_.series.forEach((s, i) => {
      if (!s.marks.length) return;
      const m = s.marks[nearest(s.marks.map((k) => k.t0), tipT!)]!;
      if (Math.abs(m.t0 - tipT!) > tol) return;
      const dy = app.hover!.y < Y(m.yMin) ? Y(m.yMin) - app.hover!.y : app.hover!.y > Y(m.yMax) ? app.hover!.y - Y(m.yMax) : 0;
      if (dy < best) [best, emph] = [dy, i];
    });
  } else if (app.kbd && focus) emph = focus[0];

  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x - 6, p.y - 6, p.w + 12, p.h + 12);
  ctx.clip();
  // Thresholds, coloured by level; their labels go on top of the data, below.
  const thY = (v: number) => snap(p.y + (1 - v / snap_.ymax) * p.h);
  for (const th of THRESHOLDS)
    if (th.value < snap_.ymax) hline(p.x, p.x + p.w, thY(th.value), alpha(paintColour({ kind: "level", level: th.level }), 0.8), 1, [4, 4]);
  const order = snap_.series.map((_, i) => i).filter((i) => i !== emph);
  if (emph !== null) order.push(emph);
  // An area under the emphasised series only (or a lone series): fills mark emphasis, not every line.
  const areaOn = (i: number) => d.area !== "none" && (i === emph || snap_.series.length === 1);
  const pt = 3 + lw; // point radius-ish: uPlot's 3 + 2w diameter, halved and rounded up
  for (const i of order) {
    const s = snap_.series[i]!;
    const c = paintColour(s.paint);
    ctx.globalAlpha = emph !== null && i !== emph ? 0.3 : 1;
    if (areaOn(i)) {
      ctx.beginPath();
      let open = false;
      let startX = 0;
      let lastX = 0;
      const close = () => {
        if (!open) return;
        ctx.lineTo(lastX, p.y + p.h);
        ctx.lineTo(startX, p.y + p.h);
        ctx.closePath();
        open = false;
      };
      for (const m of s.marks) {
        if (m.brk) close();
        if (!open) {
          startX = X(m.x);
          ctx.moveTo(startX, p.y + p.h);
          open = true;
        }
        ctx.lineTo(X(m.x), Y(m.yLast));
        lastX = X(m.x);
      }
      close();
      if (d.area === "gradient") {
        const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
        g.addColorStop(0, alpha(c, dark() ? 0.4 : 0.3));
        g.addColorStop(1, alpha(c, 0));
        ctx.fillStyle = g;
      } else ctx.fillStyle = alpha(c, 0.1);
      ctx.fill();
    }
    ctx.strokeStyle = c;
    ctx.lineWidth = lw;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash(dashFor(s.paint, lw));
    ctx.beginPath();
    for (const m of s.marks) {
      if (m.brk) ctx.moveTo(X(m.x), Y(m.yFirst));
      else ctx.lineTo(X(m.x), Y(m.yFirst));
      if (!snap_.raw) {
        // M4: first, minimum, maximum, last at one device column.
        ctx.lineTo(X(m.x), Y(m.yMin));
        ctx.lineTo(X(m.x), Y(m.yMax));
        ctx.lineTo(X(m.x), Y(m.yLast));
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = "butt";
    if (snap_.raw) {
      // Points only when there is room (two diameters apart), and lone points always.
      const room = s.marks.length > 0 && p.w / s.marks.length >= 4 * pt;
      s.marks.forEach((m, k) => {
        const lone = m.brk && (s.marks[k + 1]?.brk ?? true);
        if (!room && !lone) return;
        ctx.beginPath();
        ctx.arc(X(m.x), Y(m.yFirst), pt / 2 + 0.5, 0, Math.PI * 2);
        if (d.pointRing && room) {
          ctx.fillStyle = ch.card;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = c;
          ctx.fill();
        }
      });
    }
    ctx.globalAlpha = 1;
  }
  for (const th of THRESHOLDS) {
    if (th.value >= snap_.ymax) continue;
    const label = `${th.level} ${th.value}`;
    ctx.font = font(d.tick, 500);
    const lw_ = measure(label) + 8;
    ctx.fillStyle = alpha(ch.card, 0.85);
    ctx.fillRect(p.x + p.w - lw_, thY(th.value) - 16, lw_, 14);
    text(label, p.x + p.w - 4, thY(th.value) - 9, paintColour({ kind: "level", level: th.level }), d.tick, 500, "right");
  }
  // Picks: a 2 px ring in the text colour.
  for (const s of snap_.series)
    for (const m of s.marks) if (app.picks.has(m.key) || app.slices.has(m.key)) ring(X(m.x), Y(m.yLast), pt + 2, ch.text, 2);
  if (tipT !== null && app.hover) {
    // Crosshair: 1 px dashed, text colour at 40 percent.
    vline(snap(app.hover.x), p.y, p.y + p.h, alpha(ch.text, 0.4), hair() * Math.max(1, dpr / 2), [4, 3]);
  }
  if (focus) {
    const m = snap_.series[focus[0]]!.marks[focus[1]]!;
    ring(X(m.x), Y(m.yLast), pt + 5, ch.focus, 2);
  }
  ctx.restore();

  // Direct labels at line ends, pushed apart so they do not collide.
  if (d.legend === "direct") {
    const ends = snap_.series
      .map((s, i) => ({ i, s, m: s.marks[s.marks.length - 1] }))
      .filter((e) => e.m)
      .map((e) => ({ ...e, y: Y(e.m!.yLast) }))
      .sort((a, b) => a.y - b.y);
    const gap = d.label + 3;
    for (let k = 1; k < ends.length; k++) ends[k]!.y = Math.max(ends[k]!.y, ends[k - 1]!.y + gap);
    const over = ends.length ? ends[ends.length - 1]!.y - (p.y + p.h) : 0;
    if (over > 0) for (const e of ends) e.y -= over;
    for (let k = ends.length - 2; k >= 0; k--) ends[k]!.y = Math.min(ends[k]!.y, ends[k + 1]!.y - gap);
    const lx = p.x + p.w + (d.ySide === "left" ? 8 : 52);
    for (const e of ends) {
      ctx.globalAlpha = emph !== null && e.i !== emph ? 0.3 : 1;
      const c = paintColour(e.s.paint);
      const ly = Y(e.m!.yLast);
      ctx.strokeStyle = alpha(c, 0.6);
      ctx.lineWidth = 1;
      ctx.setLineDash(dashFor(e.s.paint, 1.5));
      ctx.beginPath();
      ctx.moveTo(X(e.m!.x) + 3, ly);
      ctx.lineTo(lx - 2, e.y);
      ctx.stroke();
      ctx.setLineDash([]);
      text(e.s.name, lx, e.y, c, d.label, 600);
      ctx.globalAlpha = 1;
    }
  }
  if (app.drag) {
    ctx.fillStyle = app.drag.shift ? alpha(ch.text, 0.12) : alpha(ch.focus, 0.15);
    ctx.fillRect(Math.min(app.drag.x0, app.drag.x), p.y, Math.abs(app.drag.x - app.drag.x0), p.h);
  }
  if (tipT !== null) {
    // Nearest-x mode: every series' value at the pointer's x.
    const rows: TipRow[] = [];
    let first: SMark | null = null;
    let ax = 0;
    let ay = app.hover?.y ?? p.y + p.h / 2;
    for (const [i, s] of snap_.series.entries()) {
      if (!s.marks.length) continue;
      const n = s.marks[nearest(s.marks.map((k) => k.t0), tipT)]!;
      if (Math.abs(n.t0 - tipT) > tol) continue;
      first ??= n;
      const c = paintColour(s.paint);
      halo(X(n.x), Y(n.yLast), c, i === emph ? lw + 3 : lw + 1.5);
      rows.push(
        snap_.raw
          ? { paint: s.paint, line: true, name: s.name, cells: [`${thousands(n.v)} ms`], emph: i === emph }
          : { paint: s.paint, line: true, name: s.name, cells: [thousands(n.n), thousands(n.vfirst), thousands(n.v), thousands(n.vmin), thousands(n.vmax)], emph: i === emph },
      );
      ax = X(n.x);
      if (i === emph && d.tip.arrow) ay = Y(n.yLast);
    }
    if (first && rows.length) {
      const foot: string[] = [];
      if (focus && emph === focus[0]) foot.push(`key ${snap_.series[focus[0]]!.marks[focus[1]]!.key}`);
      tooltip(ax, d.tip.arrow ? Math.min(ay, p.y + p.h - 10) : ay,
        snap_.raw
          ? { title: hmsf(first.t0), rows, foot }
          : { title: `Bucket of ${secs(snap_.col)}`, sub: `${hmsf(first.t0)} to ${hmsf(first.t1)}`, head: ["rows", "first", "last", "min", "max"], rows, foot },
      );
    }
  }
}

function drawTimeline() {
  const d = dress();
  const ch = chrome();
  const p = plotRect();
  const RH = rowH();
  const vis = Math.floor(p.h / RH);
  app.tlScroll = clamp(app.tlScroll, 0, N - vis);
  const [x0, x1, col] = tlRange();
  const paused = app.wins[1]!.abs !== null;
  const bucketedRows = [...Array(vis).keys()].filter((i) => tlRowBucketed(app.tlScroll + i)).length;
  metaNote(`${bucketedRows ? `buckets of ${secs(col)} in ${bucketedRows} rows` : "rows"} · rows ${app.tlScroll + 1}-${app.tlScroll + vis} of ${N} · ${paused ? "paused" : "live"}`);
  const items: [string, Paint][] = [...STATUS.map((s, i) => [s, statusPaint("status", i)] as [string, Paint]), ["mixed", { kind: "mixed" }]];
  if (d.legend === "direct") {
    const words: [string, Paint | null][] = [["Each convoy's status over the last 10 minutes: ", null]];
    items.forEach(([s, pp], k) => {
      words.push([s, pp]);
      if (k < items.length - 1) words.push([k === items.length - 2 ? " or " : ", ", null]);
    });
    header("Convoy status", words);
  } else header("Convoy status", "last 10 minutes, one row per convoy");
  if (d.legend === "top") legendRow(items, p.x, p.y - 22, false);
  if (d.legend === "bottom") legendRow(items, p.x, cardRect().y + cardRect().h - 18, false);
  xAxis({ ...p, h: vis * RH }, x0, x1);
  const focus = resolveTl();
  let hover: { row: number; r: TRect; y: number } | null = null;
  const lane = RH * d.runRatio;
  for (let i = 0; i < vis && app.tlScroll + i < N; i++) {
    const row = app.tlScroll + i;
    const y = p.y + i * RH;
    const cv = src.convoys[row]!;
    if (row === app.tlRow) {
      rrect(cardRect().x + 6, y, p.x + p.w - cardRect().x - 6, RH, d.runRadius ? 6 : 0);
      ctx.fillStyle = alpha(ch.text, 0.05);
      ctx.fill();
    }
    text(cv.key, cardRect().x + 16, y + RH / 2, row === app.tlRow ? ch.text : ch.sub, d.tick, row === app.tlRow ? 600 : 400);
    ctx.font = font(d.tick);
    text(cv.name, cardRect().x + 16 + measure("cv-000") + 8, y + RH / 2, row === app.tlRow ? ch.text : ch.sub, d.tick, 400);
    const rects = row === app.tlRow && focus ? focus[0] : tlRects(row);
    const ry = y + (RH - lane) / 2;
    for (const [k, r] of rects.entries()) {
      const rx = p.x + r.c0 / dpr;
      const next = rects[k + 1];
      const gap = next && Math.abs(next.c0 - r.c1) < 0.5 ? d.runGap / dpr : 0;
      const rw = Math.max(1 / dpr, (r.c1 - r.c0) / dpr - gap);
      rrect(rx, ry, rw, lane, d.runRadius);
      fillPaint(r.paint, rx, ry, rw, lane, d.runGradient);
      const isHover = app.hover && app.hover.y >= y && app.hover.y < y + RH && app.hover.x >= rx && app.hover.x < rx + rw + gap;
      if (isHover) {
        rrect(rx, ry, rw, lane, d.runRadius);
        hoverWash();
        hover = { row, r, y };
      }
      if (app.picks.has(r.key) || app.slices.has(r.key)) pickBorder(rx, ry, rw, lane, d.runRadius);
      if (!r.mixed) {
        const fill = paintColour(r.paint);
        const critical = r.paint.kind === "level" && r.paint.level === "critical";
        const label = STATUS[r.status]!;
        ctx.font = font(d.tick, 500);
        // A label only when it fits; critical keeps a glyph where the label does not.
        if (rw > measure(label) + 10) text(label, rx + (d.runRadius ? 7 : 5), ry + lane / 2, onColour(fill), d.tick, 500);
        else if (critical && rw >= 9) text("!", rx + rw / 2, ry + lane / 2, onColour(fill), d.tick, 700, "center");
      }
    }
  }
  if (focus && app.tlRow >= app.tlScroll && app.tlRow < app.tlScroll + vis) {
    const r = focus[0][focus[1]]!;
    const y = p.y + (app.tlRow - app.tlScroll) * RH + (RH - lane) / 2;
    focusRing(p.x + r.c0 / dpr, y, (r.c1 - r.c0) / dpr, lane, d.runRadius);
  }
  if (app.drag) {
    ctx.fillStyle = alpha(ch.focus, 0.15);
    ctx.fillRect(Math.min(app.drag.x0, app.drag.x), p.y, Math.abs(app.drag.x - app.drag.x0), vis * RH);
  }
  if (hover) {
    const cv = src.convoys[hover.row]!;
    const r = hover.r;
    const ax = clamp(app.hover!.x, p.x + r.c0 / dpr, p.x + r.c1 / dpr);
    const tip: Tip = r.mixed
      ? { title: `${cv.key} ${cv.name}`, sub: `${hmsf(r.t0)} to ${hmsf(r.t1)}`,
          rows: [{ paint: r.paint, name: "mixed", cells: [`${r.changes} changes`] }, { name: "last", cells: [STATUS[r.status]!] }],
          foot: [`key ${r.key}`] }
      : { title: `${cv.key} ${cv.name}`, sub: `${hms(r.t0)} to ${hms(r.t1)}`,
          rows: [{ paint: r.paint, name: STATUS[r.status]!, cells: [secs(r.t1 - r.t0)], emph: true }],
          foot: [`key ${r.key}`] };
    tooltip(ax, d.tip.arrow ? hover.y + RH - (RH - lane) / 2 : hover.y + RH / 2, tip);
  }
}

function drawState() {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const out: string[] = [];
  const h = (s: string) => out.push(`<span class="h">${s}</span>`);
  h(`chart over ${app.tab === "bar" && !app.barMany ? "convoys" : "convoys.log"}`);
  out.push(esc(JSON.stringify(spec(), null, 1)));
  h("dressing");
  const d = dress();
  out.push(`variant ${app.variant} (${d.name}), ${app.theme}`);
  if (app.tab === "series") {
    const n = SERIES_NAMES[app.seriesBy].length;
    out.push(`${n} series: stroke ${lineWidth(n)} px${n > 6 ? `, dashes past 6` : ""}`);
  }
  out.push(`paint: ${app.levels ? "level (status declares a level)" : "category"}`);
  const w = winIdx();
  if (w >= 0) {
    const win = app.wins[w]!;
    const p = plotRect();
    const [x0, x1, col] = w === 0 ? (() => { const s = seriesSnap(); return [s.x0, s.x1, s.col]; })() : tlRange();
    h("window");
    out.push(JSON.stringify(winJson(win)));
    out.push(`[${hmsf(x0)}, ${hmsf(x1)}) device column ${secs(col)}`);
    if (!win.abs) out.push(`next edge ${hmsf(x1 + col)}, now ${hmsf(now)}`);
    out.push(`paused: ${win.abs !== null}`);
    h(`level of detail (${app.detail})`);
    if (w === 0) {
      const s = seriesSnap();
      out.push(`${s.rows} rows / ${Math.round(s.logical)} logical columns = ${(s.rows / s.logical).toFixed(2)}`);
      out.push(`bucket above 1.0, rows below 0.7: ${s.raw ? "rows" : `M4 over ${s.cols} device columns`}`);
      out.push(`${s.series.reduce((n, x) => n + x.marks.length, 0)} marks at dpr ${dpr}`);
    } else {
      const r = app.tlRow;
      out.push(`per entity row; row ${r}: ${runsIn(r, x0, x1)} runs / ${Math.round(p.w)} logical columns`);
      out.push(`row ${r} is ${tlRowBucketed(r) ? "bucketed (last state per device column)" : "raw runs"}`);
    }
  } else {
    h("band axis");
    const g = barGeom();
    out.push(`${buildBars(app.barMany).length} bars, ${g.vis} visible from ${app.barScroll}, band ${g.band.toFixed(1)} px`);
  }
  h("focus");
  out.push(
    esc(
      app.tab === "bar"
        ? buildBars(app.barMany)[app.barFocus]?.key ?? "none"
        : app.tab === "series"
          ? app.tsFocus?.key ?? "none"
          : app.tlFocus?.key ?? "none",
    ),
  );
  h("picks (rows)");
  out.push(esc(JSON.stringify([...app.picks])));
  h("slices");
  out.push(esc(JSON.stringify([...app.slices])));
  h("last action");
  out.push(esc(app.lastAction));
  h("last Effect");
  out.push(esc(app.lastEffect));
  h("source");
  out.push(`${DAY} gen ${src.generation}, ${src.log.length} log rows`);
  out.push(esc(src.notice));
  statePane.innerHTML = out.join("\n");
  statusBar.textContent =
    "1/2/3 chart · v variant · t theme · d detail · c paint · b bars by convoy · s series field · arrows focus · shift+arrows pan · +/- zoom · 0 live · Space pick · Enter activate · Esc clear · drag zoom · shift-drag pick · wheel zoom (timeline: ctrl-wheel)";
}

// ------------------------------------------------------------------ the harness and input

function button(label: string, on: boolean, fn: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.textContent = label;
  if (on) b.className = "on";
  b.onclick = () => {
    fn();
    act(`harness: ${label}`);
    viewport.focus();
  };
  return b;
}
function renderHarness() {
  harness.replaceChildren();
  const title = document.createElement("b");
  title.textContent = "PROTOTYPE #476";
  harness.append(title);
  const grp = (...els: HTMLElement[]) => {
    const g = document.createElement("span");
    g.className = "grp";
    g.append(...els);
    harness.append(g);
  };
  grp(
    button("1 Bar", app.tab === "bar", () => (app.tab = "bar")),
    button("2 Time series", app.tab === "series", () => (app.tab = "series")),
    button("3 State timeline", app.tab === "timeline", () => (app.tab = "timeline")),
  );
  if (app.tab === "bar") grp(button("by status", !app.barMany, () => setMany(false)), button("by convoy (300)", app.barMany, () => setMany(true)));
  if (app.tab === "series")
    grp(...(["status", "host", "region"] as SeriesBy[]).map((s) => button(`${s} (${SERIES_NAMES[s].length})`, app.seriesBy === s, () => setSeries(s))));
  if (app.tab !== "series" || app.seriesBy === "status")
    grp(button("category paint", !app.levels, () => (app.levels = false)), button("level paint", app.levels, () => (app.levels = true)));
  if (app.tab !== "bar") {
    grp(...(["auto", "rows", "buckets"] as Detail[]).map((s) => button(`detail ${s}`, app.detail === s, () => (app.detail = s))));
    grp(button("Live", app.wins[winIdx()]!.abs === null, goLive));
  }
}
/** The floating bottom bar: dressing and theme. */
function renderDressBar() {
  const want = `${app.variant}${app.theme}`;
  if (dressBar.dataset.state === want) return;
  dressBar.dataset.state = want;
  dressBar.replaceChildren(
    ...(["a", "b", "c"] as Variant[]).map((v) => button(`${v.toUpperCase()} ${DRESS[v].name}`, app.variant === v, () => setVariant(v))),
    Object.assign(document.createElement("span"), { className: "sep" }),
    button("Light", app.theme === "light", () => setTheme("light")),
    button("Dark", app.theme === "dark", () => setTheme("dark")),
  );
}
function syncUrl() {
  const q = new URLSearchParams(location.search);
  q.set("variant", app.variant);
  q.set("theme", app.theme);
  history.replaceState(null, "", `?${q}`);
}
function setVariant(v: Variant) {
  app.variant = v;
  syncUrl();
}
function setTheme(t: ThemeName) {
  app.theme = t;
  syncUrl();
}
function setMany(v: boolean) {
  app.barMany = v;
  app.barFocus = v ? 0 : 1;
  app.barScroll = 0;
}
function setSeries(s: SeriesBy) {
  app.seriesBy = s;
  app.tsFocus = null;
}

function act(label: string) {
  app.lastAction = label;
  renderHarness();
  draw();
}

viewport.addEventListener("keydown", (e) => {
  const k = e.key;
  let handled = true;
  if (k === "1") app.tab = "bar";
  else if (k === "2") app.tab = "series";
  else if (k === "3") app.tab = "timeline";
  else if (k === "v") setVariant(app.variant === "a" ? "b" : app.variant === "b" ? "c" : "a");
  else if (k === "t") setTheme(dark() ? "light" : "dark");
  else if (k === "d") app.detail = app.detail === "auto" ? "rows" : app.detail === "rows" ? "buckets" : "auto";
  else if (k === "c") app.levels = !app.levels;
  else if (k === "b") setMany(!app.barMany);
  else if (k === "s") setSeries(app.seriesBy === "status" ? "host" : app.seriesBy === "host" ? "region" : "status");
  else if (k === "+" || k === "=") zoomAt(0.5, null);
  else if (k === "-" || k === "_") zoomAt(2, null);
  else if (k === "0") goLive();
  else if (k === "ArrowLeft" && e.shiftKey) pan(-0.1);
  else if (k === "ArrowRight" && e.shiftKey) pan(0.1);
  else if (k === "ArrowLeft" || k === "h") stepX(-1);
  else if (k === "ArrowRight" || k === "l") stepX(1);
  else if (k === "ArrowUp" || k === "k") stepY(-1);
  else if (k === "ArrowDown" || k === "j") stepY(1);
  else if (k === "PageUp") stepY(-10);
  else if (k === "PageDown") stepY(10);
  else if (k === "Home") stepX(-1e9);
  else if (k === "End") stepX(1e9);
  else if (k === " ") pick();
  else if (k === "Enter") activate();
  else if (k === "Escape") {
    app.picks.clear();
    app.slices.clear();
    app.kbd = false;
    app.lastEffect = JSON.stringify({ PicksChanged: [], SlicesChanged: [] });
  } else handled = false;
  if (handled) {
    if (k.startsWith("Arrow") || k === "h" || k === "j" || k === "k" || k === "l") app.kbd = true;
    e.preventDefault();
    act(`key ${k === " " ? "Space" : k}${e.shiftKey && k.length > 1 ? " +shift" : ""}`);
  }
});

const local = (e: MouseEvent) => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const timeAt = (x: number) => {
  const p = plotRect();
  const [x0, x1] = curRange();
  return x0 + ((x - p.x) / p.w) * (x1 - x0);
};

canvas.addEventListener("mousemove", (e) => {
  app.hover = local(e);
  app.kbd = false;
  if (app.drag) app.drag.x = app.hover.x;
  draw();
});
canvas.addEventListener("mouseleave", () => {
  app.hover = null;
  draw();
});
canvas.addEventListener("mousedown", (e) => {
  viewport.focus();
  const p = plotRect();
  const at = local(e);
  if (app.tab !== "bar" && at.x >= p.x && at.x < p.x + p.w) app.drag = { x0: at.x, x: at.x, shift: e.shiftKey };
  else clickFocus(at);
  e.preventDefault();
});
window.addEventListener("mouseup", (e) => {
  const d = app.drag;
  if (!d) return;
  app.drag = null;
  const at = local(e);
  if (Math.abs(at.x - d.x0) < 4) {
    clickFocus(at);
    return act("click");
  }
  const [ta, tb] = [timeAt(Math.min(d.x0, at.x)), timeAt(Math.max(d.x0, at.x))];
  if (d.shift) pickRange(ta, tb);
  else setAbs(ta, tb);
  act(`${d.shift ? "shift-drag" : "drag"} ${hms(ta)}..${hms(tb)}`);
});

/** A click focuses the mark under the pointer (nearest mark mode). */
function clickFocus(at: { x: number; y: number }) {
  const p = plotRect();
  if (app.tab === "bar") {
    const k = Math.floor((at.x - p.x) / barGeom().band);
    if (k >= 0 && k < barGeom().vis) app.barFocus = clamp(app.barScroll + k, 0, buildBars(app.barMany).length - 1);
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    let best: { si: number; m: SMark; d: number } | null = null;
    for (const [si, s] of snap.series.entries())
      for (const m of s.marks) {
        const d = Math.hypot(p.x + m.x / dpr - at.x, p.y + m.yLast / dpr - at.y);
        if (!best || d < best.d) best = { si, m, d };
      }
    if (best) app.tsFocus = { si: best.si, key: best.m.key, t: best.m.t0 };
  } else {
    const row = app.tlScroll + Math.floor((at.y - p.y) / rowH());
    if (row >= 0 && row < N) {
      app.tlRow = row;
      app.tlFocus = { key: "", t: timeAt(at.x) };
    }
  }
  act("click");
}

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const at = local(e);
    if (app.tab === "bar") {
      app.barScroll += Math.sign(e.deltaX || e.deltaY) * 3;
      return act("wheel scroll bars");
    }
    if (app.tab === "timeline" && !e.ctrlKey && !e.altKey && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      app.tlScroll += Math.sign(e.deltaY) * 3;
      return act("wheel scroll rows");
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      pan(Math.sign(e.deltaX || e.deltaY) * 0.05);
      return act("shift-wheel pan");
    }
    zoomAt(Math.exp(e.deltaY * 0.002), timeAt(at.x));
    act("wheel zoom");
  },
  { passive: false },
);
window.addEventListener("resize", () => draw());

// The live clock: rows upsert every STEP_MS; one redraw per step.
const t0 = performance.now();
setInterval(() => {
  if (params.get("frozen")) return;
  now = START + (performance.now() - t0);
  let changed = false;
  while (nextStep <= now) {
    step(nextStep);
    nextStep += STEP_MS;
    changed = true;
  }
  if (changed) draw();
}, 50);

renderHarness();
draw();
viewport.focus();
