// Generates the animated SVG cards in /assets from live GitHub data (profile photo included).
// Run: GITHUB_TOKEN=xxx node scripts/generate.mjs   (works offline too, using data/fallback.json)
import fs from "node:fs";

const USER = "theatiff";
const PROJECTS = ["theatiff", "Retro-Arcade", "Perform-Predict", "Resumify"];
const INTRO = "I'm Atif Khan, an M.Tech student in Artificial Intelligence & Machine Learning, passionate about building intelligent applications and exploring new technologies.";
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

const LANG = { // [glyph, colour, glyph colour]
  JavaScript: ["JS", "#f1e05a"], "Jupyter Notebook": ["Jp", "#f37726"], Java: ["Jv", "#d9822b"], HTML: ["5", "#e34c26"],
  Python: ["Py", "#3d8fd1"], TypeScript: ["TS", "#3178c6"], CSS: ["#", "#a855f7"], "C++": ["C+", "#f34b7d"], C: ["C", "#9ca3af"],
  Markdown: ["M", "#38bdf8"], Shell: ["$", "#4ade80"],
};
const lc = (l) => (LANG[l] || ["?", "#22d3ee"])[1];

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
function wrap(s, max, lines = 9) {
  const out = []; let cur = "";
  for (const w of String(s).split(/\s+/)) {
    if ((cur + " " + w).trim().length > max) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = clip(out[lines - 1].replace(/[.…]+$/, "") + "…", max + 1); }
  return out;
}
const b64 = (buf, mime) => `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
const fileUri = (p) => (p && fs.existsSync(p) ? b64(fs.readFileSync(p), "image/png") : null);

/* ---------- data ---------- */
const data = JSON.parse(fs.readFileSync("data/fallback.json", "utf8"));
data.avatar = fileUri("data/avatar.png") || fileUri("data/avatar-fallback.png"); // optional own photo, else stand-in; the live GitHub photo replaces both
data.projects.forEach((p) => (p.thumb = fileUri(p.thumb)));

async function gh(path) {
  const r = await fetch(`https://api.github.com${path}`, {
    headers: { "User-Agent": "theatiff-cards", Accept: "application/vnd.github+json", ...(TOKEN && { Authorization: `Bearer ${TOKEN}` }) },
  });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}
const attempt = async (label, fn) => { try { await fn(); console.log("ok  ", label); } catch (e) { console.warn("skip", label, "-", e.message); } };

