---
"@knocklabs/agent-toolkit": patch
---

Fix the `./human-in-the-loop` package export to point at `./dist/human-in-the-loop.js` and `./dist/human-in-the-loop.d.ts`, which is what the build actually emits for the flat `src/human-in-the-loop.ts` entry. Previously the export pointed at `./dist/human-in-the-loop/index.js`, a file that is never emitted, so importing `@knocklabs/agent-toolkit/human-in-the-loop` failed with `ERR_MODULE_NOT_FOUND` at runtime and `TS2307` in TypeScript.
