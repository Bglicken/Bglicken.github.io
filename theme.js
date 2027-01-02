(function () {
  "use strict";

  const storageKey = "ben-glicken-theme";
  const validThemes = ["light", "system", "dark"];
  const root = document.documentElement;

  let savedTheme = null;
  try { savedTheme = localStorage.getItem(storageKey); } catch (_) {}
  const initialTheme = validThemes.includes(savedTheme) ? savedTheme : "system";
  root.dataset.theme = initialTheme;

  function initializeThemeControl() {
    const themeControl = document.querySelector(".theme-control");
    const themeToggle = document.querySelector(".theme-toggle");
    const themeMenu = document.querySelector("#theme-menu");
    const themeButtons = document.querySelectorAll("[data-theme-choice]");

    function applyTheme(theme) {
      if (!validThemes.includes(theme)) return;
      root.dataset.theme = theme;
      themeButtons.forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
      });
      try { localStorage.setItem(storageKey, theme); } catch (_) {}
    }

    function setMenuOpen(open) {
      if (!themeControl || !themeToggle || !themeMenu) return;
      themeControl.classList.toggle("is-open", open);
      themeToggle.setAttribute("aria-expanded", String(open));
      themeMenu.setAttribute("aria-hidden", String(!open));
      themeMenu.inert = !open;
    }

    themeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        applyTheme(button.dataset.themeChoice);
        setMenuOpen(false);
      });
    });
    themeButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themeChoice === initialTheme));
    });

    if (themeControl && themeToggle && themeMenu) {
      themeToggle.addEventListener("click", (event) => {
        event.stopPropagation();
        setMenuOpen(!themeControl.classList.contains("is-open"));
      });

      document.addEventListener("click", (event) => {
        if (!themeControl.contains(event.target)) setMenuOpen(false);
      });
      document.addEventListener("focusin", (event) => {
        if (!themeControl.contains(event.target)) setMenuOpen(false);
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && themeControl.classList.contains("is-open")) {
          setMenuOpen(false);
          themeToggle.focus();
        }
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeThemeControl, { once: true });
  } else {
    initializeThemeControl();
  }
})();
