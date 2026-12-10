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
