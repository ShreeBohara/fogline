# ADR-0011: Four kinds of ground on the map

Status: proposed · 2026-12-22

## Context

The new map shows a repository as land seen from the air, and every line of code is a piece of it. The ground has to say something about each line that Kenmap can stand behind. Git offers two facts about a line: whether the commit that last changed it carries an agent's mark, and when that commit was made. Neither of them says who thought of the line.

## Decision

| Ground | Fact behind it | Words on screen |
|---|---|---|
| Fog | The line's commit is agent-attributed | From a commit marked by an AI agent |
| Clear | Otherwise, when that commit is known and has a readable date before 2021-06-29, 00:00 UTC | Last changed before GitHub Copilot came out |
| Haze | Everything else: no agent mark since that day, a bot since that day, a commit whose date git cannot read, or an unknown commit behind the edge of a shallow clone | Changed since then, no agent mark. Nobody can tell |
| Sun | A passed exercise that still counts covers the line | You passed an exercise on it |

**The date** is 2021-06-29, the day GitHub announced the technical preview of Copilot. Before that day, few people had an assistant that writes whole lines, so the lack of a mark hardly matters. After it, a missing mark says nothing, because an agent can leave none.

**"Last changed before" is a fact, "written by a person" is not.** Git records the first, and `git blame` repeats it for anyone who doubts it. The second is a conclusion. Generators, templates and copied code existed long before 2021, and a line can be old and still not be understood by anyone. So the map never says that a person wrote a line.

**The committer's date counts**, not the author's. The author's date can be years older than the day on which the text reached this history, and it survives a rebase that changed the text. With the committer's date a line can look newer than it is. The error then adds haze and does not clear ground. A line looks older than it is only when a clock was wrong or someone set the date, as `git rebase --committer-date-is-author-date` does.

**A date that git cannot read is haze.** `land.json` gives it as 0, which as a number is before 2021. Clear ground is a claim about a date, and here there is none. An agent's mark still makes the line fog, because the mark does not depend on the date.

**The rule lives in the viewer.** The engine writes a class and a day for the commits into `land.json`, and the date that divides them. It rounds each date down to the start of the day in UTC: the rule needs no more, and exact times in a published map would show when people work. Another rule then needs no new scan. [The file and its caveats](../specs/land.md)

## Options considered

| Option | Why not |
|---|---|
| Two kinds: agent-attributed and everything else | A line from 2008 and an unmarked line from last week would look the same, and nearly all of Django would be one colour. |
| Call old lines "written by a person" | Nothing in git shows it. |
| ChatGPT's release (2022-11-30) as the date | Copilot had been in use for more than a year by then. The earlier date claims less. |
| Read `.git-blame-ignore-revs` | It would clear more ground in Django: 79.4% instead of 61.4% of the lines in a sample of 70 files. It needs git's fuzzy matching of reformatted lines, which is hard to explain and to test. The words "last changed" stay true without it. It can follow later. |

## Evidence

- `python3 bench/reformat-commits.py bench/repos/django` prints the two shares above. They depend on the sample.
- In the four benchmark repositories the class and the day of all 116,863 sampled lines match `git blame`. The command is in the [spec](../specs/land.md#checks).
- [GitHub's announcement of the preview](https://github.blog/news-insights/product-news/introducing-github-copilot-ai-pair-programmer/), dated 2021-06-29.

## Consequences

- The map can show every line with a claim that anyone can check.
- A project that reformats its code turns clear ground into haze.
- So does a file that is split in two: git pairs only one of the new files with the old one, and the lines of the other look new.
- Unmarked agent work before the date shows as clear ground. Unmarked agent work after it shows as haze and never as fog.
- We would revisit the date if people read clear ground as "safe" or "human".
