# LogicSim on the web

The web version of LogicSim (Angular + TypeScript), see milestone 10 in `../docs/devplan.md`.
It uses the same circuit files, examples and lessons as the desktop app.

```shell
npm install
npm start                 # http://localhost:4200
npm run test:engine       # the simulation engine's tests (Node + Vitest)
npm run typecheck:engine  # strict type check of the engine and its tests
npx ng test --watch=false # the app's tests
npx ng build              # production build into dist/
```

The engine in `src/app/engine/` is a port of `../src/core`. `engine-tests/traces.json` is written
by the desktop engine (`LOGICSIM_WRITE_TRACES=1 build/bin/trace_test`), and the web engine's tests
must reproduce it exactly, change by change, for every example.
