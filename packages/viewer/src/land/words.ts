import type { GroundFacts, Tally } from "./ground";

/** A share as people say it. 0% and 100% are kept for none and all. */
export function percent(part: number, all: number): string {
  if (all <= 0 || part <= 0) return "0%";
  if (part >= all) return "100%";
  const rounded = Math.round((100 * part) / all);
  return rounded === 0 ? "<1%" : rounded === 100 ? ">99%" : `${rounded}%`;
}

/** The sentence at the top. `number` is set in bold, so it stands apart from the rest. */
export interface Sentence {
  before: string;
  number: string;
  after: string;
}
const plain = (text: string): Sentence => ({ before: text, number: "", after: "" });
export const spoken = (s: Sentence) => s.before + s.number + s.after;

export interface Circumstances {
  /** The facts are still on their way. */
  reading: boolean;
  /** The facts should have come and did not. */
  failed: boolean;
  /** They did not come because Kenmap no longer runs. */
  stopped?: boolean;
  /** The map was made with `--history none`. */
  withoutHistory: boolean;
}

/** One sentence that says what the picture shows. Each one is a fact that the bundle proves. */
export function sentence(facts: GroundFacts, when: Circumstances): Sentence {
  const [clear, haze, fog] = facts.total;
  const all = clear + haze + fog;
  if (all === 0) return plain("There is no text in this repository to draw.");
  if (when.reading)
    return plain("Still reading the history. The fog rolls in as soon as it is known.");
  if (when.stopped)
    return plain("Kenmap stopped before the history was read. Start it again to see the fog.");
  if (when.failed) return plain("The history could not be read, so this map shows no fog.");
  if (when.withoutHistory)
    return plain(
      "This map was made without the history, so it can’t say where the code came from.",
    );
  if (facts.source === "none")
    return plain("This map doesn’t hold the facts about where the code came from.");

  const share = (part: number, after: string): Sentence =>
    part === all
      ? { before: "", number: "All", after }
      : { before: "", number: percent(part, all), after };

  // Without dates nobody can say what is older than Copilot, only what carries a mark.
  if (facts.source === "counts") {
    const lost = facts.datesLost ? " The dates of the lines could not be read." : "";
    if (fog === 0)
      return plain(`No line of this code comes from a commit marked by an AI agent.${lost}`);
    const rest = fog < all ? " The rest carries no mark." : "";
    return share(fog, ` of this code came from commits marked by an AI agent.${rest}${lost}`);
  }
  // Fog leads as soon as it is a large part of the picture. Otherwise the larger of the two others leads.
  if (fog >= 0.2 * all || (fog >= clear && fog >= haze))
    return share(
      fog,
      ` of this code came from commits marked by an AI agent. None of it is cleared yet.`,
    );
  const marked = fog > 0 ? ` An AI agent marked the commits behind ${percent(fog, all)}.` : "";
  if (clear >= haze)
    return share(
      clear,
      ` of this code was last changed before GitHub Copilot came out.${marked || (haze > 0 ? " For the rest, nobody can tell." : "")}`,
    );
  if (haze === all)
    return plain("Nobody can tell whether an AI agent helped with any of this code.");
  return {
    before: "For ",
    number: percent(haze, all),
    after: ` of this code, nobody can tell whether an AI agent helped.${marked}`,
  };
}

/** The numbers beside a file or folder on the way down, such as "9,225 lines · 71% fog · 29% haze". */
export function details(lines: number, tally: Tally | null, withoutDates = false): string {
  const text = [`${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}`];
  if (tally)
    for (const [ground, name] of [
      [2, "fog"],
      [1, withoutDates ? "without a mark" : "haze"],
      [0, "clear"],
    ] as const)
      if (tally[ground] > 0) text.push(`${percent(tally[ground], lines)} ${name}`);
  return text.join(" · ");
}
