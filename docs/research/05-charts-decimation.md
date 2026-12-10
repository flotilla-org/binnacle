# Decimating live series by pixel column

Research question ([#459](https://github.com/flotilla-org/binnacle/issues/459), map [#457](https://github.com/flotilla-org/binnacle/issues/457)): binnacle's planned chart core hands each adapter a per-frame Chart Snapshot of scales and keyed marks, and aims to hold nothing proportional to row count. Data reaches it as keyed upserts and deletes, not appends. Raw time series may therefore need decimating to the plot width. This note asks:

- How M4 (first, last, min and max per pixel column) and LTTB (Largest-Triangle-Three-Buckets) work, what each preserves on screen, and whether each can be kept incrementally as rows are upserted and deleted.
- What existing implementations do (uPlot, Perspective, Grafana, plotly-resampler and tsdownsample, database-side M4 and LTTB, Chart.js, ECharts), and whether any push decimation to the data source.
- What it means for a terminal plot, where a braille cell is 2x4 dots.

It builds on [03-charts-over-row-sources.md](https://github.com/flotilla-org/binnacle/blob/research/charts/docs/research/03-charts-over-row-sources.md), in particular "How live upsert and delete should flow into a chart" and open question 7. It ends with recommendations and open questions, not decisions.

## Sources

Primary sources only: the papers, and source code at pinned tags. Repositories were downloaded as tag tarballs into a scratch directory and read on 2026-12-10. Nothing was built or run. Where a claim is my inference from reading code rather than something a source shows or states, the text says so.

| Source | Pin | Link prefix |
|---|---|---|
| Jugel, Jerzak, Hackenbroich, Markl. "M4: A Visualization-Oriented Time Series Data Aggregation". PVLDB 7(10), 2014 | published PDF | https://www.vldb.org/pvldb/vol7/p797-jugel.pdf |
| Steinarsson. "Downsampling Time Series for Visual Representation". MSc thesis, University of Iceland, 2013 | **not read** (see note) | http://hdl.handle.net/1946/15343 |
| Steinarsson's reference LTTB implementation, flot-downsample | `master` at `af872e0` (no tags) | https://github.com/sveinn-steinarsson/flot-downsample/blob/af872e0cbc0d45ee5f12f2be3faaf31ff1067667/ |
| Van Der Donckt et al. "Data Point Selection for Line Chart Visualization: Methodological Assessment and Evidence-Based Guidelines", 2023 | arXiv v1 | https://arxiv.org/abs/2304.00900v1 |
| Van Der Donckt et al. "MinMaxLTTB: Leveraging MinMax-Preselection to Scale LTTB", 2023 | arXiv v1 | https://arxiv.org/abs/2305.00332v1 |
| uPlot | `1.6.32` (`e995b06`) | https://github.com/leeoniya/uPlot/blob/1.6.32/ |
| Grafana | `v13.4.0` (`4382f47`) | https://github.com/grafana/grafana/blob/v13.4.0/ |
| Perspective | `v5.12.0` (`d6fd124`) | https://github.com/finos/perspective/blob/v5.12.0/ |
| plotly-resampler | `v0.11.1` (`bf67ff8`) | https://github.com/predict-idlab/plotly-resampler/blob/v0.11.1/ |
| tsdownsample | `v0.1.4.1` (`eba7a8a`) | https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/ |
| Chart.js | `v4.6.3` (`027cc91`) | https://github.com/chartjs/Chart.js/blob/v4.6.3/ |
| Apache ECharts | `6.1.0` (`c5a48f5`) | https://github.com/apache/echarts/blob/6.1.0/ |
| Apache IoTDB | `v2.0.12` (`636ac0b`) | https://github.com/apache/iotdb/blob/v2.0.12/ |
| ClickHouse | `v26.9.52.10-stable` (`a6839cf`) | https://github.com/ClickHouse/ClickHouse/blob/v26.9.52.10-stable/ |
| TimescaleDB Toolkit | `1.30.0` (`2e63401`) | https://github.com/timescale/timescaledb-toolkit/blob/1.30.0/ |
| Vega | `v6.4.0` (`adf0ae7`) | https://github.com/vega/vega/blob/v6.4.0/ |
| ratatui | `ratatui-v0.30.2` (`e665c36`), the version in binnacle's `Cargo.lock` | https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ |

Note on the LTTB thesis: the University of Iceland repository (skemman.is) answered every request with a bot-check page, and no other copy was found. I did not try to get around the check. LTTB is therefore described from its author's own reference implementation (flot-downsample, same author, same year, linked from the README as the thesis's algorithm [L1]) and from the two Van Der Donckt papers, which describe it independently. Claims the thesis may make about LTTB's evaluation, or about its sibling algorithms (one-bucket and dynamic variants), are not repeated here.

PDF citations give a section number; the PDFs carry no stable line anchors.

## Summary of conclusions

1. **M4 is exact, not approximate, for the case it targets.** Grouping rows into exactly one group per pixel column and keeping the first, last, min and max row of each gives a two-colour (aliased) line chart identical to drawing every row, with at most 4w rows for width w ([M1] §4.3-4.4). MinMax alone (no first and last) leaves wrong connecting lines between columns ([M1] §4.3). The guarantee needs the grouping to use the renderer's own x transform, and it weakens under anti-aliasing and thick lines ([M1] §3, §6.3; [D1] §4.1.3).
2. **LTTB is a shape heuristic with a fixed point budget.** It splits the rows into equal-count buckets and, walking left to right, picks in each bucket the row forming the largest triangle with the previously picked row and the next bucket's average [L2]. It needs no pixel geometry and gives good shape for few output points, but it does not guarantee extremes, it is sequential and cannot be parallelised, and it becomes unstable when panned over noisy data with many peaks ([D1] §5; [M2] §2.2.1).
3. **M4 can be maintained incrementally under keyed upserts and deletes; LTTB cannot.** M4 per column is four selection aggregates over a fixed time interval: inserts are O(1), and only a delete or inward move of the column's current first, last, min or max row forces that one column to be recomputed. M4 states also merge exactly, so zooming out by a whole factor needs no data ([M1] §6.3). LTTB's buckets are by row count, so any insert or delete shifts every later bucket boundary, and each pick depends on the previous pick, so a change can ripple to the end of the series [L2]. These are inferences from the algorithms, not shown by any surveyed implementation, because none of them maintains decimation incrementally.
4. **Every surveyed client recomputes decimation from scratch over all rows.** uPlot does an M4-like pass inside its line path builder whenever there are at least four points per device pixel [U1]; Chart.js has `min-max` (actually first, min, max, last) and `lttb` [C1]; ECharts has `lttb`, `minmax` and averaging samplers over index-count frames [E1][E2]; Perspective does not decimate, it caps rows at 10 million and draws everything on the GPU [P1]. None accepts keyed changes into a decimation state.
5. **Pushing decimation to the source is common, but rarely as M4.** Grafana sends `maxDataPoints`, by default the panel's pixel width, and an interval derived from it, and the data source aggregates (usually by average) [G1][G2]; the M4 paper's whole design is query rewriting so the database returns at most 4w rows ([M1] §3); IoTDB ships M4 as a built-in function [I1]; ClickHouse and TimescaleDB Toolkit ship LTTB as an aggregate that buffers every row and decimates at finalisation [K1][T1]; plotly-resampler holds all rows in a Python server and re-decimates on each zoom [R1].
6. **A braille terminal is the case M4 was proved for.** Braille dots are binary and ratatui draws lines with Bresenham onto a 2x4-per-cell dot grid [RT1][RT2], so M4 over dot columns (2 per terminal cell) should reproduce the full-data plot exactly, provided the core buckets with the same x-to-dot mapping ratatui uses. This is inferred, not tested. An 80-cell-wide plot needs at most 640 points per series.
7. **For binnacle this argues for M4 over time-anchored columns, maintained in the core or computed by the source, with O(w) state per series.** Snapping the time window to column boundaries makes the "last six hours" window drop whole columns as time passes instead of reshuffling every bucket, which also gives the visual stability that Van Der Donckt et al. find missing in every method under arbitrary offsets ([D1] §4.2).

## M4

### What it does

The M4 paper starts from a database serving line charts and asks how few rows it can return without changing the picture. A query `Q(t, v)` is rewritten with the chart's plot width `w` and height `h` in pixels and its time range, and each row is assigned to a pixel column by `round(w · (t − t_start) / (t_end − t_start))` ([M1] §3, Definition 1 in §4.4). Per group it computes `min(v)`, `max(v)`, `min(t)` and `max(t)` (hence "M4"), then joins back to `Q` to recover the full rows: the bottom, top, first and last tuple of each column ([M1] §4.2). Grouping and aggregating are O(n), and the join with at most 4w aggregate rows is O(n + 4w) by hash join ([M1] §4.2). A streaming implementation could keep the four extreme tuples in one pass and skip the join ([M1] §7.2).

### What it preserves, and why first and last matter

The argument rests on two properties of line rasterisation: a rasterised line has no gaps, and a line between two points in the same pixel column only sets pixels in that column ([M1] §4.4, Lemmas 1 and 2). Within a column, all the drawn pixels lie between the lowest and highest, which the min and max rows fix. Between two adjacent columns there is exactly one connecting line, from the last row of one to the first row of the next. So the min, max, first and last rows of every column determine every foreground pixel, and Theorem 1 states that the two-colour line visualisation of the M4 subset equals that of the full series; Theorem 2 gives the 4w bound ([M1] §4.4).

MinMax, which keeps only min and max, gets the vertical extent right but draws the inter-column line from the wrong points. The paper shows the resulting errors: missing pixels, false lines across empty columns, and wrong pixels next to a column ([M1] §4.3, Figure 8). In its 100x20 pixel example MinMax gives 30 wrong pixels, Ramer-Douglas-Peucker 39, piecewise averaging over 100, and M4 none ([M1] §6.4).

The guarantee has conditions:

- **The grouping must be the renderer's transform.** The paper stresses that the column mapping must be "exactly the same transformation as conducted by visualization client" and that the chart's drawable area, not its outer size, sets `w` ([M1] §3, §4.1). Using `nh` groups other than `w` works well but not perfectly; any whole multiple `k · w` still includes the M4 rows for `w` ([M1] §6.3).
- **Anti-aliasing and line width.** The paper measured anti-aliased output as similar to binary output by an image-similarity score ([M1] §6.3). Van Der Donckt et al. show that under anti-aliasing M4's dropped points shift slopes and starting points slightly, so pixel shades differ, and wider lines spread the error; Bokeh and Plotly cannot even turn anti-aliasing off. Their guideline is to treat pixel-perfect M4 as a rendering technique that needs control of canvas width, line width and rasteriser, not as a general point-selection algorithm ([D1] §4.1.3, §5 guideline 3).
- **Canvas width must be known in advance.** Layout elements (tick labels, legends) and page resizes change the plot width, so a client must know the real width before asking for data ([D1] §4.1.3).

### Keyed upserts and deletes (inferred)

None of the sources discusses M4 under deletion; this section is my analysis.

Fix the columns in time: column `c` covers `[origin + c·dt, origin + (c+1)·dt)`. Each column then needs:

- `first`: the row with the smallest `t`, as (Key, t, v)
- `last`: the row with the largest `t`
- `min`, `max`: the rows with the smallest and largest `v`
- a row count

Operations, per series:

- **Insert** into column `c`: compare against the four slots and replace any it beats. O(1).
- **Upsert that changes `v` or `t`**: a delete from the old column and an insert into the new one.
- **Delete** of a row that holds none of the four slots in its column: decrement the count. O(1).
- **Delete, or inward move, of a row that holds a slot**: the column's new extreme is unknown without its other rows. The column must be recomputed from the source (a range read of `[t_c, t_c + dt)`) or from rows the core keeps for that column.

This is the same shape as Vega's incremental `min` and `max`: `add` compares, `rem` sets the value to `NaN` if the removed value was the extreme, and the next read rescans the tuples Vega keeps per group [VG1][VG2]. Vega can rescan because it stores every tuple; a core that wants O(w) state must instead ask the source again for that column.

How often that happens depends on the delete pattern. For deletes spread at random over a column of `k` rows, about 4 in `k` hit a slot (inferred). For a sliding time window, rows leave in time order from the left edge; if the window's start is snapped to a column boundary, they leave a whole column at a time, and dropping a column needs no recomputation at all. For fresh data arriving at "now", every change is an insert or an upsert near the right edge, both O(1) except when a current extreme is revised.

**Merging.** M4 states compose: the first of a merged column is the first of the first part, its last is the last of the last part, its min and max are the min and max of the parts. This is why `k · w` groupings contain the `w` grouping's rows ([M1] §6.3). So zooming out by a whole factor, or a resize to a whole fraction of the current width, can be answered from the existing state; zooming in, or panning onto uncovered time, needs a source read. MinMax composes the same way; LTTB does not.

**Keys.** M4 is value-preserving: each output point is a real row ([M1] §4.1). Every drawn vertex therefore has a real Key, as 03 recommends for marks. A row that is not one of its column's four is not a vertex, but it is drawn: it lies inside the column's vertical run. Hover or a pinned row can be resolved to the column, and the tooltip can show the column's count, min and max as well as the nearest selected row.

## LTTB

### What it does

From Steinarsson's reference implementation [L2]:

- The first and last rows are always kept. The remaining `n − 2` rows are split into `threshold − 2` buckets of equal row count (`every = (n − 2) / (threshold − 2)`), so bucket edges are row indices, not times.
- Walking left to right, for bucket `i` it takes point A as the row picked in bucket `i − 1`, point C as the average x and y of bucket `i + 1`, and picks the row B in bucket `i` that maximises the area of triangle ABC.
- The picked row becomes A for the next bucket.

It is O(n) and outputs exactly `threshold` points regardless of pixel width. The README's stated aim is "to retain the visual characteristics of the original line using considerably fewer data points" [L1].

The other implementations follow the same scheme: Chart.js copies it with the same bucket arithmetic [C1], ClickHouse sorts by x and applies it [K1], tsdownsample uses count-based buckets even when x is given [S2], and ECharts uses the row index itself as x [E2]. TimescaleDB Toolkit adds a gap-preserving variant (`gp_lttb`) that splits the series at gaps longer than an interval and allots points to each piece [T1].

### What it preserves

The triangle criterion favours points far from the line between neighbours, which in practice means alternating local minima and maxima ([D1] §4.2). Van Der Donckt et al. find MinMax and LTTB the most data-efficient selectors when the output is small, with MinMax overtaking LTTB as the output grows ([D1] §5 guideline 1). Under panning and zooming LTTB ranks second for stability overall but is unstable on noisy series with many peaks, because each pick depends on the previous one and so a shifted bucket edge propagates ([D1] §4.2, §5 guideline 2). LTTB has no pixel model: it neither guarantees the column extremes nor knows where columns are, so it never produces an exact picture (inferred from the algorithm).

LTTB is also sequential and costlier per point than MinMax or M4 (an average per bucket and a triangle per point), and cannot be parallelised ([M2] §2.2.1, Table 1). MinMaxLTTB answers this by first taking MinMax over `r · n_out` sub-buckets (default `r = 4`) plus the first and last row, then running LTTB on that small set, with similar visual quality to plain LTTB at an order of magnitude less time ([M2] §3). plotly-resampler uses MinMaxLTTB as its default [R1].

### Keyed upserts and deletes (inferred)

Not incrementally maintainable in any bounded way:

- **Bucket edges move.** Edges are `floor(i · every) + 1` with `every` depending on `n` [L2]. Inserting or deleting any row changes `n`, so every bucket edge from that row onward shifts, and in general every bucket after the change sees different rows.
- **Picks chain.** A changed row in bucket `j` changes bucket `j`'s average (so the pick in `j − 1` may change) and may change the pick in `j`, which is point A for `j + 1`, and so on to the end. There is no locality bound; a change may die out or not.
- **It needs every row.** Implementations that compute LTTB as an aggregate keep the whole series: ClickHouse's state is a sample of all (x, y) pairs and merging concatenates them [K1]; TimescaleDB Toolkit's state is a `Vec` of every point, sorted at finalisation [T1].

Bucketing LTTB by time instead of row count would fix the edges, but the pick chain remains. The practical route, if binnacle ever wants LTTB, is the MinMaxLTTB pattern: maintain M4 or MinMax per column incrementally (O(w) state), then run LTTB over those at most 4w points per frame, which costs O(w), not O(n) (inferred). There is little reason to: at one group per pixel column M4 is already exact, and LTTB only helps when the output must be smaller than the column count.

## What existing implementations do

| System | Where it runs | Method | Bucketing | Trigger and size | Live data |
|---|---|---|---|---|---|
| uPlot | client, in the line path builder | per column: entry, min, max, exit drawn as one vertical stroke | device-pixel x | when visible points ≥ 4 × plot width in device pixels | `setData` replaces arrays; redecimated on every draw |
| Grafana | data source (query), then uPlot in the panel | data source's choice (average, max, step), plus uPlot's pass | interval = time range / `maxDataPoints` | `maxDataPoints` defaults to panel pixel width | streaming frames append and trim to `maxDataPoints` |
| Perspective | none in the chart | none; rows capped | n/a | 10M rows per chart | view upstream is incremental; chart redraws all |
| Chart.js | client, plugin before element update | `min-max` (really first, min, max, last) or `lttb` | `min-max`: CSS-pixel x; `lttb`: row count | above 4 × canvas width; `lttb` outputs canvas width points | full recompute on each update |
| ECharts | client, data processing stage | `lttb`, `minmax`, `average`, `sum`, `min`, `max`, `nearest` | row-count frames of `count / (axis length × dpr)` | `sampling` option on a line series | full recompute |
| plotly-resampler | Python server (Dash) | MinMaxLTTB by default; MinMax, M4, LTTB | through tsdownsample: x-range for MinMax and M4 when x is passed; row count for LTTB | 1000 points per trace by default, not width-aware | holds all rows; re-slices and redecimates on zoom |
| tsdownsample | library (Rust with Python bindings) | MinMax, M4, LTTB, MinMaxLTTB | equal-width x bins (by binary search) when x given; else index | caller passes `n_out` | stateless; returns indices |
| M4 paper | database, by query rewriting | M4 | pixel column by the client's transform | ≤ 4w rows | static data; streaming is future work |
| IoTDB | database, built-in function | M4 | sliding windows by point count or time interval | caller sets window | query-time |
| ClickHouse, TimescaleDB Toolkit | database, aggregate function | LTTB (and gap-preserving LTTB in Toolkit) | row count | caller passes output size | state holds all rows |

### uPlot

uPlot's default `linear` path builder switches to decimation when the visible index range holds at least four times as many points as the plot is wide [U1]. Width is in device pixels: the plot box is the CSS size times `pxRatio` [U2]. While consecutive points fall in the same pixel column it tracks the first value in, the running min and max, and the last value out; on leaving the column it strokes to min and max only if they differ from the entry and exit values, then to the exit [U1]. That is M4 done at draw time, emitting one vertical segment per column rather than four points. Data enters only through `setData`, which replaces the arrays [U3], and decimation reruns on every path build. Grafana's time series panel uses uPlot 1.6.32 with `linear` as the default path builder, so it inherits this [G3].

### Grafana

Grafana pushes resolution to the data source. Each panel query carries `maxDataPoints` [G1]; the docs say it defaults to the panel's pixel width, that a data source returning more points should aggregate them "by average, max, or another function", and that resizing the panel therefore changes values computed from the result [G2]. The query runner derives `$__interval` as the time range divided by `maxDataPoints`, rounded to a friendly interval and floored at the data source's minimum [G1][G4]. Data sources then use it: Graphite receives `maxDataPoints` as a request parameter [G5], Prometheus queries use `$__interval` for their step and range windows [G6], and SQL sources group with `$__timeGroup(column, $__interval)` [G7]. Which aggregate is used is the query author's choice, so it is usually an average or a `max`, not M4. Streaming frames from backend data sources append and trim to `maxDataPoints` rows [G8].

### Perspective

Perspective's chart plugin does not decimate. Each chart type has a `max_cells` limit, 10 million by default [P1], and the WebGL buffer pool clamps its capacity to it [P2]; the worker reads all view columns as typed arrays and draws them (03, [P3]). Reduction, when wanted, is upstream and explicit: a `bucket(t, 'h')` expression in `group_by` with an aggregate per column, maintained incrementally by the view [P4]. That is pushing decimation to the data engine, though at an interval the user picks, not the pixel width.

### plotly-resampler and tsdownsample

plotly-resampler keeps every row of each high-frequency trace in server memory (`hf_data`) and sends the browser 1000 points per trace by default, chosen by MinMaxLTTB [R1][R2]. On each relayout (zoom or pan) it finds the visible index range by binary search over x and redecimates that slice [R3]. Its output size is not tied to the plot width. The decimation itself is tsdownsample: M4 and MinMax bin by equal-width x ranges found by binary search over sorted x, or by index when no x is given; M4 uses `n_out / 4` bins [S1][S3]; LTTB uses count-based buckets [S2]; MinMaxLTTB preselects `n_out · minmax_ratio` MinMax points when the input is large enough, then runs LTTB [S4]. x must be sorted and NaN-free [S5].

### Chart.js and ECharts

Chart.js's decimation plugin runs before elements update, on line datasets with a linear or time x axis and unparsed data, once the visible count exceeds a threshold (default four times the canvas width) [C1][C2]. Its `min-max` algorithm keeps, per integer x position, the first point, the min and max (with x replaced by the column's average x) and the last point, so despite the name it is M4 [C1]. Its `lttb` outputs one point per canvas pixel by default [C2]. Width is `chart.width`, in CSS pixels [C1].

ECharts' `sampling` option on cartesian line series computes a frame size of `round(count / (axis length × dpr))` rows and applies the named sampler per frame; `minmax` keeps min and max per frame in order (MinMax, not M4), and `lttb` treats the row index as x [E1][E2]. Frames are by row count, so for irregular timestamps they do not match pixel columns (inferred).

### Database-side

- **The M4 paper** is itself the reference design for source-side decimation: the client or a query interface in front of the database rewrites each chart query into a conditional one that returns raw rows if there are few enough and a reduced set otherwise, and "the actual data reduction will always be computed by the database itself" ([M1] §3). Its motivating case, 100 engineers each charting 12 hours of 100 Hz sensor data, drops from 463 million rows to at most 800,000 ([M1] §1, §6.5).
- **IoTDB** has a built-in `M4` function over sliding windows by point count or by time interval, with an optional display window, returning sorted, deduplicated first, last, bottom and top points [I1], and a relational table function with `SIZE`, `SLIDE` and `ORIGIN` parameters [I2].
- **ClickHouse** has `largestTriangleThreeBuckets(n)(x, y)` (alias `lttb`), which buffers all points, sorts by x and applies LTTB at the end [K1][K2].
- **TimescaleDB Toolkit** has `lttb(time, value, resolution)` and an experimental gap-preserving `gp_lttb`, both buffering all points [T1][T2].

None of these maintains a decimated result as data changes; each is computed per query.

## Terminal plots: 2x4 braille dots

ratatui's `Canvas` with the `Braille` marker paints onto a dot grid of 2 columns by 4 rows per terminal cell [RT1]. A world point maps to a dot by `round((x − left) · (res_x − 1) / width)` (and the same for y), and lines are drawn with Bresenham between the two dots [RT2][RT3]. Each cell holds one foreground colour for all 8 dots [RT4].

What follows is inferred from that code and the M4 paper, not tested.

- **The pixel column is the dot column.** `w = 2 × cells`, `h = 4 × rows`. An 80-cell by 20-row plot is 160 by 80 dots, so M4 keeps at most 640 rows per series.
- **This is M4's exact case.** Dots are on or off, there is no anti-aliasing and no line width; Bresenham lines have no gaps, and a line between two points in the same dot column stays in it. Those are Lemmas 1 and 2 ([M1] §4.4), so Theorem 1 should hold: the M4 subset draws the same dots as every row. The anti-aliasing caveat that makes M4 approximate on the web ([D1] §4.1.3) does not apply.
- **The core must bucket with ratatui's mapping.** Because ratatui rounds with `res − 1`, dot column `i` covers world x within half a dot of `left + i · width / (res − 1)`, and the first and last columns are half as wide. The simplest way to keep the two in step is for the core to emit marks already in dot coordinates and for the adapter to set the canvas bounds to `[0, res − 1]`, so the mapping is the identity.
- **Vertical resolution is coarse.** Four levels per row means a noisy column usually spans several dots, so most columns draw as a vertical run, as uPlot's `drawAcc` does. M4 draws this exactly; it just shows that the terminal chart is mostly an envelope.
- **Colour is per cell, not per dot.** Two series whose dots share a cell get one colour [RT4]. Decimation does not help; it is a series-overlap question for the adapter.
- **Scrolling moves by whole dot columns** if the time window is snapped to the column interval, so a live chart steps half a cell at a time with no reshuffling.

For the web adapter, the column is a device pixel (CSS width times device pixel ratio, as uPlot and ECharts do [U2][E1]); with anti-aliasing M4 is near-exact rather than exact ([M1] §6.3; [D1] §4.1.3). For Wheelhouse, the backing scale factor plays the same role.

Scatter plots are different: the M4 paper notes they need a two-dimensional grouping of up to `w · h` cells ([M1] §3), which for the braille example above is 12,800 dots. Still bounded by the plot, not the rows.

## What this means for binnacle

These are recommendations and open questions for the chart spec and for [#462](https://github.com/flotilla-org/binnacle/issues/462), not decisions.

### Recommendations

1. **Use M4, per series, per pixel column, for raw time series.** It is exact for the terminal, near-exact for the web, value-preserving (every vertex is a real row with a Key), and its state is O(w) per series, which keeps the "nothing proportional to rows" rule of 03's open question 7. Leave LTTB out of v1; if a host ever needs fewer points than columns, run LTTB over the M4 state per frame.
2. **Anchor columns in time, not in rows or in the data's first timestamp.** Column `c` is `[origin + c · dt, origin + (c + 1) · dt)` with `dt = window / w` and `origin` a multiple of `dt`, and the visible window is snapped to column edges. Then a sliding window drops and adds whole columns, appends land in the rightmost column, and nothing reshuffles. This is what makes incremental maintenance cheap and avoids the offset instability measured in ([D1] §4.2).
3. **Let the adapter tell the core its column count and mapping.** The core needs the plot's width in the host's real columns (dot columns for braille, device pixels for web and macOS) before it decimates, and it should emit marks in those units so the adapter does no further x rounding. 03's Chart Snapshot already asks for the host's sub-cell resolution; this makes it a hard input.
4. **Hold four selected rows and a count per column, and treat a removed extreme as a dirty column.** Inserts and non-extreme deletes update in place. A delete or inward move of a column's first, last, min or max row marks that column dirty, and the core re-reads just that time slice from the source on the next frame. Change Notices already identify the row; the core needs its old t and v to find the column, which it has if the row is one of the four, and can ignore otherwise beyond the count (inferred).
5. **Merge on zoom-out, re-read on zoom-in and resize.** Whole-factor zoom-out and pans within held columns need no source read; anything else re-reads the visible range.
6. **Let a source do M4 itself when it can.** M4 is a grouping by a time-bucket level with four selection aggregates (first and last by time, argmin and argmax by value, each returning the row's Key). That is the bucket level and the order-dependent aggregates already listed in 03's open questions 1 and 2, so a source that answers those answers M4, and the core then holds only Summary Items. For sources that cannot, the core computes M4 over a range read. Either way the core's state is O(w).

### Open questions

1. **Where M4 runs by default.** Core over a range read (simplest, but the source ships every row in the window on first draw and on every zoom-in), or source-side as a Grouping (bounded traffic, but every backend must implement time buckets and selection aggregates). Grafana and the M4 paper put it at the source; every client library puts it in the client. This is [#462](https://github.com/flotilla-org/binnacle/issues/462)'s question.
2. **Selection aggregates in the Grouping spec.** Do `first`, `last`, `argmin` and `argmax` (returning a Key plus value) belong in the Grouping's aggregate set, or does M4 need its own request shape? A Summary Item carrying four Keys is unlike today's single-value aggregates.
3. **Re-reading a dirty column.** Is a column re-read a range read on the Table Source, or a re-request of one bucket of a Grouping? Both need a time-range read that the Table Source contract does not have today (03).
4. **Gaps.** An M4 chart still connects the last row of one column to the first row of the next non-empty column, drawing across empty time ([M1] §4.3). Whether to break the line depends on an expected interval in the schema (03's column metadata table). TimescaleDB Toolkit's gap-preserving LTTB is a precedent for making gaps part of decimation [T1].
5. **Multiple series in one braille cell.** One colour per cell [RT4] means overlapping series collide. Does the ratatui adapter prefer the most recent, the highest-priority series, or fall back to block markers for multi-series charts?
6. **Hover and selection on rows that are not vertices.** A picked Key whose row is not among its column's four has no vertex to highlight. Highlight the column, or ask the source for that row's value? 03 wants hover and pinned tooltips to survive updates by holding Keys; for decimated series they may need to hold a (Key, column) pair.
7. **State timelines and bars.** State runs shorter than a column, and bars narrower than a column, have the same problem as points. Does the same column grid apply (for example, a column shows the state that covered most of it, or the worst state), or are those charts left undecimated with an explicit row cap as Perspective does [P1]?

## References

[M1]: https://www.vldb.org/pvldb/vol7/p797-jugel.pdf
[M2]: https://arxiv.org/abs/2305.00332v1
[D1]: https://arxiv.org/abs/2304.00900v1
[L1]: https://github.com/sveinn-steinarsson/flot-downsample/blob/af872e0cbc0d45ee5f12f2be3faaf31ff1067667/README.md#L1-L15
[L2]: https://github.com/sveinn-steinarsson/flot-downsample/blob/af872e0cbc0d45ee5f12f2be3faaf31ff1067667/jquery.flot.downsample.js#L31-L99
[U1]: https://github.com/leeoniya/uPlot/blob/1.6.32/src/paths/linear.js#L4-L117
[U2]: https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L767-L771
[U3]: https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L1216-L1248
[G1]: https://github.com/grafana/grafana/blob/v13.4.0/public/app/features/query/state/PanelQueryRunner.ts#L297-L345
[G2]: https://github.com/grafana/grafana/blob/v13.4.0/docs/sources/visualizations/panels-visualizations/query-transform-data/_index.md#L371-L395
[G3]: https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotSeriesBuilder.ts#L256-L287
[G4]: https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/datetime/rangeutil.ts#L592-L605
[G5]: https://github.com/grafana/grafana/blob/v13.4.0/pkg/tsdb/graphite/query.go#L155-L164
[G6]: https://github.com/grafana/grafana/blob/v13.4.0/docs/sources/datasources/prometheus/template-variables/_index.md#L106-L107
[G7]: https://github.com/grafana/grafana/blob/v13.4.0/docs/sources/datasources/postgres/query-editor/_index.md#L83-L108
[G8]: https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-runtime/src/utils/DataSourceWithBackend.ts#L577-L586
[P1]: https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/plugin/charts.ts#L108-L319
[P2]: https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/webgl/buffer-pool.ts#L36-L49
[P3]: https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/transport/renderer-transport.ts#L445-L460
[P4]: https://github.com/finos/perspective/blob/v5.12.0/docs/md/explanation/view/config/expressions.md#L150-L156
[R1]: https://github.com/predict-idlab/plotly-resampler/blob/v0.11.1/plotly_resampler/figure_resampler/figure_resampler_interface.py#L60-L135
[R2]: https://github.com/predict-idlab/plotly-resampler/blob/v0.11.1/plotly_resampler/aggregation/aggregators.py#L207-L262
[R3]: https://github.com/predict-idlab/plotly-resampler/blob/v0.11.1/plotly_resampler/aggregation/plotly_aggregator_parser.py#L54-L80
[S1]: https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/downsample_rs/src/m4.rs#L14-L30
[S2]: https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/downsample_rs/src/lttb.rs#L17-L55
[S3]: https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/downsample_rs/src/searchsorted.rs#L77-L130
[S4]: https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/downsample_rs/src/minmaxlttb.rs#L126-L172
[S5]: https://github.com/predict-idlab/tsdownsample/blob/v0.1.4.1/README.md#L101-L135
[C1]: https://github.com/chartjs/Chart.js/blob/v4.6.3/src/plugins/plugin.decimation.js#L3-L287
[C2]: https://github.com/chartjs/Chart.js/blob/v4.6.3/docs/configuration/decimation.md#L10-L40
[E1]: https://github.com/apache/echarts/blob/6.1.0/src/processor/dataSample.ts#L83-L120
[E2]: https://github.com/apache/echarts/blob/6.1.0/src/data/DataStore.ts#L870-L1031
[I1]: https://github.com/apache/iotdb/blob/v2.0.12/iotdb-core/node-commons/src/main/java/org/apache/iotdb/commons/udf/builtin/UDTFM4.java#L43-L124
[I2]: https://github.com/apache/iotdb/blob/v2.0.12/iotdb-core/node-commons/src/main/java/org/apache/iotdb/commons/udf/builtin/relational/tvf/M4TableFunction.java#L58-L95
[K1]: https://github.com/ClickHouse/ClickHouse/blob/v26.9.52.10-stable/src/AggregateFunctions/AggregateFunctionLargestTriangleThreeBuckets.cpp#L37-L106
[K2]: https://github.com/ClickHouse/ClickHouse/blob/v26.9.52.10-stable/docs/reference/functions/aggregate-functions/largestTriangleThreeBuckets.mdx#L10-L21
[T1]: https://github.com/timescale/timescaledb-toolkit/blob/1.30.0/extension/src/lttb.rs#L15-L180
[T2]: https://github.com/timescale/timescaledb-toolkit/blob/1.30.0/docs/lttb.md#L7-L13
[VG1]: https://github.com/vega/vega/blob/v6.4.0/packages/vega-transforms/src/util/AggregateOps.js#L103-L129
[VG2]: https://github.com/vega/vega/blob/v6.4.0/packages/vega-transforms/src/util/TupleStore.js#L28-L55
[RT1]: https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ratatui-widgets/src/canvas.rs#L88-L110
[RT2]: https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ratatui-widgets/src/canvas.rs#L449-L463
[RT3]: https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ratatui-widgets/src/canvas/line.rs#L46-L120
[RT4]: https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ratatui-widgets/src/canvas.rs#L126-L140

(ClickHouse's merge, which concatenates the buffered samples, is at [L253-L258](https://github.com/ClickHouse/ClickHouse/blob/v26.9.52.10-stable/src/AggregateFunctions/AggregateFunctionLargestTriangleThreeBuckets.cpp#L253-L258). ratatui's marker-to-grid table, where `Braille` becomes a `PatternGrid::<2, 4>`, is at [canvas.rs L578-L590](https://github.com/ratatui/ratatui/blob/ratatui-v0.30.2/ratatui-widgets/src/canvas.rs#L578-L590).)
