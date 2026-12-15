```sh
bun install
cat .env.example
bun run dev:backend
bunx convex env set CLERK_JWT_ISSUER_DOMAIN "$CLERK_JWT_ISSUER_DOMAIN"
bunx convex env set BUDGE_OWNER_SUBJECT "$BUDGE_OWNER_SUBJECT"
bun run dev
bun run check:fast
bun run check
bun run test:e2e:local
```

```sh
bunx convex login
bun run agent setup --prod  # Replaces the active production Agent Key.
bun run agent rotate
bun run agent revoke
```
