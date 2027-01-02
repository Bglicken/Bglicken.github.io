(function () {
  "use strict";

  const themeButtons = document.querySelectorAll("[data-theme-choice]");
  const themeRoot = document.documentElement;
  const storageKey = "ben-glicken-theme";
  const validThemes = ["light", "system", "dark"];
  const savedTheme = (() => {
    try { return localStorage.getItem(storageKey); } catch (_) { return null; }
  })();
  const initialTheme = validThemes.includes(savedTheme) ? savedTheme : "system";

  function applySiteTheme(theme) {
    if (!validThemes.includes(theme)) return;
    themeRoot.dataset.theme = theme;
    themeButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
    });
    try { localStorage.setItem(storageKey, theme); } catch (_) { /* Storage may be unavailable. */ }
  }

  themeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      applySiteTheme(button.dataset.themeChoice);
      setThemeMenuOpen(false);
    });
  });
  applySiteTheme(initialTheme);

  const themeControl = document.querySelector(".theme-control");
  const themeToggle = document.querySelector(".theme-toggle");
  const themeMenu = document.querySelector("#theme-menu");

  function setThemeMenuOpen(open) {
    if (!themeControl || !themeToggle || !themeMenu) return;
    themeControl.classList.toggle("is-open", open);
    themeToggle.setAttribute("aria-expanded", String(open));
    themeMenu.setAttribute("aria-hidden", String(!open));
    themeMenu.inert = !open;
  }

  if (themeControl && themeToggle && themeMenu) {
    themeToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      setThemeMenuOpen(!themeControl.classList.contains("is-open"));
    });

    document.addEventListener("click", (event) => {
      if (!themeControl.contains(event.target)) setThemeMenuOpen(false);
    });

    document.addEventListener("focusin", (event) => {
      if (!themeControl.contains(event.target)) setThemeMenuOpen(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && themeControl.classList.contains("is-open")) {
        setThemeMenuOpen(false);
        themeToggle.focus();
      }
    });
  }
})();