---
name: api-design
description: REST API design rules for Axie Studio — resources over actions, predictable URLs, correct HTTP method and status semantics, the one error shape, query params, versioning, and cross-endpoint consistency. Use whenever adding, changing, or reviewing an endpoint in apps/gateway, apps/app/backend/v1, or apps/payment/platform, or when wiring a frontend API client.
---

# api-design — the eight REST patterns, Axie Studio edition

## The one idea

Four sentences carry the whole skill:

1. The **URL identifies a thing** — it never describes an action.
2. The **HTTP method describes the operation** on that thing.
3. The **status code reports the outcome** at the envelope level.
4. The **error body explains** — structured, predictable, machine-readable.

A developer who has seen one endpoint should be able to predict endpoint N+1
without opening docs. Consistency is the feature; everything below serves it.

## The repo contract — already decided, never reinvent

Hono on Bun, Drizzle. The surfaces:

| Surface | Code | Public prefix |
|---|---|---|
| Gateway | `apps/gateway/src` | `/api/*` (auth, contact, project requests) and `/v1/*` |
| Control-plane API | `apps/app/backend/v1/app/*` | `/app/api/v1/*` |
| Runtime API | `apps/app/backend/v1/business/*` | `/business/<uuid>/api/v1/*` |
| Public runtime API | `apps/app/backend/v1/business/public*.ts` | `/business/<uuid>/api/public/*` |
| Payments Worker | `apps/payment/platform/src/routes/*` | `/business/<uuid>/api/v1/payments/*`, `/internal/*` |

**Paths must match this table before they match your taste.** `/app` is the platform
console; `/business/<uuid>` is one customer's runtime plane. A visitor has no cookie,
which is why the public surfaces are separate routes under the same prefix.

**Error shape — one, everywhere** (`apps/app/backend/v1/lib/respond.ts`, re-exported by
`apps/gateway/src/lib/errors.ts`):

```jsonc
{ "error": { "code": "payment_not_configured", "message": "…", "requestId": "…" } }
```

