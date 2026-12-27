/* Lets people install the game as an app that also works without internet. Skipped when it runs inside another site. */
(function () {
  'use strict';
  if (window.top !== window || !('serviceWorker' in navigator)) return;
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* private window: play on without a saved copy */ }));

  // Phones and tablets get a button for it in the menu. Computers have one in the address bar.
  if (!matchMedia('(pointer: coarse)').matches) return;
  const button = document.getElementById('install'), how = document.getElementById('install-how');

  // iPhones and iPads leave installing to the player, so there the button explains how.
  if ('standalone' in navigator) {
    button.hidden = navigator.standalone;
    button.addEventListener('click', () => { how.hidden = !how.hidden; });
    return;
  }

  // Android offers to install the game, and the button takes up the offer.
  let offer = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; button.hidden = false; });
  addEventListener('appinstalled', () => { button.hidden = true; });
  button.addEventListener('click', () => { button.hidden = true; if (offer) offer.prompt(); offer = null; });
})();
