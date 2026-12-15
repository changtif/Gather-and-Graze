// Gather & Graze front end. No framework, no build step.

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
// Photos are either from the recipe's site or uploaded to this cookbook.
const safeImg = (u) => (/^\/api\/photos\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(u || "") ? u : safeUrl(u));
const pad = (n) => String(n).padStart(2, "0");
// Keep in sync with SECTIONS in netlify/lib/api.mjs.
const SECTIONS = ["Appetizers", "Entrées", "Desserts", "Other"];
// Recipes saved before sections existed get a best guess from the recipe site's own category.
function guessSection(category) {
  const c = String(category || "").toLowerCase();
  if (/dessert|sweet|cake|cookie|pie|baking|pastr|treat/.test(c)) return "Desserts";
  if (/appeti|starter|snack|side|salad|soup|small plate|dip|finger/.test(c)) return "Appetizers";
  if (/main|entr|dinner|lunch|supper|pasta|course/.test(c)) return "Entrées";
  return "";
}
const sectionOf = (r) => (SECTIONS.includes(r.section) ? r.section : guessSection(r.data?.category) || "Other");
function sortRecipes() {
  state.recipes.sort((a, b) => SECTIONS.indexOf(sectionOf(a)) - SECTIONS.indexOf(sectionOf(b)) || a.createdAt - b.createdAt);
}
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;

// ---------- this browser's memory (name, keys for things you created) ----------
const local = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("gg:" + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("gg:" + k, JSON.stringify(v)); } catch {} },
};
const ownerKey = (bookId) => local.get("owner", {})[bookId];
const recipeKey = (rid) => local.get("tokens", {})[rid];
function remember(kind, id, key) { const m = local.get(kind, {}); m[id] = key; local.set(kind, m); }
function rememberBook(book) {
  const list = local.get("books", []).filter((b) => b.id !== book.id);
  list.unshift({ id: book.id, title: book.title, at: Date.now() });
  local.set("books", list.slice(0, 20));
}

// ---------- api ----------
async function api(method, path, body, key) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json", ...(key ? { "x-key": key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

// ---------- state ----------
const state = { book: null, recipes: [], index: 0 };
// Comments: counts per recipe, and the loaded comments for recipes we've opened.
const talk = { counts: {}, byRecipe: {}, loading: null };
// Filtering: a search phrase and a section. Flipping only visits matching recipes.
const find = { q: "", sec: "" };
const fold = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function matches(r) {
  if (find.sec && sectionOf(r) !== find.sec) return false;
  const words = fold(find.q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const d = r.data || {};
  const hay = fold([r.title, r.description, r.tips, r.name, sectionOf(r), d.category, d.site, ...(d.ingredients || [])].join(" \n "));
  return words.every((w) => hay.includes(w));
}
const filtering = () => !!(find.q.trim() || find.sec);
const visible = () => state.recipes.map((r, i) => i).filter((i) => matches(state.recipes[i]));
function highlight(text) {
  const words = find.q.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const safe = esc(text);
  if (!words.length) return safe;
  return safe.replace(new RegExp(`(${words.join("|")})`, "gi"), "<mark>$1</mark>");
}
const takeCounts = (recipes) => recipes.forEach((r) => (talk.counts[r.id] = r.commentCount || 0));
const bookId = (location.pathname.match(/^\/c\/([A-Za-z0-9]+)/) || [])[1];

// ---------- toast ----------
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

// ---------- dialogs ----------
document.querySelectorAll("dialog").forEach((d) => {
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target === d) d.close();
  });
});

// ======================================================================
// Start page
// ======================================================================
function showStart() {
  $("#loadingView").hidden = true;
  $("#startView").hidden = false;
  const books = local.get("books", []);
  if (books.length) {
    $("#myBooks").hidden = false;
    $("#myBooksList").innerHTML = books
      .map((b) => `<li><a href="/c/${esc(b.id)}">${icon("book")}<span>${esc(b.title)}</span>${ownerKey(b.id) ? "<small>You started this</small>" : ""}</a></li>`)
      .join("");
  }
  $("#bookTitle").focus();
}

$("#createForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#bookTitle").value.trim();
  const err = $("#createError");
  err.textContent = "";
  if (!title) {
    err.textContent = "Give your cookbook a name.";
    $("#bookTitle").setAttribute("aria-invalid", "true");
    $("#bookTitle").focus();
    return;
  }
  const btn = e.submitter || e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const { book, ownerKey: key } = await api("POST", "/api/books", { title, subtitle: $("#bookSub").value.trim() });
    remember("owner", book.id, key);
    rememberBook(book);
    location.href = `/c/${book.id}`;
  } catch (ex) {
    err.textContent = ex.message;
    btn.disabled = false;
  }
});
$("#bookTitle").addEventListener("input", (e) => e.target.removeAttribute("aria-invalid"));

