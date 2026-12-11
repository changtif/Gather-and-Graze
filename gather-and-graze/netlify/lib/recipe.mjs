// Recipe import: fetch a recipe page and keep only the recipe.
// Most food blogs embed schema.org "Recipe" data (JSON-LD) for Google,
// so we read that instead of scraping the visible blog post.

const MAX_BYTES = 4 * 1024 * 1024;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// ---------- URL safety ----------

export function checkUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    throw new ImportError("That doesn't look like a web link.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new ImportError("Links need to start with http:// or https://");
  }
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privateHost =
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    /^(127|10|0)\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === "::1" ||
    /^f[cd][0-9a-f]{2}:/.test(h) ||
    /^fe80:/.test(h) ||
    !h.includes(".") && !h.includes(":");
  if (privateHost) throw new ImportError("That link can't be imported.");
  return u;
}

export class ImportError extends Error {}

// ---------- fetching ----------

export async function fetchPage(url, fetchImpl = fetch) {
  const u = checkUrl(url);
  let res;
  try {
    res = await fetchImpl(u.href, {
      headers: {
        "user-agent": UA,
        accept: "text/html,application/xhtml+xml",
        "accept-language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ImportError("We couldn't reach that site. Check the link and try again.");
  }
  if (!res.ok) {
    throw new ImportError(`That site said no (error ${res.status}). Some sites block importing.`);
  }
  // Redirects could land somewhere private; re-check the final address.
  if (res.url) checkUrl(res.url);
  const html = await readCapped(res);
  return { html, finalUrl: res.url || u.href };
}

async function readCapped(res) {
  if (!res.body || !res.body.getReader) return (await res.text()).slice(0, MAX_BYTES);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    chunks.push(value);
    if (total >= MAX_BYTES) {
      reader.cancel().catch(() => {});
      break;
    }
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c.subarray(0, Math.min(c.length, total - off)), off);
    off += c.length;
    if (off >= total) break;
  }
  return new TextDecoder("utf-8").decode(buf);
}

export async function importRecipe(url, fetchImpl = fetch) {
  const { html, finalUrl } = await fetchPage(url, fetchImpl);
  return parseRecipe(html, finalUrl);
}

// ---------- parsing ----------

export function parseRecipe(html, pageUrl) {
  const meta = readMeta(html);
  const node = findRecipeNode(readJsonLd(html));
  const host = safeHost(pageUrl);

  const out = {
    found: Boolean(node),
    title: "",
    image: "",
    description: "",
    ingredients: [],
    steps: [], // [{ text }] or [{ heading }]
    time: "",
    serves: "",
    category: "",
    site: "",
    sourceUrl: pageUrl,
  };

  if (node) {
    out.title = clean(node.name);
    out.image = pickImage(node.image, pageUrl);
    out.description = clean(node.description);
    out.ingredients = toList(node.recipeIngredient || node.ingredients).map(clean).filter(Boolean);
    out.steps = flattenSteps(node.recipeInstructions);
    out.time =
      formatDuration(node.totalTime) ||
      sumDurations(node.prepTime, node.cookTime) ||
      formatDuration(node.cookTime);
    out.serves = formatYield(node.recipeYield);
    out.category = clean(toList(node.recipeCategory)[0]);
    out.site = clean(node.publisher && (node.publisher.name || toList(node.publisher)[0]?.name));
  }

  out.title ||= meta["og:title"] || meta["twitter:title"] || readTitle(html);
  out.image ||= absolutize(meta["og:image"] || meta["og:image:url"] || meta["twitter:image"], pageUrl);
  out.description ||= meta["og:description"] || meta["description"] || "";
  out.site = meta["og:site_name"] || out.site || host;

  out.title = clip(clean(out.title), 160);
  out.description = clip(clean(out.description), 600);
  out.site = clip(clean(out.site), 80);
  if (!/^https?:\/\//.test(out.image)) out.image = "";
  return out;
}

function readJsonLd(html) {
  const blocks = [];
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1].trim().replace(/^<!--|-->$/g, "");
    try {
      blocks.push(JSON.parse(raw));
    } catch {
      // Some sites put raw newlines/tabs inside strings; try once more.
      try {
        blocks.push(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, " ")));
      } catch {}
    }
  }
  return blocks;
}

function isRecipe(n) {
  if (!n || typeof n !== "object") return false;
  const t = n["@type"];
  return Array.isArray(t) ? t.some((x) => /recipe$/i.test(String(x))) : /recipe$/i.test(String(t || ""));
}

