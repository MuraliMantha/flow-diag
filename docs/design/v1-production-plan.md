# flow-diag: plan from release candidate to daily tool

Status: proposed, 2026-12-28. Nothing below is built yet.
Input: a developer's review of 1.0.0-rc.1, checked against the code and against one large real map
(20 running parts, 14 business areas, 129 processes, 200 traces, 823 entry points).

## 1. Goal

Someone who did not write the code can say what the app does, and follow one journey, within two minutes.
After that, the map stays correct and answers "what will this change break?" without being opened.

## 2. What was measured

Screen, at the default zoom:

| | 1366x768 | 1536x770 | 1880x1060 |
|---|---|---|---|
| Share of the window the diagram gets (process view) | 34% | 39% | 53% |
| Process steps fully visible on open (of 13) | 2 | 2 | 6 |
| "Containers" boxes fully visible on open (of 28) | 5 | 5 | 10 |
| "Domains" boxes fully visible on open (of 41) | 1 | 2 | 2 |

- Diagrams open at 92% but show only a corner. The 20-33% zoom in the review is what "Fit" gives.
- "Domains" is 5024x3516 px with 196 lines. No panel change makes that readable.
- Processes that fit a 1366 px laptop at full size, **with both panels hidden**: 38% as drawn today
  (left to right), about 82% drawn top to bottom (estimate from lane and branch counts).
- Traces that fit at full size with panels hidden: 78%; at 90% zoom, 84%.
- About a quarter of decisions have labels longer than 30 characters, which the diamond cuts off.

Freshness:

- 149 of 3,449 code links are out of date. For 148 of them the checker already suggests a new line in the
  same file; none are missing files. Most staleness is code that moved, and needs no AI to repair.
- 656 files are cited; the median file is used by one trace. Refreshing only what changed is practical.

## 3. Verdict on the review

**Agree, and planned:** collapsible and resizable panels, focus mode, one-line header, no repeated
information, plain names, collapsed groups in the lists, impact and explain tools, freshness, start page, tour.

**Changed:**

| Review says | Plan says | Why |
|---|---|---|
| Panels first, that fixes "messy" | Panels **and** new diagram layouts together | With panels hidden, 62% of processes still would not fit |
| Open on the "Big picture" diagram | Open on a **Home page** in plain words | The big picture is 2167 px wide too; words always fit |
| "Explain my app" page in 1.3 | Moved into the first release | It is the most helpful change for a newcomer |
| Re-trace automatically when a session ends | Repair moved links automatically if turned on; **ask** before AI re-tracing | Re-tracing spends the user's AI allowance |
| Four new agent tools | Two: `explain` (also answers where and rules) and `impact` | Fewer, clearer tools are picked more reliably |
| Count how often the agent uses it | No usage counter | "No telemetry" is a promise worth keeping |

**Already done in rc.1:** speed measured (about 0.2-1.2 s), contrast at WCAG AA in both themes, broken-map page
with "Copy for agent", tests on Windows, macOS and Linux, local-only server with path checks,
project switcher.

**Later, only if users ask:** editor extension, single-file HTML publishing.

## 4. The plan

### Release 1: "Clear" (1.0.0-rc.2, then 1.0.0)

1. **Home page.** What the app does, the most important journeys, a simple "how it is built" picture,
   recent map changes, and search. Built only from the saved map; no AI call.
   Journeys are ranked by a visible rule (started by a person, then number of entry points covered).
2. **Room for the diagram.**
   - Both side panels collapse to a thin rail, resize by dragging, and remember their state.
   - Focus mode hides everything but the diagram; `Esc` returns.
   - One-line header. Trigger, outcome and rules live only in the right panel.
   - Below 1400 px the right panel opens over the diagram on selection; below 1100 px the left does too.
   - Shortcuts: `[` left, `]` right, `F` focus, `?` help. All also have visible buttons.
