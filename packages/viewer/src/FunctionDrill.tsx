import { Fragment, useEffect, useId, useRef, useState } from "react";
import { inert } from "./inert";
import { drawEvidenceSwatch } from "./map/fog";
import type { ExerciseKind } from "./map/route";
import { SyntaxLine } from "./SyntaxLine";
import { type AlternateSource, liveDrillUrl, proofChanged } from "./useProofs";
import "./drill.css";

type SymbolRange = { name: string; start: number; end: number };
/** The server's prompt. `instruction` and `hint` are Fogline's own words;
 * every other text field comes from the repository and is shown as code. */
type Started = {
  id: string;
  prompt: {
    kind: string;
    symbol: string;
    instruction: string;
    snippet: string;
    context?: string;
    /** Statements to order, already shuffled. Empty for other kinds. */
    choices: string[];
    /** A past bug's lines, before the fix, for the learner to edit. */
    draft?: string;
    fix?: string;
    hint: string;
    trace?: string;
  };
  test: { path: string; selector: string | null };
};
type Grade = { passed: boolean; message: string; next_review?: string };
class LocalRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function post<T>(url: URL, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "Content-Type": "application/json",
      "X-Fogline-Drill": "1",
    },
    body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok)
    throw new LocalRequestError(
      value?.error || "The local grader could not finish.",
      response.status,
    );
  return value as T;
}

/** Add wrap opportunities at expression boundaries without editing copied code. */
function wrapExpression(text: string) {
  const tokens = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[.,=([]/gu;
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const part = match[0];
    parts.push(text.slice(end, match.index));
    if (part.startsWith('"') || part.startsWith("'")) {
      parts.push(
        part.length <= 18 ? (
          <span key={match.index} className="drill-literal">
            {part}
          </span>
        ) : (
          part
        ),
      );
    } else {
      parts.push(
        <Fragment key={match.index}>
          {part}
          <wbr />
        </Fragment>,
      );
    }
    end = match.index + part.length;
  }
  parts.push(text.slice(end));
  return parts;
}

function ExerciseExcerpt({ text, label }: { text: string; label: string }) {
  const [location, ...lines] = inert(text).split("\n");
  const code = lines.join("\n");
  const blank = code.indexOf("<?>");
  return (
    <figure className="drill-excerpt">
      <figcaption>
        <strong>{label}</strong> <code>{location}</code>
      </figcaption>
      <pre>
        <code>
          {blank < 0 ? (
            code
          ) : (
            <>
              {wrapExpression(code.slice(0, blank))}
              <mark>{"<?>"}</mark>
              {wrapExpression(code.slice(blank + 3))}
            </>
          )}
        </code>
      </pre>
    </figure>
  );
}

function ClearedSource({
  symbol,
  lines,
  language,
}: {
  symbol: SymbolRange;
  lines: string[];
  language: string;
}) {
  const fog = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (fog.current) drawEvidenceSwatch(fog.current, 0);
  }, []);
  const rows = [];
  for (let number = symbol.start; number <= Math.min(symbol.end, symbol.start + 2); number++) {
    const text = lines[number - 1];
    if (text !== undefined)
      rows.push(
        <code key={number}>
          <span className="cleared-line-number">{number}</span>
          <SyntaxLine text={text} language={language} />
        </code>,
      );
  }
  return (
    <figure className="cleared-source" aria-label="Practiced source">
      <pre>{rows}</pre>
      <span aria-hidden="true">
        <canvas ref={fog} width={480} height={96} />
      </span>
    </figure>
  );
}

