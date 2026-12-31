// Rebuilds the pull request squares and the open source list in README.md.
// Run: GITHUB_TOKEN=$(gh auth token) node scripts/profile.mjs
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const USER = 'drdixit';
const OWN_ORGS = ['sharp-solutions-co']; // counted in the squares, left out of the open source list
const ROOT = new URL('../', import.meta.url);
const FONT = `font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"`;

// Merged, open and closed use the same colors GitHub gives those states.
const STATES = ['merged', 'open', 'closed'];
const THEMES = {
  light: { ink: '#1f2328', muted: '#59636e', merged: '#8250df', open: '#1a7f37', closed: '#cf222e' },
  dark: { ink: '#f0f6fc', muted: '#9198a1', merged: '#ab7df8', open: '#3fb950', closed: '#f85149' },
};

const CONCURRENCY = 4;
const MAX_ATTEMPTS = 3;
const escape = (s) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || (res.status < 500 && res.status !== 429) || attempt >= MAX_ATTEMPTS) return res;
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS) throw err;
    }
    await sleep(attempt * 1000);
  }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}

async function api(path) {
  const res = await fetchWithRetry(`https://api.github.com/${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
    },
  });
  if (!res.ok) throw new Error(`GitHub request failed (${res.status}): ${path}`);
  return res.json();
}

async function pullRequests() {
  const query = encodeURIComponent(`is:pr is:public author:${USER} -user:${USER}`);
  const items = [];
  // GitHub search returns at most 1000 results, 100 per page.
  for (let page = 1; page <= 10; page++) {
    const body = await api(`search/issues?per_page=100&page=${page}&q=${query}`);
    // A partial answer would publish wrong numbers, so keep the old page instead.
    if (body.incomplete_results) throw new Error('GitHub returned partial search results');
    items.push(...body.items);
    if (items.length >= body.total_count || !body.items.length) break;
  }
  return items.map((pr) => {
    const [owner, repo] = pr.repository_url.split('/').slice(-2);
    return { owner, repo, state: pr.pull_request.merged_at ? 'merged' : pr.state };
  });
}

const tally = (prs) => Object.fromEntries(STATES.map((s) => [s, prs.filter((pr) => pr.state === s).length]));
const inOrder = (n) => STATES.flatMap((s) => Array(n[s]).fill(s));
const square = (x, y, size, color) =>
  `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.max(1, Math.round(size / 5))}" fill="${color}"/>`;

function squares(n, total, c) {
  // Use the biggest squares that fit, so the grid stays the same size as it grows.
  const width = 206, height = 84;
  let cell = 21;
  while (cell > 4 && Math.floor(width / cell) * Math.floor(height / cell) < total) cell--;
  const rows = Math.floor(height / cell);
  const gap = cell > 9 ? 3 : 1;
  const grid = inOrder(n).map((s, i) => square(118 + Math.floor(i / rows) * cell, 4 + (i % rows) * cell, cell - gap, c[s]));
  const legend = STATES.map((s, i) => `${square(346, 9 + i * 28, 14, c[s])}
<text x="370" y="${22 + i * 28}" font-size="16" fill="${c.muted}"><tspan font-weight="700" fill="${c.ink}">${n[s]}</tspan> ${s}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="92" viewBox="0 0 460 92" ${FONT}>
<text x="0" y="52" font-size="58" font-weight="700" fill="${c.ink}">${total}</text>
<text x="2" y="78" font-size="16" fill="${c.muted}">pull requests</text>
${grid.join('')}
${legend.join('\n')}
</svg>
`;
}

function badge(org, c) {
  const perRow = 11, max = perRow * 2;
  const all = inOrder(org.n);
  const label = org.label.length > 18 ? `${org.label.slice(0, 17)}…` : org.label;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="44" viewBox="0 0 150 44" ${FONT}>
<clipPath id="a"><rect y="4" width="30" height="30" rx="7"/></clipPath>
<g clip-path="url(#a)"><rect y="4" width="30" height="30" fill="#fff"/><image y="4" width="30" height="30" href="${org.avatar}"/></g>
<rect x=".5" y="4.5" width="29" height="29" rx="6.5" fill="none" stroke="#808890" stroke-opacity=".35"/>
<text x="38" y="16" font-size="12.5" font-weight="600" fill="${c.ink}">${escape(label)}</text>
${all.slice(0, max).map((s, i) => square(38 + (i % perRow) * 10, 23 + Math.floor(i / perRow) * 10, 8, c[s])).join('')}
</svg>
`;
}

async function organizations(prs) {
  const owners = [...new Set(prs.map((pr) => pr.owner))].filter((owner) => !OWN_ORGS.includes(owner));
  const orgs = await mapConcurrent(owners, CONCURRENCY, async (owner) => {
    const theirs = prs.filter((pr) => pr.owner === owner);
    const n = tally(theirs);
    if (!n.merged && !n.open) return null; // nothing accepted or under review
    const profile = await api(`users/${owner}`);
    const image = await fetchWithRetry(`${profile.avatar_url}&s=80`);
    if (!image.ok) throw new Error(`Could not load the avatar for ${owner} (${image.status})`);
    const data = Buffer.from(await image.arrayBuffer()).toString('base64');
    return {
      owner,
      n,
      // A project owned by one person is better known by its own name.
      label: profile.type === 'User' ? theirs[0].repo : profile.name || owner,
      avatar: `data:${image.headers.get('content-type')};base64,${data}`,
    };
  });
  return orgs.filter(Boolean).sort((a, b) =>
    b.n.merged - a.n.merged || b.n.open - a.n.open || a.label.localeCompare(b.label, 'en'));
}

const describe = (n) => STATES.filter((s) => n[s]).map((s) => `${n[s]} ${s}`).join(', ');
const picture = (path, width, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="${path}-dark.svg"><img src="${path}-light.svg" width="${width}" alt="${escape(alt)}"></picture>`;
const link = (extra, content) =>
  `<a href="https://github.com/search?q=is%3Apr+author%3A${USER}+${extra}&type=pullrequests">${content}</a>`;

const prs = await pullRequests();
const n = tally(prs);
const orgs = await organizations(prs);

const readme = (await readFile(new URL('README.md', ROOT), 'utf8')).replaceAll('\r\n', '\n');
const block = /<!-- profile:start -->[\s\S]*<!-- profile:end -->/;
if (!block.test(readme)) throw new Error('README.md is missing its profile:start and profile:end markers');

// Everything is loaded by now, so a failed request can't leave a half-updated page.
await rm(new URL('assets/orgs/', ROOT), { recursive: true, force: true });
await mkdir(new URL('assets/orgs/', ROOT), { recursive: true });
for (const [theme, colors] of Object.entries(THEMES)) {
  await writeFile(new URL(`assets/prs-${theme}.svg`, ROOT), squares(n, prs.length, colors));
  for (const org of orgs) {
    await writeFile(new URL(`assets/orgs/${org.owner}-${theme}.svg`, ROOT), badge(org, colors));
  }
}
await writeFile(new URL('README.md', ROOT), readme.replace(block, () => `<!-- profile:start -->

${link(`-user%3A${USER}`, picture('assets/prs', 520, `${prs.length} pull requests: ${describe(n)}`))}

### Open source contributions

${orgs.map((org) => link(`user%3A${org.owner}`, picture(`assets/orgs/${org.owner}`, 150, `${org.label}: ${describe(org.n)}`))).join('\n')}

<!-- profile:end -->`));
console.log({ total: prs.length, ...n, organizations: orgs.map((org) => `${org.label} (${describe(org.n)})`) });
