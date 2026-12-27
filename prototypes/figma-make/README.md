# Figma Make prototype

This standalone React/Vite prototype is a visual reference, not the Nuxt application. Figma Make previews this directory. The repository root remains the Nuxt app and its setup is documented in the root README.

To run the prototype locally from this directory with Node.js 22.12+ and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Run `pnpm exec tsc --noEmit && pnpm build` to check the prototype. Its development and build commands do not require a database or credentials.