// ======================================================================
// Cookbook
// ======================================================================
async function openBook() {
  try {
    const { book, recipes } = await api("GET", `/api/books/${bookId}`);
    state.book = book;
    state.recipes = recipes;
    takeCounts(recipes);
    sortRecipes();
    rememberBook(book);
    document.title = `${book.title} · Gather & Graze`;
    const fromHash = location.hash.startsWith("#r-") ? recipes.findIndex((r) => r.id === location.hash.slice(3)) : -1;
    state.index = Math.max(0, fromHash);
    $("#loadingView").hidden = true;
    $("#bookView").hidden = false;
    $("#bookActions").hidden = false;
    $("#tocBtn").hidden = false;
    renderHead();
    renderAll(0);
  } catch (ex) {
    $("#loadingView").innerHTML = `<p>${esc(ex.message)}</p><a class="btn btn-ghost" href="/">Start a new cookbook</a>`;
  }
}

function renderHead() {
  $("#bookTitleH").textContent = state.book.title;
  $("#bookSubH").textContent = state.book.subtitle || "";
  $("#bookSubH").hidden = !state.book.subtitle;
  $("#renameBtn").hidden = !ownerKey(state.book.id);
}

const kicker = (r) => sectionOf(r);

function renderToc() {
  const n = state.recipes.length;
  const shown = new Set(visible());
  $("#tocCount").textContent = filtering()
    ? `${shown.size} of ${n} ${n === 1 ? "recipe" : "recipes"}`
    : `${n} ${n === 1 ? "recipe" : "recipes"} in this cookbook`;
  renderChips();
  const item = (r, i) => {
    const img = safeImg(r.data?.image);
    const thumb = img
      ? `<img class="toc-thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-src="${esc(img)}">`
      : `<span class="toc-thumb">${icon("book")}</span>`;
    const sub = r.kind === "own" ? "Home recipe" : r.data?.found ? (r.data.category && r.data.category.toLowerCase() !== sectionOf(r).toLowerCase() ? r.data.category : "") : "Recipe link";
    return `<li><button class="toc-item" data-i="${i}" aria-current="${i === state.index}">
      ${thumb}
      <span class="toc-meta"><span class="toc-kicker">${pad(i + 1)}${sub ? ` / ${esc(sub)}` : ""}</span><span class="toc-name">${highlight(r.title)}</span></span>
      <svg class="chev" aria-hidden="true"><use href="#i-right"/></svg></button></li>`;
  };
  $("#tocList").innerHTML = SECTIONS.map((sec) => {
    const rows = state.recipes.map((r, i) => [r, i]).filter(([r, i]) => sectionOf(r) === sec && shown.has(i));
    if (!rows.length) return "";
    return `<li class="toc-sec"><button class="toc-sec-h" data-i="${rows[0][1]}">${esc(sec)}<small>${rows.length}</small></button>
      <ol>${rows.map(([r, i]) => item(r, i)).join("")}</ol></li>`;
  }).join("") || (n ? `<li class="toc-none">No recipes match. <button type="button" data-clear>Clear filters</button></li>` : "");
  wireImages($("#tocList"));
}

