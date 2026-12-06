// Killer Circuit trailer: start muted; reload with sound after a visitor clicks unmute.
document.querySelectorAll(".trailer-unmute").forEach((button) => {
  button.addEventListener("click", () => {
    const frame = button.parentElement.querySelector("iframe");
    if (!frame) return;

    // A user-initiated iframe navigation is more reliable than sending an
    // unMute postMessage before the YouTube player API is ready.
    frame.src = "https://www.youtube-nocookie.com/embed/v8oIE6fA_gI?autoplay=1&mute=0&controls=1&playsinline=1";
    button.classList.add("is-hidden");
  });
});


// Load the most recently published Steam Workshop statistics.
(async () => {
  const visitors = document.getElementById("steam-unique-visitors");
  const subscribers = document.getElementById("steam-subscriptions");
  const updated = document.getElementById("steam-stats-updated");
  if (!visitors || !subscribers || !updated) return;

  try {
    const response = await fetch("steam-workshop-stats.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Statistics file unavailable");
    const stats = await response.json();
    if (stats.totals.views !== undefined) visitors.textContent = Number(stats.totals.views).toLocaleString();
    subscribers.textContent = Number(stats.totals.subscriptions).toLocaleString();
    const date = new Date(stats.updated_at);
    updated.textContent = "Last updated " + date.toLocaleDateString(undefined, {
      year: "numeric", month: "long", day: "numeric"
    }) + " · Updates weekly";
  } catch (error) {
    updated.textContent = "Showing the latest published statistics; refresh unavailable.";
  }
})();
