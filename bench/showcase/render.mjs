import { copyFile, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { withServer } from "./server.mjs";

const { chromium } = createRequire(new URL("../../packages/viewer/package.json", import.meta.url))(
  "playwright",
);
const fmt = new Intl.NumberFormat("en-US");
const htmlEscape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
function info(repo) {
  return `${fmt.format(repo.files)} tracked files`;
}
function section(repo) {
  const name = htmlEscape(repo.name),
    slug = repo.slug,
    dir = `maps/${slug}/`;
  return `<article>
    <a class="map-link" href="${dir}" aria-labelledby="name-${slug}">
      <div class="cover"><img loading="lazy" src="${dir}fingerprint.jpg" alt="" width="980" height="470"></div>
      <div class="caption"><h2 id="name-${slug}">${name}</h2><span aria-hidden="true" class="arrow">↗</span></div>
    </a>
    <p class="description">${htmlEscape(repo.description)}</p>
    <div class="details"><span>${info(repo)}</span><details><summary>Share assets</summary>
    <div class="assets"><a href="${dir}social.png" download="${slug}-fogline.png">Social card <small>PNG</small></a>
    <a href="${dir}badge.svg" download="${slug}-fogline.svg">README badge <small>SVG</small></a>
    <a href="https://github.com/${repo.upstream}/tree/${repo.head}">Snapshot <code>${repo.head.slice(0, 8)}</code></a></div>
    </details></div></article>`;
}
function practiceSection(repos) {
  const examples = repos.filter((repo) => repo.practice);
  return `<details class="practice"><summary>Practice with a project test</summary>
    <p>With the pinned repositories and local grader installed, run one command from your Fogline checkout. It opens the function in your browser. Choose <strong>Practice this function</strong> to start its test.</p>
    <ul>${examples
      .map(
        ({ name, slug, practice: p }) => `<li>
      <small>${htmlEscape(name)} · <code>${htmlEscape(p.symbol)}</code></small>
      <h3>${htmlEscape(p.title)}</h3><p>${htmlEscape(p.description)}</p>
      <code class="practice-command">node bench/showcase/practice.mjs ${htmlEscape(slug)}</code>
    </li>`,
      )
      .join("")}</ul>
    <p>First time? Build Fogline, set up the pinned repositories, and run <code>fogline drill-setup</code>. <a href="https://github.com/ShreeBohara/fogline/blob/main/bench/showcase/README.md#practice-in-your-browser">Local setup guide</a></p>
  </details>`;
}
function indexPage(repos) {
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Repository atlas · Fogline</title>
  <link rel="stylesheet" href="gallery.css">
</head>
  <body><a class="skip" href="#maps">Skip to maps</a><main><header><span class="wordmark">Fogline</span><span>Map gallery</span></header>
  <div class="intro"><h1>Repository atlas</h1><p>Explore ${repos.length} open-source repositories. Dark, hatched areas have little recorded evidence of human engagement.</p></div>
  ${practiceSection(repos)}
  <div id="maps" tabindex="-1" class="grid">${repos.map(section).join("\n")}</div>
  <footer>Each map is pinned to a Git revision. These exports include paths, symbols and attribution data. Source text stays in the repository.</footer>
  </main></body></html>`;
}
function badge(repo) {
  const label = htmlEscape(`Fogline · ${info(repo)}`),
    count = htmlEscape(`${fmt.format(repo.files)} files`);
  const width = 72 + count.length * 7 + 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}" width="${width}" height="24">
  <title>${label}</title>
  <rect width="${width}" height="24" rx="4" fill="#dce3cf"/>
  <path d="M4 0h68v24H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4" fill="#263d39"/>
  <g font-family="Verdana, sans-serif" font-size="12">
    <text x="13" y="16.5" fill="#fff">Fogline</text>
    <text x="82" y="16.5" fill="#263d39">${count}</text>
  </g></svg>`;
}
function social(repo, image) {
  return `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#eef0e6;color:#21372f;font-family:Georgia,serif;width:1200px;height:630px;padding:36px 50px 32px;display:flex;flex-direction:column}
.brand{font:600 25px Georgia,serif}
h1{font:72px/.98 Georgia,serif;letter-spacing:-3px;margin:18px 0 24px}
img{width:100%;min-height:0;flex:1;object-fit:cover;border:1px solid #435e50}
footer{display:flex;justify-content:space-between;margin-top:16px;font:21px system-ui,sans-serif}code{font-size:21px}</style>
  <div class="brand">Fogline · Repository atlas</div><h1>${htmlEscape(repo.name)}</h1><img src="${htmlEscape(image)}" alt=""><footer><span>${info(repo)}</span><code>${repo.head.slice(0, 12)}</code></footer>`;
}
export async function render(out, repos, site) {
  await copyFile(new URL("./gallery.css", import.meta.url), join(out, "gallery.css"));
  await writeFile(join(out, "index.html"), indexPage(repos));
  await withServer(out, async (base) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1200, height: 630 },
        colorScheme: "light",
        reducedMotion: "reduce",
      });
      for (const repo of repos) {
        const dir = join(out, "maps", repo.slug),
          route = `maps/${repo.slug}/`;
        await page.goto(base + route);
        await page.waitForFunction(() => window.__fogline?.ready && window.__fogline.cells > 0);
        const guide = page.locator(".guide-trigger");
        if ((await guide.getAttribute("aria-expanded")) === "true") await guide.click();
        await page.mouse.move(0, 0);
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
        await page.locator(".map-stage").screenshot({
          path: join(dir, "fingerprint.jpg"),
          quality: 87,
          type: "jpeg",
          style: ".map-controls {visibility: hidden}",
        });
        await page.setContent(social(repo, `${base + route}fingerprint.jpg`), {
          waitUntil: "load",
        });
        await page.screenshot({ path: join(dir, "social.png") });
        await writeFile(join(dir, "badge.svg"), badge(repo));
        const file = join(dir, "index.html");
        const mapURL = site ? new URL(route, site).href : null;
        const imageURL = site ? new URL(`${route}social.png`, site).href : "social.png";
        const title = `${htmlEscape(repo.name)} · Fogline atlas`;
        const metadata = `<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${htmlEscape(repo.description)}">
<meta property="og:image" content="${htmlEscape(imageURL)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Evidence map of ${htmlEscape(repo.name)} at ${repo.head.slice(0, 12)}">${mapURL ? `<meta property="og:url" content="${htmlEscape(mapURL)}">` : ""}`;
        const html = await readFile(file, "utf8");
        await writeFile(
          file,
          html.replace("<title>Fogline</title>", `<title>${title}</title>\n    ${metadata}`),
        );
      }
    } finally {
      await browser.close();
    }
  });
}
