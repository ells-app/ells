# ells design system: direction F, "line map"

This document is the single reference for the UI. Read it before making or changing a screen. Text quoted in Korean is what the screen actually says.

## 1. The core idea

- A graph is drawn like a **subway map**. Lines are the flow, stations are the steps, and the line colour is the section (group).
- You see the whole as a line map; you refine one step on **cards and a wide editing screen**.
- Result screens put **the conclusion sentence first**. Numbers carry their intervals, and when no judgement is possible the screen says so.

## 2. Tokens

### Colours
| Name | Value | Use |
| --- | --- | --- |
| bg | #F4F5F5 | App background |
| surface | #FFFFFF | Header, cards, panels |
| ink | #1B1F24 | Body text, primary button, running station |
| dim | #5D6570 | Secondary text, branch lines |
| line | #D8DBDE | Dividers, panel and card borders |
| line-1 | #2E7D68 | Line of the first section |
| line-2 | #B9761C | Line of the second section |
| line-3 | #3556A6 | Line of the third section |
| line-4 | #7A4FA0 | Fourth section (only when needed) |
| line-5 | #A23E48 | Fifth section (only when needed) |
| outer | #878E96 | Dashed outer cycle (round repetition); stations and sections not reached yet |
| tint-pass | #E1E7F4 | Passing range, notice boxes |
| tint-out | #F6EBDB | "Sent" chips, output values |

- Line colours are only for sections. Success and failure are not shown by colour; station shape and text show state.
- Nodes without a group use line-3. With more than five sections they collapse into a bundle (double circle).

| Name | Value | Use |
| --- | --- | --- |
| on-tint-pass | #22345F | Text on tint-pass |
| on-tint-out | #6B4410 | Text on tint-out |
| on-ink | #FFFFFF | Text on areas filled with ink or alert |
| grid | #D3D7DB | Canvas dot grid |
| alert | #B3261E | Input error text, error badges |
| scrim / scrim-strong / scrim-soft | ink 30% / black 55% / ink 22% | Behind confirm dialogs / the approval panel / the tutorial |

Colours are written only in `apps/web/src/app/globals.css`. Writing a colour anywhere else makes `lib/colors.test.ts` fail.

### Dark colours (`[data-theme="dark"]`)
| Name | Light | Dark |
| --- | --- | --- |
| bg | #F4F5F5 | #14171A |
| surface | #FFFFFF | #1D2125 |
| ink | #1B1F24 | #E7E9EB |
| dim | #5D6570 | #9AA3AC |
| line | #D8DBDE | #2E343A |
| grid | #D3D7DB | #2A3035 |
| line-1 | #2E7D68 | #4DB393 |
| line-2 | #B9761C | #DDA04B |
| line-3 | #3556A6 | #7C9BEA |
| line-4 | #7A4FA0 | #A98AD6 |
| line-5 | #A23E48 | #D57079 |
| outer | #878E96 | #6B737C |
| tint-pass / on-tint-pass | #E1E7F4 / #22345F | #1F2942 / #C9D6F5 |
| tint-out / on-tint-out | #F6EBDB / #6B4410 | #3A2C17 / #F0D3A6 |
| alert | #B3261E | #F2938C |
| on-ink | #FFFFFF | #14171A |
| scrim / strong / soft | 30% / 55% / 22% | black 55% / 70% / 50% |

- In dark mode the primary button flips to a light fill (ink) with dark text (on-ink).
- An empty station is filled with surface, the current one with ink. In the logo the two corner pieces are ink and the middle square is line-3.
- No shadows. Cards are told apart only by surface and a line border.
- The button at the right of the header offers [follow the system / light / dark]. The choice is stored in the engine setting `theme`.

### Type
- **Noto Sans KR only** (400, 500, 700, 900). No monospace font; paths and ids use the same font.
- Numbers use `font-variant-numeric: tabular-nums`.
- Sizes: 56 (the one-word verdict) / 28 / 22 (screen title) / 18 / 16 / 14.5 (body) / 13.5 / 12.5 / 12 (minimum).
- Weights: 900 for screen titles and verdicts, 700 for names and labels, 400 for body text.

### Shape
- Corners: cards and panels 14–16px, inputs 10px; buttons, chips and toggles are full pills.
- No shadows. Separation comes only from surface against bg and 1px lines.
- Spacing in multiples of 4. Panel padding 22–24px, screen side margins 48px.

## 3. Basic components
- **Header**: surface, 1px line below. From the left: the mark with "ells" (900, letter spacing −0.04em), the menu (only the current screen 700/ink, the rest 400/dim), and status text and the primary button at the right.
- **Primary button**: ink fill, white text, pill, 40px high. The label is the action itself ("실행" run, "저장" save, "50편으로 다시 실험" try again with 50 papers).
- **Secondary button**: white fill, 1.5px ink border, pill.
- **Segmented toggle**: a white pill where only the selected part is filled with ink.
- **Input**: filled with bg, no border, corner 10, 40px high. Label above in 13px 700.
- **Chip**: "received" on bg, "sent" on tint-out, 12px, pill.
- **Card**: surface, corner 14, 1px line border. Only a running or selected card has a 2px ink border.