function cardHtml(r, i) {
  if (!r) {
    return `<div class="empty">
      <div>${icon("book").replace("<svg", '<svg class="big"')}
      <h2>The first page is waiting</h2>
      <p>Add a favorite recipe link, then share this cookbook so friends and family can add theirs.</p>
      <button class="btn btn-primary" data-act="add">${icon("plus")}<span>Add the first recipe</span></button></div></div>`;
  }
  const d = r.data || {};
  const img = safeImg(d.image);
  const link = safeUrl(r.link);
  const facts = [d.time && `<span>${icon("clock")}${esc(d.time)}</span>`, d.serves && `<span>${icon("user")}${esc(d.serves)}</span>`].filter(Boolean).join("");
  const steps = (d.steps || [])
    .map((s) => (s.heading ? `<li class="sub">${esc(s.heading)}</li>` : `<li class="step">${esc(s.text)}</li>`))
    .join("");
  const ings = (d.ingredients || []).map((x) => `<li>${esc(x)}</li>`).join("");
  const hasRecipe = ings || steps;
  const canEdit = recipeKey(r.id) || ownerKey(state.book.id);

  return `
    <div class="card-photo">
      ${img ? `<img src="${esc(img)}" data-src="${esc(img)}" alt="${esc(r.title)}" referrerpolicy="no-referrer">` : ""}
      <div class="ph"${img ? " hidden" : ""}>${icon("book")}</div>
    </div>
    <div class="card-body">
      <p class="card-kicker">${esc(kicker(r))} / No. ${pad(i + 1)}</p>
      <h2 class="card-title">${esc(r.title)}</h2>
      ${r.name ? `<p class="by">${icon("user")}Submitted by ${esc(r.name)}</p>` : ""}
      <p class="desc">${esc(r.description)}</p>
      ${facts ? `<div class="facts">${facts}</div>` : ""}
      ${
        hasRecipe
          ? `<div class="recipe-cols">
              ${ings ? `<section><h3 class="col-h">Ingredients</h3><ul class="ings">${ings}</ul></section>` : ""}
              ${steps ? `<section><h3 class="col-h">Method</h3><ol class="steps">${steps}</ol></section>` : ""}
            </div>`
          : `<div class="no-details"><p>This site didn't share its ingredients and steps in a form we can import, so open the original recipe to cook from it.</p></div>`
      }
      ${r.tips ? `<div class="tip">${icon("bulb")}<p style="margin:0"><b>Kitchen tip:</b> ${esc(r.tips)}</p></div>` : ""}
      <div class="card-foot">
        <button class="talk-link" data-act="talk">${icon("chat")}<span class="talk-count">${countText(talk.counts[r.id] || 0)}</span></button>
        ${link ? `<a class="orig" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Original recipe${icon("ext")}</a>` : ""}
        ${d.site ? `<span class="site">${esc(d.site)}</span>` : ""}
        ${canEdit ? `<div class="owner-tools"><button class="link-btn" data-act="edit">${icon("pen")}Edit</button><button class="link-btn" data-act="remove">${icon("x")}Remove</button></div>` : ""}
      </div>
    </div>`;
}

// If a site blocks hot-linked photos, retry through our image proxy, then give up gracefully.
function wireImages(root) {
  root.querySelectorAll("img[data-src]").forEach((img) => {
    img.addEventListener("error", () => {
      if (!img.dataset.proxied && /^https?:/.test(img.dataset.src)) {
        img.dataset.proxied = "1";
        img.src = "/api/img?u=" + encodeURIComponent(img.dataset.src);
      } else {
        const ph = img.parentElement.querySelector(".ph");
        if (ph) ph.hidden = false;
        if (img.classList.contains("toc-thumb")) {
          const span = document.createElement("span");
          span.className = "toc-thumb";
          span.innerHTML = icon("book");
          img.replaceWith(span);
        } else img.remove();
      }
    });
  });
}

function renderCard() {
  const card = $("#card");
  const r = state.recipes[state.index];
  card.innerHTML = cardHtml(r, state.index);
  card.classList.toggle("is-empty", !r);
  wireImages(card);
  card.querySelector(".card-body")?.scrollTo(0, 0);
}

function renderPager() {
  const vis = visible();
  const pos = vis.indexOf(state.index);
  $("#pager").hidden = state.recipes.length === 0;
  $("#pagerText").textContent = pos >= 0 ? `Recipe ${pad(pos + 1)} of ${pad(vis.length)}` : `No matches`;
  $("#prevBtn").disabled = pos <= 0;
  $("#nextBtn").disabled = pos < 0 || pos >= vis.length - 1;
  $("#dots").innerHTML = vis.length > 24 ? "" : vis.map((i, k) => `<button data-i="${i}" aria-label="Go to recipe ${k + 1}" aria-current="${i === state.index}"></button>`).join("");
  const note = $("#filterNote");
  note.hidden = !filtering();
  if (filtering()) {
    const bits = [find.sec, find.q.trim() && `“${find.q.trim()}”`].filter(Boolean).join(" · ");
    note.innerHTML = `Showing ${esc(bits)} · <button type="button" data-clear>Clear</button>`;
  }
}
// Step to the next or previous recipe that matches the filter.
function step(dir) {
  const vis = visible();
  const pos = vis.indexOf(state.index);
  const next = vis[pos + dir];
  if (next !== undefined) go(next);
}

function renderAll(dir) {
  if (dir) turnPage(dir);
  renderCard();
  renderToc();
  renderPager();
  renderTalk();
  loadComments();
  const r = state.recipes[state.index];
  history.replaceState(null, "", r ? `#r-${r.id}` : location.pathname);
}

