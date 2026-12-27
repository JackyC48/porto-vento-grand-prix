# Porto Vento Grand Prix

A 3D racing game that runs in your browser. Race nine rivals around a seaside circuit, or chase your own ghost in a time trial.

**Play it: https://jackyc48.github.io/porto-vento-grand-prix/**

Works with a keyboard, a gamepad or a touchscreen.

## Installing it on a phone

The installed game has its own icon, opens full screen, works without internet and updates itself.

- **Android:** open the link in Chrome and tap **Install** in the game's menu. Chrome only offers this once you have played for half a minute. Before that, open Chrome's ⋮ menu and choose **Add to Home screen**.
- **iPhone and iPad:** open the link in Safari, then choose **Share** and **Add to Home Screen**. Open it once while you are online.

## Running it yourself

There is nothing to build. Serve this folder with any web server and open the address it gives you:

```bash
python3 -m http.server 8000
```

The 3D library (three.js) and the font load from the internet, so you need to be online the first time.

## Tests

You need Node and Google Chrome.

```bash
node --test --test-concurrency=3 tests/*.test.mjs
```

The circuit, teams, drivers and sponsors are made up.
