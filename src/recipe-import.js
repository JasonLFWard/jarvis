function recipeEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a valid recipe link, or fill in the recipe manually.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("This recipe link is not supported. You can still enter the recipe manually.");
  }
  let match;
  if (url.hostname === "cookbook.airon.app" && url.pathname === "/") {
    match = /^#\/(en|pl)\/r\/(plwb|plws)-(\d+)\/?$/.exec(url.hash);
  } else if (url.hostname === "recipes.airon.app" && !url.hash) {
    const path = /^\/v1\/recipes\/(plwb|plws)(?::|%3a)(\d+)\/?$/i.exec(url.pathname);
    if (path) match = [null, url.searchParams.get("lang") || "en", path[1].toLowerCase(), path[2]];
  }
  if (!match || !["en", "pl"].includes(match[1])) {
    throw new Error("This link is not supported. Try an Open Recipe Corpus cookbook link, or enter the recipe manually.");
  }
  return `https://recipes.airon.app/v1/recipes/${match[2]}:${match[3]}?lang=${match[1]}`;
}

function isText(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function importRecipe(value, fetcher = (...args) => globalThis.fetch(...args)) {
  const endpoint = recipeEndpoint(value);
  let response;
  try {
    response = await fetcher(endpoint, {
      signal: AbortSignal.timeout(20000), credentials: "omit", redirect: "error",
    });
  } catch (error) {
    if (error instanceof TypeError || error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error("Could not reach the recipe source. You can still enter the recipe manually.");
    }
    throw error;
  }
  if (!response.ok) {
    throw new Error(`Recipe import failed (${response.status}). You can still enter the recipe manually.`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("The recipe source returned invalid data. Enter the recipe manually instead.");
    throw error;
  }
  const recipe = payload?.recipe;
  const credit = recipe?.attribution;
  if (!recipe || !isText(recipe.name, 200) || !Array.isArray(recipe.ingredients) ||
      !Array.isArray(recipe.steps) || !credit ||
      !isText(credit.credit, 2000) || !isText(credit.changes, 2000) ||
      credit.license !== "CC-BY-SA-4.0" ||
      ![credit.url, credit.revision_url, credit.history_url, credit.license_url].every(isHttpsUrl) ||
      [credit.url, credit.revision_url, credit.history_url, credit.license_url].some((url) => url.length > 2048) ||
      typeof credit.machine_translated !== "boolean") {
    throw new Error("The recipe or its required source information is incomplete. Enter it manually instead.");
  }
  const ingredients = recipe.ingredients.map((item) => {
    if (!item || !isText(item.name, 500) ||
        !(item.qty === null || (typeof item.qty === "number" && Number.isFinite(item.qty))) ||
        !(item.unit === null || typeof item.unit === "string") ||
        !(item.note === undefined || item.note === null || typeof item.note === "string")) {
      throw new Error("The recipe has an unsupported ingredient. Enter it manually instead.");
    }
    return [item.qty, item.unit === "to_taste" ? "to taste" : item.unit, item.name, item.note]
      .filter((part) => part !== null && part !== undefined && part !== "").join(" ");
  });
  if (!ingredients.length || ingredients.some((line) => line.length > 500) ||
      !recipe.steps.length || recipe.steps.some((step) => !isText(step, 20000))) {
    throw new Error("The recipe is incomplete or too large. Enter it manually instead.");
  }
  const joinedIngredients = ingredients.join("\n");
  const instructions = recipe.steps.join("\n\n");
  if (joinedIngredients.length > 20000 || instructions.length > 20000) {
    throw new Error("The recipe is too large to import. Enter it manually instead.");
  }
  return {
    name: recipe.name,
    ingredients: joinedIngredients,
    instructions,
    sourceUrl: value,
    attribution: {
      credit: credit.credit, url: credit.url, revisionUrl: credit.revision_url,
      historyUrl: credit.history_url, license: credit.license, licenseUrl: credit.license_url,
      changes: credit.changes, machineTranslated: credit.machine_translated,
    },
  };
}
