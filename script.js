// Reserved for future site interactions.


// Killer Circuit trailer: start muted, then let visitors enable sound with one click.
document.querySelectorAll(".trailer-unmute").forEach((button) => {
  button.addEventListener("click", () => {
    const frame = button.parentElement.querySelector("iframe");
    if (!frame) return;
    frame.contentWindow.postMessage(
      JSON.stringify({ event: "command", func: "unMute", args: [] }),
      "https://www.youtube-nocookie.com"
    );
    button.classList.add("is-hidden");
  });
});