function Exercise({
  bundleUrl,
  id,
  line,
  symbol,
  verified = false,
  known = false,
  alternate,
  sourceLines,
  language,
  onShowMap,
  preferredKind,
  showName = false,
  consumePractice,
}: {
  bundleUrl: URL;
  id: number;
  line: number;
  symbol?: SymbolRange | null;
  verified?: boolean;
  known?: boolean;
  alternate?: () => AlternateSource | undefined;
  sourceLines: string[];
  language: string;
  onShowMap?: () => void;
  preferredKind?: ExerciseKind;
  showName?: boolean;
  consumePractice?: (id: number, line: number) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [stage, setStage] = useState<
    "idle" | "preparing" | "answer" | "grading" | "passed" | "failed" | "unavailable" | "offline"
  >("idle");
  const [exercise, setExercise] = useState<Started | null>(null);
  // Statement positions in the order chosen, for an ordering exercise.
  const [order, setOrder] = useState<number[]>([]);
  // The typed value or the edited lines, for the other kinds.
  const [typed, setTyped] = useState("");
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState(false);
  const lastKind = useRef<string | undefined>(undefined);
  const title = useId();
  const endpoint = liveDrillUrl(bundleUrl, "start");
  useEffect(() => {
    const sheet = dialog.current;
    return () => {
      generation.current++;
      request.current?.abort();
      sheet?.close();
    };
  }, []);
  useEffect(() => {
    // Only the guide’s explicit Start exercise click creates this one-use
    // request. A shared file/line address simply opens its source.
    if (trigger.current && consumePractice?.(id, line)) trigger.current.click();
  }, [consumePractice, id, line]);
  useEffect(() => {
    // A stage change can remove the focused answer or retry button. Keep
    // keyboard focus in the open dialog when its replacement appears.
    if (
      stage !== "idle" &&
      dialog.current?.open &&
      !dialog.current.contains(document.activeElement)
    ) {
      heading.current?.focus();
    }
  }, [stage]);
  if (!symbol || !endpoint) return null;

  function close() {
    generation.current++;
    request.current?.abort();
    dialog.current?.close();
    setStage("idle");
  }
  function beginRequest() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    return { signal: controller.signal, version: ++generation.current };
  }
  async function start(kind?: string) {
    if (!endpoint) return;
    const { signal, version } = beginRequest();
    lastKind.current = kind;
    setStage("preparing");
    setExercise(null);
    setOrder([]);
    setTyped("");
    setMessage("");
    setHint(false);
    if (!dialog.current?.open) dialog.current?.showModal();
    try {
      const value = await post<Started>(endpoint, { file: id, line, kind }, signal);
      window.dispatchEvent(new Event(proofChanged));
      if (generation.current !== version) return;
      setExercise(value);
      setTyped(value.prompt.draft ?? "");
      setStage("answer");
    } catch (e) {
      if (generation.current !== version) return;
      setMessage(e instanceof Error ? e.message : "The local grader is unavailable.");
      setStage(e instanceof LocalRequestError && e.status === 422 ? "unavailable" : "offline");
    }
  }
  async function grade() {
    const url = liveDrillUrl(bundleUrl, "answer");
    if (!url || !exercise) return;
    const { signal, version } = beginRequest();
    setStage("grading");
    setMessage("");
    try {
      // A verdict, pass or fail, uses the function's one graded answer for
      // the day. An answer the server refuses before grading does not.
      const value = await post<Grade>(
        url,
        { id: exercise.id, answer: ordering ? order : typed },
        signal,
      );
      if (value.passed) window.dispatchEvent(new Event(proofChanged));
      if (generation.current !== version) return;
      setStage(value.passed ? "passed" : "failed");
      setMessage(
        value.passed && value.next_review
          ? `${value.message} Review it again on ${value.next_review} UTC.`
          : value.message,
      );
    } catch (e) {
      if (generation.current !== version) return;
      setStage("answer");
      setMessage(e instanceof Error ? e.message : "The test did not finish.");
    }
  }
  const kind = exercise?.prompt.kind;
  const ordering = kind === "parsons";
  const ready = ordering
    ? order.length === exercise?.prompt.choices.length
    : typed.trim().length > 0;
  const canPractice = verified || known;
  const fallback = stage === "unavailable" ? alternate?.() : undefined;
  function choose(index: number) {
    if (stage !== "answer") return;
    setMessage("");
    setOrder((previous) =>
      previous.includes(index) ? previous.filter((i) => i !== index) : [...previous, index],
    );
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="drill-trigger"
        onClick={() => start(preferredKind)}
        // The name tells apart the buttons a screen reader lists. It is
        // repository text, so its hidden characters are shown as escapes.
        aria-label={
          canPractice
            ? `Practice ${inert(symbol.name)}${verified ? " again" : ""} with a project test`
            : `Check for an exercise for ${inert(symbol.name)}`
        }
      >
        {verified
          ? "✓ Test passed · Practice again"
          : known
            ? "Practice this function"
            : "Check for an exercise"}
        {showName && (
          <>
            {" "}
            <code className="drill-callable">{inert(symbol.name)}()</code>
          </>
        )}
      </button>
      <dialog ref={dialog} className="function-drill" aria-labelledby={title} onCancel={close}>
        <header>
          <div>
            <small>
              <code>{inert(symbol.name)}</code> · lines {symbol.start}–{symbol.end}
            </small>
            <h2 id={title} ref={heading} tabIndex={-1}>
              {stage === "passed"
                ? "Project test passed"
                : stage === "failed"
                  ? "Project test failed"
                  : stage === "offline"
                    ? "Local grader unavailable"
                    : stage === "unavailable"
                      ? "Exercise unavailable"
                      : stage === "preparing"
                        ? "Checking the project test"
                        : ordering
                          ? "Put the statements in order"
                          : kind === "refix"
                            ? "Repair the historical bug"
                            : "Predict the test result"}
            </h2>
          </div>
          <button type="button" onClick={close} aria-label="Close exercise">
            ×
          </button>
        </header>
        {stage === "preparing" && (
          <>
            <p role="status">
              Checking that the project test passes on the original code and catches a change.
            </p>
            <details className="drill-context">
              <summary>Read the function while the test runs</summary>
              <ExerciseExcerpt
                label="Pinned source"
                text={[
                  `Lines ${symbol.start}–${Math.min(symbol.end, symbol.start + 39)}`,
                  ...sourceLines.slice(symbol.start - 1, Math.min(symbol.end, symbol.start + 39)),
                  ...(symbol.end > symbol.start + 39 ? [`… through line ${symbol.end}`] : []),
                ].join("\n")}
              />
            </details>
          </>
        )}
        {(stage === "unavailable" || stage === "offline") && <p role="status">{message}</p>}
        {fallback && (
          <p>
            From the reading guide ·{" "}
            <a href={fallback.href} onClick={close}>
              Open <code>{inert(fallback.symbol)}()</code>
            </a>
            <br />
            <small>
              <code>{inert(fallback.path)}</code>
            </small>
          </p>
        )}
        {stage === "offline" && (
          <button type="button" onClick={() => start(lastKind.current)}>
            Retry project test
          </button>
        )}
        {stage === "passed" && (
          <div className="drill-cleared">
            <ClearedSource symbol={symbol} lines={sourceLines} language={language} />
            <p role="status">{message}</p>
            {kind === "predict" && exercise && (
              <ExerciseExcerpt
                text={exercise.prompt.snippet.replace("<?>", () => typed.trim())}
                label="Passing assertion"
              />
            )}
            {kind === "refix" && exercise?.prompt.context && (
              <ExerciseExcerpt text={exercise.prompt.context} label="Passing regression test" />
            )}
            <button
              type="button"
              onClick={() => {
                close();
                onShowMap?.();
              }}
            >
              {onShowMap ? "Show on map" : "Return to code"}
            </button>
          </div>
        )}
        {stage === "failed" && (
          <div className="drill-failed">
            <p role="status">{message}</p>
            <button type="button" onClick={close}>
              Return to code
            </button>
          </div>
        )}
        {exercise && (stage === "answer" || stage === "grading") && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && stage === "answer") grade();
            }}
          >
            <p>{exercise.prompt.instruction}</p>
            <ExerciseExcerpt
              text={exercise.prompt.snippet}
              label={kind === "predict" ? "Project test" : "Function"}
            />
            {exercise.prompt.context && (
              <details className="drill-context">
                <summary>
                  {kind === "predict" ? "Read the function" : "Read the regression test"}
                </summary>
                <ExerciseExcerpt
                  text={exercise.prompt.context}
                  label={kind === "predict" ? "Function" : "Project test"}
                />
              </details>
            )}
            {ordering && (
              <fieldset className="drill-choices" aria-label="Select statements in order">
                {exercise.prompt.choices.map((choice, i) => (
                  <button
                    // Positions are the answer, and the statements never move.
                    // biome-ignore lint/suspicious/noArrayIndexKey: see above
                    key={i}
                    type="button"
                    aria-pressed={order.includes(i)}
                    disabled={stage === "grading"}
                    onClick={() => choose(i)}
                  >
                    <span>{order.includes(i) ? order.indexOf(i) + 1 : "·"}</span>
                    <code>{inert(choice)}</code>
                  </button>
                ))}
              </fieldset>
            )}
            {kind === "predict" && (
              <label className="drill-typed">
                <span>
                  Value at <mark>{"<?>"}</mark>
                </span>
                <input
                  type="text"
                  value={typed}
                  maxLength={400}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  disabled={stage === "grading"}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setMessage("");
                  }}
                />
              </label>
            )}
            {kind === "refix" && (
              <label className="drill-typed">
                <span>
                  Lines at […]
                  {exercise.prompt.fix && (
                    <>
                      , as they were before commit <code>{inert(exercise.prompt.fix)}</code>
                    </>
                  )}
                </span>
                <textarea
                  value={typed}
                  rows={Math.min(14, (exercise.prompt.draft ?? "").split("\n").length + 1)}
                  maxLength={8192}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  wrap="off"
                  disabled={stage === "grading"}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setMessage("");
                  }}
                />
              </label>
            )}
            <footer>
              <button
                className="drill-grade"
                type="submit"
                disabled={stage === "grading" || !ready}
              >
                {stage === "grading" ? "Running test…" : "Check with project test"}
              </button>
              <button type="button" onClick={() => setHint(!hint)} aria-expanded={hint}>
                Hint
              </button>
              {ordering && order.length > 0 && (
                <button type="button" onClick={() => setOrder([])} disabled={stage === "grading"}>
                  Reset order
                </button>
              )}
              {kind === "refix" && typed !== (exercise.prompt.draft ?? "") && (
                <button
                  type="button"
                  onClick={() => setTyped(exercise.prompt.draft ?? "")}
                  disabled={stage === "grading"}
                >
                  Restore the original lines
                </button>
              )}
            </footer>
            {hint && (
              <p>
                {exercise.prompt.hint}
                {exercise.prompt.trace && (
                  <>
                    {" "}
                    <code>{inert(exercise.prompt.trace)}</code>
                  </>
                )}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            <small className="drill-test">
              Graded by <code>{inert(exercise.test.path)}</code>
            </small>
          </form>
        )}
        {(stage === "answer" || stage === "unavailable") && (
          <details className="drill-types">
            <summary>Choose an exercise type</summary>
            <button type="button" onClick={() => start("parsons")}>
              Order statements
            </button>
            <button type="button" onClick={() => start("predict")}>
              Predict a test
            </button>
            <button type="button" onClick={() => start("refix")}>
              Repair a past bug
            </button>
          </details>
        )}
      </dialog>
    </>
  );
}

export function FunctionDrill(props: Parameters<typeof Exercise>[0]) {
  return <Exercise key={`${props.bundleUrl.href}:${props.id}:${props.symbol?.start}`} {...props} />;
}