- `code` is a stable snake_case token the UI branches on — never rename one casually.
- `message` is a complete sentence the UI may show; provider internals stay in logs.
- `requestId` is present when the request middleware set one.
- Use `jsonError(c, status, code, message)`; never hand-build `{ error }`.
- A body that fails its schema never reaches the handler. Parse once at the boundary
  (`parseBody`/zod or the route's existing parser) and return 400 with a field when the
  UI can point at an input.
- Errors are `cache-control: no-store`; `jsonError` already sets it.

**Naming**: plural kebab-case collections (`/project-requests`, `/api-keys`,
`/providers`), camelCase params and JSON keys, camelCase query params. One version
prefix per surface (`/v1`, `/api/v1`) — do not add a second.

## The eight rules

### R1 — Design around resources, not actions

The URL names a noun; the method is the verb.

- ❌ `POST /create-business`, `GET /getUser?uuid=…`, `POST /events/:id/reverse`
- ✅ `POST /businesses`, `GET /businesses/:uuid`, `DELETE /businesses/:uuid/domains/:id`
- ✅ `POST /api/project-requests` creates one request row (renamed from `POST /api/start`).

When an operation has no clean noun, look again — most have one. A **state transition**
may stay as a verb when the transition itself is the domain resource and the frontend
already speaks it: `POST /account/verify`, `POST /bookings/:id/cancel`. Treat those as
deliberate exceptions; say so in the handler, and never introduce a second spelling for
the same action.

### R2 — Make URLs predictable

- Collections are **plural**: `/businesses`, `/payments`, `/project-requests`.
- An item is the collection plus its id: `/payments/:paymentId`.
- Sub-resources nest: `/businesses/:uuid/domains`, `/chat/interfaces/:id/conversations`.
- One casing, one name per concept. If `providers` exists, `/provider` must not.
- Deep static chains signal that filters belong in query params.

### R3 — Use HTTP methods for their actual purpose

| Method | Contract | Idempotent? |
|---|---|---|
| GET | read only — **never writes** | yes |
| POST | create, or processing that is not a CRUD update | no |
| PUT | replace the whole representation (upsert at a known URI is fine) | yes |
| PATCH | partial update | no |
| DELETE | remove | yes |

A GET handler contains reads only. A GET that inserts, updates, deletes, or silently
calls another Worker to mutate state is a bug. A retried GET/PUT/DELETE must not create
a second effect.

### R4 — Make status codes useful

| Code | Means | Here |
|---|---|---|
| 200 | read/update success | default `c.json(payload)` |
| 201 | created | `c.json(payload, 201)` after an insert |
| 202 | accepted, finishes async | webhook/state machines |
| 204 | success, no body | `c.body(null, 204)` — never with a body |
| 400 | invalid request | parse failure |
| 401 | not signed in | auth layer |
| 403 | signed in, not allowed | ABAC denial, feature closed |
| 404 | missing | `jsonError(c, 404, …)` |
| 409 | conflicts with current state | stale credential, duplicate row |
| 422 | business validation failed | schema passes, rules do not |
| 429 | too many requests | rate limiting |
| 500 | **we** broke | never for a client mistake |

The envelope and the body must agree. An error payload behind 200 forces every client
to parse two places to learn what happened.

### R5 — Keep errors consistent

Status = category; body = specifics. The `{ error: { code, message, requestId? } }`
shape plus `jsonError` is the whole protocol — no `error: "string"`, no ad-hoc
`{ message }`, no missing `code`. Validation failures name the field when the UI can
highlight it.

### R6 — Paths identify, query params refine

Filters, ranges and optional criteria are query params (`?status=open`,
`?from=…&to=…`, `?days=7`) — not extra path segments. Never invent operations through
them: `GET /x?action=delete` makes method, path and query lie at once.

### R7 — Treat API changes carefully

The strategy is chosen: **URL version prefix**, one per surface.

- **Additive = free**: new optional response fields, new endpoints, new query params.
- **Breaking = new version**, unless the caller and server ship in the same change and
  the project is still pre-launch (this repository's current state).
- Error `code` values are a public contract even on additive changes.

### R8 — Keep request/response formats consistent

- JSON keys camelCase — always (`createdAt`, never `created_at`).
- One name per concept: if one endpoint filters with `?city`, another must not use
  `?cityId`.
- One pagination contract per list. Do not mix offset and cursor in one surface.
- Same date format (ISO 8601), same envelope, same error shape everywhere.
- A response DTO the server always emits is required, not `.optional()`.
- The frontend may mirror a wire type for bundle isolation, but the server module is
  the source of truth; when the shape changes, update both in the same pass.

## Adding an endpoint — the recipe

1. **Name the resource** (R1, R2), consistent with the surrounding router.
2. **Pick the method** by contract (R3), not convenience.
3. **Parse the body once** at the boundary; return 400 before the handler runs.
4. **Decide every outcome's status** (R4) before writing the handler.
5. **Errors via `jsonError`** (R5): stable code, readable message.
6. **Filters are query params** (R6).
7. **Wire the guard** (`requireBusiness`, ABAC permission, feature flag). Hiding a row
   in the UI is not authorization.
8. **Name the caller**: update the frontend API module and the cache key in the same
   change; the key carries the tenant UUID when the route is tenant-scoped.

## Audit before you ship

There is no `tools/api-audit.ts` in this repository — it belonged to the previous
product and its paths do not exist here. Audit with the tree and the typechecker:

```bash
# action-shaped paths and obvious method/path lies
rg -n '\.(get|post|put|patch|delete)\("[^"]*(create|update|delete|set|list|refresh|sync|activate|approve|connect|start|stop|cancel|verify)' \
  apps/gateway/src apps/app/backend/v1 apps/payment/platform/src --glob '!*.test.ts'

# a hand-built error body (should be none outside respond.ts)
rg -n 'c\.json\(\s*\{\s*error' apps/gateway/src apps/app/backend/v1 apps/payment/platform/src

# the real gates
bun run typecheck:api
bun run typecheck:gateway
bun run typecheck:payments
```

Findings map 1:1 to R1–R8. Fix the code, or make the exception explicit in the handler
and say why in one comment.
