/* support.js — runtime mínimo para abrir los mockups .dc.html en cualquier navegador (P0-31).
   Mueve <helmet> al <head>, muestra <x-dc> como bloque e ignora la lógica del editor de diseño.
   Solo para ilustrar: la app real no usa este archivo. */
(function () {
  window.DCLogic = window.DCLogic || class { renderVals() { return {}; } };
  function boot() {
    document.querySelectorAll('helmet').forEach(function (h) {
      while (h.firstChild) document.head.appendChild(h.firstChild);
      h.remove();
    });
    document.querySelectorAll('x-dc').forEach(function (x) { x.style.display = 'block'; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