3. **Diagrams that fit.**
   - Processes run **top to bottom**, one column per person or system, so you scroll like a page.
   - Labels wrap and the shape grows. Business text is never cut off.
   - Failure branches start folded ("+2 ways this can fail") and open on click.
   - Architecture in rows: People, Apps, Services, Background workers, Data, Outside services.
   - Business areas become a grid of cards; lines appear only for the selected card.
   - Traces: columns narrow to fit first; sideways scroll only when they cannot.
   - Every view opens readable, at the start of the story. Text never opens smaller than 11 px.
4. **Plain words.** Big picture, What runs, Business areas, Code modules, Journeys, How it works in code.
   The technical term stays beside it in grey. Links and the map format do not change.
5. **Calmer lists.** Groups closed except the current one, single-line titles, recent items on top.
6. **First visit.** A four-step tour, skippable, reopened from `?`. Legend becomes a small chip.
7. **Safety net.** Automatic browser tests in CI: every view at 1366x768 and 1880x1060, both themes,
   on a synthetic large map. Today these checks are run by hand.

**Done when**, on 1366x768:
- 80% or more of processes fit the width at 100%, and no business text is cut off in any view.
- The diagram gets at least 80% of the window with panels closed.
- Old links and saved maps still open; accessibility score stays 100.
- Three people who do not know the project explain one journey within two minutes.

### Release 2: "Trustworthy" (1.1)

1. **Repair moved links**: `flow-diag refresh`, and a button in the viewer. No AI.
   It moves a link only when the function or class definition is found exactly once; anything else is
   listed for review. Shows the changes before saving.
2. **Know what changed.** The map records the commit it was checked against. The viewer says
   "Code changed since this map: 6 journeys to review".
3. **Refresh only those** with `/flow-diag:refresh`: the agent re-reads only the affected traces.
4. **Optional automation**, off by default: end-of-session reminder, git hook, and
   `flow-diag check --ci` for pull requests.
5. **`flow-diag doctor`**: checks Node, port, map and version, and says how to fix each problem.
   The viewer picks a free port when its own is taken.

**Done when:** on the measured map, the tool repairs or lists every stale link with zero wrong moves in a
hand-checked sample of 50, and a normal day's changes never require a full re-map.

### Release 3: "Daily" (1.2)

1. **`impact`**: from changed files, the journeys, steps and rules affected, most direct first.
   Works for the agent, in the terminal, and on uncommitted changes.
   A file the map does not know is reported as **unknown**, never as "no impact".
2. **`explain`**: a topic, file or endpoint in; plain summary, rules and code locations out.
3. **Agent set-up** in one command. Shows the text it will add to CLAUDE.md or AGENTS.md and asks first.
4. **Pull request comment**: a GitHub Action listing the affected journeys. Runs in the user's own CI.
5. **Test checklist export**: one item per path through a journey, including failures.
6. **Code preview** beside a step. It only reads files the map cites, inside the project, with links
   resolved first; never `.env` or key files. Ships after a security review.

**Done when:** for 20 past commits, `impact` names every journey a developer names by hand, or says unknown.

## 5. Risks

| Risk | Answer |
|---|---|
| Top-to-bottom may read worse for some processes | Prototype on the 10 largest first; keep left-to-right as a switch if any get worse |
| People used to rc.1 lose their place | Same tabs, same links; a short "what moved" note on first open |
| An automatic link repair points to the wrong place | Only exact, unique matches; preview; everything is in git |
| `impact` gives false comfort | It always states how many changed files the map knows |
| Client data leaks into this public repo | Tests use a synthetic map; real maps stay local |

## 6. Order of work for release 1

1. Panels, focus mode, one-line header (visible benefit, low risk).
2. Process view top to bottom, then text wrapping and folded failures.
3. Architecture rows and business-area cards.
4. Home page, plain words, calmer lists.
5. Tour, browser tests in CI, accessibility and speed re-check.
6. Publish rc.2 for the same developer to try. Release 1.0.0 only after their feedback.
