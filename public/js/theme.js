// Runs in <head> so the last-used theme is applied before first paint (login screen included).
(function () {
  var theme = localStorage.getItem('radioapp-theme');
  if (theme) document.documentElement.setAttribute('data-theme', theme);
})();
