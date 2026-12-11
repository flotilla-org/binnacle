# How chart libraries look, and what binnacle should take from them

Research ticket: [Research: how chart libraries look](https://github.com/flotilla-org/binnacle/issues/471), on [Map: charts over row sources](https://github.com/flotilla-org/binnacle/issues/457). The web half of the prototype ([#468](https://github.com/flotilla-org/binnacle/issues/468), `web/demo/PROTOTYPE-charts/` on `prototype/charts`) was judged decent but plainly styled. This note surveys what well-regarded chart libraries and design systems actually draw, with concrete values, and ends with a default palette mapped to the Chart Snapshot's semantic paint, per-adapter defaults for axes and tooltips, and open questions.

The constraints the styling must fit, from the map's decisions:

- **Semantic paint and flags** ([#466](https://github.com/flotilla-org/binnacle/issues/466)): every mark carries a paint (series index, category index or threshold step) and flags (hovered, picked, focused, pending). The host maps paint to colour, dash or pattern for its theme. The core does layout, hit testing and the tooltip model; the host draws the box.
- **Semantic levels** ([#464](https://github.com/flotilla-org/binnacle/issues/464)): thresholds are `[{value, level}]` and categories may carry a `level`, with levels `ok`, `warn`, `critical` and `neutral`. A level is "never a colour".
- **Host-owned themes today.** The Grid's web Theme (`web/src/theme.ts`) and ratatui Theme (`crates/binnacle-ratatui/src/theme.rs`) each hold their own colours by role, with `light`, `catppuccinMocha` and `mono` presets on the web and a `ColorSupport` (`TrueColor` or `Ansi16`) in the terminal that degrades RGB to the nearest of 16 ANSI colours. `binnacle-format` only carries style hints as bit flags (`Style::DIM`, `WARNING`, `PENDING`) that "each host maps to its own Theme" (`crates/binnacle-format/src/format.rs:43`).

## Sources

Primary sources only. Repositories were shallow-cloned at their latest release tag and read on 2026-12-11; nothing was built or run. Design docs were read on the same date. Where a behaviour is inferred from reading code rather than shown by a test, or where a number is my own computation, the text says so.

| Source | Pin | Link prefix |
|---|---|---|
| Grafana | `v13.4.0` (`4382f47`) | https://github.com/grafana/grafana/blob/v13.4.0/ |
| uPlot (Grafana's plotting engine) | `1.6.32` (`e995b06`) | https://github.com/leeoniya/uPlot/blob/1.6.32/ |
| Vega (holds the default config Vega-Lite compiles onto) | `v6.4.2` (`1a07d53`) | https://github.com/vega/vega/blob/v6.4.2/ |
| Vega-Lite | `v6.5.0` (`e415f44`) | https://github.com/vega/vega-lite/blob/v6.5.0/ |
| Observable Plot | `v0.6.19` (`1cc0395`) | https://github.com/observablehq/plot/blob/v0.6.19/ |
| Apache ECharts | `6.1.0` (`c5a48f5`) | https://github.com/apache/echarts/blob/6.1.0/ |
| Perspective | `v5.12.0` (`d6fd124`) | https://github.com/finos/perspective/blob/v5.12.0/ |
| d3-scale-chromatic (Tableau 10, Observable 10, ColorBrewer values) | `v3.1.1` (`cce6eb3`) | https://github.com/d3/d3-scale-chromatic/blob/v3.1.1/ |

Docs, read 2026-12-11:

- Apple Human Interface Guidelines, [Charts](https://developer.apple.com/design/human-interface-guidelines/charts) (its change log starts "September 23, 2022, New page") and [Color](https://developer.apple.com/design/human-interface-guidelines/color). Read through the JSON the page is rendered from (`developer.apple.com/tutorials/data/design/human-interface-guidelines/charts.json`).
- Okabe and Ito, [Color Universal Design](https://jfly.uni-koeln.de/color/) (dated 2002-11-20, last modified 2008-09-24), Fig. 16, the palette image [`image/pallete.jpg`](https://jfly.uni-koeln.de/color/image/pallete.jpg), which carries the RGB values.
- IBM Carbon, [Data visualization color palettes](https://carbondesignsystem.com/data-visualization/color-palettes/).
- Datadog, [Selecting the right colors for your graphs](https://docs.datadoghq.com/dashboards/guide/widget_colors/).
- Grafana docs, [Configure thresholds](https://grafana.com/docs/grafana/latest/panels-visualizations/configure-thresholds/).
- ColorBrewer's scheme data, [`colorbrewer_schemes.js`](https://colorbrewer2.org/colorbrewer_schemes.js), which carries a `blind` property per scheme and class count.
- Machado, Oliveira and Fernandes 2009, [A Physiologically-based Model for Simulation of Color Vision Deficiency](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html), Table 1 (severity 1.0 matrices), used for the palette checks below.

Not reached: Observable's post on designing Observable 10 (`observablehq.com/blog/crafting-data-colors`) answered HTTP 429, so Observable 10 is cited from code only. Tableau's design post for Tableau 10 was found only as search excerpts, so Tableau 10 is cited from code only. Swift Charts' own default colours and stroke widths are not published in Apple's docs; the HIG gives guidance but no numbers.

## Summary

1. **Everyone draws the data loudly and the frame quietly.** Gridlines are a hairline at 7 to 10 percent opacity of the text colour (Grafana `rgba(240,250,255,0.09)` dark, uPlot `rgba(0,0,0,0.07)`, Plot `currentColor` at 0.1), axis domain lines are mostly off, and tick labels are 10 to 12 px sans-serif. Apple's HIG says the same in words: the data most prominent, fewer grid lines and light label colours.
2. **Default line widths cluster at 1.5 to 2 CSS px** (Plot 1.5, Vega 2, ECharts 2); Grafana and uPlot default to 1. Points appear only when there is room (uPlot's rule) or on hover.
3. **Hover emphasis is a crosshair plus enlarged points; focus dims the others.** uPlot dims unfocused series to alpha 0.3; ECharts' blur state multiplies opacity by 0.1; Grafana lightens a hovered state run with a white 20 percent overlay. Selection is a 2 px border (ECharts).
4. **Default categorical palettes are 6 to 10 colours and most are not colour-blind safe.** Under a deuteranopia simulation (my computation), Tableau 10's red and green collapse to a CIELAB difference under 2, Observable 10 has a pair at 3.0, while Okabe-Ito's 7 colours stay at 17 or more. Datadog's default "Classic" palette is 6 colours that repeat. Carbon's is 14 colours in a fixed order.
5. **State colours are a separate, small, semantic table.** Carbon: danger `#da1e28`, serious warning `#ff832b`, warning `#f1c21b`, success `#198038`. Grafana's default threshold is green base and red at 80. Every design system warns against colour alone; Apple and ECharts add shapes or patterns.
6. **Palettes live in the host's theme and are read by the renderer.** Perspective reads `--psp-charts--series-N--color` CSS custom properties into a theme snapshot; Grafana's palette lives in its theme object; ECharts keeps series colours unchanged in dark mode and derives only the neutrals.
7. **Recommendation:** a default palette table in `binnacle-format` (6 series colours from Okabe-Ito, 4 level colours, light, dark and ANSI columns), copied into each host's Theme where it can be overridden, so the core never sees a colour and a series is the same hue in every adapter.

## Axes, ticks, gridlines and label typography

| Library | Label font | Gridlines | Ticks | Domain line | Min tick spacing |
|---|---|---|---|---|---|
| Grafana | 12 px theme font (Inter) | 1 device px, `rgba(240,250,255,0.09)` dark, `rgba(0,10,23,0.09)` light | 4 px, grid colour | off (`axisBorderShow: false`) | y 30 px (15 px under 150 px tall), x 40 px plus label width |
| uPlot | 12 px `system-ui` | 2 px `rgba(0,0,0,0.07)` | 10 px, same | off | x 50 px, y 30 px |
| Vega / Vega-Lite | 10 px labels, 11 px bold titles, `sans-serif` | 1 px; Vega-Lite colours it `#888` (`gray8`) | 5 px, `#ddd` in Vega-Lite | 1 px, `#ddd` in Vega-Lite | label overlap removal |
| Observable Plot | 10 px `system-ui, sans-serif` | 1 px `currentColor` at opacity 0.1 | 6 px on the axis that has them | none | |
| ECharts | 12 px `sans-serif` | 1 px solid, `neutral15` (`#dbdee4`) | 5 px, `neutral70` | 1 px, `neutral70` | |
| Perspective (Pro theme) | theme monospace | `#eaedef` light, `#3b3f46` dark | `#161616` light, `#c5c9d0` dark | `#c5c9d0` light, `#61656e` dark | |

Sources, in table order:

- **Grafana:** axis font size `UPLOT_AXIS_FONT_SIZE = 12` and spacing constants `Y_TICK_SPACING_PANEL_HEIGHT = 150`, `Y_TICK_SPACING_NORMAL = 30`, `Y_TICK_SPACING_SMALL = 15`, `X_TICK_SPACING_NORMAL = 40`, `X_TICK_VALUE_GAP = 18` ([UPlotAxisBuilder.ts:45-54](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotAxisBuilder.ts#L45-L54)); grid colour ([:59-61](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotAxisBuilder.ts#L59-L61)); grid and tick width `1 / devicePixelRatio`, tick size 4, gap 5 ([:84-160](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotAxisBuilder.ts#L84-L160)); y labels capped at 40 percent of the panel width ([:282-283](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotAxisBuilder.ts#L282-L283)); `axisBorderShow: false` and `axisGridShow: true` defaults ([timeseries/config.ts:29-45](https://github.com/grafana/grafana/blob/v13.4.0/public/app/plugins/panel/timeseries/config.ts#L29-L45)); theme font `'Inter', 'Helvetica', 'Arial', sans-serif` ([createTypography.ts:86](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/themes/createTypography.ts#L86)).
- **uPlot:** `axisLines` stroke `rgba(0,0,0,0.07)` width 2, ticks size 10, border off, font 12 px `system-ui`, x `space: 50`, `gap: 5`, `size: 50` ([opts.js:480-522](https://github.com/leeoniya/uPlot/blob/1.6.32/src/opts.js#L480-L522)); y `space: 30` ([:675](https://github.com/leeoniya/uPlot/blob/1.6.32/src/opts.js#L675)). Widths are multiplied by the pixel ratio when drawn ([uPlot.js:2065-2098](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L2065-L2098)), so the 2 is CSS px.
- **Vega:** `guide-label` 10 px, `guide-title` 11 px bold, `group-title` 13 px bold, all `sans-serif` ([vega-parser/src/config.js:81-108](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L81-L108)); axis `domainWidth: 1`, `gridWidth: 1`, `tickSize: 5`, `tickWidth: 1`, `labelPadding: 2`, grid off by default, grey `#888` and light grey `#ddd` ([:7-13](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L7-L13), [:145-165](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L145-L165)). Vega-Lite turns the grid on for continuous, unbinned axes ([compile/axis/properties.ts:121-123](https://github.com/vega/vega-lite/blob/v6.5.0/src/compile/axis/properties.ts#L121-L123)) and, with its colour config, sets `domainColor` `gray13`, `gridColor` `gray8`, `tickColor` `gray13` ([config.ts:455-457](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L455-L457), greys at [:396-422](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L396-L422)).
- **Observable Plot:** the SVG gets `font-family: system-ui, sans-serif` and `font-size: 10` ([plot.js:252-255](https://github.com/observablehq/plot/blob/v0.6.19/src/plot.js#L252-L255)); `tickSize` 6 on the axis that shows ticks ([marks/axis.js:79](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/axis.js#L79), [:183](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/axis.js#L183)) and `tickPadding = max(3, 9 - tickSize)` ([:365](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/axis.js#L365)); grid `currentColor`, opacity 0.1, width 1 ([:504-512](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/axis.js#L504-L512)).
- **ECharts:** label `margin: 8`, `fontSize: 12`, tick `length: 5`, lines width 1 solid ([coord/axisDefault.ts:60-112](https://github.com/apache/echarts/blob/6.1.0/src/coord/axisDefault.ts#L60-L112)); the category axis turns split lines off ([:146-166](https://github.com/apache/echarts/blob/6.1.0/src/coord/axisDefault.ts#L146-L166)); colour tokens `axisLine`, `axisTick`, `axisLabel` are `neutral70` (`#54555a`) and `axisSplitLine` is `neutral15` (`#dbdee4`) ([visual/tokens.ts:186-196](https://github.com/apache/echarts/blob/6.1.0/src/visual/tokens.ts#L186-L196)); global `fontSize: 12`, `sans-serif` ([model/globalDefault.ts:85-95](https://github.com/apache/echarts/blob/6.1.0/src/model/globalDefault.ts#L85-L95)).
- **Perspective:** Pro theme variables ([themes/pro/palette.css:55-61](https://github.com/finos/perspective/blob/v5.12.0/rust/perspective-viewer/src/themes/pro/palette.css#L55-L61)), monospace font family for the whole viewer ([:39-44](https://github.com/finos/perspective/blob/v5.12.0/rust/perspective-viewer/src/themes/pro/palette.css#L39-L44)).

Apple's HIG has no numbers but sets the priorities: keep "the data itself" most prominent; "Too many grid lines can be visually overwhelming"; for charts people read by interacting, use "fewer grid lines and light label colors"; prefer familiar tick sequences (0, 5, 10 rather than 0, 7, 14); keep vertical axis labels short; and to keep a clean leading edge, put y labels on the trailing side ([HIG Charts](https://developer.apple.com/design/human-interface-guidelines/charts), sections Axes and Best practices).

**Pattern.** The value axis gets gridlines; the band (category) axis does not (ECharts, Vega-Lite). Tick marks are short or absent where a gridline already does the job. Labels are 10 to 12 px proportional sans-serif in a secondary text colour. Only Perspective uses monospace, and it does so for its whole UI. The prototype's 11 px `ui-monospace` labels in `#64748b` on `#0b1020`, with `#334155` axis lines (prototype `main.ts`, constants `FONT`, `DIM`, `AXIS`), are within the range on size but are the outlier on face.

## Density and whitespace

- **Grafana** sizes each axis from measured labels: tick size, plus gap, plus the widest label, the y label capped at 40 percent of the panel ([UPlotAxisBuilder.ts:272-286](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotAxisBuilder.ts#L272-L286)). This is the same measure-then-lay-out loop #466 chose.
- **Vega-Lite** defaults a continuous view to 300 by 300 and a discrete one to 20 px per step ([config.ts:94-99](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L94-L99)), with inner band padding 0.1 for bars ([scale.ts:458](https://github.com/vega/vega-lite/blob/v6.5.0/src/scale.ts#L458)).
- **Observable Plot** defaults band padding to 0.1 inner and outer ([scales/ordinal.js:72-81](https://github.com/observablehq/plot/blob/v0.6.19/src/scales/ordinal.js#L72-L81)).
- **ECharts** gives a category band `max(35 - 4 * stacks, 15)` percent as gap ([layout/barGrid.ts:259-263](https://github.com/apache/echarts/blob/6.1.0/src/layout/barGrid.ts#L259-L263)), so a single bar fills 65 percent of its band.
- **Grafana** bars use `barWidthFactor: 0.6` of the slot ([timeseries/config.ts:36](https://github.com/grafana/grafana/blob/v13.4.0/public/app/plugins/panel/timeseries/config.ts#L36)).

So the bar-to-band ratio ranges from 0.6 (Grafana) through 0.65 (ECharts) to 0.9 (Vega-Lite, Plot). Prototype question 9 (bars sitting left with fixed widths) is about the band axis filling the plot, which every library does when the categories fit.

## Line, area, bar and state-run rendering

**Lines.** Plot `strokeWidth: 1.5` ([marks/line.js:11-16](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/line.js#L11-L16)); Vega `defaultStrokeWidth = 2` for line marks ([vega-parser/src/config.js:51-54](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L51-L54)); ECharts `lineStyle.width: 2` ([chart/line/LineSeries.ts:180-183](https://github.com/apache/echarts/blob/6.1.0/src/chart/line/LineSeries.ts#L180-L183)); Grafana `lineWidth: 1` ([timeseries/config.ts:32](https://github.com/grafana/grafana/blob/v13.4.0/public/app/plugins/panel/timeseries/config.ts#L32)); uPlot `width` 1 when unset ([uPlot.js:1018](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L1018)).

**Points.** uPlot's point diameter is `3 + 2 * width` ([opts.js:696-699](https://github.com/leeoniya/uPlot/blob/1.6.32/src/opts.js#L696-L699)), so 5 px for a 1 px line, and points are shown only when the visible points are at least two diameters apart ([opts.js:701-711](https://github.com/leeoniya/uPlot/blob/1.6.32/src/opts.js#L701-L711), `space: _ptDia * 2` at [uPlot.js:1028-1033](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L1028-L1033)). Grafana's default `pointSize` is 5 ([timeseries/config.ts:223-226](https://github.com/grafana/grafana/blob/v13.4.0/public/app/plugins/panel/timeseries/config.ts#L223-L226)). ECharts uses a hollow `emptyCircle` of size 6, shown automatically when it fits (`showAllSymbol: 'auto'`) ([LineSeries.ts:201-210](https://github.com/apache/echarts/blob/6.1.0/src/chart/line/LineSeries.ts#L201-L210)). Plot dots stroke at 1.5 ([marks/dot.js:18-22](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/dot.js#L18-L22)). The uPlot rule fits binnacle's raw-or-M4 switch: when raw rows are dense, points vanish and the line carries the series.

**Areas.** Grafana defaults `fillOpacity: 0` and when set, fills with the line colour at that opacity ([UPlotSeriesBuilder.ts:204-226](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotSeriesBuilder.ts#L204-L226)). Plot's area mark strokes 1 and its `areaY` with a line strokes 1.5 ([marks/area.js:12-25](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/area.js#L12-L25)). Perspective's area fill opacity defaults to 0.85 (`--psp-charts--area--opacity`, [viewer-charts theme.ts:157](https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/theme/theme.ts#L157)). Vega-Lite's error band fills at 0.3 ([config.ts:346-351](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L346-L351)). Translucent fills for overlapping areas, near-opaque for stacked ones.

**Bars and bins.** No library rounds corners by default: ECharts `borderRadius` is unset on items and 0 on the background ([chart/bar/BarSeries.ts:150-162](https://github.com/apache/echarts/blob/6.1.0/src/chart/bar/BarSeries.ts#L150-L162)), Vega-Lite's `cornerRadiusEnd` is opt-in ([mark.ts:491](https://github.com/vega/vega-lite/blob/v6.5.0/src/mark.ts#L491)). Histogram bins are separated by 1 px in Vega-Lite (`binSpacing: 1` for bars, 0 for rects, [mark.ts:663-674](https://github.com/vega/vega-lite/blob/v6.5.0/src/mark.ts#L663-L674)). Apple asks for "visual separation between contiguous areas of color", for example separators between stacked segments ([HIG Charts](https://developer.apple.com/design/human-interface-guidelines/charts), Color).

**State runs.** Grafana's state timeline defaults to `rowHeight` 0.9 of the lane, `fillOpacity` 70, `lineWidth` 0, values shown when they fit (`showValue: auto`), adjacent equal values merged (`mergeValues: true`) ([state-timeline/panelcfg.cue:34-48](https://github.com/grafana/grafana/blob/v13.4.0/public/app/plugins/panel/state-timeline/panelcfg.cue#L34-L48)). Value labels use a 500-weight 12 px font scaled by the pixel ratio ([TimelineChart/timeline.ts:116](https://github.com/grafana/grafana/blob/v13.4.0/public/app/core/components/TimelineChart/timeline.ts#L116)), and a label is drawn only if it fits, estimated from an average character width plus 2.5 px ([:387-395](https://github.com/grafana/grafana/blob/v13.4.0/public/app/core/components/TimelineChart/timeline.ts#L387-L395)). Runs are snapped to whole device pixels ([:165-166](https://github.com/grafana/grafana/blob/v13.4.0/public/app/core/components/TimelineChart/timeline.ts#L165-L166)).

**Thresholds.** Grafana draws threshold lines 2 px wide, dashed `[10, 10]` in the dashed modes, in the step's colour at alpha 0.7 unless the colour has its own alpha, and threshold areas as a gradient at alpha 0.15 ([UPlotThresholds.ts:20-98](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotThresholds.ts#L20-L98)). Display modes are off, lines, dashed lines, filled regions, and the combinations; the default threshold set is a green base and red at 80, absolute ([Grafana docs, Configure thresholds](https://grafana.com/docs/grafana/latest/panels-visualizations/configure-thresholds/)).

## Emphasis: hover, focus and picks

- **Crosshair.** uPlot draws cursor lines `1px dashed #607D8B` ([uPlot.css:116-125](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.css#L116-L125)); ECharts' cross pointer is 1 px dashed in `borderShade` ([component/tooltip/TooltipModel.ts:170-174](https://github.com/apache/echarts/blob/6.1.0/src/component/tooltip/TooltipModel.ts#L170-L174)).
- **Hover points.** Grafana doubles the point size on hover, strokes it at a quarter of its size, and uses the series colour at 50 percent alpha (`'80'` hex) for the stroke with the solid colour as fill ([UPlotConfigBuilder.ts:32-43](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotConfigBuilder.ts#L32-L43), [:225-249](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotConfigBuilder.ts#L225-L249)): a 10 px dot with a soft 2.5 px halo. ECharts scales the symbol up on emphasis (`emphasis: {scale: true}`, [LineSeries.ts:185-187](https://github.com/apache/echarts/blob/6.1.0/src/chart/line/LineSeries.ts#L185-L187)) and lifts fills or strokes with `liftColor` ([util/states.ts:250-264](https://github.com/apache/echarts/blob/6.1.0/src/util/states.ts#L250-L264)).
- **Series focus.** uPlot's focus mode sets unfocused series to `alpha: 0.3` ([uPlot.js:984](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L984), [:2527-2533](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js#L2527-L2533)); Grafana turns it on within 30 px of a series (`focus: {prox: 30}`, [UPlotConfigBuilder.ts:41-43](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/uPlot/config/UPlotConfigBuilder.ts#L41-L43)). ECharts' blur state multiplies other marks' opacity by 0.1 ([util/states.ts:315-320](https://github.com/apache/echarts/blob/6.1.0/src/util/states.ts#L315-L320)). This is the answer to prototype question 2 (M4 with several series reads as one band): bring the series nearest the pointer or focus to the front and dim the rest.
- **Hovered rects.** Grafana's state timeline lays `rgba(255,255,255,0.2)` over the hovered run ([TimelineChart/timeline.ts:466-478](https://github.com/grafana/grafana/blob/v13.4.0/public/app/core/components/TimelineChart/timeline.ts#L466-L478)). The prototype instead dropped other bars to alpha 0.7 (`main.ts`, bar drawing).
- **Selection (picks).** ECharts' bar `select` state is a 2 px border in the primary text colour (`neutral80`) ([BarSeries.ts:164-169](https://github.com/apache/echarts/blob/6.1.0/src/chart/bar/BarSeries.ts#L164-L169)). uPlot's drag selection is a `rgba(0,0,0,0.07)` band ([uPlot.css:100-104](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.css#L100-L104)); hidden legend entries drop to opacity 0.3 ([uPlot.css:96-98](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.css#L96-L98)).
- **Keyboard and accessibility.** Apple asks for a predictable keyboard and VoiceOver path ("navigate along the X axis instead of jumping back and forth"), an accessibility element per mark or group, Audio Graphs, and visible axis and tick text hidden from assistive technology because the per-mark labels carry it ([HIG Charts](https://developer.apple.com/design/human-interface-guidelines/charts), Enhancing the accessibility of a chart). #466's accessible data summary and #467's keyboard focus already have this shape.

## Legends and tooltips

**Tooltips.**

- Grafana: 8 px padding ([VizTooltipContainer.tsx:119-125](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/VizTooltip/VizTooltipContainer.tsx#L119-L125)), at most 800 px wide ([:94](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/VizTooltip/VizTooltipContainer.tsx#L94)); the swatch is a 14 by 4 px pill for a line series, a 12 by 12 px square for a fill, or a 4, 8 or 12 px dot ([VizTooltipColorIndicator.tsx:60-106](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/VizTooltip/VizTooltipColorIndicator.tsx#L60-L106)).
- ECharts: background `neutral00` (white), `borderRadius: 4`, `borderWidth: 1`, shadow blur 10 `rgba(0,0,0,.2)` offset 1, 2 ([TooltipModel.ts:131-143](https://github.com/apache/echarts/blob/6.1.0/src/component/tooltip/TooltipModel.ts#L131-L143)); series names at 12 px weight 400 in `tertiary`, values at 14 px weight 900 in `secondary` ([tooltipMarkup.ts:60-79](https://github.com/apache/echarts/blob/6.1.0/src/component/tooltip/tooltipMarkup.ts#L60-L79)): the value is the loud part.
- Observable Plot's `tip`: 8 px text padding, a 12 px pointer, `drop-shadow(0 3px 4px rgba(0,0,0,0.2))`, background `var(--plot-background)` with a `currentColor` stroke, anchored below the point by preference ([marks/tip.js:15-53](https://github.com/observablehq/plot/blob/v0.6.19/src/marks/tip.js#L15-L53)).
- Perspective: `--psp-charts--tooltip--background` `#ffffff` or `rgb(42,44,47)`, border `#ababab` or `#242526` ([pro/palette.css:55-57](https://github.com/finos/perspective/blob/v5.12.0/rust/perspective-viewer/src/themes/pro/palette.css#L55-L57)).

**Legends.**

- Grafana: a 14 by 4 px pill per series ([VizLegend/SeriesIcon.tsx:70-76](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-ui/src/components/VizLegend/SeriesIcon.tsx#L70-L76)), the same mark as the tooltip, so the legend and tooltip read as one system.
- ECharts: item 25 by 14 px, 8 px gap, inactive items in `disabled` grey ([component/legend/LegendModel.ts:460-495](https://github.com/apache/echarts/blob/6.1.0/src/component/legend/LegendModel.ts#L460-L495)).
- Vega: legend to the right, circles of area 100 (about 11 px across), stroke 1.5, 2 px row and 10 px column padding, 4 px label offset, at most 30 symbols ([vega-parser/src/config.js:176-210](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L176-L210)).
- uPlot: 14 px legend text, a 1 em marker ([uPlot.css:45-77](https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.css#L45-L77)).

**Pattern.** Tooltip boxes are 8 px padded, 4 px rounded, with a 1 px border and a soft shadow; a swatch that echoes the mark's shape (a short bar for lines, a square for fills); names quieter than values. Legends reuse the same swatch.

## Palettes

### Series and category palettes

| Palette | Colours | Where |
|---|---|---|
| Vega "tableau10" | `#4c78a8 #f58518 #e45756 #72b7b2 #54a24b #eeca3b #b279a2 #ff9da6 #9d755d #bab0ac` | Vega and Vega-Lite's default category range ([vega-parser config.js:215-218](https://github.com/vega/vega/blob/v6.4.2/packages/vega-parser/src/config.js#L215-L218), values at [vega-scale palettes.js:92](https://github.com/vega/vega/blob/v6.4.2/packages/vega-scale/src/palettes.js#L92), copied in [vega-lite config.ts:375-386](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L375-L386)) |
| d3 Tableau10 | `#4e79a7 #f28e2c #e15759 #76b7b2 #59a14f #edc949 #af7aa1 #ff9da7 #9c755f #bab0ab` | [d3-scale-chromatic Tableau10.js](https://github.com/d3/d3-scale-chromatic/blob/v3.1.1/src/categorical/Tableau10.js) (slightly different values from Vega's) |
| Observable 10 | `#4269d0 #efb118 #ff725c #6cc5b0 #3ca951 #ff8ab7 #a463f2 #97bbf5 #9c6b4e #9498a0` | Plot's default for categorical colour ([scales/ordinal.js:42](https://github.com/observablehq/plot/blob/v0.6.19/src/scales/ordinal.js#L42)), values at [d3-scale-chromatic observable10.js](https://github.com/d3/d3-scale-chromatic/blob/v3.1.1/src/categorical/observable10.js) |
| ECharts 6 | `#5070dd #b6d634 #505372 #ff994d #0ca8df #ffd10a #fb628b #785db0 #3fbe95` | [visual/tokens.ts:112-122](https://github.com/apache/echarts/blob/6.1.0/src/visual/tokens.ts#L112-L122); kept unchanged in dark mode while the neutrals are transformed ([:199-208](https://github.com/apache/echarts/blob/6.1.0/src/visual/tokens.ts#L199-L208)) |
| Grafana classic | `green`, `semi-dark-yellow`, `blue`, `orange`, `red`, `purple`, then darker and lighter shades and 46 legacy hexes | [createVisualizationColors.ts:276-345](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/themes/createVisualizationColors.ts#L276-L345); each name resolves per theme, for example `green` is `#73BF69` dark and `#56A64B` light ([:146-274](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/themes/createVisualizationColors.ts#L146-L274)) |
| Perspective Pro | light: `#0366d6 #ff7f0e #2ca02c #d62728 #9467bd #8c564b #e377c2 #7f7f7f #bcbd22 #17becf` (d3 Category10 with a different first blue); dark: a separate set from `rgb(71,120,194)` | [pro/palette.css:63-76](https://github.com/finos/perspective/blob/v5.12.0/rust/perspective-viewer/src/themes/pro/palette.css#L63-L76); cycled when there are more series ([viewer-charts palette.ts](https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/theme/palette.ts)) |
| Okabe-Ito | Black `(0,0,0)`, Orange `(230,159,0)` `#E69F00`, Sky Blue `(86,180,233)` `#56B4E9`, Bluish Green `(0,158,115)` `#009E73`, Yellow `(240,228,66)` `#F0E442`, Blue `(0,114,178)` `#0072B2`, Vermilion `(213,94,0)` `#D55E00`, Reddish Purple `(204,121,167)` `#CC79A7` | [Okabe and Ito, Fig. 16](https://jfly.uni-koeln.de/color/image/pallete.jpg); the image shows each colour under protan, deutan and tritan simulation. Their advice includes alternating warm and cool colours and, for thin lines and small objects, preferring "darker blue and orange" to sky blue and yellow ([page](https://jfly.uni-koeln.de/color/)). |
| IBM Carbon categorical | `#6929c4 #1192e8 #005d5d #9f1853 #fa4d56 #570408 #198038 #002d9c #ee538b #b28600 #009d9a #012749 #8a3800 #a56eff`, to be applied "in sequence strictly", the order chosen to maximise contrast between neighbours | [Carbon color palettes](https://carbondesignsystem.com/data-visualization/color-palettes/) |
| Datadog Classic | 6 colours, repeating beyond 6 series; accessible modes (protanopia, deuteranopia, tritanopia, high contrast, low saturation) re-render it per user preference; a "Consistent" palette fixes a colour per tag value, without uniqueness or accessibility guarantees | [Datadog widget colors](https://docs.datadoghq.com/dashboards/guide/widget_colors/) (no hex values published) |

ColorBrewer's data rates the qualitative schemes it calls colour-blind safe by class count: `Dark2` and `Set2` are rated 1 at 3 classes and 2 or 0 beyond, `Paired` 1 up to 4 classes, and the red-yellow-green diverging `RdYlGn` is never rated 1 ([colorbrewer_schemes.js](https://colorbrewer2.org/colorbrewer_schemes.js), the `blind` arrays). Reading 1 as "safe", 2 as "possibly" and 0 as "not" is inferred from the site's filter, not stated in the file.

**How many.** The libraries ship 6 (Datadog), 9 (ECharts), 10 (Vega, Plot, Perspective) or 14 (Carbon) and then cycle. Only Okabe-Ito was designed for colour vision deficiency, and it has 7 usable hues (8 with black).

### A colour-blind check of the defaults (my computation)

To compare palettes on the same footing I simulated deuteranopia, protanopia and tritanopia with Machado et al.'s severity 1.0 matrices applied in linear sRGB, then took the smallest CIELAB (CIE76) distance between any two colours in each palette. Contrast is the WCAG ratio against white and against binnacle's dark background, Catppuccin Mocha `base` `#1e1e2e` (`web/src/theme.ts`). The script is a throwaway; these are indicative numbers, not a standard. As a rough guide, a CIE76 distance under about 10 is hard to tell apart in a thin line.

| Palette | n | Normal | Deutan | Protan | Tritan | Lowest contrast on white | on `#1e1e2e` |
|---|---|---|---|---|---|---|---|
| Okabe-Ito (7, no black) | 7 | 26.4 | 17.0 | 20.7 | 16.1 | 1.32 (yellow) | 3.16 (blue) |
| Vega tableau10 | 10 | 27.0 | **1.7** | **1.8** | 8.8 | 1.60 | 3.56 |
| d3 Tableau10 | 10 | 25.8 | **0.9** | **1.4** | 8.4 | 1.61 | 3.61 |
| Observable 10 | 10 | 30.6 | **3.0** | 8.9 | 13.5 | 1.91 | 3.25 |
| ECharts 6 | 9 | 20.5 | 8.0 | **2.8** | 10.1 | 1.46 | 2.20 |
| Carbon 14 | 14 | 24.3 | 8.5 | 12.2 | 10.4 | 3.33 | **1.08** |
| Grafana classic, first 6 (dark shades) | 6 | 35.7 | 8.4 | 7.7 | 19.5 | 1.57 | 4.59 |
| Prototype status palette | 5 | 44.3 | 9.2 | 29.2 | 9.6 | 1.53 | 5.93 |
| Tableau10, first 6 | 6 | 34.7 | **0.9** | 18.3 | 12.4 | 1.61 | 3.61 |
| Okabe-Ito, 6 (proposal below, light) | 6 | 26.4 | 17.9 | 20.7 | 16.1 | 2.25 | 3.16 |

Tableau's worst deutan pair is its red and green (`#e15759`, `#59a14f`); Observable 10's is its teal and pink (`#6cc5b0`, `#ff8ab7`). Carbon's light-theme palette is built for white backgrounds (all 3:1 or better) and nearly vanishes on dark (`#012749` at 1.08). Every palette that is distinct under CVD has some colours below WCAG's 3:1 for graphics on white; I tried darkening Okabe-Ito's orange, sky blue and yellow to reach 3:1 and the deutan minimum fell from 17 to about 3, because the colours lose the lightness spread that carries them under CVD.

### Threshold and state colours

- **Carbon** alert palette: danger `#da1e28` (Red 60), serious warning `#ff832b` (Orange 40), warning `#f1c21b` (Yellow 30), success `#198038` (Green 60), with red for danger, orange for serious, yellow for regular warnings and green for normal ([Carbon](https://carbondesignsystem.com/data-visualization/color-palettes/)).
- **Grafana** uses named theme colours, so the same threshold reads `green` and `red` in either theme: dark `#73BF69` and `#F2495C`, light `#56A64B` and `#E02F44` ([createVisualizationColors.ts:146-274](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/themes/createVisualizationColors.ts#L146-L274)). In a state timeline, colours come from value mappings or thresholds; runs are filled at 70 percent opacity.
- **Datadog** treats red-for-error as a "Semantic" special case of its Consistent palette, with no accessibility support ([Datadog](https://docs.datadoghq.com/dashboards/guide/widget_colors/)).
- **Under CVD** (same computation): Carbon's four status colours keep a deutan minimum of 14.3 (yellow against orange is the closest pair), Grafana's dark four only 8.4 (green against red).
- **Never colour alone.** Apple: "Avoid relying solely on color", supplementing it with "different shapes or patterns" ([HIG Charts](https://developer.apple.com/design/human-interface-guidelines/charts), Color). ECharts ships six default decal patterns, diagonal hatches, dots and triangles at `rgba(0,0,0,0.2)`, turned on by `aria.decal.show` ([model/globalDefault.ts:28-80](https://github.com/apache/echarts/blob/6.1.0/src/model/globalDefault.ts#L28-L80)).
- **Light, dark and increased contrast.** Apple asks for light and dark variants of any custom colour and "an increased contrast option for each variant" ([HIG Color](https://developer.apple.com/design/human-interface-guidelines/color), System colors).

### Who owns the palette elsewhere

- **Perspective** puts the palette in CSS custom properties on the theme (`--psp-charts--series-1--color` to `-10`, gradient stops, gridline, tooltip and axis colours, all as `light-dark()` pairs) and its WebGL charts read them into a theme snapshot ([viewer-charts theme.ts:104-163](https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/theme/theme.ts#L104-L163)), falling back to sampling a gradient when no discrete palette is given ([palette.ts](https://github.com/finos/perspective/blob/v5.12.0/packages/viewer-charts/src/ts/theme/palette.ts)). The same palette also colours the datagrid (`--psp-datagrid--series-N--color`).
- **Grafana** keeps hues, shades and the classic palette in its theme object (`theme.visualization`), resolved by name per light or dark ([createVisualizationColors.ts:78-143](https://github.com/grafana/grafana/blob/v13.4.0/packages/grafana-data/src/themes/createVisualizationColors.ts#L78-L143)). Panels store names, not hexes.
- **ECharts** has one token table with derived dark values ([visual/tokens.ts](https://github.com/apache/echarts/blob/6.1.0/src/visual/tokens.ts)) and lets a theme replace any of it.
- **Vega-Lite** puts the palette in the config's `range.category` and exposes named colours as a signal ([config.ts:424-470](https://github.com/vega/vega-lite/blob/v6.5.0/src/config.ts#L424-L470)).

All four keep the chart spec free of colours, the way #464 keeps levels free of colours, and resolve indexes or names against a theme at draw time. None of them has a terminal, so none faces binnacle's question of one palette across very different hosts.

## What this means for binnacle's adapters

**The prototype, against the survey.** Its web half is monospace throughout, draws gridlines and axes in fixed slate greys, has a dark-only palette borrowed from Tailwind's 400 shades (`#60a5fa #22d3ee #facc15 #4ade80 #f87171` for statuses), threshold red `#f87171`, hover by dropping other bars to 0.7, picks in magenta `#e879f9` rings and focus in white rings (`main.ts`, `PALETTE` and drawing code). The palette's deutan minimum is 9.2. The plainness is mostly typography (monospace, one size and weight), no hierarchy between quiet frame and loud data, and no light theme.

**The terminal.** The ratatui adapter's nearest-colour fallback (`nearest_ansi`, `crates/binnacle-ratatui/src/theme.rs:338-349`) works for the Grid's few roles, but would collapse a chart palette (my computation): the dark proposal below maps orange and vermilion both to `Yellow`, reddish purple and sky blue both to `Gray`, and critical `#FF6B5B` to `DarkGray`. Charts need an explicit ANSI column chosen by hand, not a nearest-RGB match. The terminal also has no alpha, so dimming becomes `Modifier::DIM` and areas become a lighter glyph or no fill.

## Recommendations

### A default palette, mapped to the Snapshot's paint

One table of colours, three paint kinds. Hexes for light and dark; ANSI names for `ColorSupport::Ansi16`. The series and category colours are Okabe-Ito with yellow and black dropped (yellow is 1.32:1 on white) and the dark column lightened to reach 3:1 or better on `#1e1e2e`; the level colours are new, tuned so `ok` and `critical` differ in lightness as well as hue.

**Series index and category index** (`i mod 6`):

| i | Name | Light | Dark | ANSI16 |
|---|---|---|---|---|
| 0 | blue | `#0072B2` | `#3D8FD1` | `Blue` |
| 1 | orange | `#E69F00` | `#E69F00` | `Yellow` |
| 2 | bluish green | `#009E73` | `#1AAF84` | `Green` |
| 3 | reddish purple | `#CC79A7` | `#D98CB8` | `Magenta` |
| 4 | vermilion | `#D55E00` | `#E8743B` | `Red` |
| 5 | sky blue | `#56B4E9` | `#8CCBF2` | `Cyan` |

Computed: light deutan, protan and tritan minimum distances 17.9, 20.7 and 16.1; dark 17.4, 17.9 and 14.0; dark contrast on `#1e1e2e` 4.72 or better; light contrast on white 2.25 (orange) and 2.31 (sky blue) for two colours, 3.06 or better for the rest. The light shortfall is accepted, because darkening costs the CVD separation (above), and offset by a 1.5 px minimum stroke, the legend and tooltip naming every series, and keyboard focus on any mark.

Beyond 6 series, cycle the colours and vary the second channel: dash for lines (`solid`, `[6,3]`, `[2,2]` for passes 1 to 3), a hatch for fills, after ECharts' decals. Datadog simply repeats after 6. A chart that needs more than 12 distinguishable series is better served by focus-to-identify (hover dims the others) than by more hues.

**Category paint** is for charts whose colour channel is the category (bars by status, a state timeline without levels). A band axis of 300 convoys is one series colour, not 300 category colours.

**Level** (threshold steps and categories with a `level`):

| Level | Light | Dark | ANSI16 | Second channel |
|---|---|---|---|---|
| `ok` | `#00876C` | `#2DBE8C` | `Green` | none |
| `warn` | `#E8A317` | `#F2C14E` | `Yellow` | none |
| `critical` | `#D93A2B` | `#FF6B5B` | `Red` | label or glyph always shown when it fits; bold in the terminal |
| `neutral` | `#98A2B3` | `#7F8796` | `DarkGray` | none |

Computed: deutan minimum 22.1 light and 23.2 dark (Grafana's dark green and red: 8.4), protan 25.1 and 16.5, tritan 30.8 and 39.5. On white, `warn` is 2.17:1 and `neutral` 2.58:1; these colours are mostly fills (runs, regions) and gauge arcs, where that is common practice (Carbon's own `#f1c21b` warning is 1.68:1 on white).

**Mixed** (a run narrower than a dot column, from the prototype) is `neutral` with a 45 degree hatch on the web and native, `░` in the terminal, as the prototype already does.

**Threshold paint.** #466 puts a threshold step in the paint, while #464 makes a step's meaning a level. The table above suggests the core resolves step to level and the paint carries the level, so hosts need four colours, not one per step; see the open questions.

**Flags.**

- **Hovered:** for rects, a white overlay at 20 percent in dark themes (Grafana) or black at 8 percent in light (inferred, mirroring Grafana); for points, a dot twice the point size with a half-alpha halo (Grafana); for series in a time series, others at alpha 0.3 (uPlot) once the pointer is within 30 px of a series.
- **Focused:** a 2 px ring in the Theme's existing `focus` colour (`#2563eb` light, Mocha blue dark), the same as the Grid's focused cell.
- **Picked:** a 2 px ring in the Theme's `picks` colour (ECharts' select border), with no dimming by default, because picks are shared with a linked Grid by Key and may be many.
- **Pending:** the Theme's existing shimmer or 50 percent alpha, as the Grid draws pending cells.

### Defaults per adapter

**Web (canvas 2D, CSS px, drawn at device pixels).**

| Element | Default | From |
|---|---|---|
| Tick labels | `11px system-ui` (the Grid's `SANS` stack), secondary text colour (`#64748b` light, Mocha `overlay0` dark) | 10 to 12 px across all libraries; proportional everywhere but Perspective |
| Axis titles and legend | `600 11px` same stack, primary text colour | Vega's bold guide titles |
| Value gridlines | 1 device px, text colour at 10 percent alpha | Grafana 9 percent at `1/dpr`, Plot 10 percent |
| Band axis gridlines | none | ECharts, Vega-Lite |
| Domain lines | none, except a zero baseline under bars at 1 device px, text colour at 30 percent | Grafana and uPlot have them off |
| Tick marks | none on y; 4 px on a time x axis | Grafana 4 px |
| Tick spacing | y at least 30 px (15 px below 150 px tall); x label width plus 18 px | Grafana |
| Label gap | 5 px from the plot edge | Grafana and uPlot `gap: 5` |
| Lines | 1.5 px, round joins | Plot 1.5; Vega and ECharts 2 |
| Raw points | 5 px diameter, shown only when points are at least 10 px apart | uPlot's `3 + 2w` and two-diameter rule |
| Area fill | series colour at 0.15 alone, 0.75 stacked with a 1 px background-coloured separator | Grafana's threshold areas 0.15, Perspective 0.85, Apple's separators |
| Bars | 0.8 of the band (between Vega-Lite's 0.9 and ECharts' 0.65), square corners, 1 px separators when stacked | |
| Histogram bins | 1 px gap | Vega-Lite `binSpacing: 1` |
| State runs | 0.8 of the lane, opaque, 1 device px gap between runs of different value; label in 500 weight 11 px when it fits | Grafana's 0.9 lane and fit test; opaque because the level colours already allow for the background |
| Thresholds | 1 px dashed `[4,4]` in the level colour at alpha 0.8; regions off by default, alpha 0.12 when on | Grafana 2 px `[10,10]` at 0.7, areas 0.15 |
| Crosshair | 1 px dashed, text colour at 40 percent | uPlot and ECharts dashed crosshairs |
| Tooltip box | Theme body background, 1 px Theme border, 4 px radius, 8 px padding, shadow `0 2px 8px rgba(0,0,0,0.2)`, at most 320 px wide, 12 px from the pointer, flipped at edges | ECharts and Plot |
| Tooltip content | title `600 11px` secondary; rows of swatch, name in 12 px regular secondary, value in `600 12px` primary, right-aligned | ECharts' quiet names and loud values |
| Swatches (tooltip and legend) | 12 by 3 px rounded bar for lines, 10 by 10 px square with 2 px radius for fills, ring for points | Grafana's 14 by 4 pill and 12 px square |
| Legend | above the plot, left-aligned, horizontal, 12 px between items, hidden for a single series; the prototype's RAW or M4 note stays at its right | |

These become new chart roles on the web `Theme`, readable through `themeFromCss` as `--binnacle-chart-*` properties, the same way the Grid's roles are.

**Native (Wheelhouse, through the C surface).** The same geometry in points at the backing scale. Chrome colours (labels, grid, tooltip) from the platform's semantic colours rather than fixed hexes, as Apple asks, and the data palette from the shared table, with an increased-contrast column added when Wheelhouse wants one (HIG Color). Fonts: the system font at its small size for ticks (inferred: the HIG gives no chart font size). Each mark or group from the Snapshot's accessible data summary becomes an accessibility element, and axis and tick text is hidden from VoiceOver, per the HIG. Audio Graphs are worth a follow-up ticket.

**Terminal (ratatui).**

- Colours: true colour uses the hex columns; `Ansi16` uses the hand-picked ANSI column, never the nearest-RGB fallback.
- Gridlines: none by default, or `┄` in `DarkGray` at y ticks when the plot is taller than 12 rows.
- Thresholds: `╌` in the level colour, so a threshold reads apart from a series even if both are red.
- Dimming: unfocused series use `Modifier::DIM`.
- Critical runs: bold, and they keep their initial letter (the prototype's dump already prints `q r b d f`) when a run spans 3 or more cells.
- Tooltip: in a fixed strip, per prototype question 7.

### Ownership

Two options from the map:

1. **Each host owns the palette per theme**, as each owns its Grid Theme today. Simple, and matches Perspective and Grafana, but four hand-maintained copies (web light, web dark, ratatui, Wheelhouse) will drift, and series 2 may be green on the web and cyan in the terminal.
2. **A shared table in `binnacle-format`**: plain data (for each series, category and level slot, a light hex, a dark hex and an ANSI name), exported to C and wasm as a constant. Each host's Theme copies it as its default and may override any entry (`--binnacle-chart-series-2` on the web, a Theme field in ratatui and Wheelhouse).

Recommendation: option 2 for the defaults, option 1 for resolution. The core still never sees a colour (paint stays semantic, as #466 says), the colour-blind checks are done once, against one table, and a series has the same hue in every adapter. `binnacle-format` already holds the shared, host-neutral presentation facts (Stable Text, `Style` hints); a palette table is the same kind of thing. If Wheelhouse wants increased-contrast variants, they are one more column.

## Open questions

1. **Palette ownership:** the recommendation above, or each host alone. If shared, whether the table carries increased-contrast columns from the start.
2. **Threshold paint:** should the paint carry the threshold step (as #466 says) or the step's level? Levels need four colours per host; steps need a rule for turning an index into a colour, which in the end is the level anyway.
3. **Stable series colours under live data.** A series' colour follows its index, so a new series appearing earlier in the order would recolour every later line. Datadog's "Consistent" palette hashes the tag value instead. Should the core assign series indexes in first-seen order (stable while the chart is open), in declared category order, or by hash?
4. **More than 6 series:** dash and hatch cycling (above), an "other" series, or focus-only identification past some count.
5. **Light-theme contrast:** accept two series colours below 3:1 on white (orange and sky blue), as recommended, or trade CVD separation for contrast.
6. **Mixed levelled and unlevelled categories** in one state timeline: unlevelled categories could take category paint, but category colours 2 and 4 (green and vermilion) are near `ok` and `critical`. Either unlevelled categories become `neutral` whenever any category has a level, or category paint skips those two slots in such charts.
7. **Dimming on picks:** off by default (above), or dim unpicked marks when picks come from this chart rather than a linked Grid.
8. **Gridlines on the time axis:** Grafana draws both directions; the recommendation above draws only value gridlines, following the HIG's "fewer grid lines" for interactive charts. Worth trying both in the prototype before deciding.
