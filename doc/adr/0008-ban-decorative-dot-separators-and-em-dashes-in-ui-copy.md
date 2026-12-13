---
status: accepted
date: 2026-12-13

applies_to:
  - "src/**/*.ts"
  - "src/**/*.tsx"
  - "src/**/*.css"
  - "**/*.html"

pre_filter:
  - "\u00B7"
  - "\u2022"
  - "\u22C5"
  - "\u2014"
  - " * "
  - "&middot;"
  - "&bull;"
  - "&sdot;"
  - "&mdash;"
  - "&#"
  - '\u'
  - '\x'
  - 'content:'

complexity: lite
---

# 8. Ban decorative dot separators and em dashes in UI copy

## Context

The round planner prototype separated the player count, planned rounds and
upper limit with dots. Organisers need to see how those numbers relate to
each other, especially when the plan exceeds the limit.

## Decision

Do not use em dashes (U+2014) in Lotta's user-facing text. Do not separate
phrases or labels with decorative dots, bullets or asterisks. This includes
middle dots (U+00B7), bullets (U+2022) and dot operators (U+22C5), whether
literal, escaped or encoded as HTML entities.

Use short sentences or separate labelled fields. For example, write
“Med 6 spelare kan ni spela högst 5 ronder utan returmöten. Ni har valt 9.”

Apply the rule to new and edited copy, including accessible labels, error
messages and generated pages. Preserve user-entered names and imported data.
Semantic list markers, chess notation and programming syntax are outside the
scope of this copy rule.

## Consequences

The wording explains which number is the limit. Sentences can take more
space, so check that longer messages wrap on narrow screens. Review the
rendered text when the diff contains a matching character in code or data.
