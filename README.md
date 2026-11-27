# Faster exact Myers diff

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/vansouthrace/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/vansouthrace/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for `makefun-diff` 1.0.0. `solve.js` answers every case exactly the way the house baseline does — the same patch, byte for byte — and does it faster. This is an entry for the [make.fun diff-speed bounty](https://make.fun/bounty/diff-speed-01-run-20261126).

## The rule it follows

Lines are cut after every `\n` only (a `\r` is part of its line) and a last line without `\n` is a line too. The common prefix is kept, then the common suffix of what is left; between them Myers's greedy search runs from the first lines, keeping on each diagonal the path reaching furthest into the old text, with a deletion winning a tie over an insertion, never moving past either text's end, pruning no edge diagonal, and following every run of equal lines as far as it goes; the first path to reach both ends is the script. The patch is `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then per hunk `@ os ol ns nl` and one line per covered line (`=` kept, `-` deleted, `+` inserted; deletions before insertions in each change run; up to 3 kept lines before and after each run; runs at most 6 kept lines apart share a hunk). A line ending its text with no newline is written with one and followed by `%`. Identical texts are the first line alone.

## Why it is faster

- **Interned lines**: every line is mapped once to a small integer id, so line equality is one integer compare instead of a string compare.
- **Flat typed arrays**: the search keeps only the furthest x per diagonal in flat `Int32Array`s — one level per edit distance, kept for the backtrack — instead of allocating a linked path object per step the way the house baseline (jsdiff's approach) does.
- **Exact replay**: the backtrack replays the forward search's own choices from the stored levels, so the script it returns is the same one the baseline's search finds, including the deletion-wins tie-break.
- **No clock, no randomness, no dependencies**: the same input always gives the same output. Identical texts short-circuit to the header line alone.
- **One pass for the patch**: the run list is walked once into the output array and joined; the header, the hunk lines and the `%` markers for newline-less lines are all built in that same pass.

## Layout

- `solve.js` — the diff itself, dependency-free ES module at the root; `run(input)` returns the patch string.
- `main.ts` — the harness driver: reads every case from `/input/cases.json`, answers each with `run`, writes `/output/answers.json`.
- `LICENSE` — MIT.

## Test it

```sh
# practice set: compare against the kit's reference answers
MAKEFUN_INPUT_DIR=kits/diff-speed-01-run-20261126/practice/input \
MAKEFUN_OUTPUT_DIR=/tmp/diff-out node main.ts
node -e "const a=require('/tmp/diff-out/answers.json');const e=require('kits/diff-speed-01-run-20261126/practice/reference/expected.json');console.log(a.filter((x,i)=>x===e.cases[i].output).length+'/4 exact')"
```

## License

MIT — see [LICENSE](LICENSE).
