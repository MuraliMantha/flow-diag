---
name: impact
description: Say which business journeys, steps and rules a code change affects, using this project's flow-diag map. Use before finishing or reviewing a change, or when the user asks "what does this affect", "what could break" or "is it safe to change this".
argument-hint: "[file, commit or branch to compare with]"
allowed-tools: Read Grep Glob mcp__plugin_flow-diag_flow-diag__impact mcp__plugin_flow-diag_flow-diag__explain mcp__plugin_flow-diag_flow-diag__open_map
---

# What does this change affect?

Asked about (may be empty): $ARGUMENTS

1. Call `impact`: without arguments for uncommitted changes, with `base` for a branch (`origin/main`), with `commit` for one commit, or with `files` for files the user names or plans to change.
2. Lead with its first sentence ("This change affects 2 journeys: ... Check that: ..."). Then, in plain words: the steps in them, the rules that must stay true, and any new link between two business areas. Name "possibly affected" journeys only as a count, unless asked.
3. Always say how many changed files the map does not know, and look at those files yourself. Unknown is never "no impact", and never call a change safe. Tests, documents and styles are already left out of that number.
4. Offer to open the most affected journey with `open_map`.
