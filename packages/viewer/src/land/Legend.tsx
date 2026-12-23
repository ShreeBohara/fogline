import type { GroundFacts } from "./ground";
import { percent } from "./words";

/** What the ground shows, with a small picture and the share of each. */
export function Legend({ facts, reading }: { facts: GroundFacts; reading: boolean }) {
  const { source, total } = facts;
  const all = total[0] + total[1] + total[2];
  // If nobody knows where the lines came from, the ground is bare. Its green must not say "clear".
  const bare = {
    look: "clear",
    name: "Bare ground",
    share: "",
    text: "Where these lines came from is not known",
    short: "not known",
  };
  const share = (lines: number) =>
    reading || source === "none" || all === 0 ? "" : percent(lines, all);
  const usual = [
    // Without dates nobody can say which lines are older than Copilot, so none is called clear.
    source === "counts"
      ? null
      : {
          look: "clear",
          name: "Clear",
          share: share(total[0]),
          text: "Last changed before GitHub Copilot came out",
          short: "before Copilot",
        },
    {
      look: "haze",
      name: "Haze",
      share: share(total[1]),
      text:
        source === "counts"
          ? "No agent mark. Nobody can tell"
          : "Changed since then, no agent mark. Nobody can tell",
      short: "can’t tell",
    },
    {
      look: "fog",
      name: "Fog",
      share: share(total[2]),
      text: "From a commit marked by an AI agent",
      short: "agent’s mark",
    },
    {
      look: "sun",
      name: "Sun",
      share: "",
      text: "You passed an exercise on it",
      short: "you passed",
    },
  ].filter((kind) => kind !== null);
  const kinds = source === "none" && !reading ? [bare] : usual;
  return (
    <ul aria-label="What the ground shows">
      {kinds.map((kind) => (
        <li key={kind.look} data-words>
          <span className={`land-patch ${kind.look}`} />
          <div>
            <b>
              {kind.name} <span>{kind.share}</span>
            </b>
            <small>{kind.text}</small>
            <em aria-hidden="true">{kind.short}</em>
          </div>
        </li>
      ))}
    </ul>
  );
}
