import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../netlify/lib/api.mjs";
import { blogHtml } from "./fixtures.mjs";

function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
    async setJSON(k, v) { m.set(k, structuredClone(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}

let fetches = 0;
const fakeFetch = async (url) => {
  fetches++;
  return new Response(blogHtml, { status: 200, headers: { "content-type": "text/html" } });
};

const h = createHandler({ store: memoryStore(), fetchImpl: fakeFetch });
const call = async (method, path, body, key) => {
  const res = await h(new Request("https://site.test" + path, {
    method,
    headers: { "content-type": "application/json", ...(key ? { "x-key": key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }));
  return { status: res.status, data: await res.json() };
};

test("full cookbook flow", async () => {
  let r = await call("POST", "/api/books", { title: "The Growth Marketing Table", subtitle: "Good food" });
  assert.equal(r.status, 201);
  const { book, ownerKey } = r.data;

  r = await call("POST", "/api/import", { url: "https://example-blog.com/cake" });
  assert.equal(r.data.title, "Orange Olive Oil Cake");

  r = await call("POST", `/api/books/${book.id}/recipes`, {
    title: "Orange Olive Oil Cake", name: "Mai", link: "https://example-blog.com/cake",
    description: "Tender and citrusy.", tips: "Dust with sugar.",
  });
  assert.equal(r.status, 201);
  assert.equal(fetches, 1, "save reuses the cached import");
  const { recipe, token } = r.data;
  assert.equal(recipe.data.ingredients.length, 3);
  assert.equal(recipe.tokenHash, undefined);

  r = await call("GET", `/api/books/${book.id}`);
  assert.equal(r.data.recipes.length, 1);
  assert.equal(r.data.book.ownerHash, undefined);

  r = await call("PUT", `/api/books/${book.id}/recipes/${recipe.id}`, { tips: "x" }, "wrong");
  assert.equal(r.status, 403);
  r = await call("PUT", `/api/books/${book.id}/recipes/${recipe.id}`, { tips: "Serve warm." }, token);
  assert.equal(r.data.recipe.tips, "Serve warm.");

  r = await call("PATCH", `/api/books/${book.id}`, { title: "Renamed" }, token);
  assert.equal(r.status, 403);
  r = await call("PATCH", `/api/books/${book.id}`, { title: "Renamed" }, ownerKey);
  assert.equal(r.data.book.title, "Renamed");

  r = await call("DELETE", `/api/books/${book.id}/recipes/${recipe.id}`, null, ownerKey);
  assert.equal(r.status, 200);
  r = await call("GET", `/api/books/${book.id}`);
  assert.equal(r.data.recipes.length, 0);
});

test("validation and errors", async () => {
  let r = await call("POST", "/api/books", { title: "" });
  assert.equal(r.status, 400);
  r = await call("GET", "/api/books/nope!!");
  assert.equal(r.status, 404);
  r = await call("POST", "/api/import", { url: "http://localhost:3000" });
  assert.equal(r.status, 422);
  const { data } = await call("POST", "/api/books", { title: "B" });
  r = await call("POST", `/api/books/${data.book.id}/recipes`, { title: "T", link: "https://a.com/x" });
  assert.equal(r.status, 400);
});
