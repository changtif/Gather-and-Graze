// A trimmed copy of the shape real recipe blogs use (Yoast @graph + WPRM).
export const blogHtml = `<!doctype html><html><head>
<title>Orange Olive Oil Cake - My Story Blog</title>
<meta property="og:site_name" content="Love &amp; Lemons">
<meta property="og:image" content="https://example-blog.com/og.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"WebPage","name":"Orange Olive Oil Cake"},
 {"@type":"Recipe","name":"Orange Olive Oil Cake","image":["/img/cake-1200.jpg","/img/cake-600.jpg"],
  "description":"A tender citrus cake with crisp golden edges.",
  "recipeYield":["8","8 slices"],"prepTime":"PT15M","cookTime":"PT40M","totalTime":"PT55M",
  "recipeCategory":["Dessert"],
  "recipeIngredient":["1&#189; cups all-purpose flour","1 &frac12; tsp baking powder","&frac34; cup sugar"],
  "recipeInstructions":[
   {"@type":"HowToSection","name":"Batter","itemListElement":[
     {"@type":"HowToStep","text":"Whisk the flour and baking powder."},
     {"@type":"HowToStep","text":"Fold in the wet ingredients."}]},
   {"@type":"HowToSection","name":"Bake","itemListElement":[
     {"@type":"HowToStep","text":"Bake at 350&deg;F for 35&ndash;40 minutes."}]}]}
]}</script></head><body><p>My grandmother once told me... (2,000 words)</p></body></html>`;

export const noRecipeHtml = `<html><head><title>Bun Rieu | Site</title>
<meta property="og:title" content="Vietnamese Bun Rieu">
<meta property="og:description" content="Crab and tomato noodle soup.">
<meta property="og:image" content="https://cdn.site.com/bun.jpg"></head><body></body></html>`;

export const stringStepsHtml = `<html><head><script type="application/ld+json">
{"@context":"http://schema.org/","@type":["Recipe","NewsArticle"],"name":"Pasta",
 "image":{"@type":"ImageObject","url":"https://x.com/p.jpg"},
 "recipeYield":"4 servings","totalTime":"PT1H15M",
 "recipeIngredient":["pasta"],
 "recipeInstructions":"Boil water.<br>Cook pasta.\\n\\nServe."}
</script></head></html>`;