// The flipbook effect: copy the current page and turn it away over the new one.
function turnPage(dir) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stage = $("#stage");
  stage.querySelectorAll(".leaf").forEach((l) => l.remove());
  const leaf = $("#card").cloneNode(true);
  leaf.removeAttribute("id");
  leaf.classList.add("leaf", dir > 0 ? "fwd" : "back");
  leaf.setAttribute("aria-hidden", "true");
  stage.appendChild(leaf);
  leaf.addEventListener("animationend", () => leaf.remove(), { once: true });
}

function go(i) {
  const n = state.recipes.length;
  if (i < 0 || i >= n || i === state.index) return;
  const dir = i > state.index ? 1 : -1;
  state.index = i;
  renderAll(dir);
  closeToc();
  if (window.innerWidth <= 960) $("#stage").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- navigation wiring ----------
$("#prevBtn").addEventListener("click", () => step(-1));
$("#nextBtn").addEventListener("click", () => step(1));
$("#dots").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) go(+b.dataset.i); });
$("#tocList").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) go(+b.dataset.i); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeToc();
  if (!state.book || document.querySelector("dialog[open]") || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") step(1);
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "/") { e.preventDefault(); if (window.innerWidth <= 960) $("#tocBtn").click(); $("#findQ").focus(); }
});
// Swipe on touch screens.
let touch;
$("#stage").addEventListener("touchstart", (e) => { touch = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
$("#stage").addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x;
  const dy = e.changedTouches[0].clientY - touch.y;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  touch = null;
});

// Mobile table of contents drawer.
function closeToc() { $("#toc").classList.remove("open"); $("#scrim").hidden = true; }
$("#tocBtn").addEventListener("click", () => { $("#toc").classList.add("open"); $("#scrim").hidden = false; });
$("#scrim").addEventListener("click", closeToc);

// Card buttons.
$("#card").addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "add") openRecipeDialog();
  if (act === "edit") openRecipeDialog(state.recipes[state.index]);
  if (act === "remove") askRemove(state.recipes[state.index]);
  if (act === "talk") {
    $("#talk").scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => $("#cText").focus({ preventScroll: true }), 350);
  }
});

// ---------- share ----------
$("#shareBtn").addEventListener("click", async () => {
  const url = `${location.origin}/c/${state.book.id}`;
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ title: state.book.title, text: "Add your favorite recipes to our cookbook", url }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied. Anyone with it can view and add recipes.");
  } catch {
    toast(url);
  }
});

// ======================================================================
// Add / edit recipe
// ======================================================================
const form = $("#recipeForm");
let editing = null;
let lastPreviewUrl = "";
let previewSeq = 0;

const INTRO = {
  link: "Paste a favorite link and a note about what makes it special. We'll keep just the recipe and photo.",
  own: "Share a recipe that isn't online, like a family favorite. Add the ingredients, the steps and a photo if you have one.",
  editLink: "Update the title, your note or your tips. The recipe itself stays as it was imported.",
  editOwn: "Update anything about your recipe.",
};
const getMode = () => form.querySelector('input[name="mode"]:checked')?.value || "link";
function setMode(m) {
  form.querySelectorAll('input[name="mode"]').forEach((x) => (x.checked = x.value === m));
  applyMode();
}
function applyMode() {
  const own = getMode() === "own";
  $("#linkGroup").hidden = own;
  $("#ownGroup").hidden = !own;
  $("#recipeDialogIntro").textContent = editing ? (own ? INTRO.editOwn : INTRO.editLink) : own ? INTRO.own : INTRO.link;
}
form.querySelectorAll('input[name="mode"]').forEach((x) => x.addEventListener("change", applyMode));

