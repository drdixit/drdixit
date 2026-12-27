// Draws the pull request git graph shown in README.md, one SVG per theme.
// Run: GITHUB_TOKEN=$(gh auth token) node scripts/pr-graph.mjs
import { mkdir, writeFile } from 'node:fs/promises';

const USER = 'drdixit';
const OUT = new URL('../assets/', import.meta.url);
const BASE = `is:pr author:${USER} -user:${USER}`;

// Merged, open and closed use the same colors GitHub gives those states.
const THEMES = {
  light: { ink: '#1f2328', muted: '#59636e', line: '#818b98', merged: '#8250df', open: '#1a7f37', closed: '#cf222e' },
  dark: { ink: '#f0f6fc', muted: '#9198a1', line: '#9198a1', merged: '#ab7df8', open: '#3fb950', closed: '#f85149' },
};

async function count(query) {
  const res = await fetch(`https://api.github.com/search/issues?per_page=1&q=${encodeURIComponent(query)}`, {
    headers: {
      accept: 'application/vnd.github+json',
      ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
    },
  });
  if (!res.ok) throw new Error(`GitHub search failed (${res.status}): ${await res.text()}`);
  const body = await res.json();
  // A partial count would publish a wrong number, so keep the old graph instead.
  if (body.incomplete_results) throw new Error(`GitHub returned a partial count for: ${query}`);
  return body.total_count;
}

const dot = (x, y, fill, r = 7) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

function graph(n, c) {
  const label = (x, y, value, text, anchor = 'middle') =>
    `<text x="${x}" y="${y}" font-size="18" text-anchor="${anchor}" fill="${c.muted}"><tspan font-size="27" font-weight="700" fill="${c.ink}">${value}</tspan> ${text}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="152" viewBox="0 0 460 152" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif">
<g fill="none" stroke-width="4" stroke-linecap="round">
<path d="M4 106H456" stroke="${c.line}"/>
<path d="M62 106C90 106 84 56 112 56H158C186 56 180 106 208 106" stroke="${c.merged}"/>
<path d="M226 106C254 106 248 56 276 56H305" stroke="${c.open}"/>
<circle cx="314" cy="56" r="8" stroke="${c.open}"/>
<path d="M344 106C372 106 366 56 394 56H414" stroke="${c.closed}"/>
<path d="M418 49l14 14M432 49l-14 14" stroke="${c.closed}"/>
</g>
${dot(22, 106, c.line)}${dot(62, 106, c.line)}${dot(208, 106, c.merged)}${dot(226, 106, c.line)}${dot(344, 106, c.line)}
${dot(112, 56, c.merged, 6)}${dot(135, 56, c.merged, 6)}${dot(158, 56, c.merged, 6)}${dot(280, 56, c.open, 6)}${dot(396, 56, c.closed, 6)}
${label(135, 32, n.merged, 'merged')}
${label(288, 32, n.open, 'open')}
${label(408, 32, n.closed, 'closed')}
${label(4, 144, n.total, 'pull requests', 'start')}
</svg>
`;
}

const [total, merged, open, closed] = await Promise.all([
  count(BASE),
  count(`${BASE} is:merged`),
  count(`${BASE} is:open`),
  count(`${BASE} is:closed is:unmerged`),
]);
const n = { total, merged, open, closed };

await mkdir(OUT, { recursive: true });
for (const [theme, colors] of Object.entries(THEMES)) {
  await writeFile(new URL(`pr-graph-${theme}.svg`, OUT), graph(n, colors));
}
console.log(n);
