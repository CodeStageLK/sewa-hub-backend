# SERV HUB Backend

Independent NestJS modular-monolith API foundation. Phase 1 includes
configuration validation, structured logging, security middleware, CORS,
request validation, error handling, Swagger, and a liveness endpoint.
Authentication, authorization, database entities and business workflows are
not implemented.

## Setup

Requires Node.js 22 and pnpm 10. PostgreSQL is required for future database
work; the current liveness endpoint does not connect to it.

```powershell
pnpm install
Copy-Item .env.example .env
# Replace both JWT placeholders with different randomly generated secrets.
pnpm start:dev
```

Configure `NODE_ENV`, `PORT`, `DATABASE_URL`, `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET` and comma-separated `CORS_ORIGINS` in `.env`. Use distinct
random secrets of at least 32 characters and an appropriate PostgreSQL URL.
In production, `CORS_ORIGINS` must contain the exact HTTPS origins of the
deployed frontends; wildcard origins are not accepted. Secrets must not be
committed. All required values are validated on startup.
The local API listens on port 3000 by default in the example configuration.

## API

- `GET /api/v1/health` returns `{"status":"ok"}` when the process responds.
  It is a liveness check, not a database readiness check.
- Swagger UI: `/api/v1/docs`; OpenAPI JSON: `/api/v1/docs-json`.

The OpenAPI document is the contract source of truth. API contract changes
must be documented and clients updated independently.

## Commands

- `pnpm start:dev` — development server
- `pnpm build`, `pnpm start:prod` — production build and start
- `pnpm lint`, `pnpm format`, `pnpm typecheck` — code checks and formatting
- `pnpm test`, `pnpm test:e2e` — unit and HTTP integration tests
- `pnpm prisma:generate`, `pnpm prisma:seed` — Prisma client and seed commands

The Prisma schema is intentionally empty of domain models. No migration or
seed data is applied in Phase 1. See `docs/` for the cross-project architecture
and setup notes. Docker builds independently using the project's lockfile.
# Admin user management

Authenticated administrators with `users.manage` can use `GET /api/v1/admin/users`
(`page`, `limit`, `search`), `PATCH /api/v1/admin/users/:id` and
`DELETE /api/v1/admin/users/:id`. List responses contain `items`, `total`,
`page` and `limit`; deleted users are excluded. Updates support `email`,
`status`, customer `firstName`/`lastName`, and `roles`. Customer and provider
roles require the matching existing profile. Removing a provider role
deactivates the provider profile; restoring the role does not reactivate it.
Email changes invalidate outstanding tokens and sessions and require
re-verification via the existing resend flow. Soft deletion revokes sessions
and tokens and deactivates the provider profile while preserving history.
Administrators cannot manage their own account, only super-administrators can
manage administrators, and super-administrator accounts cannot be changed
through these endpoints. Mutations are audited.

## Service category management

`GET /api/v1/admin/categories` returns paginated categories with `serviceCount`
(all directly assigned services, including inactive or soft-deleted ones) and
`childCount` (non-deleted direct subcategories). `POST /api/v1/admin/categories`
creates a category; `PATCH /api/v1/admin/categories/:id` updates it.
`DELETE /api/v1/admin/categories/:id` soft-deletes an empty category and
returns 204, or 409 if it has services or subcategories. All require
`categories.manage`. Deletion retains historical relationships and reserves
the category slug. Category creation, reassignment, and deletion coordinate
through database row locks to prevent concurrent assignments to deleted
categories.