// ---------- photo picker ----------
const photo = { blob: null, url: "", preview: "" };
function showPhoto() {
  const src = photo.preview || photo.url;
  $("#photoThumb").hidden = !src;
  if (src) $("#photoThumb").src = src;
  $("#photoRemove").hidden = !src;
  $("#photoTitle").textContent = src ? "Photo added" : "Add a photo";
  $("#photoSub").textContent = src ? "Choose another to replace it." : "JPG or PNG. Large photos are made smaller for you.";
}
function clearPhoto() {
  if (photo.preview) URL.revokeObjectURL(photo.preview);
  photo.blob = null;
  photo.url = "";
  photo.preview = "";
  $("#fPhoto").value = "";
  showPhoto();
}
// Shrink big phone photos before uploading: max 1600px on the long side, JPEG.
async function shrinkPhoto(file) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
    if (!blob) throw 0;
    return blob;
  } catch {
    throw new Error("We couldn't read that photo. Please choose a JPG or PNG.");
  } finally {
    URL.revokeObjectURL(src);
  }
}
async function takePhoto(file) {
  if (!file) return;
  $("#photoTitle").textContent = "Preparing photo…";
  try {
    const blob = await shrinkPhoto(file);
    if (photo.preview) URL.revokeObjectURL(photo.preview);
    photo.blob = blob;
    photo.preview = URL.createObjectURL(blob);
    $("#recipeError").textContent = "";
  } catch (ex) {
    $("#recipeError").textContent = ex.message;
  }
  showPhoto();
}
$("#fPhoto").addEventListener("change", (e) => takePhoto(e.target.files[0]));
$("#photoRemove").addEventListener("click", clearPhoto);
const pick = $("#photoPick");
pick.addEventListener("dragover", (e) => { e.preventDefault(); pick.classList.add("drag"); });
pick.addEventListener("dragleave", () => pick.classList.remove("drag"));
pick.addEventListener("drop", (e) => { e.preventDefault(); pick.classList.remove("drag"); takePhoto(e.dataTransfer.files[0]); });

async function uploadPhoto(blob) {
  const res = await fetch(`/api/books/${state.book.id}/photos`, { method: "POST", headers: { "content-type": blob.type || "image/jpeg" }, body: blob });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || "The photo didn't upload. Please try again.");
  return data.url;
}

function openRecipeDialog(recipe = null) {
  editing = recipe;
  closeToc();
  form.reset();
  clearPhoto();
  $("#recipeError").textContent = "";
  form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
  $("#preview").hidden = true;
  lastPreviewUrl = "";
  $("#recipeDialogTitle").textContent = recipe ? "Edit recipe" : "Add a recipe";
  $("#fMode").hidden = !!recipe;
  $("#recipeSubmit").innerHTML = recipe ? "<span>Save changes</span>" : `${icon("plus")}<span>Add to cookbook</span>`;
  $("#fLink").disabled = !!recipe;
  if (recipe) {
    $("#fTitle").value = recipe.title;
    $("#fName").value = recipe.name || "";
    $("#fLink").value = recipe.link;
    $("#fDesc").value = recipe.description;
    $("#fTips").value = recipe.tips || "";
    setSection(sectionOf(recipe));
    if (recipe.kind === "own") {
      const d = recipe.data || {};
      $("#fIngredients").value = (d.ingredients || []).join("\n");
      $("#fSteps").value = (d.steps || []).map((x) => (x.heading ? `# ${x.heading}` : x.text)).join("\n");
      $("#fTime").value = d.time || "";
      $("#fServes").value = d.serves || "";
      photo.url = safeImg(d.image);
      showPhoto();
    }
    setMode(recipe.kind === "own" ? "own" : "link");
  } else {
    $("#fName").value = local.get("name", "");
    setMode("link");
  }
  $("#recipeDialog").showModal();
  $("#fTitle").focus();
}
function setSection(v) {
  form.querySelectorAll('input[name="section"]').forEach((x) => (x.checked = x.value === v));
}
const getSection = () => form.querySelector('input[name="section"]:checked')?.value || "";
$("#addBtn").addEventListener("click", () => openRecipeDialog());
$("#tocAdd").addEventListener("click", () => openRecipeDialog());

