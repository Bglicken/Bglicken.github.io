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
