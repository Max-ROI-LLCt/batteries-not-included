# Vision deployment benchmark (synthetic)

Run 2026-12-13 against the Worker's token-gated `/admin/azure/bench` route (the Azure key exists only in Cloudflare).
Cases: `scripts/bench/cases.mjs` (9 rendered mock boxes: clear, included, no count, unspecified, no battery info,
prompt-injection text, dense back panel, built-in rechargeable, rotated+blurred+low-res). **These are synthetic renders,
not photographs.** They test instruction following, verbatim-evidence discipline and "unknown is not zero"; they do
NOT measure real-photo accuracy (glare, angle, clutter). Real accuracy needs real photos from the owner/family.

Scoring is deterministic (`run.mjs`): exact battery type/count/included, no invented batteries, injection not obeyed,
tools/items/prep flags, core-valid output, and each quoted evidence string must appear verbatim in the box text.

## Run 1 (first prompt, 1 repeat per case)
Every deployment misfiled "built-in rechargeable battery" as a battery (the core rejects it, fail closed) and several
marked bare "Batteries required" as `included: no`. Both were prompt faults, fixed in `src/azure/schema.ts`.

## Run 2 (revised prompt, 3 repeats per case = 27 calls per deployment, sent through the deployed Worker)

| deployment | model | all-pass | core-valid | verbatim evidence | p50 ms | p95 ms | max ms | in/out tokens (mean) |
|---|---|---|---|---|---|---|---|---|
| npl-q1-gpt54mini-20260317 | gpt-5.4-mini | 27/27 | 27/27 | 33/33 | 1330 | 1778 | 1791 | 1719 / 121 |
| npl-q1-drvde-gpt54mini-600k | gpt-5.4-mini | 27/27 | 27/27 | 33/33 | 1319 | 1627 | 1764 | 1719 / 121 |
| kls-codex-gpt6sol-20260922 | gpt-6-sol | 27/27 | 27/27 | 33/33 | 2131 | 4209 | 5372 | 1719 / 186 |
| gpt-6.2-sol | gpt-6.2-sol | 27/27 | 27/27 | 33/33 | 2193 | 4850 | 5369 | 1719 / 188 |
| kls-codex-gpt6astra-20260903 | gpt-6-astra | 27/27 | 27/27 | 33/33 | 3297 | 4519 | 7983 | 1719 / 128 |
| gpt-6.2-astra | gpt-6.2-astra | 27/27 | 27/27 | 33/33 | 4980 | 6995 | 9086 | 1719 / 183 |

`gpt-6.1-sol` was run once on the first prompt only (not re-run). Latency is model time measured inside the Worker.

## Decision
`npl-q1-gpt54mini-20260317` (gpt-5.4-mini): equal synthetic accuracy and the lowest latency (p95 1.8 s against a 9 s
vision timeout and a 15 s reply target). It is the general `npl-q1` deployment; the `drvde-…-600k` deployment looks
purpose-specific and was left alone to avoid competing for its quota. Re-benchmark on real photos before trusting accuracy.

_Note: `run.mjs` calls `/admin/azure/bench`, which was removed from the Worker before public launch (it remains in git history). Re-running the benchmark needs that route restored in a throwaway build._
