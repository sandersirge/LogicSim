# LogicSim on the web

The web version of LogicSim (Angular + TypeScript), see milestone 10 in `../docs/devplan.md`.
It uses the same circuit files, examples and lessons as the desktop app.
Live at https://sandersirge.github.io/LogicSim/, published by `../.github/workflows/pages.yml` on
every push to main that changes the web version, the examples or the lessons.

```shell
npm install
npm start                  # http://localhost:4200
npm run test:engine        # the engine's, editor's, learning mode's and canvas logic's tests (Node + Vitest)
npm run typecheck:engine   # strict type check of the engine and its tests
npm test -- --watch=false  # the app's tests
npm run build              # production build into dist/
npm run e2e                # end-to-end tests (Playwright, Chromium) of the build as GitHub Pages serves it
```

The end-to-end tests (`e2e/`) need Chromium once: `npx playwright install chromium`. They build
with the base href `/LogicSim/`, serve `dist/` with `e2e/serve.mjs` and click through the main
flows at desktop and phone size: an example, wiring a switch to an LED, the browser's storage,
chips, a lesson step, the tour, editing in place, the command list, the themes, a copied link, a
saved picture, the app without a network, and the phone layout.

`start`, `build` and `test` first copy `../examples` and `../lessons` into `public/` (Angular
serves assets only from inside `web/`); the copies are not committed.

- `src/app/engine/`: the simulation engine.
- `src/app/canvas/`: geometry and camera, the part drawings (`painter.ts`, a port of
  `../src/gui/draw.cpp`), the animations (`animator.ts`) and the canvas component.
- `src/app/editor/`: the editor (`editor.ts`, a port of `../src/gui/editor.cpp` without the GUI:
  document, undo, selection, gestures in grid units, simulation) and the service that wraps it
  for Angular (signals, files, the browser's storage).
- `src/app/learning/`: the learning mode: the lesson being done and the tour (framework-free,
  tested in Node), the service that keeps the progress, the Learn window, the lesson panel and the
  tour's callout.
- `src/app/panels/`: the menu bar, the toolbox, the properties panel, the side panels' edges
  (`splitter.ts`) and layout (`layout.ts`), the icons and the New chip dialog.
- `src/styles.scss`: the dark and the light theme. Their colours are also in the desktop app's
  `inc/gui/theme.hpp` and `src/gui/theme.cpp`, and those of the canvas in `painter.ts` and
  `inc/gui/draw.hpp`: change both (a test compares them).
- `public/sw.js`: the service worker that lets the app open without a network;
  `scripts/write-sw.mjs` writes the list of files to keep into it after a build. Development has none.

The engine in `src/app/engine/` is a port of `../src/core`. `engine-tests/traces.json` is written
by the desktop engine (`LOGICSIM_WRITE_TRACES=1 build/bin/trace_test`), and the web engine's tests
must reproduce it exactly, change by change, for every example.
