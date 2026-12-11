# How many series colours people can tell apart

Research ticket: [#477](https://github.com/flotilla-org/binnacle/issues/477). The palette ruling in [#475](https://github.com/flotilla-org/binnacle/issues/475) (point 6) uses six Okabe-Ito colours before cycling with dashes and hatches, and calls six provisional. The ruling's background claim, made from memory, was that perceptual research supports roughly 5 to 12 categorical colours. This note checks that claim against the papers, asks whether the limit depends on mark size and on colour vision deficiency (CVD), and ends with a recommendation.

Sources were read in full from author or repository copies, fetched 2026-12-11, unless a section says otherwise. Page numbers are the printed journal pages where the copy shows them; otherwise I give section numbers.

## Summary

1. **The remembered "5 to 12" is close but not right.** Healey (1996) found five isoluminant colours fully reliable for rapid search and seven the maximum. Ware's textbook says estimates run "between about five and ten codes" and sets a ceiling of ten (guideline G4.15); twelve is the length of his list of nameable colours, not a recommended count. The defensible range is 5 to 10, with 7 as the best measured figure for fast search.
2. **Nobody measured "how many series a person can match to a legend".** Healey measured preattentive search for one colour among many large squares. Colorgorical (Gramazio et al. 2017) measured map reading with 3, 5 and 8 colours and found errors rose with each step. Haroz and Whitney (2012) found that finding a known colour is unaffected by up to 8 colours, but spotting an odd one out or judging how many categories are present degrades steadily as colours are added. The count that works depends on the task.
3. **Mark size matters a lot.** Szafir (2018) found the colour difference needed to tell two marks apart varies inversely with mark size, and is larger for thin lines than for bars of the same length. A 2 px line needs roughly 14 to 19 CIELAB units for half of viewers to see a difference; a 9 px line needs 7 to 11.
4. **CVD shrinks the usable count.** Ware: designing for colour-blind viewers "drastically reduces the design choices". Petroff (2021, revised 2024) could hold a minimum CVD-simulated distance of about 23 to 24 units with six colours but only about 15 to 18 with ten. Common defaults (Tableau 10, Category 10, Seaborn) have pairs that collapse under simulation.
5. **On binnacle's six,** by my computation in Szafir's units, the six Okabe-Ito colours clear reliable detection comfortably on fills and on lines of 4 px or more for normal vision. On a 1.5 to 2 px line, the worst pair under deuteranopia or tritanopia simulation sits near the 50 percent threshold. Six is therefore at the upper end of what thin lines support for CVD viewers, and a comfortable count for fills.

**Recommendation:** keep six as the default before cycling, and keep the same six for lines and fills so a series keeps its colour across mark types. Do not raise it to seven or eight for fills. Make lines carry the difference: a 2 px default stroke once a chart has more than about four line series, and a dash cycle whose segments stay longer than the stroke is wide. Details at the end.

## Healey 1996: seven isoluminant colours for rapid search

Christopher G. Healey, "Choosing effective colours for data visualization", Proceedings IEEE Visualization '96, pp. 263 to 270, [doi:10.1109/VISUAL.1996.568118](https://doi.org/10.1109/VISUAL.1996.568118). Author copy at [healey.csc.ncsu.edu/publications/15843.pdf](https://healey.csc.ncsu.edu/publications/15843.pdf); an earlier version is UBC technical report [TR-96-10](https://www.cs.ubc.ca/tr/1996/tr-96-10).

**Task.** Target present or absent search. Displays held 17, 33 or 49 coloured squares on a 9 by 9 grid that "covered the entire viewing area of the monitor" (Section 3), so the marks were large. Thirty-eight observers, screened for colour blindness, completed 66 blocks of 360 displays (Section 3.1). All colours were drawn from one isoluminant slice of CIE LUV (L* = 67.1), equally spaced around the largest circle that fit the monitor's gamut.

**Results.** With three and five colours, response time was flat across display size and errors were about 2.5 percent (Section 3.2): search was preattentive for every colour. With seven and nine colours, results were mixed. In the first seven-colour study, five targets stayed flat but green and green-yellow showed serial search, about 17 to 19 ms per added element on target-absent trials (Section 3.2). Healey traced this to colour category, not distance: those two colours fell in the same named region. A second seven-colour set, re-chosen so each colour sat in its own named category, was much flatter (errors 5.2 percent), and he concludes that "seven isoluminant colours is the maximum" for rapid, accurate identification of any one colour (end of Section 3.3).

**Reading it for binnacle.** The figure is seven, from a stricter setting than a chart: isoluminant colours, so lightness could not help, but also large squares, normal colour vision, and a task (find any one colour among many) that is harder than reading a legend. Healey also quotes an avionics rule of thumb of "no more than five to seven colours" and notes it came with no explanation (Section 1).

## Ware: five to ten, never more than ten

Colin Ware, *Information Visualization: Perception for Design*, third edition, Morgan Kaufmann 2013, Chapter 4, "Application 2: Color for Labeling (Nominal Codes)", pp. 122 to 127. I read the chapter from a copy posted for a University of Illinois course ([CS 519, Fall 2017](https://courses.grainger.illinois.edu/cs519/fa2017/InfoVisPerceptionForDesign-Chapter4.pdf)); its pagination and the ColorBrewer 2 reference fit the third edition, but the PDF has no imprint page, so I could not confirm the edition directly.

- **Number** (p. 124): only a small number of codes can be rapidly perceived; "Estimates vary between about five and ten codes", citing Healey 1996. Guideline **G4.15**: do not use more than ten colours "if reliable identification is required", especially against varied backgrounds. Note that Ware's "five to ten" is wider than what Healey's paper reports (five reliable, seven maximum).
- **The list of twelve** (p. 126): red, green, yellow, blue, black, white, pink, cyan, gray, orange, brown, purple, chosen because they have agreed names (Berlin and Kay's eleven plus cyan). The first six are to be used before any of the second six (p. 127). This list is where a "12" comes from; it is not a claim that twelve can be told apart reliably.
- **Mark size**: G4.1 (p. 108), use more saturated colours for small symbols and thin lines, less saturated for large areas; "Field size" (p. 125), "do not use very small color-coded areas". Fig. 4.21(c) singles out colour-coded lines as "especially problematic" against varied backgrounds.
- **Background and contrast**: G4.12 (p. 123), small coded symbols need luminance contrast with the background as well as chromatic difference.
- **CVD** (p. 124): most colour-blind viewers cannot separate red-green differences; G4.14, keep variation in the yellow-blue direction.

## Later work on how many

**Gramazio, Laidlaw and Schloss 2017, Colorgorical.** "Colorgorical: Creating discriminable and preferable color palettes for information visualization", IEEE TVCG 23(1), pp. 521 to 530, [doi:10.1109/TVCG.2016.2598918](https://doi.org/10.1109/TVCG.2016.2598918); author copy at [gramaz.io/pdf/gramazio-2016-ccd.pdf](http://gramaz.io/pdf/gramazio-2016-ccd.pdf). The tool can generate palettes of up to 22 colours before the space runs out, but the authors call that many "inadvisable" (Section 4.3). Experiment 1 tested palettes of 3, 5 and 8 colours on a choropleth of 554 US counties, with the hardest pair of the palette as target and distractor. Errors rose with size: 79, 119 and 190 wrong out of 660 (Section 6.2), a significant effect, and more 8-colour participants were dropped for high error rates. Experiment 2 found Colorgorical palettes as discriminable as ColorBrewer, Microsoft and Tableau sets (Section 7). The paper does not test CVD and does not name a maximum.

**Haroz and Whitney 2012.** "How capacity limits of attention influence information visualization effectiveness", IEEE TVCG 18(12), pp. 2402 to 2410, [doi:10.1109/TVCG.2012.233](https://doi.org/10.1109/TVCG.2012.233); author copy at [whitneylab.berkeley.edu](https://whitneylab.berkeley.edu/PDFs/Haroz_Whitney_2012_InfoVis.pdf). An 8 by 8 grid of squares in up to eight "highly discriminable" colours (Section 2). Searching for a known colour was nearly unaffected by how many colours were present (Section 3.2). Finding an unknown odd one out degraded with variety in random layouts but not grouped ones (Section 4.2). Judging which of two displays had more categories fell from near 100 percent at one category towards chance as categories were added (Section 5.2, Fig. 10). Their guidelines: a legend that tells the viewer what to look for "greatly simplifies" search, and with many categories, "less is more", including showing only a few at a time. This is the strongest support for binnacle's legend, tooltip and focus-to-dim design: those turn an attention-limited task into a known-target search, which scales.

## Mark size: Szafir 2018

Danielle Albers Szafir, "Modeling Color Difference for Visualization Design", IEEE TVCG 24(1), pp. 392 to 401, 2018, [doi:10.1109/TVCG.2017.2744359](https://doi.org/10.1109/TVCG.2017.2744359); public copy at [par.nsf.gov/servlets/purl/10074616](https://par.nsf.gov/servlets/purl/10074616). (The PDF on the lab page at the time of fetching was the talk slides, not the paper.)

Crowdsourced same-or-different judgements on two marks among distractors, for points (0.25 to 2 degrees, 6 to 50 px), bars (0.25 to 2 degrees thick, 0.125 to 6 degrees long) and lines (0.05 to 0.35 degrees, 2 to 9 px), with each CIELAB axis modelled separately. Participants screened for CVD were excluded, so all thresholds are for normal colour vision.

- Perceived colour difference "varies inversely with size" for all three mark types (abstract, Sections 5 to 7).
- Bars are more discriminable than points of the same thickness, and the gain from length levels off at about a 2:1 length-to-thickness ratio, worth 5 to 10 units (Section 6.2, p. 397).
- Lines are significantly more discriminable than points of equal thickness, but thin lines still need large differences (Section 7.2, Table 2, p. 399). The difference detected by 50 percent of viewers, ND(50%), in CIELAB units on the L*, a*, b* axes:

| Line width | L* | a* | b* |
| --- | --- | --- | --- |
| 2 px (0.05 deg) | 15.4 | 13.9 | 19.5 |
| 4 px (0.15 deg) | 8.7 | 10.3 | 15.2 |
| 9 px (0.35 deg) | 6.9 | 7.8 | 11.1 |

For 6 px points the figures are 8.4, 16.1 and 19.5 (Table 1, p. 396). Her model is linear in the difference (p = m times the difference), so twice ND(50%) is the difference nearly everyone notices.

- Section 8 (p. 399): using these models, 13 of 18 ColorBrewer 9-step sequential ramps did not keep one JND between steps at Tableau's default 10 px points and 4 px lines. She also notes that Tableau 10 and d3-jnd use size-dependent difference models.

Szafir's question is pairwise (can two colours be told apart), not how many categories can be named, so it bounds the palette from below: the closest pair of a palette must clear the threshold at the smallest mark it will be drawn on.

## Colour vision deficiency

- **Okabe and Ito**, [Color Universal Design](https://jfly.uni-koeln.de/color/) (2002, revised 2008), the source of binnacle's six. Colour-blind viewers "find it especially difficult to distinguish the colors of thin lines" ("How to select colors", point 3); for thin lines and small objects prefer the darker blue and orange to sky blue and yellow; alternate warm and cool colours; and never carry information by colour alone, adding line styles and hatching (Figs. 14 and 15). The page gives no maximum count.
- **Petroff**, "Accessible Color Sequences for Data Visualization", [arXiv:2107.02270](https://arxiv.org/abs/2107.02270) v3, 2024 (preprint). Distances are CAM02-UCS, under Machado et al. 2009 simulation of all three dichromacies. Holding a minimum distance gets harder as colours are added: generated sets used minimums of 20, 18 and 16 for six, eight and ten colours, and the best sets found reached 23.6, 19.6 and 16.9 under the stricter constraints (Section 3.2). A greedy maximally distant sequence restricted to chart-usable lightness drops from 23.5 at the sixth colour to 15.4 at the tenth (Appendix B, Table 3). Section 8, Table 2 scores common defaults: Okabe-Ito in its published order (black first) keeps a minimum simulated distance of 13.1 at six colours and 11.0 at eight; Tableau 10 falls to 0.8 by its fifth colour and Category 10 (Matplotlib's default) to 3.4 by its third. Matplotlib 3.10 ships his ten-colour result as the `petroff10` style ([release notes](https://github.com/matplotlib/matplotlib/blob/main/doc/release/prev_whats_new/whats_new_3.10.0.rst)), not as the default.
- **Ware** p. 124, quoted above: designing for colour-blind viewers sharply narrows the choice.

The research says CVD constrains the count more than normal vision does, but there is no measured "N colours for deuteranopes". The practical evidence is computational: under simulation, the worst pair gets worse with every colour added, and only palettes designed for CVD stay usable past five or six.

## What tools ship

- d3-scale-chromatic ([categorical schemes](https://d3js.org/d3-scale-chromatic/categorical)): Category10, Observable10 and Tableau10 have 10; the ColorBrewer qualitative sets have 8 (Accent, Dark2, Pastel2, Set2), 9 (Pastel1, Set1) or 12 (Paired, Set3). The docs give no reason for the counts.
- Matplotlib's default cycle is `tab10`, Tableau's former Category 10 ([matplotlibrc](https://github.com/matplotlib/matplotlib/blob/main/lib/matplotlib/mpl-data/matplotlibrc)).
- [Research 06](https://github.com/flotilla-org/binnacle/blob/research/charts-styling/docs/research/06-charts-styling.md) already surveyed Vega, Plot, ECharts, Grafana, Perspective, Carbon and Datadog: 6 to 14 colours, then cycling.
- Tableau's own explanation of Tableau 10 (Maureen Stone's 2016 blog post) refused automated fetches (HTTP 403), so I could not read why ten. Szafir's footnote is the only primary statement I have about how it was designed.

So ten is the industry norm, which matches Ware's ceiling, but the defaults that ship ten are mostly not CVD-safe. The CVD-aware sets are shorter (Okabe-Ito has seven non-black colours, Tol's Bright set seven according to Petroff's Table 2) or longer only by accepting smaller distances (Petroff 10).

## Checking binnacle's six against Szafir

My computation, not from any paper; the script was a throwaway. I took the six light-theme colours from #475 (`#0072B2 #E69F00 #009E73 #CC79A7 #D55E00 #56B4E9`), simulated each dichromacy with Machado et al.'s severity 1.0 matrices ([Table 1](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html)) in linear sRGB, converted to CIELAB, and scaled each axis difference by Szafir's ND(50%) for that mark size. The result is the closest pair's distance in 50-percent-JND units, where 1 means half of viewers see a difference and about 2 means nearly all do. The CIE76 minimums (26.4, 20.7, 17.9, 16.1) match research 06.

| Vision | Closest pair | 2 px line | 4 px line | 9 px line | 6 px point | 25 px point |
| --- | --- | --- | --- | --- | --- | --- |
| Normal | blue and sky blue | 1.7 | 2.9 | 3.7 | 2.6 | 4.4 |
| Protan (sim.) | blue or sky blue and reddish purple | 1.2 | 1.7 | 2.3 | 1.5 | 2.6 |
| Deutan (sim.) | bluish green and reddish purple | 1.0 | 1.4 | 1.8 | 1.2 | 2.1 |
| Tritan (sim.) | orange and reddish purple | 1.0 | 1.4 | 1.9 | 1.3 | 2.1 |

Adding yellow as a seventh colour does not lower any of these minimums (its closest neighbour is orange at CIE76 17.0 under deutan), so seven is not ruled out by distance; yellow was dropped in #475 for its 1.32:1 contrast on white. For comparison, d3's Tableau 10 scores 0.06 at 2 px under deutan simulation (its red and green).

Two caveats. Szafir's thresholds were measured on viewers with normal colour vision, so applying them to simulated CVD colours is only a heuristic. And her pixel sizes assume about 24 px per degree; binnacle's 1.5 CSS px default stroke is about 0.06 degrees at desktop viewing distance, between her 2 px and 3 px rows.

## Recommendation

**Six is a sound default before cycling.** It sits inside every range the sources support: Healey's five-to-seven, Ware's five-to-ten, and the point where Petroff's CVD-safe distances are still large. It is the most the Okabe-Ito set yields once yellow goes for contrast. Going higher buys little: Colorgorical's errors rose from five to eight colours, Haroz and Whitney's overview tasks degrade with every category, and past six the CVD distances fall. Going lower is not justified by the fills: every fill size clears about 2 JNDs for normal vision.

**Keep one number for lines and fills.** The research does say thin lines are harder: Szafir's thresholds roughly double from a 9 px line to a 2 px one, Ware and Okabe-Ito both single out thin lines, and on a 2 px line the worst CVD pair is at the 50 percent threshold. But a separate, smaller line count (say four) would break #475's stable series colours, since the same series can be a line in one chart and a bar in another and must keep its colour. A larger fill count (eight) would need colours that are not CVD-safe. Make the lines carry the extra load instead:

1. Draw lines at 2 CSS px rather than 1.5 once a chart has more than about four line series. In Szafir's Table 2 the step from 2 px to 4 px lowers the threshold by a third or more on every axis.
2. Keep each dash at least twice as long as the stroke is wide, scaling the pattern with stroke width. Szafir's elongation benefit levels off around 2:1 length to thickness (measured on bars, so this is an extrapolation), and a `[2,2]` dash on a 1.5 to 2 px stroke is barely elongated, so that pattern shows its colour on short, nearly square pieces. Something like `[3w,2w]` for stroke width `w` keeps the second channel without starving the first.
3. Keep the legend, tooltip and focus naming every series (#475 point 7). Haroz and Whitney's known-target result is the evidence that this, not the colour count, is what lets people find a series among many.
4. The "past about twelve, focus" threshold is in line with Ware's ceiling of ten reliable codes and Haroz and Whitney's "less is more" for many categories. No source supports reading more than about ten series by colour alone, so twelve should not drift upwards.

The remembered claim should be corrected wherever it is repeated: the research supports about 5 to 10 categorical colours (seven at most for fast search in Healey's study), not 5 to 12.
