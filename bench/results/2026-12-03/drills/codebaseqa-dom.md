# CodebaseQA DOM exercise diagnostic

**Fogline issued zero of the five sampled TypeScript exercises after running the project's DOM tests.** Four distinct project tests passed their baselines on the temporary images. Two functions executed in the bug-hunt test. Only one produced the target marker in the selected assertion's failure, and its generated statement swap still passed. The [healthy 110-function CodebaseQA result](reliability.md) remains a measurement of the original grader. [Recorded framework outcomes and CLI declines](codebaseqa-dom.json)

| Sample rank | Source function and start line | What the existing tests demonstrated |
| ---: | --- | --- |
| 36 | `ChallengeView.tsx:213` · `handleSubmit` | The test clicks Submit. Throwing in this event handler caused its later assertion to fail, but the assertion failure omitted the target marker. The CLI declined it. |
| 38 | `ChallengeView.tsx:400` · `FillBlankChallenge` | The test renders a bug hunt. Throwing in the fill-blank component left the test passing. |
| 81 | `ChallengeView.tsx:206` · `BugHuntChallenge` | Baseline passed, and the target probe failed the test with its marker. The actual generated wrong statement order still passed. |
| 106 | `ChallengeView.tsx:305` · `CodeTraceChallenge` | Throwing in the code-trace component left the bug-hunt test passing. |
| 116 | `lesson-view.tsx:183` · `handleRegenerate` | All three selected tests passed with a throw in this handler. They render the lesson, load file content, or generate a quiz. None uses the Regenerate action. |

One additional check isolated what the bug-hunt test does protect. Changing the displayed line number from `idx + 1` to `idx` failed it. Changing the submit handler's argument from `selectedLine` to `selectedLine - 1` also failed it. Fresh containers with the pinned source restored passed after each edit. Every run executed the same single test, with digest `fb381b44ea2ac67d55133a0ab2d36178006848a89de2c4208e2de5df4876840a`. These were two manually constructed diagnostic edits. The issued-exercise count remains zero.

## Environment

The application and test code came from CodebaseQA revision `f857867f16f3cd2ca38a6f2d84b23b328bddae47`. The diagnostic loaded its checked-in `apps/web/vitest.config.ts`, React plugin, jsdom environment, global test APIs, source alias and `src/test-setup.ts` matcher setup. Each selector ran in a fresh read-only container with no network, host mounts or privileges. The suite's own test doubles ran as written. Vitest 4 uses a space in the full name passed to `-t`. The diagnostic kept the selector anchored and checked the emitted case identity.

The first temporary profile installed these direct dependencies from the project's frozen pnpm lock using pnpm 10.28.2 with install scripts disabled. It resolved 246 packages, including Vitest 4.0.18, Vite 7.3.1, React and React DOM 19.2.3, jsdom 28.0.0, `@vitejs/plugin-react` 5.1.3, Testing Library DOM 10.4.1, Testing Library React 16.3.2, `@testing-library/jest-dom` 6.9.1, `framer-motion` 12.33.0, `lucide-react` 0.563.0, `react-markdown` 10.1.0, `canvas-confetti` 1.9.4 and `clsx` 2.1.1. The original lesson suite also needed Mermaid during import resolution, despite declaring a test double for its diagram child. A second diagnostic layer installed Mermaid 11.12.2 and the matching packages from the same lock. No application service was necessary.

| Local image | Docker-reported disk size | Increase in image-inspect bytes over original |
| --- | ---: | ---: |
| `fogline-grader:v1` | 662 MB | 0 |
| `fogline-grader:codebaseqa-dom-diagnostic` | 851 MB | 25,793,357 |
| `fogline-grader:codebaseqa-lesson-diagnostic` | 1.01 GB | 56,146,240 |

The added unpacked dependency layers were 163 MB for the DOM stack and 128 MB for the separate Mermaid installation. Fogline kept its shipped grader at `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598`. The temporary diagnostic images were removed after recording these results.

## Checking the record

From the Fogline root, run this command to display each of the five CLI outcomes and each underlying framework run. The recorded selectors, edits, results and case digests can also be compared directly with the four pinned tests in `apps/web/src/components/learning/`.

```sh
python3 -c 'import json; p=json.load(open("bench/results/2026-12-03/drills/codebaseqa-dom.json")); print(*p["cli"],sep="\n"); print(*p["framework_runs"],sep="\n")'
```
