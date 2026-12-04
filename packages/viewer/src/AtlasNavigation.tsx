import { type RefObject, useLayoutEffect, useRef } from "react";
import type { Bundle } from "./bundle/data";
import type { Layer } from "./map/colors";
import type { View } from "./map/route";
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        ≋
      </span>
      Fogline
    </div>
  );
}
const names: Record<Layer, string> = {
  fog: "Evidence",
  surviving: "Surviving lines",
  risk: "Risk",
  churn: "Churn",
  ownership: "Ownership",
  share: "Added lines",
};
type ButtonRef = RefObject<HTMLButtonElement | null>;

export function AtlasMast({
  repo,
  searchButton,
  aboutButton,
  onSearch,
  onAbout,
}: {
  repo: Bundle["manifest"]["repo"];
  searchButton: ButtonRef;
  aboutButton: ButtonRef;
  onSearch: () => void;
  onAbout: () => void;
}) {
  return (
    <header className="mast">
      <Brand />
      <i className="mast-divider" />
      <div className="repo-lockup">
        <strong>{repo.name}</strong>
        <span>
          {repo.head.ref ?? "Detached HEAD"} <code>{repo.head.sha.slice(0, 7)}</code>
        </span>
      </div>
      <div className="mast-actions">
        <button
          type="button"
          className="search-trigger"
          ref={searchButton}
          aria-label="Search repository"
          onClick={onSearch}
        >
          <span className="magnifier" aria-hidden="true" />
          <span>Search repository</span>
          <kbd>/</kbd>
        </button>
        <button
          type="button"
          ref={aboutButton}
          className="info-trigger"
          aria-label="About this data"
          title="About this data"
          onClick={onAbout}
        >
          i
        </button>
      </div>
    </header>
  );
}

export function AtlasToolbar({
  crumbs,
  heading,
  changeFolder,
  layer,
  available,
  month,
  visibleView,
  onLayer,
  onView,
  guideButton,
  guideOpen,
  phone,
  onGuide,
}: {
  crumbs: { label: string; folder: string; range: string }[];
  heading: string;
  changeFolder: (path: string, range?: string) => void;
  layer: Layer;
  available: Layer[];
  month: string;
  visibleView: View;
  onLayer: (l: Layer) => void;
  onView: (v: View, button: HTMLButtonElement) => void;
  guideButton: ButtonRef;
  guideOpen: boolean;
  phone: boolean;
  onGuide: (button: HTMLButtonElement) => void;
}) {
  const crumbBar = useRef<HTMLElement>(null);
  const currentCrumb = crumbs.at(-1);
  useLayoutEffect(() => {
    const bar = crumbBar.current;
    if (!bar || !currentCrumb) return;
    // Keep the current location visible on entry and rotation. The remaining
    // ancestors stay reachable by swiping the trail or tabbing backwards.
    const showOverflow = () => {
      bar.toggleAttribute("data-scrolled", bar.scrollLeft > 1);
    };
    const revealCurrent = () => {
      bar.scrollLeft = bar.scrollWidth;
      showOverflow();
    };
    revealCurrent();
    const size = new ResizeObserver(revealCurrent);
    size.observe(bar);
    bar.addEventListener("scroll", showOverflow, { passive: true });
    return () => {
      size.disconnect();
      bar.removeEventListener("scroll", showOverflow);
    };
  }, [currentCrumb]);
  return (
    <div className="map-heading">
      <div>
        <nav className="breadcrumbs" aria-label="Folder path" ref={crumbBar}>
          {crumbs.map((crumb, i) => (
            <span key={JSON.stringify([crumb.folder, crumb.range])}>
              {i > 0 && <em>/</em>}
              <button
                type="button"
                aria-current={i === crumbs.length - 1 ? "location" : undefined}
                onClick={() => changeFolder(crumb.folder, crumb.range)}
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </nav>
        <h1>{heading}</h1>
      </div>
      <div className="map-settings">
        <label className="layer-select">
          <span>Layer</span>
          <select
            aria-label="Map layer"
            value={layer}
            onChange={(e) => onLayer(e.target.value as Layer)}
          >
            {available.map((l) => (
              <option value={l} key={l}>
                {!month
                  ? names[l]
                  : l === "share"
                    ? `Added lines · ${month}`
                    : `${names[l]} · present`}
              </option>
            ))}
          </select>
        </label>
        <div className="view-switch">
          {(["map", "files"] as const).map((v) => (
            <button
              type="button"
              key={v}
              aria-pressed={visibleView === v}
              onClick={(e) => onView(v, e.currentTarget)}
            >
              {v === "map" ? "Map" : "Files"}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="guide-trigger"
          ref={guideButton}
          aria-expanded={guideOpen}
          title="Look here first"
          onClick={(e) => onGuide(e.currentTarget)}
        >
          <span aria-hidden="true">☷</span>
          <span className="guide-label">{phone ? "Start here" : "Guide"}</span>
        </button>
      </div>
    </div>
  );
}
