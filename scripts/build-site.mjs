// Builds the website into _site/: copies site/ as it is, and turns site/docs/*.md into pages.
// Docs pages are Markdown with a small front matter block (title, nav, order), plus two extras:
//   ## Heading {#id}           sets the heading's id
//   ![alt](src){.a .b}         adds classes to an image
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "site");
const out = path.join(root, "_site");
const repo = "https://github.com/projik/Just-the-BA";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function frontMatter(text, file) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error(`${file}: missing front matter`);
  const meta = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!meta.title) throw new Error(`${file}: front matter needs a title`);
  return { meta: { ...meta, order: Number(meta.order ?? 99), nav: meta.nav || meta.title }, body: text.slice(m[0].length) };
}

/** Turn the two extras into HTML before marked sees them, leaving code blocks alone. */
function extras(md) {
  let fenced = false;
  return md
    .split("\n")
    .map((line) => {
      if (/^```/.test(line)) fenced = !fenced;
      if (fenced) return line;
      const h = /^(#{1,6}) (.+?)(?: \{#([\w-]+)\})?\s*$/.exec(line);
      if (h) {
        const html = marked.parseInline(h[2]);
        const n = h[1].length;
        return `<h${n} id="${h[3] ?? slug(html)}">${html}</h${n}>\n`;
      }
      return line.replace(/!\[([^\]]*)\]\(([^)\s]+)\)\{([^}]+)\}/g, (_, alt, url, cls) => {
        const classes = cls.split(/\s+/).filter(Boolean).map((c) => c.replace(/^\./, ""));
        return `<img src="${esc(url)}" alt="${esc(alt)}" class="${esc(classes.join(" "))}" loading="lazy">`;
      });
    })
    .join("\n");
}

marked.use({
  renderer: {
    table(token) {
      // Tables scroll on their own on a narrow screen instead of widening the page.
      return `<div class="table-wrap">${marked.Renderer.prototype.table.call(this, token)}</div>`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const ext = /^https?:/.test(href) && !href.startsWith("https://projik.github.io/");
      return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ""}${ext ? ' rel="noopener"' : ""}>${text}</a>`;
    },
  },
});

function layout({ page, pages, html }) {
  const i = pages.indexOf(page);
  const prev = pages[i - 1];
  const next = pages[i + 1];
  const nav = pages
    .map((p) => `<li><a href="${p.out}"${p === page ? ' aria-current="page"' : ""}>${esc(p.meta.nav)}</a></li>`)
    .join("\n        ");
  const pager = [
    prev ? `<a class="pager-prev" href="${prev.out}"><small>Previous</small>${esc(prev.meta.nav)}</a>` : "<span></span>",
    next ? `<a class="pager-next" href="${next.out}"><small>Next</small>${esc(next.meta.nav)}</a>` : "<span></span>",
  ].join("\n      ");
  const title = page.out === "index.html" ? "Derek docs" : `${page.meta.title} · Derek docs`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.meta.description ?? `How to set up and use Derek: ${page.meta.title}.`)}">
<link rel="icon" href="../assets/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@700;800&family=Nunito+Sans:opsz,wght@6..12,400;6..12,600;6..12,700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="../assets/site.css">
</head>
<body class="docs-body">

<header class="docs-top band">
  <div class="wrap">
    <nav class="nav" aria-label="Main">
      <a class="brand" href="../"><img src="../assets/derek.svg" alt="" width="40" height="40">Derek <span class="brand-sub">docs</span></a>
      <div class="nav-links">
        <a href="../#how">How it works</a>
        <a href="../#download">Download</a>
        <a href="${repo}">GitHub</a>
      </div>
    </nav>
  </div>
</header>

<div class="band docs-band">
  <div class="wrap docs-grid">
    <nav class="docs-nav" aria-label="Docs">
      <p class="docs-nav-title">Docs</p>
      <ul>
        ${nav}
      </ul>
    </nav>
    <main class="doc">
${html}
      <nav class="pager" aria-label="Pages">
      ${pager}
      </nav>
      <p class="edit"><a href="${repo}/edit/HEAD/site/docs/${page.file}">Suggest a change to this page</a></p>
    </main>
  </div>
</div>

<footer class="band foot">
  <div class="wrap">
    <p>Derek is free and open source, under the MIT licence.</p>
    <nav aria-label="Footer"><a href="../">Home</a><a href="./">Docs</a><a href="${repo}">GitHub</a><a href="${repo}/issues">Report a problem</a></nav>
  </div>
</footer>

</body>
</html>
`;
}

rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true, filter: (f) => !f.endsWith(".md") });

const docsDir = path.join(src, "docs");
const pages = readdirSync(docsDir)
  .filter((f) => f.endsWith(".md"))
  .map((file) => ({ file, out: file.replace(/\.md$/, ".html"), ...frontMatter(readFileSync(path.join(docsDir, file), "utf8"), file) }))
  .sort((a, b) => a.meta.order - b.meta.order || a.file.localeCompare(b.file));

mkdirSync(path.join(out, "docs"), { recursive: true });
const known = new Set(pages.map((p) => p.out));
const problems = [];
for (const page of pages) {
  const html = marked.parse(extras(page.body));
  // Catch links to docs pages that don't exist, and anchors that aren't on the page.
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    const m = /^([\w-]+\.html)?(?:#([\w-]+))?$/.exec(href);
    if (!m || (!m[1] && !m[2])) continue;
    const target = m[1] ?? page.out;
    if (!known.has(target)) problems.push(`${page.file}: no page ${target}`);
    else if (m[2]) {
      const t = pages.find((p) => p.out === target);
      t.ids ??= new Set([...marked.parse(extras(t.body)).matchAll(/id="([\w-]+)"/g)].map((x) => x[1]));
      if (!t.ids.has(m[2])) problems.push(`${page.file}: no #${m[2]} on ${target}`);
    }
  }
  writeFileSync(path.join(out, "docs", page.out), layout({ page, pages, html }));
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Built _site/ with ${pages.length} docs pages.`);
