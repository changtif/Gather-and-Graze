import { getStore } from "@netlify/blobs";
import { createHandler } from "../lib/api.mjs";

// Netlify Blobs needs no setup: the store is created on first use.
export default async (req) => {
  const store = getStore({ name: "gather-and-graze", consistency: "strong" });
  return createHandler({ store })(req);
};

export const config = { path: "/api/*" };
