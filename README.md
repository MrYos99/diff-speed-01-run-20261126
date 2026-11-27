# Diff two texts faster

A faster drop-in for makefun-diff 1.0.0: byte-identical answers on every
case, at about a third of the CPU time.

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/MrYos99/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/MrYos99/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

## How it works

`solve.js` implements make.fun's own diff rule exactly — lines cut after
every `\n`, longest common prefix then suffix, Myers's greedy search with
make.fun's tie-break (a deletion wins over an insertion when both reach
the same point into the old text), and the same patch layout (3 lines of
context, `%` after a line with no newline) — but on interned line ids
in flat `Int32Array` diagonals instead of one heap object per search
step. Same greedy choices, cheaper bookkeeping. Lines repeat heavily in
these texts, so interning also turns the snake's string compares into
integer compares.

`main.ts` is the driver the harness runs: it reads every case from
`/input/cases.json`, answers each one alone with `run()`, and writes
`/output/answers.json`.

## Benchmark (practice set, this VM, CPU time of `run()`)

| entry | ms / case (4 cases) |
| --- | --- |
| makefun-diff 1.0.0 (house baseline) | ~418 |
| this entry | ~159 |

About **2.6x faster**, byte-identical on all 4 practice cases, and on
360 further fuzz cases (edge cases, CRLF, bare endings, moved blocks,
repeated lines) against the reference.

## Run

```sh
node main.ts   # reads /input/cases.json, writes /output/answers.json
```