## 4. Line map grammar

### Lines
| Element | Shape |
| --- | --- |
| Main line (hand-off) | Section colour, width 8, round ends |
| Returning line (loop) | Section colour, width 4. Goes back on its own layer **above** the main line, with a condition badge |
| Side-by-side lines (parallel) | The line splits in two and meets again at the join station |
| Branch (the other ways of a router) | dim, width 5, ending in a short bar (terminus) |
| Outer cycle | outer, width 4, dashed (2, 9) |

- Line colour: **hand-off and parallel lines take the receiving station's section colour**, **returning (loop) lines take the sending station's**.
- Bends are **right angles with radius 16**. Routes are chosen so that no line crosses a station or a label.
- Condition badge: a white pill with a 1.5px border in the section colour, 12px text, for example "85점 미만이면 피드백, 최대 5회" (feedback below 85, at most 5 times). Clicking it selects that line.

### Stations (shape by node type)
| Node | Shape |
| --- | --- |
| session, dataset, export, train, register, eval, promote | Circle: white fill, 5px border in the section colour, radius 11 |
| human (approval) | Rounded square (22px, corner 3) |
| group (collapsed) | Double circle |
| router | Circle; its branches are shown by the lines |
| End with no outgoing line | Terminus bar |

### States
| State | Display |
| --- | --- |
| Not reached | Border in outer |
| Done | Border in the section colour |
| Running | Circle filled with ink (radius 14) with a 4px white ring, bold name, progress text below such as "3회째" (third time) |
| Skipped (removed in an A/B) | Dashed border, name struck through |
| Failed | ink border, "실패: reason" under the name. No red |
| Selected | One size larger |

### Labels
- Name below the station in 13.5px 700; the second line in 12px dim (who runs it, or a one-line result).
- Placed above, below or beside, wherever no line passes.

## 5. Zoom levels
In the editor a station is **always a card** (about 270×168), whatever the zoom. Zooming out keeps the shape and shows less inside.

| Zoom | What the card shows |
| --- | --- |
| 100% and up | Name, who runs it, the first two lines of the role text, received/sent chips |
| 70 to 100% | Name and one line saying who runs it (progress text while running) |
| Below 70% | Name only |

- If there is a note (why the station exists), the first description line is the note (bold) and the second the role text.
- Hovering or selecting a card shows "+" on its right (add the next station). Handles have a 24px hit area.
- Text on screen never goes below 12px. The two levels under 100% draw text at screen size (`--label-scale`).
- The line map (dots and lines) is used only in "노선도로 보기" (view as map, read only), run results, run history and A/B screens. From 0.8 up it also shows one line of the note.
- Minimap (with the visible area) bottom right, zoom controls (−, ratio, +, fit all) bottom left.

## 6. Screens

| Screen | Layout | Mockup name |
| --- | --- | --- |
| Editor | Free-placement canvas (dot grid), automatic right-angle routes, pinning, "tidy up, N pinned stay", a toggle between card editing and map view at the top, panel for the selection at the right, help "how to read the map" | Direction F, free-placement editor / line option 2 |
| Zoomed editor | The 100% cards of section 5 | Zoomed canvas: stations become cards |
| Station editing | Opened by double-clicking a station. Top: its place on the line. Left: what comes in. Middle: name, model, how it runs, a wide role text box with "insert value" buttons, output format, preview of the real prompt. Right: what goes out, conditions | Station editing screen |
| Run result | Top: the run's line on a white band (auto layout) with a section legend. Bottom left: one-word verdict (56/900), conclusion sentence and, if uncertain, why. Bottom right: metric cards (change, before → after, interval bar, passing range in tint-pass) | Direction F, line map, run result |
| Run history | Filter by kind (all / rounds / experiments / checks) and search; each row a white card with name, date, a small line (coloured as far as it got), cost and verdict | Direction F, line map, run history |
| A/B result | Top: the A and B lines side by side, differing stations marked as skipped. Below: verdict, conclusion and a metric table (interval bars around zero) | Direction F, line map, A/B result |
| Complex flow | Loops, parallel, branches, approval, bundles and the outer cycle together | Direction F, complex flow |

## 7. Wording
The interface is Korean; the rules for its wording are in [COPY_KO.md](COPY_KO.md).

- Conclusions are sentences a person would write: "r2 did not beat r1", "removing the check node did not lower the score".
- Name things by what they do, not by system terms: a conclusion sentence instead of "result summary", "look before applying" instead of "Submit".
- The same action keeps the same name to the end (button "save" → notice "saved").
- With fewer samples than the threshold say "direction only"; when the interval crosses zero say "cannot tell".
- Error messages do not apologise; they say what went wrong and how to fix it.

## 8. Do not (signs of generic AI design)
- Cream or near-black backgrounds, painting everything with one accent, gradients, shadows
- Cutting everything into identical rounded cards, a coloured dot before every item
- Small labels in monospace, all-caps labels, a small label above a title
- Meta information strung with middle dots (`A · B · C`), "word — explanation" forms, arrows at the end of links (→)
- A title with one word highlighted by colour or weight
- Slide-up animation on every entry, hover effects on every card
