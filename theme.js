(function () {
  "use strict";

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
    document.querySelectorAll("[data-theme-choice]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
    });
    try { localStorage.setItem(storageKey, theme); } catch (_) { /* Storage may be unavailable. */ }
  }

  function initializeThemeControl() {
    const themeButtons = document.querySelectorAll("[data-theme-choice]");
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

    themeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        applySiteTheme(button.dataset.themeChoice);
        setThemeMenuOpen(false);
      });
    });

    applySiteTheme(initialTheme);

    if (!themeControl || !themeToggle || !themeMenu) return;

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

  // Apply the saved theme immediately, then wait for the page controls to exist.
  applySiteTheme(initialTheme);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeThemeControl, { once: true });
  } else {
    initializeThemeControl();
  }
})();