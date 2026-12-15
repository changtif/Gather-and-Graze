// The cookbook API. Storage is passed in so it can run on Netlify Blobs in
// production and an in-memory map in tests.
//
// Keys in the store:
//   books/<bookId>/meta              { id, title, subtitle, createdAt, ownerHash }
//   books/<bookId>/recipes/<recipeId> { ...recipe, tokenHash }
//   imports/<sha(url)>               cached import result (1 day)

import { importRecipe, checkUrl, ImportError } from "./recipe.mjs";

const MAX_RECIPES = 300;
const IMPORT_TTL_MS = 24 * 60 * 60 * 1000;
const LIMITS = { title: 120, subtitle: 200, name: 60, description: 600, tips: 600 };
// Keep in sync with SECTIONS in public/app.js.
export const SECTIONS = ["Appetizers", "Entrées", "Desserts", "Other"];
const pickSection = (v) => (SECTIONS.includes(v) ? v : "Other");
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_COMMENTS = 500;
const COMMENT_LIMIT = 1000;
const PHOTO_URL = /^\/api\/photos\/([A-Za-z0-9]{6,32})\/([A-Za-z0-9]{6,40})$/;

export function createHandler({ store, fetchImpl = fetch, now = () => Date.now() }) {
  async function cachedImport(url) {
    const key = `imports/${await sha(url.trim())}`;
    const hit = await store.get(key, { type: "json" });
    if (hit && now() - hit.at < IMPORT_TTL_MS) return hit.data;
    const data = await importRecipe(url, fetchImpl);
    await store.setJSON(key, { at: now(), data });
    return data;
  }

  async function loadBook(id) {
    if (!/^[A-Za-z0-9]{6,32}$/.test(id || "")) return null;
    return store.get(`books/${id}/meta`, { type: "json" });
  }

  async function listRecipes(id) {
    const { blobs } = await store.list({ prefix: `books/${id}/recipes/` });
    const rows = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
    return rows.filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
  }

  async function loadRecipe(id, rid) {
    if (!/^[A-Za-z0-9]{6,40}$/.test(rid || "") || !(await loadBook(id))) return null;
    return store.get(`books/${id}/recipes/${rid}`, { type: "json" });
  }

  async function listComments(id, rid) {
    const { blobs } = await store.list({ prefix: `books/${id}/comments/${rid}/` });
    const rows = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
    return rows.filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
  }

  async function commentCounts(id) {
    const prefix = `books/${id}/comments/`;
    const { blobs } = await store.list({ prefix });
    const counts = {};
    for (const b of blobs) {
      const rid = b.key.slice(prefix.length).split("/")[0];
      counts[rid] = (counts[rid] || 0) + 1;
    }
    return counts;
  }

  async function allowed(req, book, recipe) {
    const key = req.headers.get("x-key");
    if (!key) return false;
    const h = await sha(key);
    return h === book.ownerHash || (recipe && h === recipe.tokenHash);
  }

  // A recipe typed in by hand: one ingredient per line, steps separated by lines.
  function ownData(b, bookId) {
    const lines = (v, max, each) =>
      String(v ?? "")
        .split(/\r?\n/)
        .map((x) => x.replace(/^\s*(?:[-*•]\s*|\d+[.)]\s+)/, "").trim())
        .filter(Boolean)
        .slice(0, max)
        .map((x) => x.slice(0, each));
    const image = String(b.image || "");
    const m = image.match(PHOTO_URL);
    return {
      found: true,
      image: m && m[1] === bookId ? image : "",
      ingredients: lines(b.ingredients, 80, 300),
      steps: lines(b.steps, 60, 1200).map((t) => (/^#\s*/.test(t) ? { heading: t.replace(/^#\s*/, "").slice(0, 160) } : { text: t })),
      time: text(b.time, 40),
      serves: text(b.serves, 40),
      category: "",
      site: "",
    };
  }

  async function deletePhoto(url, bookId) {
    const m = String(url || "").match(PHOTO_URL);
    if (m && m[1] === bookId) await store.delete(`photos/${m[1]}/${m[2]}`);
  }

  const routes = [
    ["POST", /^\/api\/import$/, async (req) => {
      const { url } = await body(req);
      return json(await cachedImport(url));
    }],

    ["POST", /^\/api\/books$/, async (req) => {
      const b = await body(req);
      const title = text(b.title, LIMITS.title);
      if (!title) return json({ error: "Give your cookbook a name." }, 400);
      const id = randomId(10);
      const ownerKey = randomId(32);
      const book = {
        id,
        title,
        subtitle: text(b.subtitle, LIMITS.subtitle),
        createdAt: now(),
        ownerHash: await sha(ownerKey),
      };
      await store.setJSON(`books/${id}/meta`, book);
      return json({ book: publicBook(book), ownerKey }, 201);
    }],

    ["GET", /^\/api\/books\/([^/]+)$/, async (req, id) => {
      const book = await loadBook(id);
      if (!book) return json({ error: "We couldn't find that cookbook." }, 404);
      const [recipes, counts] = await Promise.all([listRecipes(id), commentCounts(id)]);
      return json({
        book: publicBook(book),
        recipes: recipes.map((r) => ({ ...publicRecipe(r), commentCount: counts[r.id] || 0 })),
      });
    }],

    ["PATCH", /^\/api\/books\/([^/]+)$/, async (req, id) => {
      const book = await loadBook(id);
      if (!book) return json({ error: "We couldn't find that cookbook." }, 404);
      if (!(await allowed(req, book))) return json({ error: "Only the cookbook's creator can rename it." }, 403);
      const b = await body(req);
      if (b.title !== undefined) book.title = text(b.title, LIMITS.title) || book.title;
      if (b.subtitle !== undefined) book.subtitle = text(b.subtitle, LIMITS.subtitle);
      await store.setJSON(`books/${id}/meta`, book);
      return json({ book: publicBook(book) });
    }],

    ["POST", /^\/api\/books\/([^/]+)\/recipes$/, async (req, id) => {
      const book = await loadBook(id);
      if (!book) return json({ error: "We couldn't find that cookbook." }, 404);
      const b = await body(req);
      const own = b.kind === "own";
      const link = String(b.link || "").trim();
      if (!own || link) checkUrl(link);
      const title = text(b.title, LIMITS.title);
      const description = text(b.description, LIMITS.description);
      if (!title) return json({ error: "Please add a title." }, 400);
      if (!description) return json({ error: "Please add a short description." }, 400);
      const typed = own ? ownData(b, id) : null;
      if (own && !typed.ingredients.length && !typed.steps.length) {
        return json({ error: "Please add the ingredients or the steps." }, 400);
      }

      const existing = await store.list({ prefix: `books/${id}/recipes/` });
      if (existing.blobs.length >= MAX_RECIPES) {
        return json({ error: `This cookbook is full (${MAX_RECIPES} recipes).` }, 400);
      }

      // Import on the server so saved recipe data always comes from the link.
      let data = null;
      if (!own) {
        try {
          data = await cachedImport(link);
        } catch (e) {
          data = null; // Still save it as a "recipe link" card.
        }
      }

      const token = randomId(32);
      const recipe = {
        id: `${now().toString(36)}${randomId(6)}`,
        createdAt: now(),
        title,
        name: text(b.name, LIMITS.name),
        link: data?.sourceUrl && /^https?:/.test(data.sourceUrl) ? data.sourceUrl : link,
        description,
        tips: text(b.tips, LIMITS.tips),
        section: pickSection(b.section),
        ...(own ? { kind: "own" } : {}),
        data: own
          ? typed
          : data
          ? {
              found: data.found,
              image: data.image,
              ingredients: data.ingredients,
              steps: data.steps,
              time: data.time,
              serves: data.serves,
              category: data.category,
              site: data.site,
            }
          : { found: false, image: "", ingredients: [], steps: [], time: "", serves: "", category: "", site: hostOf(link) },
        tokenHash: await sha(token),
      };
      await store.setJSON(`books/${id}/recipes/${recipe.id}`, recipe);
      return json({ recipe: publicRecipe(recipe), token }, 201);
    }],

    ["PUT", /^\/api\/books\/([^/]+)\/recipes\/([^/]+)$/, async (req, id, rid) => {
      const book = await loadBook(id);
      const recipe = book && (await store.get(`books/${id}/recipes/${rid}`, { type: "json" }));
      if (!recipe) return json({ error: "We couldn't find that recipe." }, 404);
      if (!(await allowed(req, book, recipe))) return json({ error: "Only the person who added this recipe can edit it." }, 403);
      const b = await body(req);
      for (const f of ["title", "name", "description", "tips"]) {
        if (b[f] !== undefined) recipe[f] = text(b[f], LIMITS[f]);
      }
      if (b.section !== undefined) recipe.section = pickSection(b.section);
      if (!recipe.title || !recipe.description) return json({ error: "Title and description can't be empty." }, 400);
      if (recipe.kind === "own") {
        const typed = ownData(b, id);
        if (!typed.ingredients.length && !typed.steps.length) {
          return json({ error: "Please add the ingredients or the steps." }, 400);
        }
        const link = String(b.link || "").trim();
        if (link) checkUrl(link);
        recipe.link = link;
        const oldPhoto = recipe.data?.image;
        recipe.data = typed;
        if (oldPhoto && oldPhoto !== typed.image) await deletePhoto(oldPhoto, id);
      }
      await store.setJSON(`books/${id}/recipes/${rid}`, recipe);
      return json({ recipe: publicRecipe(recipe) });
    }],

    ["DELETE", /^\/api\/books\/([^/]+)\/recipes\/([^/]+)$/, async (req, id, rid) => {
      const book = await loadBook(id);
      const recipe = book && (await store.get(`books/${id}/recipes/${rid}`, { type: "json" }));
      if (!recipe) return json({ error: "We couldn't find that recipe." }, 404);
      if (!(await allowed(req, book, recipe))) return json({ error: "Only the person who added this recipe can remove it." }, 403);
      await store.delete(`books/${id}/recipes/${rid}`);
      await deletePhoto(recipe.data?.image, id);
      const { blobs } = await store.list({ prefix: `books/${id}/comments/${rid}/` });
      await Promise.all(blobs.map((x) => store.delete(x.key)));
      return json({ ok: true });
    }],

    ["GET", /^\/api\/books\/([^/]+)\/recipes\/([^/]+)\/comments$/, async (req, id, rid) => {
      const recipe = await loadRecipe(id, rid);
      if (!recipe) return json({ error: "We couldn't find that recipe." }, 404);
      return json({ comments: (await listComments(id, rid)).map(publicComment) });
    }],

    ["POST", /^\/api\/books\/([^/]+)\/recipes\/([^/]+)\/comments$/, async (req, id, rid) => {
      const recipe = await loadRecipe(id, rid);
      if (!recipe) return json({ error: "We couldn't find that recipe." }, 404);
      const b = await body(req);
      const name = text(b.name, LIMITS.name);
      const said = text(b.text, COMMENT_LIMIT);
      if (!name) return json({ error: "Please add your name." }, 400);
      if (!said) return json({ error: "Write a comment first." }, 400);
      const { blobs } = await store.list({ prefix: `books/${id}/comments/${rid}/` });
      if (blobs.length >= MAX_COMMENTS) return json({ error: "This recipe has reached its comment limit." }, 400);
      const token = randomId(32);
      const comment = {
        id: `${now().toString(36)}${randomId(6)}`,
        createdAt: now(),
        name,
        text: said,
        tokenHash: await sha(token),
      };
      await store.setJSON(`books/${id}/comments/${rid}/${comment.id}`, comment);
      return json({ comment: publicComment(comment), token }, 201);
    }],

    ["DELETE", /^\/api\/books\/([^/]+)\/recipes\/([^/]+)\/comments\/([^/]+)$/, async (req, id, rid, cid) => {
      const book = await loadBook(id);
      if (!book || !/^[A-Za-z0-9]{6,40}$/.test(rid) || !/^[A-Za-z0-9]{6,40}$/.test(cid)) return json({ error: "We couldn't find that comment." }, 404);
      const comment = await store.get(`books/${id}/comments/${rid}/${cid}`, { type: "json" });
      if (!comment) return json({ error: "We couldn't find that comment." }, 404);
      // The commenter or the cookbook's creator can remove a comment.
      if (!(await allowed(req, book, comment))) return json({ error: "Only the person who wrote this comment can remove it." }, 403);
      await store.delete(`books/${id}/comments/${rid}/${cid}`);
      return json({ ok: true });
    }],

    ["POST", /^\/api\/books\/([^/]+)\/photos$/, async (req, id) => {
      const book = await loadBook(id);
      if (!book) return json({ error: "We couldn't find that cookbook." }, 404);
      const raw = await req.arrayBuffer();
      const buf = new Uint8Array(raw);
      if (!buf.length) return json({ error: "That photo was empty." }, 400);
      if (buf.length > MAX_PHOTO_BYTES) return json({ error: "That photo is too large. Please choose one under 4 MB." }, 413);
      const type = sniffImage(buf);
      if (!type) return json({ error: "Please choose a JPG, PNG or WebP photo." }, 415);
      const pid = randomId(16);
      await store.set(`photos/${id}/${pid}`, raw, { metadata: { type } });
      return json({ url: `/api/photos/${id}/${pid}` }, 201);
    }],

    ["GET", /^\/api\/photos\/([^/]+)\/([^/]+)$/, async (req, id, pid) => {
      if (!PHOTO_URL.test(`/api/photos/${id}/${pid}`)) return new Response("Not found", { status: 404 });
      const hit = await store.getWithMetadata(`photos/${id}/${pid}`, { type: "arrayBuffer" });
      if (!hit) return new Response("Not found", { status: 404 });
      return new Response(hit.data, {
        headers: {
          "content-type": hit.metadata?.type || "image/jpeg",
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        },
      });
    }],

    ["GET", /^\/api\/img$/, async (req) => {
      // Fallback for sites that block hot-linked photos.
      const u = checkUrl(new URL(req.url).searchParams.get("u"));
      const res = await fetchImpl(u.href, {
        headers: { "user-agent": "Mozilla/5.0", referer: u.origin + "/", accept: "image/*" },
        signal: AbortSignal.timeout(10000),
      });
      const type = res.headers.get("content-type") || "";
      if (!res.ok || !/^image\/(jpeg|png|webp|gif|avif)/i.test(type)) {
        return new Response("Not an image", { status: 404 });
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 8 * 1024 * 1024) return new Response("Too large", { status: 413 });
      return new Response(buf, {
        headers: {
          "content-type": type,
          "cache-control": "public, max-age=604800, immutable",
          "x-content-type-options": "nosniff",
        },
      });
    }],
  ];

  return async function handle(req) {
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    try {
      for (const [method, re, fn] of routes) {
        const m = path.match(re);
        if (m && req.method === method) return await fn(req, ...m.slice(1).map(decodeURIComponent));
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      if (e instanceof ImportError) return json({ error: e.message }, 422);
      if (e instanceof BadRequest) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  };
}

// ---------- helpers ----------

class BadRequest extends Error {}

async function body(req) {
  try {
    const b = await req.json();
    if (!b || typeof b !== "object") throw 0;
    return b;
  } catch {
    throw new BadRequest("Invalid request.");
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function text(v, max) {
  return String(v ?? "").replace(/\s+\n/g, "\n").trim().slice(0, max);
}

function publicBook(b) {
  return { id: b.id, title: b.title, subtitle: b.subtitle, createdAt: b.createdAt };
}

function publicComment(c) {
  const { tokenHash, ...rest } = c;
  return rest;
}

function publicRecipe(r) {
  const { tokenHash, ...rest } = r;
  return rest;
}

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
function randomId(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sniffImage(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
}
