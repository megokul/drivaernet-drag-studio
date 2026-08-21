import { renderStudio } from "./studio.js";
import { renderGallery } from "./gallery.js";
import { renderExplore } from "./explore.js";
import { renderExplainer } from "./explainer.js";

const app = document.getElementById("app");
const routes = {
  studio: renderStudio,
  gallery: renderGallery,
  explore: renderExplore,
  explainer: renderExplainer,
};

function routeName() {
  const raw = (location.hash || "#studio").slice(1);
  const name = raw.split("?")[0];
  return routes[name] ? name : "studio";
}

async function go() {
  const name = routeName();
  document.querySelectorAll("nav a").forEach((a) => {
    a.classList.toggle("active", a.dataset.route === name);
  });
  app.innerHTML = "<p class='lede'>Loading…</p>";
  try {
    await routes[name](app);
  } catch (err) {
    app.innerHTML = `<p class="warn">Could not load this view. Is the API running? (${err.message})</p>`;
  }
}

window.addEventListener("hashchange", go);
go();