// Look the link up as soon as it's pasted, so people see what will be saved.
async function previewLink() {
  const url = $("#fLink").value.trim();
  if (!url || url === lastPreviewUrl || editing || getMode() === "own") return;
  if (!/^https?:\/\/\S+\.\S+/i.test(url)) return;
  lastPreviewUrl = url;
  const seq = ++previewSeq;
  const box = $("#preview");
  box.className = "preview";
  box.hidden = false;
  box.innerHTML = `<div class="spinner"></div><span>Finding the recipe…</span>`;
  try {
    const r = await api("POST", "/api/import", { url });
    if (seq !== previewSeq) return;
    const n = r.ingredients.length;
    const s = r.steps.filter((x) => x.text).length;
    const img = safeUrl(r.image);
    box.className = "preview" + (r.found ? "" : " warn");
    box.innerHTML = `${img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : ""}
      <span><b>${esc(r.title || "Recipe found")}</b>${
        r.found
          ? `${n} ingredient${n === 1 ? "" : "s"} · ${s} step${s === 1 ? "" : "s"}${r.site ? ` · ${esc(r.site)}` : ""}`
          : "This site doesn't share recipe details, so we'll save it as a link with its photo."
      }</span>`;
    if (!$("#fTitle").value.trim() && r.title) $("#fTitle").value = r.title;
    if (!getSection() && guessSection(r.category)) setSection(guessSection(r.category));
  } catch (ex) {
    if (seq !== previewSeq) return;
    box.className = "preview err";
    box.textContent = ex.message;
  }
}
$("#fLink").addEventListener("change", previewLink);
$("#fLink").addEventListener("paste", () => setTimeout(previewLink, 0));
$("#fLink").addEventListener("blur", previewLink);
form.addEventListener("input", (e) => { e.target.removeAttribute("aria-invalid"); e.target.closest("fieldset")?.removeAttribute("aria-invalid"); });

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const own = getMode() === "own";
  const v = {
    title: $("#fTitle").value.trim(),
    name: $("#fName").value.trim(),
    link: own ? (editing?.link || "") : $("#fLink").value.trim(),
    description: $("#fDesc").value.trim(),
    tips: $("#fTips").value.trim(),
    section: getSection(),
  };
  if (own) {
    Object.assign(v, {
      kind: "own",
      ingredients: $("#fIngredients").value,
      steps: $("#fSteps").value,
      time: $("#fTime").value.trim(),
      serves: $("#fServes").value.trim(),
    });
  }
  const missing = [
    !v.title && ["#fTitle", "Please add a title."],
    !v.name && ["#fName", "Please add your name."],
    !own && !editing && !/^https?:\/\/\S+\.\S+/i.test(v.link) && ["#fLink", "Please paste a link that starts with https://"],
    own && !v.ingredients.trim() && !v.steps.trim() && ["#fIngredients", "Please add the ingredients or the steps."],
    !v.section && ["#fSection", "Please choose a section."],
    !v.description && ["#fDesc", "Please add a short description."],
  ].filter(Boolean);
  if (missing.length) {
    missing.forEach(([sel]) => $(sel).setAttribute("aria-invalid", "true"));
    $("#recipeError").textContent = missing[0][1];
    ($(missing[0][0]).querySelector("input") || $(missing[0][0])).focus();
    return;
  }
  local.set("name", v.name);
  const btn = $("#recipeSubmit");
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div><span>${editing ? "Saving…" : "Adding…"}</span>`;
  try {
    if (own) {
      if (photo.blob) {
        photo.url = await uploadPhoto(photo.blob); // kept, so a retry doesn't upload twice
        photo.blob = null;
      }
      v.image = photo.url;
    }
    if (editing) {
      const key = recipeKey(editing.id) || ownerKey(state.book.id);
      const { recipe } = await api("PUT", `/api/books/${state.book.id}/recipes/${editing.id}`, v, key);
      state.recipes[state.index] = recipe;
      sortRecipes();
      state.index = state.recipes.findIndex((x) => x.id === recipe.id);
      renderAll(0);
      toast("Saved.");
    } else {
      const { recipe, token } = await api("POST", `/api/books/${state.book.id}/recipes`, v);
      remember("tokens", recipe.id, token);
      state.recipes.push(recipe);
      sortRecipes();
      const prev = state.index;
      state.index = state.recipes.findIndex((x) => x.id === recipe.id);
      renderAll(state.recipes.length > 1 && state.index !== prev ? (state.index > prev ? 1 : -1) : 0);
      toast(own || recipe.data?.found ? "Added to the cookbook." : "Added. This site didn't share recipe details, so it's saved as a link.");
    }
    $("#recipeDialog").close();
    clearPhoto();
  } catch (ex) {
    $("#recipeError").textContent = ex.message;
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
});

// ---------- remove ----------
let removing = null;
function askRemove(r) {
  removing = r;
  $("#confirmText").textContent = `"${r.title}" will be taken out of this cookbook for everyone. This can't be undone.`;
  $("#confirmDialog").showModal();
}
$("#confirmYes").addEventListener("click", async () => {
  const r = removing;
  const btn = $("#confirmYes");
  btn.disabled = true;
  try {
    await api("DELETE", `/api/books/${state.book.id}/recipes/${r.id}`, null, recipeKey(r.id) || ownerKey(state.book.id));
    state.recipes = state.recipes.filter((x) => x.id !== r.id);
    state.index = Math.min(state.index, Math.max(0, state.recipes.length - 1));
    renderAll(0);
    $("#confirmDialog").close();
    toast("Recipe removed.");
  } catch (ex) {
    $("#confirmText").textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

// ---------- rename cookbook ----------
$("#renameBtn").addEventListener("click", () => {
  $("#rTitle").value = state.book.title;
  $("#rSub").value = state.book.subtitle || "";
  $("#renameError").textContent = "";
  $("#renameDialog").showModal();
});
$("#renameForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#rTitle").value.trim();
  if (!title) { $("#renameError").textContent = "The cookbook needs a name."; return; }
  try {
    const { book } = await api("PATCH", `/api/books/${state.book.id}`, { title, subtitle: $("#rSub").value.trim() }, ownerKey(state.book.id));
    state.book = book;
    rememberBook(book);
    renderHead();
    document.title = `${book.title} · Gather & Graze`;
    $("#renameDialog").close();
  } catch (ex) {
    $("#renameError").textContent = ex.message;
  }
});

// Keep up with recipes others add while the page is open.
setInterval(async () => {
  if (!state.book || document.hidden || document.querySelector("dialog[open]")) return;
  try {
    const { recipes } = await api("GET", `/api/books/${state.book.id}`);
    takeCounts(recipes);
    paintCount();
    if (!$("#cText").value.trim()) loadComments(true);
    const sig = (list) => list.map((r) => [r.id, r.title, r.description, r.tips, r.name, r.section, JSON.stringify(r.kind === "own" ? r.data : "")].join("|")).sort().join("\n");
    if (sig(recipes) === sig(state.recipes)) return;
    const currentId = state.recipes[state.index]?.id;
    state.recipes = recipes;
    sortRecipes();
    const i = state.recipes.findIndex((r) => r.id === currentId);
    state.index = i >= 0 ? i : Math.min(state.index, Math.max(0, state.recipes.length - 1));
    renderCard();
    renderToc();
    renderPager();
    renderTalk();
  } catch {}
}, 30000);

// ======================================================================
// Search and filter
// ======================================================================
function renderChips() {
  // Counts reflect the search box, so people see where the matches are.
  const counts = {};
  const sec = find.sec;
  find.sec = "";
  const hits = state.recipes.filter(matches);
  find.sec = sec;
  hits.forEach((r) => (counts[sectionOf(r)] = (counts[sectionOf(r)] || 0) + 1));
  $("#findSec").innerHTML = [["", "All", hits.length], ...SECTIONS.map((x) => [x, x, counts[x] || 0])]
    .filter(([v, , c]) => v === "" || c || find.sec === v)
    .map(([v, label, c]) => `<button type="button" class="chip" data-sec="${esc(v)}" aria-pressed="${find.sec === v}">${esc(label)}<small>${c}</small></button>`)
    .join("");
}
function applyFilter() {
  const vis = visible();
  // If the open recipe is filtered out, jump to the first one that matches.
  if (vis.length && !vis.includes(state.index)) {
    state.index = vis[0];
    renderAll(0);
  } else {
    renderToc();
    renderPager();
  }
}
let findTimer;
$("#findQ").addEventListener("input", (e) => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => { find.q = e.target.value; applyFilter(); }, 120);
});
$("#findQ").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && e.target.value) { e.stopPropagation(); clearFilters(); }
  if (e.key === "Enter") { const first = visible()[0]; if (first !== undefined) go(first); }
});
$("#findSec").addEventListener("click", (e) => {
  const b = e.target.closest("[data-sec]");
  if (!b) return;
  find.sec = b.dataset.sec;
  applyFilter();
});
function clearFilters() {
  find.q = "";
  find.sec = "";
  $("#findQ").value = "";
  applyFilter();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearFilters(); });

