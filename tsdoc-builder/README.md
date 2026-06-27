# tsdoc-builder

Generates the minimal API reference from exported declarations that have TSDoc comments.

```sh
npm run docs
```

The output is written to `dist/reference.html`. The builder reads TypeScript source files under `src/`, extracts documented exported declarations and documented members, and renders a single static HTML file using the playground color palette.
