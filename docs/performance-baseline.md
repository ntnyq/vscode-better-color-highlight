# Color detection performance baseline

The [latest comparison](#document-detection-2026-12-14) covers all 56 fixtures.
The [complete results](./performance-2026-12-14.csv) include both latency
percentiles and the number of runs per version.

## Initial baseline, 2026-10-02

Measured on 2026-10-02 with `pnpm bench`, Node 24.21.0, Vitest 5.0.3,
macOS arm64, Apple M1 Pro. Each latency is for a complete benchmark fixture,
not one color match. These local measurements are informational and are not CI
limits or a claim of improvement over a previous release.

| Fixture                                                   | Median (ms) | p99 (ms) |
| --------------------------------------------------------- | ----------: | -------: |
| 400 CSS rules, two literals per rule                      |       0.926 |    3.820 |
| 500 Tailwind markup elements                              |       8.652 |    9.463 |
| 10,000 Tailwind variants plus unmatched brackets          |       4.735 |    6.186 |
| 100 custom-property declarations and uses                 |       0.582 |    0.810 |
| 24 nested relative expressions around a color mix         |       2.309 |    2.624 |
| 10,000 unclosed relative color functions                  |       1.730 |    2.557 |
| 200-link variable chain, rejected at the resolution limit |       3.303 |    7.238 |
| 400 Compose and 400 Swift constructors, both detectors    |       2.533 |    2.888 |

`benchmarks/color-detection.bench.ts` defines the fixtures. Each run saves
machine-readable latency/throughput statistics under the ignored
`.benchmarks/` directory. Use the same machine and an otherwise idle system
when comparing runs; timings vary with scheduling and runtime warmup.

Parsing bounds are also covered by correctness tests, including malformed
native calls, cyclic/branching variables, nesting, and arithmetic token limits.

## Android resource parsing, 2026-10-05

Measured on the same macOS arm64 machine with Node 24.21.0, user-managed pnpm
12.9.1, and `pnpm bench -t "android resource"`. These fixtures measure the XML
parser only; they exclude filesystem I/O and definition-provider overhead.

| Fixture                                    | Median (ms) | p99 (ms) |
| ------------------------------------------ | ----------: | -------: |
| 500 color declarations and 500 aliases     |       0.722 |    0.912 |
| Unclosed tag with an 80,000-character name |       0.279 |    0.308 |

The earlier eight fixtures were not rerun during this stage. These measurements
are informational, with no timing thresholds in CI.

## Unity constructors, 2026-10-05

Measured on the same macOS arm64 machine with Node 24.21.0, user-managed pnpm
12.9.1, and `pnpm bench -t "Unity"`. These fixtures run the Unity detector
without VS Code provider, decoration, or filesystem overhead.

| Fixture                                  | Median (ms) | p99 (ms) |
| ---------------------------------------- | ----------: | -------: |
| 400 Color and 400 Color32 constructors   |       2.073 |    2.908 |
| 10,000 unclosed Unity constructor starts |       2.043 |    2.354 |

Unity's literal-only scanner stops at an unquoted, uncommented nested opening
parenthesis and continues finding later candidates. The same malformed fixture
measured 293.367 ms median before that change; both measurements were taken on
this machine during this stage. Other native detectors retain their existing
nested-call scanning. Earlier CSS, Android, and native baselines were not rerun.

## CSS comparison math, 2026-10-05

Measured on the same macOS arm64 machine with Node 24.21.0, user-managed pnpm
12.9.1, and `pnpm bench -t "CSS comparison math"`. These fixtures measure
`findColorFunctions`, including scanning and expression evaluation, without
VS Code provider, decoration, or filesystem overhead.

| Fixture                                                           | Median (ms) | p99 (ms) |
| ----------------------------------------------------------------- | ----------: | -------: |
| 400 rules, each with nested relative-color and alpha math         |       7.762 |   17.219 |
| 300 rejected expressions exceeding token, depth, or length limits |      12.602 |   15.813 |
| 10,000 unclosed `min()` starts followed by valid alpha math       |       1.579 |    2.454 |

The normal fixture contains 800 complete expressions using `min()`, `max()`,
`clamp()`, and `calc()`. The malformed fixture contains 100 examples of each
resource limit. Correctness tests separately verify rejection and recovery
of valid colors after malformed expressions. Earlier fixtures were not rerun;
these measurements are informational and do not impose CI timing thresholds.

## Absolute CSS math, 2026-10-05

Measured on the same macOS arm64 machine with Node 24.21.0, user-managed pnpm
12.9.1, and `pnpm bench -t 'absolute CSS math|direct CSS literals'`. These
fixtures measure the detector, including balanced scanning, evaluation, and
overlap arbitration, without VS Code provider or filesystem overhead.

| Fixture                                                                    | Median (ms) | p99 (ms) |
| -------------------------------------------------------------------------- | ----------: | -------: |
| 400 rules, each with modern RGB, legacy HSL, and a math color mix          |      12.942 |   21.240 |
| 300 rejected absolute expressions exceeding token, depth, or length limits |      11.857 |   17.351 |
| 10,000 unclosed `min()` starts followed by valid absolute math             |       1.575 |    2.813 |
| 10,000 space arguments plus 10,000 comma arguments, then valid math        |       1.235 |    1.704 |
| 400 CSS rules, two direct literals per rule                                |       1.214 |    2.475 |

The normal fixture contains 1,200 complete outer expressions and exercises
nested math in mix operands. The direct-literal fixture was rerun as a reference
for ordinary parsing. Earlier measurements remain historical; other fixtures
were not rerun in this stage. No timing thresholds are imposed in CI.

## Complete baseline, 2026-10-25

Measured with `pnpm bench`, Node 24.22.1, pnpm 12.15.0, Vitest 5.0.5,
macOS arm64, Apple M1 Pro. This run includes the review fixes for decimal
rounding and modulo boundaries. All 23 fixtures ran together after builds and
extension-host tests finished. Each latency covers the complete fixture;
benchmarks exclude provider/decorations and filesystem I/O. The external
CSS-variable fixture resolves 100 uses against declarations already loaded
from another source, measuring resolver work rather than file loading.

| Fixture                                                    | Median (ms) | p99 (ms) |
| ---------------------------------------------------------- | ----------: | -------: |
| 400 rules with stepped channels and calculated mix weights |       5.434 |    8.211 |
| 300 rejected stepped/weight expressions                    |       5.134 |    5.898 |
| 10,000 unclosed `round()` starts, then valid stepped math  |       2.297 |    2.783 |
| 100 external CSS custom-property resolutions               |       0.554 |    0.771 |
| 500 Android color declarations and 500 aliases             |       0.798 |    4.103 |
| Unclosed Android tag with an 80,000-character name         |       0.288 |    0.323 |
| 24 nested relative expressions around a color mix          |       2.178 |    2.499 |
| 10,000 unclosed relative color functions                   |       1.786 |    2.182 |
| 400 rules with relative comparison and alpha math          |       7.746 |    8.481 |
| 300 rejected comparison expressions at resource limits     |      12.069 |   14.768 |
| 10,000 unclosed `min()` starts, then valid alpha math      |       1.493 |    1.905 |
| 400 rules with modern RGB, legacy HSL, and math operands   |      12.475 |   13.530 |
| 300 rejected absolute expressions at resource limits       |      11.359 |   12.589 |
| 10,000 unclosed `min()` starts, then valid absolute math   |       1.546 |    2.275 |
| 10,000 space and 10,000 comma arguments, then valid math   |       1.131 |    1.350 |
| 200-link variable chain rejected at the resolution limit   |       3.139 |   10.913 |
| 400 Compose and 400 Swift constructors, both detectors     |       2.489 |    2.884 |
| 400 Unity Color and 400 Color32 constructors               |       1.932 |    2.304 |
| 10,000 unclosed Unity constructor starts                   |       1.951 |    2.145 |
| 400 CSS rules, two direct literals per rule                |       1.319 |    4.697 |
| 500 Tailwind markup elements                               |      10.145 |   23.707 |
| 10,000 Tailwind variants plus unmatched brackets           |       4.818 |    6.134 |
| 100 local CSS custom-property resolutions                  |       0.570 |    0.809 |

The stepped fixture contains 800 complete expressions. Its malformed fixture
contains 100 zero-step colors, 100 excessive weight calculations, and 100
over-depth stepped calculations. Parser tests separately verify rejection and
recovery; benchmark success alone is not a correctness assertion.

Raw statistics are written to the ignored `.benchmarks/` directory. Retain both
median and p99 statistics when comparing runs. These measurements
establish the current reference and do not demonstrate improvement against
older runs taken with different runtime/dependency versions. Benchmark timings
remain informational and do not impose CI timing thresholds.

## Quality follow-up baseline, 2026-10-25

Measured with `pnpm bench`, Node 24.22.1, pnpm 12.15.0, Vitest 5.0.5,
macOS arm64, Apple M1 Pro. All 40 fixtures passed in one run after the
stable/minimum desktop, Web, and installed-VSIX checks finished. This follow-up
adds 17 scanning fixtures and changes no runtime parser behavior. File stems
below identify the raw JSON statistics in `.benchmarks/`.

The shorthand, markup, and utility correctness tests retain malformed-input
rejection, recovery, and exact ranges. Their timing thresholds and sampling
helpers have moved out of unit tests. Paired 10,000/40,000-element fixtures
record scaling trends; they do not prove complexity or impose CI limits.
Allocation, garbage collection, and scheduler noise can affect both median and
p99, especially for large markup/selector fixtures. Compare repeated runs on
the same machine before drawing performance conclusions.

| Fixture                                     | Median (ms) | p99 (ms) |
| ------------------------------------------- | ----------: | -------: |
| `absolute-css-math-expressions`             |      12.534 |   13.336 |
| `android-resource-declarations-and-aliases` |       0.822 |    1.356 |
| `bounded-long-variable-chains`              |       3.274 |    3.718 |
| `bounded-malformed-absolute-css-math`       |      11.109 |   11.577 |
| `bounded-malformed-css-comparison-math`     |      12.091 |   12.558 |
| `bounded-malformed-stepped-css-math`        |       5.150 |    6.115 |
| `bounded-tailwind-candidate-scanning`       |       5.079 |    7.289 |
| `colon-and-bracket-heavy-non-utilities`     |       5.529 |    5.931 |
| `colon-heavy-non-utilities`                 |       2.164 |    3.271 |
| `css-comparison-math-expressions`           |       7.829 |    8.828 |
| `css-custom-property-resolution`            |       0.601 |    4.475 |
| `direct-css-literals`                       |       1.328 |    1.993 |
| `excess-absolute-css-math-arguments`        |       1.194 |    3.879 |
| `external-css-custom-property-resolution`   |       0.556 |    0.764 |
| `malformed-shorthand-0`                     |       0.196 |    0.250 |
| `malformed-shorthand-1`                     |       0.197 |    0.253 |
| `malformed-shorthand-2`                     |      46.586 |   59.970 |
| `malformed-shorthand-3`                     |       1.856 |    2.018 |
| `malformed-tags-10000`                      |       2.220 |    2.689 |
| `malformed-tags-40000`                      |      16.115 |   94.617 |
| `native-component-constructors`             |       2.650 |    5.423 |
| `nested-relative-colors-and-interpolation`  |       2.319 |    2.601 |
| `punctuation-heavy-selectors-10000`         |      74.652 |  163.916 |
| `punctuation-heavy-selectors-40000`         |     107.237 |  120.151 |
| `stepped-css-math-and-mix-weights`          |       5.222 |    5.851 |
| `tailwind-markup-decoys`                    |       9.279 |   12.742 |
| `tailwind-utilities`                        |       9.699 |   10.936 |
| `unclosed-Vue-expression-10000`             |       0.164 |    0.202 |
| `unclosed-Vue-expression-40000`             |       0.703 |    4.850 |
| `unclosed-absolute-css-math`                |       1.579 |    6.764 |
| `unclosed-android-resource-tags`            |       0.289 |    0.336 |
| `unclosed-color-expressions`                |       1.730 |    2.203 |
| `unclosed-css-comparison-math`              |       1.514 |    1.942 |
| `unclosed-regex-expression-10000`           |       0.180 |    0.219 |
| `unclosed-regex-expression-40000`           |       0.773 |    2.954 |
| `unclosed-stepped-css-math`                 |       2.066 |    2.729 |
| `unclosed-tag-expression-10000`             |       2.937 |    9.262 |
| `unclosed-tag-expression-40000`             |      12.394 |   19.814 |
| `unclosed-unity-constructors`               |       2.048 |    2.283 |
| `unity-component-constructors`              |       2.025 |    2.848 |

## Sign-related CSS math, 2026-10-25

`pnpm bench` passed all 43 fixtures after adding `abs()` and `sign()`.
The three new fixtures were then measured independently with
`pnpm bench -t 'sign-related'` after all extension-host checks completed.
Environment: Node 24.22.1, pnpm 12.15.0, Vitest 5.0.5, macOS arm64,
Apple M1 Pro. These local timing samples include substantial scheduling/GC
variation and establish no improvement or regression against the earlier runs.

| Fixture                                                      | Median (ms) | p99 (ms) |
| ------------------------------------------------------------ | ----------: | -------: |
| 400 rules with sign-related channels, alpha, and mix weights |      43.327 |  134.691 |
| 300 expressions rejected for arity, tokens, or depth         |      26.878 |  127.533 |
| 20,000 unclosed abs/sign starts followed by a valid color    |      12.045 |  160.901 |

Each normal fixture contains 800 complete color expressions. The malformed
fixture contains 100 examples of each rejection boundary. Correctness tests
assert result types, rejection, resource bounds, and later-expression recovery;
benchmark timings remain informational. Raw statistics are retained under the
ignored `.benchmarks/` directory using the corresponding `sign-related` names.

## Compose explicit static color spaces, 2026-10-25

`pnpm bench` passed all 45 fixtures after adding two Compose space fixtures.
A focused `pnpm bench -t 'Compose'` run then measured both new cases on
Node 24.22.1, pnpm 12.15.0, Vitest 5.0.5, macOS arm64, Apple M1 Pro.
Other local validation was active during these samples; scheduling/GC variation
is visible in the p99. These numbers are informational, with no CI timing
threshold or claimed performance change.

| Fixture                                                                | Median (ms) | p99 (ms) |
| ---------------------------------------------------------------------- | ----------: | -------: |
| 1,200 RGB/HSL/HSV calls using Display P3, linear sRGB, and sRGB        |       7.291 |   19.937 |
| 1,200 calls rejected for integer overload, dynamic space, or Lab space |       4.100 |   68.073 |

Unit tests separately assert conversion, rejection, source range and bounded
recovery. Raw statistics are retained under ignored `.benchmarks/` files named
`compose-static-color-spaces.json` and `compose-unsupported-color-spaces.json`.

### Compose editing review, 2026-10-25

All 45 fixtures passed after the comment-scanning and editing review fixes.
The same environment ran this full batch alongside local validation; these
samples are informational and do not establish a change against the earlier
focused run.

| Fixture                                          | Median (ms) | p99 (ms) |
| ------------------------------------------------ | ----------: | -------: |
| 400 Compose and 400 Swift component constructors |       3.004 |    6.359 |
| 1,200 explicit-space RGB/HSL/HSV calls           |       6.437 |   22.845 |
| 1,200 unsupported color-space overloads          |       2.457 |    5.841 |

## Trigonometric and exponential CSS math, 2026-11-06

The focused command `pnpm bench benchmarks/color-detection.bench.ts -t 'scientific CSS math'`
passed all three new fixtures on Node 24.22.1, pnpm 12.18.0, Vitest 5.0.5,
macOS arm64. These local samples establish an informational baseline, with no
CI timing threshold or performance comparison to older runs.

| Fixture                                                                       | Median (ms) | p99 (ms) |
| ----------------------------------------------------------------------------- | ----------: | -------: |
| 400 rules with 1,200 complete trigonometric, exponential, and mix expressions |       8.285 |   12.366 |
| 300 expressions rejected for domains, tokens, or depth                        |       4.571 |    5.138 |
| 20,000 unclosed sqrt/pow starts followed by a valid color                     |       3.619 |    4.762 |

Raw results are retained under ignored `.benchmarks/` files named
`scientific-css-math.json`, `bounded-malformed-scientific-css-math.json`, and
`unclosed-scientific-css-math.json`. Unit tests separately verify evaluation,
rejection, resource limits, and recovery ranges.

## Document detection, 2026-12-14

Compared `a831dd7` with the optimized working tree on the same Apple M5 Pro,
macOS arm64, Node 26.13.1, pnpm 12.29.0 and Vitest 5.1.2. The four new
[document fixtures](../benchmarks/document-detection.bench.ts) use the default
strategy registry, a cancellation signal and overlap resolution. Each
measurement covers one complete in-memory document scan. File I/O, VS Code
activation and decoration rendering are outside the measurement.

Before the changes, individual detector timings on the TypeScript fixture
showed about 2.09 ms in Tailwind detection with zero matches. On the CSS
literal fixture, Tailwind detection took about 1.63 ms and variable detection
about 2.00 ms. Neither detector returned any matches there.

| Document                                  | Matches | Before p50 (ms) | After p50 (ms) | p50 change | Before p99 (ms) | After p99 (ms) |
| ----------------------------------------- | ------: | --------------: | -------------: | ---------: | --------------: | -------------: |
| 500 TypeScript statements without colors  |       0 |           2.188 |          0.116 |     -94.7% |           3.220 |          0.152 |
| 400 CSS rules with HEX and OKLCH literals |     800 |           4.371 |          0.748 |     -82.9% |           4.875 |          1.128 |
| 1,000 CSS rules with scoped variables     |   2,000 |          13.052 |          4.862 |     -62.8% |          13.989 |          5.649 |
| 500 HTML elements with Tailwind utilities |   1,500 |           3.894 |          1.911 |     -50.9% |           4.492 |          2.382 |

All four match arrays were equal across versions, including source ranges,
colors and ordering. Each benchmark also checks its expected match count
before timing.

### Changes and trade-offs

- Tailwind checks for a supported prefix and scans tokens before loading any
  theme. Repeated arbitrary values share one parsed color per scan. Opacity
  and ranges stay local to each utility.
- CSS variable detection skips documents without a possible call. Literal
  resolution selects one parser by syntax. After the first 256 work items,
  the resolver checks every 256 items whether 4 ms of processing have elapsed
  since the previous yield. Cancellation checks still run on each item.
- The CSS scanner visits calls in reverse closing order. A valid outer
  function suppresses repeated evaluation of its nested colors.
  Invalid parents leave their children eligible. Shorthand parsing separates
  leading whitespace from the 256-character value limit.

| Focused fixture                            | Runs per version | Before p50 (ms) | After p50 (ms) | Before p99 (ms) | After p99 (ms) |
| ------------------------------------------ | ---------------: | --------------: | -------------: | --------------: | -------------: |
| 20,000 variable declarations and uses      |                1 |         213.098 |        100.845 |         219.082 |        108.946 |
| 40,000 selector fragments before a utility |                1 |          59.990 |         11.557 |          65.312 |         12.336 |
| 64,000 spaces in an unterminated shorthand |                1 |          25.798 |          0.074 |          30.776 |          0.099 |
| 24 nested relative colors around a mix     |                3 |           1.213 |          0.119 |           1.578 |          0.151 |
| 500 elements with mixed Tailwind utilities |                3 |           5.665 |          2.982 |           6.372 |          3.517 |
| HEX and CSS function detectors alone       |                3 |           0.687 |          0.695 |           1.125 |          1.197 |
| Scientific CSS math                        |                3 |           4.401 |          4.205 |           5.220 |          4.749 |

The isolated literal detector median increased by 0.008 ms (+1.2%). The
scientific math median fell by 4.5%. In the first full optimized run,
the malformed and unclosed CSS comparison fixtures recorded p99 values
of 64.242 and 16.757 ms. Across three runs, their median p99 values were
6.582 and 0.823 ms respectively. The
[full CSV](./performance-2026-12-14.csv) retains increases and decreases.

### Reproduction

Use the same benchmark files and dependencies on both revisions. Copy
`benchmarks/document-detection.bench.ts` to the baseline checkout first.
Run `pnpm bench` separately for each version and save the JSON files from
`.benchmarks/` before repeating. The baseline measured the original 52
fixtures together and the four added fixtures separately. The optimized
version ran all 56 together. For the 19 rows marked with three runs, each
version also ran twice in focused batches. The remaining rows report the
first run per version. Use `pnpm bench -t 'document detection'` for just the
four document cases.

Each reported percentile is the median of that percentile across the
recorded runs. Percentage changes use unrounded milliseconds, computed as
`100 × (after / before − 1)`. Negative values indicate lower latency.
These local measurements are informational and impose no CI thresholds.