function findRecipeNode(root) {
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const n = stack.shift();
    if (!n || typeof n !== "object" || seen.has(n)) continue;
    seen.add(n);
    if (Array.isArray(n)) {
      stack.push(...n);
      continue;
    }
    if (isRecipe(n)) return n;
    for (const k of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "item", "hasPart"]) {
      if (n[k]) stack.push(n[k]);
    }
  }
  return null;
}

function flattenSteps(v) {
  const out = [];
  const walk = (x) => {
    if (!x) return;
    if (typeof x === "string") {
      // A single blob of text: split into lines/sentences-ish paragraphs.
      const parts = decode(stripTags(x.replace(/<\/(p|li|br)\s*>|<br\s*\/?>/gi, "\n")))
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
      parts.forEach((t) => out.push({ text: clip(t, 1200) }));
      return;
    }
    if (Array.isArray(x)) return x.forEach(walk);
    const type = String(x["@type"] || "");
    if (/HowToSection/i.test(type) || (x.itemListElement && !x.text)) {
      const h = clean(x.name);
      if (h) out.push({ heading: clip(h, 160) });
      walk(x.itemListElement);
      return;
    }
    const t = clean(x.text || x.name || x.description);
    if (t) out.push({ text: clip(t, 1200) });
  };
  walk(v);
  return out.slice(0, 80);
}

function pickImage(img, base) {
  const list = toList(img);
  for (const i of list) {
    const u = typeof i === "string" ? i : i && (i.url || i.contentUrl || i["@id"]);
    const abs = absolutize(u, base);
    if (abs) return abs;
  }
  return "";
}

function readMeta(html) {
  const meta = {};
  const re = /<meta\s+[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const key = attr(tag, "property") || attr(tag, "name");
    const val = attr(tag, "content");
    if (key && val && !(key.toLowerCase() in meta)) meta[key.toLowerCase()] = decode(val);
  }
  return meta;
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? m[1] ?? m[2] ?? m[3] : "";
}

function readTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decode(m[1]) : "";
}

// ---------- small helpers ----------

function toList(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function stripTags(s) {
  return String(s).replace(/<[^>]*>/g, " ");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", frac12: "½", frac14: "¼", frac34: "¾", deg: "°", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", eacute: "é", egrave: "è", ntilde: "ñ", times: "×" };

function decode(s) {
  // Decode twice: some sites double-encode (&amp;#8217;).
  let out = String(s);
  for (let i = 0; i < 2; i++) {
    out = out
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
      .replace(/&([a-z]+\d*);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
  }
  return out;
}

function safeChar(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

function clean(v) {
  if (v == null || typeof v === "object") return "";
  return decode(stripTags(String(v))).replace(/\s+/g, " ").trim();
}

function clip(s, n) {
  s = String(s || "");
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

function absolutize(u, base) {
  if (!u || typeof u !== "string") return "";
  try {
    const abs = new URL(u.trim(), base);
    return /^https?:$/.test(abs.protocol) ? abs.href : "";
  } catch {
    return "";
  }
}

function safeHost(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function durationMinutes(iso) {
  if (typeof iso !== "string") return 0;
  const m = iso.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!m) return 0;
  const [, d = 0, h = 0, min = 0, s = 0] = m.map((x) => (x === undefined ? 0 : x));
  return Math.round(+d * 1440 + +h * 60 + +min + +s / 60);
}

function minutesText(total) {
  if (!total) return "";
  if (total < 60) return `${total} minutes`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h} hr${h > 1 ? "s" : ""}${m ? ` ${m} min` : ""}`;
}

export function formatDuration(iso) {
  return minutesText(durationMinutes(iso));
}

function sumDurations(a, b) {
  const t = durationMinutes(a) + durationMinutes(b);
  return durationMinutes(a) && durationMinutes(b) ? minutesText(t) : "";
}

function formatYield(v) {
  const list = toList(v).map((x) => clean(x)).filter(Boolean);
  if (!list.length) return "";
  // Prefer a descriptive value ("8 slices") over a bare number if both exist.
  const best = list.find((x) => /[a-z]/i.test(x)) || list[0];
  if (/^\d+(\s*-\s*\d+)?$/.test(best)) return `Serves ${best.replace(/\s+/g, "")}`;
  if (/^(serves|makes|yield)/i.test(best)) return best.charAt(0).toUpperCase() + best.slice(1);
  if (/servings?|people|persons?/i.test(best)) return `Serves ${best.replace(/\s*(servings?|people|persons?)\s*/i, "").trim() || best}`;
  return `Makes ${best}`;
}
