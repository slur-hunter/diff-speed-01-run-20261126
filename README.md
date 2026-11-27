[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/slur-hunter/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/slur-hunter/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# diff-speed: a faster drop-in for makefun-diff 1.0.0

A faster replacement for make.fun's own `makefun-diff` 1.0.0 that answers
exactly as it does on every case. `solve.js` exports `run(input)`, which
returns makefun-diff's patch of `{ old, new }` as one string. `main.ts` is
the kit driver: it reads every case from `/input/cases.json`, answers each
one alone with `run`, and writes `/output/answers.json`.

## How it is faster

The answer is the same algorithm, with cheaper machinery. Lines are
interned to small integers, so equality is an integer compare. The Myers
greedy search keeps one furthest-x value per diagonal per depth (a V
trace of `Uint16Array` rows) instead of a linked path object per diagonal,
and the edit script is rebuilt from the trace instead of being carried
along. The reference allocates several objects per searched cell; this
one writes one integer. The tie-break is the reference's own: a deletion
wins when a deletion and an insertion reach the same point, no
edge-diagonal pruning, every run of equal lines followed as far as it
goes, the first path to reach both ends is the script.

## Measured on the practice set

| case | this entry | makefun-diff 1.0.0 | speedup |
| --- | --- | --- | --- |
| g-0001 | 91 ms | 329 ms | 3.63x |
| g-0002 | 95 ms | 342 ms | 3.59x |
| g-0003 | 85 ms | 269 ms | 3.18x |
| g-0004 | 82 ms | 295 ms | 3.61x |

Median of 7 warmed runs of `run()` per case, same machine. Whole process
(`node main.ts` on the 4 practice cases, median of 5 runs): 711 ms
against the house baseline's 1,668 ms. The kit scorer on the practice
set: `passed 1, cases_passed 4/4`. Outputs are byte-identical across
runs. Correctness was checked against the reference on the 4 practice
cases plus ~17,900 generated cases (tiny tie-break-heavy texts, medium
code-like texts, CRLF and bare-ending variants, and 20k-40k-line
real-shape cases): 0 mismatches.
