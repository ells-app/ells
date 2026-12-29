# Writing rules for on-screen text (English)

These rules cover every piece of English text shown on screen in ells. The Korean rules are in [COPY_KO.md](COPY_KO.md) and have the same aim: the short words a colleague next to you would say. If a line sounds like a manual or a translation, change it.

The text lives in `apps/web/src/copy/en.ts`, with the same keys as `ko.ts`. A missing key or a different number of arguments fails the type check.

## Voice

| Where | Form | Example |
|---|---|---|
| Buttons, menus, tabs, labels, field names, badges, card states, table heads | Short phrase, no period | Save, Add station, Waiting for your approval |
| Hints, help, tutorial, errors, confirm boxes, empty screens, result summaries | Short full sentences | Stops after the station that is running now. |

- At most two sentences in one block.
- Buttons and titles use sentence case: "Add station", not "Add Station".
- One action keeps one word everywhere: the button says "Save", the notice says "Saved".
- An error says what happened and what to do. No apology. Example: "Ollama is off. Start Ollama and run again."
- An empty screen says what to do next.
- Use words the reader knows. Internal names (node, edge, payload) do not go on screen.
- Numbers carry their unit and are rounded: 186 min, $7.27, under 1 s.
- Count words match the number: 1 run, 2 runs. Use `count` and `plural` from `apps/web/src/lib/plural.ts`.
- Dates and numbers are formatted with `tx.locale` (Dec 30, 2026).

## Not used (a test checks the first two)

- Korean text (only the name of the Korean language in the language list)
- Dashes (—, –) and exclamation marks
- Arrows inside a sentence, middle-dot lists, emoji
- Hype: successfully, easily, powerful, seamless, smart, perfect

## Glossary

| Korean | English | Not |
|---|---|---|
| 정거장 | station | node, block, step |
| 선, 연결 | line, connection | edge |
| 되돌림, 되돌아가기 | send back, a line that goes back | loop edge |
| 구간 | group | segment |
| 회차 | try, tries | iteration, round |
| 실행 | run | job |
| 실행 기록 | run history | logs |
| 노선도 | line map | subway map (the README headline is the one exception) |
| 모의 실행 | practice mode | mock |
| 승격 / 미승격 | promoted / not promoted | pass, fail |
| 최고 모델 | best model | |
| 고정 | pin | lock |
| 자동 정리 | arrange | layout |
| 기준표 | rubric | |
| 채점 | grading (AI), score (number) | |
| 사람 승인 | human approval | |
| 도우미 AI | helper AI | assistant |
| 티처, 학생 | teacher, student | |
| 비평 | critique | |
| 고치기 (예시 팀) | rewrite | revise |
| 내 그래프 | My graphs | |
| 연결 화면 | Connections | |

"Loop" may name a whole flow (distillation loop). A single line that goes back is never called a loop.

## The name

**ells**, always lower case, also at the start of a sentence.
