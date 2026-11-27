# Diff two texts faster

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every case
with exactly the patch makefun-diff returns, by the same rule — common
prefix, then common suffix, then Myers's greedy search with the deletion
tie-break — but over integer-interned lines and flat V-row traces instead
of per-step run objects, so it runs about 3x faster than the house
baseline on the practice set (byte-identical on all 4 practice cases).

[![rank](https://make.fun/badge/diff-speed-01-run-20261126/emafajriana/diff-speed-01-run-20261126-entry/rank.svg)](https://make.fun/leaderboard/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/emafajriana/diff-speed-01-run-20261126-entry/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)

## How it works

- `main.ts` — the harness driver: reads `/input/cases.json`, answers each
  case alone with `run()` from `solve.js`, writes `/output/answers.json`.
- `solve.js` — `run({old, new})` returns makefun-diff's patch string:
  tokenize on `\n`, trim the common prefix/suffix, run the exact Myers
  greedy search on the middle (integer line ids, one `Int32Array` V-row
  per edit depth, backtracked with the same deletion-on-tie rule), then
  format hunks with 3 lines of context exactly as makefun-diff writes
  them.

## Practice score

Byte-identical to makefun-diff 1.0.0 on all 4 practice cases; ~460 ms
for the set on this machine vs ~1400 ms for the house baseline (~3x).
Verified on 3,014 fuzz cases and 24 freshly drawn generator instances
with zero mismatches.
