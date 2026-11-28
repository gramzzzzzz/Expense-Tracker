// Applies the saved theme before first paint (no flash). External file so the CSP needs no inline scripts.
(function () {
  var t = localStorage.getItem("theme") || "system";
  var dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
