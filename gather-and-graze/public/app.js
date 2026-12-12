// Gather & Graze front end. No framework, no build step.

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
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
  $("#tocCount").textContent = `${n} ${n === 1 ? "recipe" : "recipes"} in this cookbook`;
  const item = (r, i) => {
    const img = safeUrl(r.data?.image);
    const thumb = img
      ? `<img class="toc-thumb" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-src="${esc(img)}">`
      : `<span class="toc-thumb">${icon("book")}</span>`;
    const sub = r.data?.found ? (r.data.category && r.data.category.toLowerCase() !== sectionOf(r).toLowerCase() ? r.data.category : "") : "Recipe link";
    return `<li><button class="toc-item" data-i="${i}" aria-current="${i === state.index}">
      ${thumb}
      <span class="toc-meta"><span class="toc-kicker">${pad(i + 1)}${sub ? ` / ${esc(sub)}` : ""}</span><span class="toc-name">${esc(r.title)}</span></span>
      <svg class="chev" aria-hidden="true"><use href="#i-right"/></svg></button></li>`;
  };
  $("#tocList").innerHTML = SECTIONS.map((sec) => {
    const rows = state.recipes.map((r, i) => [r, i]).filter(([r]) => sectionOf(r) === sec);
    if (!rows.length) return "";
    return `<li class="toc-sec"><button class="toc-sec-h" data-i="${rows[0][1]}">${esc(sec)}<small>${rows.length}</small></button>
      <ol>${rows.map(([r, i]) => item(r, i)).join("")}</ol></li>`;
  }).join("");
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
  const img = safeUrl(d.image);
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
      if (!img.dataset.proxied) {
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
  const n = state.recipes.length;
  $("#pager").hidden = n === 0;
  $("#pagerText").textContent = `Recipe ${pad(state.index + 1)} of ${pad(n)}`;
  $("#prevBtn").disabled = state.index === 0;
  $("#nextBtn").disabled = state.index >= n - 1;
  $("#dots").innerHTML = n > 24 ? "" : state.recipes.map((r, i) => `<button data-i="${i}" aria-label="Go to recipe ${i + 1}" aria-current="${i === state.index}"></button>`).join("");
}

function renderAll(dir) {
  if (dir) turnPage(dir);
  renderCard();
  renderToc();
  renderPager();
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
$("#prevBtn").addEventListener("click", () => go(state.index - 1));
$("#nextBtn").addEventListener("click", () => go(state.index + 1));
$("#dots").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) go(+b.dataset.i); });
$("#tocList").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) go(+b.dataset.i); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeToc();
  if (!state.book || document.querySelector("dialog[open]") || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") go(state.index + 1);
  if (e.key === "ArrowLeft") go(state.index - 1);
});
// Swipe on touch screens.
let touch;
$("#stage").addEventListener("touchstart", (e) => { touch = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
$("#stage").addEventListener("touchend", (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x;
  const dy = e.changedTouches[0].clientY - touch.y;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(state.index + (dx < 0 ? 1 : -1));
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

function openRecipeDialog(recipe = null) {
  editing = recipe;
  closeToc();
  form.reset();
  $("#recipeError").textContent = "";
  form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
  $("#preview").hidden = true;
  lastPreviewUrl = "";
  $("#recipeDialogTitle").textContent = recipe ? "Edit recipe" : "Add a recipe";
  $("#recipeDialogIntro").textContent = recipe
    ? "Update the title, your note or your tips. The recipe itself stays as it was imported."
    : "Paste a favorite link and a note about what makes it special. We'll keep just the recipe and photo.";
  $("#recipeSubmit").innerHTML = recipe ? "<span>Save changes</span>" : `${icon("plus")}<span>Add to cookbook</span>`;
  $("#fLink").disabled = !!recipe;
  if (recipe) {
    $("#fTitle").value = recipe.title;
    $("#fName").value = recipe.name || "";
    $("#fLink").value = recipe.link;
    $("#fDesc").value = recipe.description;
    $("#fTips").value = recipe.tips || "";
    setSection(sectionOf(recipe));
  } else {
    $("#fName").value = local.get("name", "");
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
  if (!url || url === lastPreviewUrl || editing) return;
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
  const v = {
    title: $("#fTitle").value.trim(),
    name: $("#fName").value.trim(),
    link: $("#fLink").value.trim(),
    description: $("#fDesc").value.trim(),
    tips: $("#fTips").value.trim(),
    section: getSection(),
  };
  const missing = [
    !v.title && ["#fTitle", "Please add a title."],
    !v.name && ["#fName", "Please add your name."],
    !editing && !/^https?:\/\/\S+\.\S+/i.test(v.link) && ["#fLink", "Please paste a link that starts with https://"],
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
      toast(recipe.data?.found ? "Added to the cookbook." : "Added. This site didn't share recipe details, so it's saved as a link.");
    }
    $("#recipeDialog").close();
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
    const sig = (list) => list.map((r) => [r.id, r.title, r.description, r.tips, r.name, r.section].join("|")).sort().join("\n");
    if (sig(recipes) === sig(state.recipes)) return;
    const currentId = state.recipes[state.index]?.id;
    state.recipes = recipes;
    sortRecipes();
    const i = state.recipes.findIndex((r) => r.id === currentId);
    state.index = i >= 0 ? i : Math.min(state.index, Math.max(0, state.recipes.length - 1));
    renderCard();
    renderToc();
    renderPager();
  } catch {}
}, 30000);

// ---------- start ----------
if (bookId) openBook();
else showStart();