await attempt("profile + GitHub photo", async () => {
  const u = await gh(`/users/${USER}`);
  data.name = u.name || data.name; data.location = u.location || data.location; data.bio = u.bio || data.bio;
  data.followers = u.followers; data.repoCount = u.public_repos; data.since = new Date(u.created_at).getUTCFullYear();
  const img = await fetch(u.avatar_url + (u.avatar_url.includes("?") ? "&" : "?") + "s=460");
  if (!img.ok) throw new Error("avatar " + img.status);
  data.avatar = b64(await img.arrayBuffer(), img.headers.get("content-type") || "image/png");
});
await attempt("repos, stars, languages", async () => {
  const repos = (await gh(`/users/${USER}/repos?per_page=100&sort=pushed`)).filter((r) => !r.fork);
  data.stars = repos.reduce((a, r) => a + r.stargazers_count, 0);
  const bytes = {};
  for (const r of repos.slice(0, 30)) {
    try { const l = await gh(`/repos/${USER}/${r.name}/languages`); for (const [k, v] of Object.entries(l)) bytes[k] = (bytes[k] || 0) + v; } catch {}
  }
  const total = Object.values(bytes).reduce((a, b) => a + b, 0);
  if (total) data.languages = Object.entries(bytes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, v]) => ({ name, pct: Math.max(1, Math.round((v / total) * 100)) }));
});
await attempt("project cards", async () => {
  const out = [];
  for (const name of PROJECTS) {
    const r = await gh(`/repos/${USER}/${name}`);
    let thumb = fileUri(`assets/thumbs/${name.toLowerCase()}.png`); // 1. your own image always wins
    if (!thumb) try { // 2. the repo's custom social-preview image
      const html = await (await fetch(`https://github.com/${USER}/${name}`, { headers: { "User-Agent": "theatiff-cards" } })).text();
      const m = html.match(/<meta property="og:image" content="([^"]+)"/);
      if (m && m[1].includes("repository-images.githubusercontent.com")) {
        const im = await fetch(m[1]); const buf = await im.arrayBuffer();
        if (im.ok && buf.byteLength < 450000) thumb = b64(buf, im.headers.get("content-type") || "image/png");
      }
    } catch {}
    if (!thumb && r.homepage) try { // 3. a screenshot of the live website set on the repo
      const url = /^https?:/.test(r.homepage) ? r.homepage : "https://" + r.homepage;
      const im = await fetch(`https://image.thum.io/get/width/640/crop/400/noanimate/${url}`);
      const buf = await im.arrayBuffer(), type = im.headers.get("content-type") || "";
      if (im.ok && type.startsWith("image/") && buf.byteLength > 4000 && buf.byteLength < 700000) thumb = b64(buf, type);
    } catch {}
    out.push({ name: r.name, desc: r.description || "No description yet.", lang: r.language, stars: r.stargazers_count, forks: r.forks_count, pushed: r.pushed_at, thumb });
  }
  data.projects = out;
});
await attempt("contributions", async () => {
  if (!TOKEN) throw new Error("GITHUB_TOKEN not set");
  const year = new Date().getUTCFullYear();
  const q = `query($l:String!,$f:DateTime!){user(login:$l){y:contributionsCollection(from:$f){contributionCalendar{totalContributions}} c:contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`;
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "theatiff-cards" },
    body: JSON.stringify({ query: q, variables: { l: USER, f: `${year}-01-01T00:00:00Z` } }),
  });
  const j = await r.json(); if (!j.data) throw new Error(JSON.stringify(j.errors || j));
  data.year = year;
  data.contributionsYear = j.data.user.y.contributionCalendar.totalContributions;
  const weeks = j.data.user.c.contributionCalendar.weeks;
  const days = weeks.flatMap((w) => w.contributionDays);
  let best = 0, run = 0;
  for (const d of days) { run = d.contributionCount ? run + 1 : 0; best = Math.max(best, run); }
  let cur = 0, i = days.length - 1;
  if (days[i] && !days[i].contributionCount) i--; // today may not have activity yet
  for (; i >= 0 && days[i].contributionCount; i--) cur++;
  data.currentStreak = cur; data.bestStreak = best;
  data.weeks = weeks.slice(-52).map((w) => w.contributionDays.map((d) => d.contributionCount));
});
if (!data.weeks) { // offline stand-in: quiet history, recent burst ending with the current streak
  let s = 11; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const n = 52 * 7, cells = Array(n).fill(0);
  for (let k = 0; k < 120; k++) if (rnd() < 0.5) cells[n - 1 - k] = Math.ceil(rnd() * 8);
  for (let k = 0; k < data.currentStreak; k++) cells[n - 1 - k] = 6;
  cells[n - 1 - data.currentStreak] = 0;
  data.weeks = Array.from({ length: 52 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}
const rarity = data.stars >= 200 ? "LEGENDARY" : data.stars >= 50 ? "EPIC" : data.stars >= 10 ? "RARE" : "COMMON";

/* ---------- shared SVG pieces ---------- */
const FONT = "'Segoe UI','Helvetica Neue',Arial,sans-serif";
const MONO = "'JetBrains Mono','SFMono-Regular',Consolas,'Courier New',monospace";
const NEON = ["#a855f7", "#38bdf8", "#4ade80", "#f472b6"]; // purple, blue, green, pink
const INK = "#07080f", LABEL = "#7dd3fc", DIM = "#8b93b8", TEAL = "#2dd4bf";

const defs = (W, H) => {
  const gx = Math.round(W * 0.8), gy = Math.round(H * 0.35);
  const stops = [...NEON, NEON[0]].map((c, i) => `<stop offset="${i / 4}" stop-color="${c}"/>`).join("");
  return `<defs>
  <linearGradient id="neon" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${gx}" y2="${gy}" spreadMethod="repeat">${stops}
    <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="${gx} ${gy}" dur="9s" repeatCount="indefinite"/>
  </linearGradient>
  <filter id="glow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="5"/></filter>
</defs>`;
};
const sway = (amp = 5, dur = 7) => `<animateTransform attributeName="transform" type="translate" values="${-amp} 0;${amp} 0;${-amp} 0" keyTimes="0;.5;1" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1" dur="${dur}s" repeatCount="indefinite"/>`;
const svg = (W, H, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" font-family="${FONT}"><title>${esc(title)}</title>${defs(W, H)}${body}</svg>`;
// panel with the animated neon border
const panel = (W, H, title, body) => svg(W, H, title, `
<rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="none" stroke="url(#neon)" stroke-width="5" opacity=".4" filter="url(#glow)"/>
<rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="${INK}"/>${body}
<rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="22" fill="none" stroke="url(#neon)" stroke-width="3"/>`);
const label = (x, y, t, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size || 11}" font-family="${MONO}" font-weight="700" letter-spacing="2.4" text-anchor="${o.anchor || "start"}" fill="${o.fill || LABEL}">${esc(t)}</text>`;
const star = (x, y, s = 1, c = "#fbbf24") => `<path transform="translate(${x} ${y}) scale(${s})" d="M0-9 2.6-3 9-2.4 4.2 1.9 5.6 8.2 0 4.9-5.6 8.2-4.2 1.9-9-2.4-2.6-3Z" fill="${c}"/>`;
const fork = (x, y, c = "#a5b4fc") => `<path transform="translate(${x} ${y})" d="M1 0a2 2 0 100 4 2 2 0 000-4zM9 0a2 2 0 100 4 2 2 0 000-4zM1 4v2c0 2 2 3 4 3s4-1 4-3V4M5 9v4" fill="none" stroke="${c}" stroke-width="1.3"/>`;
const langIcon = (x, y, name, s = 20) => {
  const [g, c] = LANG[name] || ["?", "#22d3ee"];
  return `<g transform="translate(${x} ${y})"><rect width="${s}" height="${s}" rx="5" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-width="1.4"/><text x="${s / 2}" y="${s * 0.69}" text-anchor="middle" font-size="${s * 0.46}" font-weight="800" font-family="${MONO}" fill="${c}">${esc(g)}</text></g>`;
};
const photo = (x, y, w, h, href, yAlign = "YMin") => `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMid${yAlign} slice" href="${href}" xlink:href="${href}"/>`;

/* ---------- 1. hero: holo card + stats ---------- */
function hero() {
  const W = 840, H = 452, cx = 64, cy = 36, cw = 336, ch = 380, px = cx + cw / 2, py = cy + ch;
  const langs = data.languages.slice(0, 3).map((l, i) => {
    const y = 326 + i * 28;
    return `${langIcon(cx + 24, y, l.name, 20)}<text x="${cx + 54}" y="${y + 15}" font-size="14" font-weight="700" fill="#e5e7eb" font-family="${MONO}">${esc(clip(l.name, 18))}</text>${label(cx + cw - 24, y + 15, `${l.pct} PWR`, { size: 10.5, anchor: "end", fill: DIM })}`;
  }).join("");
  const stat = (i, v, l) => {
    const x = 470 + (i % 2) * 170, y = 214 + Math.floor(i / 2) * 92;
    return `<rect x="${x}" y="${y}" width="158" height="80" rx="12" fill="#0d1020" stroke="#1d2340"/><text x="${x + 18}" y="${y + 40}" font-size="32" font-weight="800" font-family="${MONO}" fill="${TEAL}">${esc(v)}</text>${label(x + 18, y + 62, l, { size: 9.5, fill: DIM })}`;
  };
  const rot = (a) => `${a} ${px} ${py}`;
  return svg(W, H, "Atif Khan holo card and GitHub statistics", `
<defs>
  <clipPath id="hc"><rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="24"/></clipPath>
  <clipPath id="hf"><rect x="${cx + 24}" y="${cy + 62}" width="${cw - 48}" height="188" rx="14"/></clipPath>
  <linearGradient id="gloss" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".20"/><stop offset=".42" stop-color="#fff" stop-opacity=".05"/><stop offset=".43" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="sweep" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".3"/></linearGradient>
</defs>
<rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="26" fill="${INK}" stroke="#13162a" stroke-width="2"/>
<!-- card is pinned at its bottom centre; the top leans gently left and right -->
<g>
  <animateTransform attributeName="transform" type="rotate" values="${rot(-1.6)};${rot(1.6)};${rot(-1.6)}" keyTimes="0;.5;1" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1" dur="8s" repeatCount="indefinite"/>
  <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="24" fill="none" stroke="url(#neon)" stroke-width="9" opacity=".35" filter="url(#glow)"/>
  <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="24" fill="#0b0e1c"/>
  <text x="${cx + 24}" y="${cy + 46}" font-size="25" font-weight="800" fill="#fff">${esc(data.name)}</text>
  ${star(cx + cw - 46, cy + 38, 0.8)}<text x="${cx + cw - 34}" y="${cy + 43}" font-size="13" font-weight="700" font-family="${MONO}" fill="#fbbf24">${data.stars}</text>
  <g clip-path="url(#hf)">${photo(cx + 24, cy + 62, cw - 48, 188, data.avatar)}</g>
  <rect x="${cx + 24}" y="${cy + 62}" width="${cw - 48}" height="188" rx="14" fill="none" stroke="#fff" stroke-opacity=".14"/>
  ${label(cx + 24, cy + 278, `${rarity} · ${data.repoCount} REPOS · SINCE ${data.since}`, { size: 9.5 })}
  ${langs}
  <g clip-path="url(#hc)">
    <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" fill="url(#gloss)"/>
    <g><animateTransform attributeName="transform" type="translate" values="100 0;640 0;640 0" keyTimes="0;.4;1" calcMode="spline" keySplines=".4 0 .2 1;0 0 1 1" dur="7s" repeatCount="indefinite"/>
      <rect x="0" y="${cy - 30}" width="90" height="${ch + 60}" fill="url(#sweep)" transform="skewX(-20)"/></g>
  </g>
  <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="24" fill="none" stroke="url(#neon)" stroke-width="5"/>
  <rect x="${cx + 3}" y="${cy + 3}" width="${cw - 6}" height="${ch - 6}" rx="21" fill="none" stroke="url(#edge)" stroke-width="1.5"/>
</g>
${label(470, 96, "COLLECTOR'S EDITION · 2026", { size: 11.5 })}
<text x="468" y="152" font-size="46" font-weight="800" fill="#fff">@${USER}</text>
<text x="470" y="184" font-size="16" fill="${DIM}">M.Tech student · AI &amp; ML</text>
${stat(0, fmt(data.stars), "STARS")}${stat(1, fmt(data.followers), "FOLLOWERS")}${stat(2, fmt(data.contributionsYear), "CONTRIBUTIONS")}${stat(3, String(data.currentStreak), "DAY STREAK")}`);
}

/* ---------- 2. collector profile card ---------- */
function profile() {
  const W = 840, H = 224;
  const lines = wrap(INTRO, 62, 3).map((l, i) => `<text x="64" y="${116 + i * 23}" font-size="15" font-weight="600" fill="#9aa4c7">${esc(l)}</text>`).join("");
  return panel(W, H, "Collector profile card", `
${label(64, 54, "COLLECTOR CARD")}
<text x="64" y="94" font-size="32" font-weight="800" fill="#fff">${esc(data.name)}</text>
${lines}
${label(64, 196, `${data.location} · ${data.followers} followers · ${data.repoCount} repositories · ★ ${data.stars} stars`.toUpperCase(), { size: 10, fill: LABEL })}
<g transform="translate(748 112)"><defs><clipPath id="av"><circle r="62"/></clipPath></defs>
  <circle r="70" fill="${INK}" stroke="url(#neon)" stroke-width="5"/>${photo(-62, -62, 124, 124, data.avatar).replace("<image", '<image clip-path="url(#av)"')}</g>`);
}

/* ---------- 3. project cards ---------- */
function projects() {
  const W = 410, H = 200;
  const latest = [...data.projects].sort((a, b) => new Date(b.pushed || 0) - new Date(a.pushed || 0))[0]?.name;
  data.projects.forEach((p, i) => {
    const hasThumb = !!p.thumb, tw = 130;
    const desc = wrap(p.desc, hasThumb ? 27 : 50, 3).map((l, k) => `<text x="30" y="${96 + k * 18}" font-size="12" font-weight="600" fill="#9aa4c7">${esc(l)}</text>`).join("");
    const chip = p.lang ? `${langIcon(112, 152, p.lang, 18)}<text x="136" y="165" font-size="10.5" font-weight="700" font-family="${MONO}" fill="${LABEL}">${esc(clip(p.lang, 12))}</text>` : "";
    const badge = p.name === latest && p.pushed ? `<g transform="translate(${W - 26} 24)"><rect x="-70" width="70" height="20" rx="10" fill="#4ade80" fill-opacity=".14" stroke="#4ade80"/><circle cx="-55" cy="10" r="3.2" fill="#4ade80"><animate attributeName="opacity" values="1;.3;1" dur="2.4s" repeatCount="indefinite"/></circle><text x="-31" y="14" text-anchor="middle" font-size="9" font-weight="800" font-family="${MONO}" letter-spacing="1.4" fill="#4ade80">LATEST</text></g>` : "";
    const body = `
${label(30, 44, `CARD ${String(i + 1).padStart(2, "0")}`, { size: 10 })}${badge}
<text x="30" y="72" font-size="17" font-weight="800" fill="#fff">${esc(clip(p.name, 24))}</text>
${desc}
${hasThumb ? `<clipPath id="th"><rect x="${W - 30 - tw}" y="88" width="${tw}" height="74" rx="8"/></clipPath><g clip-path="url(#th)"><rect x="${W - 30 - tw}" y="88" width="${tw}" height="74" fill="#101426"/>${photo(W - 30 - tw, 88, tw, 74, p.thumb, "YMid")}</g><rect x="${W - 30 - tw}" y="88" width="${tw}" height="74" rx="8" fill="none" stroke="#fff" stroke-opacity=".12"/>` : ""}
${star(37, 160, 0.7, "#94a3b8")}<text x="48" y="165" font-size="11" font-weight="700" font-family="${MONO}" fill="${DIM}">${fmt(p.stars)}</text>
${fork(74, 153, "#94a3b8")}<text x="90" y="165" font-size="11" font-weight="700" font-family="${MONO}" fill="${DIM}">${fmt(p.forks)}</text>
${chip}`;
    fs.writeFileSync(`assets/project-${p.name.toLowerCase()}.svg`, panel(W, H, `${p.name} project card`, body));
  });
}

/* ---------- 4. powers ---------- */
function powers() {
  const W = 840, H = 300, L = data.languages.slice(0, 5), max = Math.max(...L.map((l) => l.pct), 1);
  const rows = L.map((l, i) => {
    const y = 84 + i * 38, w = Math.max(10, (l.pct / max) * 470);
    return `${langIcon(64, y - 3, l.name, 24)}<text x="102" y="${y + 14}" font-size="14" font-weight="800" font-family="${MONO}" fill="#fff">${esc(l.name)}</text>
<rect x="270" y="${y + 1}" width="470" height="16" rx="8" fill="#1a1e33"/><rect x="270" y="${y + 1}" width="${w}" height="16" rx="8" fill="${lc(l.name)}"/>
<text x="776" y="${y + 14}" text-anchor="end" font-size="12" font-weight="700" font-family="${MONO}" fill="${DIM}">${l.pct}%</text>`;
  }).join("");
  return panel(W, H, "Powers: most used languages", `${label(64, 54, "POWERS")}${rows}`);
}

/* ---------- 5. season: compact full-year contribution activity (snake-style cells) ---------- */
function season() {
  const W = 840, M = 40, gap = 3, cols = data.weeks.length, cs = (W - 2 * M - (cols - 1) * gap) / cols, oy = 78;
  const gridH = 7 * (cs + gap) - gap, sy = oy + gridH + 26, H = Math.round(sy + 64 + 30);
  const flat = data.weeks.flat(), mx = Math.max(...flat, 1);
  const lvl = (n) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / mx) * 4)));
  const colors = ["#161a2c", "#4c35b0", "#7c3aed", "#4ade80", "#22d3ee"];
  const cells = data.weeks.map((w, x) => w.map((n, y) => `<rect x="${(M + x * (cs + gap)).toFixed(1)}" y="${(oy + y * (cs + gap)).toFixed(1)}" width="${cs.toFixed(1)}" height="${cs.toFixed(1)}" rx="2.5" fill="${colors[lvl(n)]}"/>`).join("")).join("");
  const bw = (W - 2 * M - 2 * 16) / 3;
  const stat = (i, l, v, c) => `<g transform="translate(${M + i * (bw + 16)} ${sy})"><rect width="${bw}" height="64" rx="12" fill="#0d1020" stroke="${c}" stroke-opacity=".55"/>${label(20, 26, l, { size: 9.5, fill: DIM })}<text x="20" y="52" font-size="24" font-weight="800" fill="#fff">${esc(v)}</text></g>`;
  return panel(W, H, "Season: contribution activity", `${label(M, 54, "SEASON · LAST 12 MONTHS")}${cells}${stat(0, "CURRENT STREAK", `${data.currentStreak} days`, "#4ade80")}${stat(1, "BEST STREAK", `${data.bestStreak} days`, "#f472b6")}${stat(2, "CONTRIBUTIONS THIS YEAR", String(data.contributionsYear), "#38bdf8")}`);
}

/* ---------- write ---------- */
fs.mkdirSync("assets", { recursive: true });
for (const f of fs.readdirSync("assets")) if (f.startsWith("project-")) fs.unlinkSync("assets/" + f); // drop cards for removed projects
fs.writeFileSync("assets/hero.svg", hero());
fs.writeFileSync("assets/profile.svg", profile());
projects();
fs.writeFileSync("assets/powers.svg", powers());
fs.writeFileSync("assets/season.svg", season());
console.log("done:", fs.readdirSync("assets").join(", "));