// ======================================================================
// Comments
// ======================================================================
function countText(n) {
  return n === 0 ? "Comment" : `${n} comment${n === 1 ? "" : "s"}`;
}
function paintCount() {
  const r = state.recipes[state.index];
  const el = $("#card .talk-count");
  if (r && el) el.textContent = countText(talk.counts[r.id] || 0);
  const n = r ? talk.counts[r.id] || 0 : 0;
  $("#talkH").textContent = n ? `Comments (${n})` : "Comments";
}

function when(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  const d = new Date(ms);
  const days = Math.floor(s / 86400);
  if (days === 1) return "yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : {}) });
}

function commentHtml(c, isNew) {
  const mine = local.get("ctokens", {})[c.id] || ownerKey(state.book.id);
  const initial = (c.name.trim()[0] || "?").toUpperCase();
  return `<li class="cmt${isNew ? " new" : ""}" data-id="${esc(c.id)}">
    <span class="cmt-av" aria-hidden="true">${esc(initial)}</span>
    <div>
      <div class="cmt-top"><b>${esc(c.name)}</b><time datetime="${new Date(c.createdAt).toISOString()}" title="${esc(new Date(c.createdAt).toLocaleString())}">${esc(when(c.createdAt))}</time>
      ${mine ? `<button type="button" class="cmt-del" data-del="${esc(c.id)}">Delete</button>` : ""}</div>
      <p>${esc(c.text)}</p>
    </div></li>`;
}

