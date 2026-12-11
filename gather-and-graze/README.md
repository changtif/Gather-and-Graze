# Gather & Graze

A shared recipe book. Someone starts a cookbook and shares the link. Anyone with the link can flip through it and add recipes: they paste a link and the site keeps just the recipe (photo, ingredients, steps, time, servings), with none of the blog post around it. Each recipe page links back to the original.

**Fields when adding a recipe:** Title, Your name, Link, Short Description, Additional Tips (optional).

## How the import works

Most recipe sites publish their recipe as hidden structured data (schema.org `Recipe` JSON-LD) so Google can show recipe cards. The server function fetches the page, reads that data and throws away everything else. If a site has no structured recipe, the recipe is saved as a "Recipe link" card: you get the title, photo and your note, plus a button to the original.

If a site blocks hot-linked photos, the page loads the photo through `/api/img` instead.

## What's in here

```
public/                 the website (plain HTML/CSS/JS, no build step)
netlify/functions/api.mjs   the one server function, wired to /api/*
netlify/lib/recipe.mjs      fetch + extract the recipe from a link
netlify/lib/api.mjs         cookbooks and recipes, stored in Netlify Blobs
tests/                  node --test tests for the parser and the API
```

Storage is **Netlify Blobs**, which Netlify turns on for you automatically, so there's no database to set up.

## Put it online (about 5 minutes)

**Option A: GitHub + Netlify (recommended, auto-deploys on every change)**
1. Make a new GitHub repository and upload this folder's contents.
2. On [app.netlify.com](https://app.netlify.com), choose **Add new site → Import an existing project** and pick the repo.
3. Leave the build settings as they are (they come from `netlify.toml`) and click **Deploy**.

**Option B: from your computer**
```bash
npm install
npx netlify login
npx netlify deploy --prod
```

Optional: in Netlify, go to **Domain management** to give it a custom domain or a nicer `*.netlify.app` name.

## Run it on your computer

```bash
npm install
npm run dev      # opens http://localhost:8888 with the functions and a local Blobs store
npm test         # parser + API tests
```

## Who can do what

- **Anyone with the cookbook link** can view it and add recipes. There are no accounts. A cookbook's link is a random code, so it can't be guessed. Treat it the way you'd treat a shared Google Doc link.
- **The person who added a recipe** can edit or remove it from the same browser.
- **The person who started the cookbook** can rename it and remove any recipe from the browser they created it in.

These permissions are tied to keys stored in the browser. If you clear your browser data or switch devices, you keep the ability to view and add recipes, but you lose the ability to edit and remove the ones you made earlier.

## Limits and ideas for later

- Some sites (a few big publishers, sites behind paywalls, or ones using bot protection) refuse requests from servers. Those recipes still save as link cards.
- A cookbook holds up to 300 recipes, and imports are cached for a day.
- Possible next steps: sign-in so edit rights work on every device, drag-to-reorder, sections (Starters / Mains / Sweets), and a print-friendly view.
