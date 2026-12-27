# Porto Vento Grand Prix

A 3D racing game that runs in your browser. Race nine rivals around a seaside circuit, or chase your own ghost in a time trial.

**Play it: https://jackyc48.github.io/porto-vento-grand-prix/**

Works with a keyboard, a gamepad or a touchscreen.

## Running it yourself

There is nothing to install or build. Serve this folder with any web server and open the address it gives you:

```bash
python3 -m http.server 8000
```

The 3D library (three.js) and the font load from the internet, so you need to be online.

## Tests

You need Node and Google Chrome.

```bash
node --test --test-concurrency=3 tests/*.test.mjs
```

The circuit, teams, drivers and sponsors are made up.
