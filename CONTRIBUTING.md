# Contributing

## Set up

You need Node.js 22. The browser tests also need Chromium, which Playwright installs for you.

```sh
npm install
npx playwright install chromium
npm run dev
```

New to the code? Read [How the app works](./docs/architecture.md) first.

## Check your work

`npm run check` runs everything CI runs, and takes a few minutes. While you work, run the parts separately:

| Command | What it protects |
| --- | --- |
| `npm run lint` | Common mistakes, and the boundaries between parts of the code |
| `npm test` | Editing rules, cutting, printer fit, coordinates, and STL files |
| `npm run build` | Types, and the production build |
| `npm run check:manifold` | Printability: generates many bins and checks that each one is a closed, valid solid |
| `npm run test:e2e` | The real app in a browser: editing, preview, caching, and export |

The browser tests reuse a dev server that is already running on port 4173, even one from another checkout. Stop other dev servers first, or the tests will run against the wrong code.

If lint rejects an import, the message says which boundary it crosses. The boundaries are defined in [`.oxlintrc.json`](./.oxlintrc.json).

## If you change the generated shape

Bump `CACHE_KEY_VERSION` in [`src/lib/geometryCache.ts`](./src/lib/geometryCache.ts). Browsers keep generated bins between visits, so without this, returning users will still see the old shape. No check catches this yet.

If the change covers a new kind of shape, add an example to the `cases` list in [`scripts/check-manifold.ts`](./scripts/check-manifold.ts).

## Pull requests

Branch from `main` and open the pull request against `main`. Explain what changed and why, and include a screenshot if it is visible in the app. Update the docs if you change something they describe.

Merging to `main` deploys the site.
