// The preference applies only to this public page. Household plans live separately.
export function homepageSeason(date, occasion = "automatic") {
  const december = date.getMonth() === 11 && occasion === "automatic";
  return { scene: december ? "december" : "everyday", preparation: december && date.getDate() <= 25 };
}

export function bindHomepageSeason() {
  const scene = document.querySelector("#readiness-scene");
  const chooser = document.querySelector("#homepage-occasion");
  if (!scene || !chooser) return;
  const key = "bni.homepage.occasion";
  let timer;
  function restore() {
    try {
      const saved = localStorage.getItem(key);
      chooser.value = [...chooser.options].some(option => option.value === saved) ? saved : "automatic";
    } catch { /* Local preferences may be unavailable in a private browser. */ }
  }
  function render() {
    const now = new Date();
    const { scene: selected, preparation } = homepageSeason(now, chooser.value);
    const src = "/brand/bni-" + selected + ".webp";
    if (scene.dataset.selected !== selected) {
      scene.dataset.selected = selected;
      delete scene.dataset.fallback;
      scene.src = src;
    }
    document.querySelector("#holiday-preparation").hidden = !preparation;
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    clearTimeout(timer);
    timer = setTimeout(render, next.getTime() - now.getTime() + 25);
  }
  function fallback() {
    if (scene.dataset.fallback || scene.complete && scene.naturalWidth) return;
    scene.dataset.fallback = "avatar";
    scene.src = "/brand/bni-avatar.webp";
  }
  scene.addEventListener("error", fallback);
  function refresh() { restore(); render(); }
  chooser.addEventListener("change", () => {
    try { localStorage.setItem(key, chooser.value); } catch { /* Keep the choice for this visit. */ }
    render();
  });
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", event => { if (!event.key || event.key === key) refresh(); });
  refresh();
  if (scene.complete && !scene.naturalWidth) fallback();
  chooser.closest("label").hidden = false;
}

if (typeof document !== "undefined") bindHomepageSeason();