function renderTalk(newId) {
  const r = state.recipes[state.index];
  $("#talk").hidden = !r;
  if (!r) return;
  $("#talkOn").textContent = `on ${r.title}`;
  paintCount();
  const list = talk.byRecipe[r.id];
  if (!list) {
    $("#talkList").innerHTML = `<li class="note">Loading comments…</li>`;
  } else if (!list.length) {
    $("#talkList").innerHTML = `<li class="note">No comments yet. Made it? Tell everyone how it went.</li>`;
  } else {
    $("#talkList").innerHTML = list.map((c) => commentHtml(c, c.id === newId)).join("");
  }
  const name = local.get("name", "");
  $("#talkAs").hidden = !name;
  $("#talkNameRow").hidden = !!name;
  if (name) $("#talkAs").innerHTML = `Commenting as <b>${esc(name)}</b> · <button type="button" id="talkChange">Change</button>`;
}

async function loadComments(quiet) {
  const r = state.recipes[state.index];
  if (!r || !state.book) return;
  const rid = r.id;
  if (talk.loading === rid && !quiet) return;
  talk.loading = rid;
  try {
    const { comments } = await api("GET", `/api/books/${state.book.id}/recipes/${rid}/comments`);
    const before = JSON.stringify(talk.byRecipe[rid] || null);
    talk.byRecipe[rid] = comments;
    talk.counts[rid] = comments.length;
    if (state.recipes[state.index]?.id === rid && JSON.stringify(comments) !== before) renderTalk();
    if (state.recipes[state.index]?.id === rid) paintCount();
  } catch {
    if (!talk.byRecipe[rid] && state.recipes[state.index]?.id === rid) {
      $("#talkList").innerHTML = `<li class="note">Comments couldn't load. They'll try again shortly.</li>`;
    }
  } finally {
    if (talk.loading === rid) talk.loading = null;
  }
}

$("#talk").addEventListener("click", async (e) => {
  if (e.target.id === "talkChange") {
    $("#talkAs").hidden = true;
    $("#talkNameRow").hidden = false;
    $("#cName").value = local.get("name", "");
    $("#cName").focus();
    return;
  }
  const del = e.target.closest("[data-del]");
  if (!del) return;
  // Two taps to delete: the first asks, the second does it.
  if (!del.classList.contains("sure")) {
    del.classList.add("sure");
    del.textContent = "Delete for everyone?";
    setTimeout(() => { if (del.isConnected) { del.classList.remove("sure"); del.textContent = "Delete"; } }, 4000);
    return;
  }
  const r = state.recipes[state.index];
  const cid = del.dataset.del;
  del.disabled = true;
  try {
    await api("DELETE", `/api/books/${state.book.id}/recipes/${r.id}/comments/${cid}`, null, local.get("ctokens", {})[cid] || ownerKey(state.book.id));
    talk.byRecipe[r.id] = (talk.byRecipe[r.id] || []).filter((c) => c.id !== cid);
    talk.counts[r.id] = talk.byRecipe[r.id].length;
    renderTalk();
  } catch (ex) {
    del.disabled = false;
    toast(ex.message);
  }
});

$("#talkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = state.recipes[state.index];
  if (!r) return;
  const nameVisible = !$("#talkNameRow").hidden;
  const name = (nameVisible ? $("#cName").value : local.get("name", "")).trim();
  const text = $("#cText").value.trim();
  const err = $("#talkError");
  err.textContent = "";
  if (!name) { err.textContent = "Please add your name."; $("#cName").focus(); return; }
  if (!text) { err.textContent = "Write a comment first."; $("#cText").focus(); return; }
  const btn = $("#talkPost");
  btn.disabled = true;
  try {
    const { comment, token } = await api("POST", `/api/books/${state.book.id}/recipes/${r.id}/comments`, { name, text });
    remember("ctokens", comment.id, token);
    local.set("name", name);
    talk.byRecipe[r.id] = [...(talk.byRecipe[r.id] || []), comment];
    talk.counts[r.id] = talk.byRecipe[r.id].length;
    $("#cText").value = "";
    renderTalk(comment.id);
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});
$("#cText").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#talkForm").requestSubmit();
});

// ---------- start ----------
if (bookId) openBook();
else showStart();
