(() => {
  "use strict";

  const safeRead = (key, fallback) => {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  };

  const menuButton = document.querySelector(".nav-toggle");
  const nav = document.querySelector(".main-nav");
  if (menuButton && nav) {
    menuButton.addEventListener("click", () => {
      const isOpen = menuButton.getAttribute("aria-expanded") === "true";
      menuButton.setAttribute("aria-expanded", String(!isOpen));
      menuButton.setAttribute("aria-label", isOpen ? "展开导航" : "收起导航");
      nav.classList.toggle("is-open", !isOpen);
    });
    nav.addEventListener("click", (event) => {
      if (event.target.closest("a")) {
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", "展开导航");
        nav.classList.remove("is-open");
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menuButton.getAttribute("aria-expanded") === "true") {
        menuButton.setAttribute("aria-expanded", "false");
        menuButton.setAttribute("aria-label", "展开导航");
        nav.classList.remove("is-open");
        menuButton.focus();
      }
    });
  }

  document.querySelectorAll("[data-current-year]").forEach((element) => {
    element.textContent = String(new Date().getFullYear());
  });

  const stats = safeRead("orbit-watch-stats", { runs: 0 });
  const scores = safeRead("orbit-watch-scores", []);
  const best = Array.isArray(scores) ? scores.reduce((top, item) => Math.max(top, Number(item.score) || 0), 0) : 0;
  document.querySelectorAll("[data-best-score]").forEach((element) => {
    element.textContent = String(best).padStart(6, "0");
  });
  document.querySelectorAll("[data-run-count]").forEach((element) => {
    element.textContent = String(Math.max(0, Number(stats.runs) || 0)).padStart(2, "0");
  });
})();
