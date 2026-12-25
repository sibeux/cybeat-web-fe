# AGENTS.md

Mandatory guidelines for all AI agents and contributors modifying the `cybeat-web-fe` repository.

## 1. Unit Tests (Vitest)

- **Always add or update unit tests** (`*.spec.ts`) whenever you add new behavior, fix a bug, or change existing behavior.
- **Always run unit tests** before considering a task complete:
  ```bash
  npm test
  ```
- Place test files alongside the source files they test (for example, `AlbumPage.spec.ts` next to `AlbumPage.vue`).
- Use `vitest`, `@vue/test-utils`, and `happy-dom` (configured in `vitest.config.ts`).

## 2. Verification Before Finishing

- Run `npm test` and ensure all tests pass.
- Run `npx vue-tsc --noEmit` (or `npm run build`) to ensure there are no TypeScript or Vite build errors.
