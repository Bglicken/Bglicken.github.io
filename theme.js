(function () {
  const storageKey = "ben-glicken-theme";
  let savedTheme = null;
  try { savedTheme = localStorage.getItem(storageKey); } catch (_) {}

  if (savedTheme === "light" || savedTheme === "dark") {
    document.documentElement.dataset.theme = savedTheme;
  }

  function updateThemeButton() {
    const isDark = document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.querySelectorAll(".theme-toggle").forEach((button) => {
      const label = isDark ? "Light mode" : "Dark mode";
      button.innerHTML = (isDark ? "☼" : "◐") + " <span>" + label + "</span>";
      button.setAttribute("aria-label", "Switch to " + label.toLowerCase());
      button.setAttribute("aria-pressed", String(isDark));
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    updateThemeButton();
    document.querySelectorAll(".theme-toggle").forEach((button) => {
      button.addEventListener("click", () => {
        const currentIsDark = document.documentElement.dataset.theme === "dark" ||
          (!document.documentElement.dataset.theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
        const nextTheme = currentIsDark ? "light" : "dark";
        document.documentElement.dataset.theme = nextTheme;
        try { localStorage.setItem(storageKey, nextTheme); } catch (_) {}
        updateThemeButton();
      });
    });
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    if (!document.documentElement.dataset.theme) updateThemeButton();
  });
})();
