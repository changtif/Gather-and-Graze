import test from "node:test";
import assert from "node:assert/strict";
import { parseRecipe, checkUrl } from "../netlify/lib/recipe.mjs";
import { blogHtml, noRecipeHtml, stringStepsHtml } from "./fixtures.mjs";

test("pulls just the recipe out of a blog page", () => {
  const r = parseRecipe(blogHtml, "https://example-blog.com/orange-cake/");
  assert.equal(r.found, true);
  assert.equal(r.title, "Orange Olive Oil Cake");
  assert.equal(r.image, "https://example-blog.com/img/cake-1200.jpg");
  assert.deepEqual(r.ingredients, ["1½ cups all-purpose flour", "1 ½ tsp baking powder", "¾ cup sugar"]);
  assert.deepEqual(r.steps, [
    { heading: "Batter" },
    { text: "Whisk the flour and baking powder." },
    { text: "Fold in the wet ingredients." },
    { heading: "Bake" },
    { text: "Bake at 350°F for 35–40 minutes." },
  ]);
  assert.equal(r.time, "55 minutes");
  assert.equal(r.serves, "Makes 8 slices");
  assert.equal(r.category, "Dessert");
  assert.equal(r.site, "Love & Lemons");
});

test("falls back to page preview data when there is no recipe markup", () => {
  const r = parseRecipe(noRecipeHtml, "https://www.site.com/bun-rieu");
  assert.equal(r.found, false);
  assert.equal(r.title, "Vietnamese Bun Rieu");
  assert.equal(r.image, "https://cdn.site.com/bun.jpg");
  assert.equal(r.site, "site.com");
  assert.deepEqual(r.ingredients, []);
});

test("handles text instructions, ImageObject, array @type", () => {
  const r = parseRecipe(stringStepsHtml, "https://x.com/pasta");
  assert.equal(r.image, "https://x.com/p.jpg");
  assert.deepEqual(r.steps.map((s) => s.text), ["Boil water.", "Cook pasta.", "Serve."]);
  assert.equal(r.serves, "Serves 4");
  assert.equal(r.time, "1 hr 15 min");
});

test("refuses private and non-web links", () => {
  for (const u of ["http://localhost/x", "http://127.0.0.1", "http://192.168.1.4", "ftp://a.com", "http://[::1]/", "http://intranet/"]) {
    assert.throws(() => checkUrl(u), u);
  }
  assert.ok(checkUrl("https://www.loveandlemons.com/recipe/"));
});
