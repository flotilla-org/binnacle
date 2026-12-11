# PROTOTYPE: a bar chart and a time series in ratatui and web

Throwaway. For [Prototype: a bar chart and a time series in ratatui and web](https://github.com/flotilla-org/binnacle/issues/468) on [Map: charts over row sources](https://github.com/flotilla-org/binnacle/issues/457). It covers both adapters: this folder is the web half, and the ratatui half is `crates/binnacle-ratatui/src/bin/prototype-charts/main.rs`. Delete both once the answer is captured.

## The question

How should charts over a live keyed source look and feel in a terminal and on the web? That covers block bars and Braille or octant lines, ticks and a legend, a moving time window, bars changing as rows update, hover, focus and pick. The design is settled by #460 (the Chart Spec), #461 (buckets and M4), #462 (axes that scroll, level of detail), #463 (live updates), #466 (the Chart Snapshot) and #467 (interaction). This prototype only shows it.

Neither half touches the core. Each fakes a chart core and a described-like source: 300 convoys (`convoys`: key, name, host, `status`, `status_since`, `updated_at`, `latency_ms`) and a `convoys.log` with one row per event (convoy, seq, time, status, host, `latency_ms`), prefilled with 30 minutes of history. A timer upserts two to four rows every 250 ms: each is a new log row and an update to its convoy, often a state change. Blocked runs tend to be short, so some runs are narrower than a column.

## How to run

Web (port 6861):

```sh
cd web && pnpm install && pnpm prototype:charts
```

Then open http://127.0.0.1:6861/demo/PROTOTYPE-charts/. The striped bar at the top is prototype chrome: the chart (1, 2, 3), the bar mode or series field, and a Live button. The URL takes `?tab=series|timeline`, `&many=1` (bars by convoy) and `&host=1` (series by host). The pane on the right prints the chart spec, the live window (snapped edges, column width, next edge, paused), the level of detail, the focused mark's Key, picks (rows), slices (aggregated marks), the last action and the last Effect, after every action and every source step.

Ratatui:

```sh
cargo run -p binnacle-ratatui --bin prototype-charts
cargo run -p binnacle-ratatui --bin prototype-charts -- --dump   # scripted scenes from a TestBackend
```

`--dump` takes `--scene <prefix>` (`bar`, `series`, `timeline`, or a full name), `--width`, `--height` and `--no-panel`. Terminal cells that carry only a background colour (state runs) print as the state's initial (`q r b d f`), and mixed columns as `~`. In the terminal, `m` cycles the line marker (Braille, octant, half block), `b` and `s` switch the bar mode and series field, `p` hides the state pane, `q` quits. Mouse drag on the plot zooms, shift-drag picks a range.

Keys, the same in both:

| Key | Does |
|---|---|
| `1` `2` `3` | Bar, time series, state timeline |
| Left, Right (or `h` `l`) | Focus along x within the series (bars: the next bar; timeline: the next run in the row) |
| Up, Down (or `k` `j`) | Change series (timeline: the entity row), keeping x |
| PageUp, PageDown | Ten rows at a time in the timeline |
| Home, End | First and last mark |
| `+` `-` | Zoom x around the focused mark; sets an absolute window and pauses |
| Shift+Left, Shift+Right | Pan by a tenth of the window; pauses |
| `0` | Back to the spec's window (`last PT10M`), live |
| Space | Pick: a raw mark (point, run) picks its row Key; an aggregated mark (bar, M4 bucket, mixed column) toggles a slice |
| Enter | Activate: a row's default action, or `Activated` with the Drill-Down Spec it would send |
| Esc | Clear picks and slices |

Web only: hover gives the tooltip (nearest-x on the time series, nearest mark on bars and runs); click focuses; drag zooms, shift-drag picks every mark in the range; wheel zooms around the pointer on the time series, shift-wheel or a horizontal swipe pans. On the timeline the wheel scrolls rows, so ctrl-wheel (a trackpad pinch) zooms. On bars by convoy the wheel scrolls the band axis.

## What it shows

- **Bar, by status:** count of `convoys` by `status`, with category paint. Bars move four times a second as rows update; the generation counter in the corner moves with them. Bars keep a fixed width and sit at the left.
- **Bar, by convoy:** count of `convoys.log` rows per convoy, 300 bars. The band axis scrolls with fixed bar widths (a Window of Positions, with a scrollbar), never squeezing. The y domain spans every category, so scrolling never rescales.
- **Time series:** `latency_ms` over `time`, series by status or by host, a dashed threshold at 800 ms (threshold paint). The live window is `last PT10M` with its edges snapped to column edges, so columns stay fixed in time and M4 bucket Keys (`status=running/t@14:29:56.9`) survive the window moving: watch the focus stay put. The legend's right side says RAW or M4 and the rows per column; the pane says why (`rows <= 4 x columns`). Zoom in until rows fit and the chart switches to raw points with row Keys (`cv-012#88`).
- **State timeline:** one row per convoy, 300 rows scrolling vertically like grid rows, runs coloured by state. A column that wholly contains a run is drawn mixed (grey, hatched on the web, `░` in the terminal) with its change count in the tooltip; zoom in and the short blocked runs separate out. The terminal draws two dot columns per cell with `▌` (left colour as foreground, right as background).
- **Host units:** the terminal computes line marks in dots (2x4 per cell for Braille and octant, 1x2 for half blocks) and bars in eighths of a cell; the web computes marks in device pixels (a column per device pixel at the device pixel ratio). Tick labels come from one nice-tick routine and are absolute clock times; the step is chosen so labels fit.

## Questions it raises

Each comes with a suggestion, clearly marked; none is decided.

1. **"Rows fit" is generous at high resolution.** On a 1500 px wide window at device pixel ratio 2, ten minutes of this source (about 7,600 rows) is under 4 x 2,100 columns, so the web draws raw, and five overlapping series of raw points read as a hairball. The terminal at 2 dots per cell switches to M4 for the same window. *Suggestion:* count rows per series against columns, or measure columns in CSS pixels rather than device pixels for the switch while keeping M4 at device resolution.
2. **M4 with several series is hard to read.** Five series of min-to-max strokes overlap into one band. *Suggestion:* draw the focused or hovered series on top and dim the others, or default `series` charts with more than three series to `style: area` of the median, keeping M4 for the line.
3. **The gap rule breaks event-sampled lines everywhere.** With events arriving irregularly, "more than twice the median spacing" breaks a raw line every few points (visible after zooming in: many isolated dots). *Suggestion:* only apply the median rule when the time field declares an interval or the spacing is regular; otherwise join points and break only at nulls.
4. **Mixed columns.** Treating any column with a state change as mixed paints every boundary grey. The prototype only calls a column mixed when it wholly contains a run (too narrow to draw), and otherwise shows the state at the column's end. *Suggestion:* adopt that reading of "runs narrower than a dot column".
5. **Wheel on the state timeline.** The wheel both scrolls the band axis (rows) and would zoom time. *Suggestion:* the wheel scrolls rows as a grid does, ctrl-wheel or pinch zooms, shift-wheel pans; the time series, with no band axis, zooms on the plain wheel.
6. **Picks across charts.** The prototype keeps one set of picks and one of slices for all three charts, so a bar slice shows in the time series pane. Rows picked in the time series and the timeline share the `convoys.log` Key, which is the linked-grid behaviour #467 asks for. *Suggestion:* slices per chart, picks per source.
7. **The terminal tooltip covers marks.** A boxed tooltip near the focus hides several cells of a dense plot. *Suggestion:* in the terminal, put the tooltip in a fixed strip (the legend row or a footer) unless the chart is large.
8. **A shared y scale across series** is dominated by the blocked and failed spikes, flattening the common case. *Suggestion:* leave it (honest), but offer `options.scale: "log"` early.
9. **Bars by status sit at the left with fixed widths**, leaving most of the plot empty on a wide screen. *Suggestion:* band axes fill when the categories fit and scroll with fixed widths only when they do not, as the Grid's columns do.

## Verdict

_To fill in once both halves have been tried._

# Second question: how chart marks are dressed

For [Prototype: how chart marks are dressed](https://github.com/flotilla-org/binnacle/issues/476), on the same map. Web only; the ratatui half is unchanged.

## The question

How should chart marks and the chart frame look in graphical hosts, beyond colour? The answer is a web look that becomes the reference Wheelhouse matches. Three dressings, each applied to all three charts and each in light and dark, over the rulings so far: the palette and line rules of [#475](https://github.com/flotilla-org/binnacle/issues/475), the level-of-detail policy of [#478](https://github.com/flotilla-org/binnacle/issues/478), and the starting values in the styling research (`docs/research/06-charts-styling.md` on `research/charts-styling`).

## How to run and switch

```sh
cd web && pnpm install && pnpm prototype:charts
```

Then open http://127.0.0.1:6861/demo/PROTOTYPE-charts/. The floating bar at the bottom switches the dressing (A, B, C) and the theme (Light, Dark); `v` cycles the dressing and `t` the theme from the keyboard. The URL keeps both: `?variant=a|b|c&theme=light|dark`. The old `tab`, `many` and `host` parameters still work.

New harness switches (the striped bar), also in the URL:

| Switch | Key | URL | Shows |
|---|---|---|---|
| series: status (5), host (9), region (3) | `s` | `series=` | stroke width (1.5 px up to four series, 2 px above) and dashes past six (host) |
| category paint, level paint | `c` | `levels=1` | statuses as categories, or as levelled categories (queued neutral, running and delivered ok, blocked warn, failed critical) |
| detail auto, rows, buckets | `d` | `detail=` | the `detail` pin of #478; `rows` says "dense" past the threshold, `buckets` forces M4 and mixed runs |

`swift/charts.swift` renders Swift Charts' own defaults (a bar chart and a three-series line chart, light and dark) to the PNGs beside it: `cd swift && swift charts.swift`. Only the data and the frame size are set.

Screenshots of every dressing are in `screens/`, named `<variant>-<theme>-<scene>.png`: `bar` (one bar picked, the next focused, another hovered), `series` (buckets, hovered), `series-raw` (zoomed in to rows, three regions, hovered), `timeline` (a run picked, the next focused, another hovered), plus `series-host` (nine series, light) and `timeline-levels` (level paint, forced buckets, zoomed out, dark).

## The three dressings

Common to all: chart text in `system-ui` sans-serif (the state pane stays monospace); the Okabe-Ito series colours and the four level colours with their light and dark values from the research; thresholds at 800 (warn) and 1500 (critical), dashed in their level colour, labelled above the data; mixed runs neutral with a 45 degree hatch; strokes 2 px over four line series, and dashes past six (`[3w, 1.5w]`, then `[2w, 2w]`, so each dash is at least twice the stroke). Hover is a 1 px dashed crosshair and a dot with a soft halo on each series. The series under the pointer (within 30 px), or the keyboard focus after arrow keys, stays at full strength while the others drop to 0.3. Picks are a 2 px border in the primary text colour; focus is a 2 px ring in the focus blue, 3 px outside the mark; hovered bars and runs take a white 20 percent wash in dark and black 8 percent in light. Bands fill the plot when the categories fit (minimum band 48 px, 14 px by convoy) and scroll otherwise.

**A, quiet** (after Grafana and uPlot). No header; a compact legend row of pills above the plot and the mode note at the top right. Hairline gridlines (one device pixel, text colour at 9 percent) both ways, no axis lines or tick marks, 11 px ticks. Lines 1.5 px, a flat 10 percent fill under the emphasised series only, filled points when there is room. Bars 0.7 of the band, square and flat. Runs 0.85 of an 18 px lane, square, 1 device px apart, labelled in 500 weight when they fit. Tooltip: 4 px radius, 1 px border, small shadow. Backgrounds `#ffffff` and `#111217`.

**B, editorial** (after Observable Plot and Vega-Lite). A bold 18 px title and a caption; more whitespace; 12 px ticks and 13 px labels. No legend where direct labels can do the job: lines are named at their right ends (pushed apart so they do not collide, with a short leader), bars by their axis labels with a value above each bar, and the timeline's legend is the caption itself, in coloured words. Value gridlines only, at 10 percent; a solid baseline and 6 px tick marks on the time axis; the unit above the value axis as "↑ latency_ms". Lines 1.5 px, no fill, hollow points. Bars 0.85 of the band, square. Runs 0.8 of a 22 px lane. Tooltip: square, a 1 px rule in the text colour, a pointer arrow, anchored below the mark. Paper `#fcfbf8`, ink `#18181a`.

**C, soft** (after Swift Charts). The chart sits in a rounded 14 px card on a grouped background (`#f2f2f7` or black, the card white or `#1c1c1e`) with a semibold 15 px title, a secondary caption and Apple's secondary label colours. Value labels on the trailing (right) side, as Swift Charts and the HIG have them; time labels leading-aligned at their tick; solid value gridlines and dashed time gridlines, as Swift Charts draws them. Legend below the plot with circle swatches. Lines 2 px with round caps and joins, and a vertical gradient area (30 or 40 percent to clear) under the emphasised series. Bars 0.6 of the band with 6 px rounded tops and a subtle vertical gradient (full colour to 72 percent). Runs are 4 px rounded capsules, 0.7 of a 20 px lane, 2 device px apart, with the same gradient. Tooltip: 10 px radius, no border, a soft 24 px shadow.

## Level of detail as ruled

The time series counts every row in the window, across all series, against the plot's width in CSS px. It buckets above 1.0 rows per logical column and returns to rows below 0.7, decided once per frame (the state pane shows the ratio). Bucketed, M4 runs per device pixel column. The timeline decides per entity row, counting that row's runs against the same columns; raw rows draw each run at its exact edges. The note at the top right says `rows` or `buckets of 310 ms` (on the timeline, also how many visible rows are bucketed). A bucket tooltip is titled "Bucket of 310 ms" with its span, then a small table per series: rows, first, last, min, max.

With this source, ten minutes of the time series is about 7 rows per logical column, so it is bucketed; zooming in to about a minute (`+` three or four times) brings it back to rows. No timeline row reaches the threshold in the 30 minutes of history, so mixed runs only appear with `detail buckets`.

## What to compare

1. **Frame weight.** A's hairlines both ways, B's value-only grid with a baseline, C's card with solid and dashed grids. Which reads quietest over dense M4 marks, and which over five bars?
2. **Legends.** A's pill row, B's direct labels (lines) and coloured caption (timeline), C's circles below. Do direct labels hold up with nine series (`series-host`)?
3. **Bars.** Square and flat (A, B) against rounded tops and a gradient (C). Does C look native on the web, or only on a Mac? Is B's value above each bar worth its height?
4. **Runs.** Square runs with hairline gaps (A) against rounded capsules with 2 px gaps (C). Capsules turn short runs into dots; does that help or hide them?
5. **Emphasis.** Dimming to 0.3 with an area under the emphasised series: does it untangle five M4 series enough? Is the halo visible in both themes?
6. **Tooltips.** Bordered box (A), Plot's pointer box (B), shadowed card (C). The bucket table is wide; is first, last, min and max per series too much for nine series?
7. **Against Apple's defaults.** `swift/` shows Swift Charts unstyled: square bars about 0.7 of the band with no gradient, dashed vertical gridlines, trailing value labels, 2 px lines, circles in the legend, and Apple's own system colours. C borrows the layout; the rounding and gradient are opt-in in Swift Charts.

## Found while building

- The Grid theme's light picks colour (`#2563eb`) equals its focus colour, so picks here use the primary text colour, as ECharts' select border does.
- A fill under every one of three or more series turns to mud; fills here mark emphasis only (a lone series would keep its fill).
- B's direct labels need about 90 px of right margin; with nine hosts they stack, which still reads but loses the link to the line ends.
- The y scale is set by the rare oban spikes (question 8 above); every dressing looks emptier for it.
- The fake source now has nine hosts and three regions (web half only), so host colours differ from the first prototype's.

## Verdict

