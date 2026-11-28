# Secure Note-Taking Platform - Backend REST API

A secure, production-ready REST API for note-taking with JWT authentication, role-based access control (RBAC), minimal MongoDB indexing, and MongoDB aggregation pipelines.
Built with Node.js, Express, TypeScript, Mongoose, native `bcrypt`, and Zod.

- **Live API**: `https://notes-api.duckdns.org`
- **Health Check**: `https://notes-api.duckdns.org/api/health`
- **Live Frontend**: `https://secure-notes.test-devsda.workers.dev`
- **Frontend Repository**: `https://github.com/JamillimaJ/secure-notes-frontend`

---

## Architecture

The backend uses a **Modular Monolith** layered design (`routes -> middlewares -> controllers -> services -> models`).
Every incoming request passes through Helmet security headers, strict CORS, rate limiting on `/api/auth/*`, Zod input validation, DB-backed JWT verification, and role guards before touching MongoDB.

```text
src/
├── config/          # Zod env validation and Mongoose connection lifecycle
├── models/          # User, Note, Post schemas with explicit schema.index()
├── middlewares/     # HS256 JWT + DB user load, RBAC, Zod validation, centralized error handler
├── modules/
│   ├── auth/        # Register, login, profile read/update
│   ├── notes/       # Personal note CRUD + admin global view
│   ├── users/       # Admin user CRUD + Scenario 1 & Scenario 2 aggregations
│   └── posts/       # Public posts create, read, delete
├── scripts/         # Demo seed script and MongoDB explain-plan index audit
└── utils/           # Pagination helpers, AppError, asyncHandler
```

---

## Security & RBAC Design

- **Password Hashing**: Native `bcrypt` (cost factor 12) with `passwordHash` marked `select: false` and stripped in `toJSON`.
- **Pinned JWT & Immediate Revocation**: Tokens are signed and verified strictly with `HS256` and store only `{ sub: userId }`.
  The auth middleware loads the current user by MongoDB's primary `_id` index on every request, so demoted or deleted accounts lose privileges immediately instead of remaining valid until token expiry.
- **Anti-Enumeration**: Regular users accessing, editing, or deleting another user's private note receive `404 Not Found` rather than `403 Forbidden`.
- **Admin Boundaries**: Admins inherit all User capabilities, can manage users (add, list, update, delete), and can view everyone's notes, while remaining strictly view-only on other users' notes.
- **Safety Guards**: Admins cannot delete their own account or demote/delete the last remaining admin.
  Deleting a user runs a retry-safe cascade delete (removing child notes and posts first via index prefixes, then removing the user document).
- **Strict Validation**: Zod strips unknown fields on every route so `role` cannot be injected during registration or self-profile updates, and normalizes emails (`.trim().toLowerCase()`) on login as well as registration.

---

## Minimal Indexing Strategy (6 Custom Indexes Total)

Every custom index is declared exclusively via `schema.index(...)` with zero inline `index: true` or `unique: true` field options so the full indexing strategy is visible during code review.
Global list views (`GET /api/users`, `GET /api/notes/all`) sort newest-first by `{ _id: -1 }` using MongoDB's built-in `_id` index and read totals via `estimatedDocumentCount()`, avoiding three redundant `{ createdAt: -1 }` indexes and unfiltered `COLLSCAN` counts.
(Trade-off: ObjectIds embed a 1-second timestamp prefix plus monotonic counter, so ordering within the same second is approximate in exchange for lower write amplification and RAM usage.)

| Collection | Index (`schema.index`) | Type | Queries & Pipelines Supported |
| :--- | :--- | :--- | :--- |
| `users` | `{ _id: 1 }` (built-in) | Single (auto) | Single-user reads, auth middleware lookup, `GET /api/users` (`sort({ _id: -1 })`), Scenario 2 `$match` |
| `users` | `{ email: 1 }, { unique: true }` | Unique | Login lookup and duplicate email enforcement on register and admin user creation |
| `users` | `{ interests: 1 }` | Multikey | Scenario 1 interest-filtered aggregation (`GET /api/users/by-interests?interest=...`) |
| `users` | `{ nameTokens: 1 }` | Multikey | Any-word prefix autocomplete search (`GET /api/users/search?q=...`) with tight B-Tree range bounds |
| `notes` | `{ _id: 1 }` (built-in) | Single (auto) | Single-note reads and `GET /api/notes/all` (`sort({ _id: -1 })`) |
| `notes` | `{ owner: 1, _id: -1 }` | Compound (ESR) | `GET /api/notes` paginated list, `countDocuments({ owner })` (`COUNT_SCAN`), and cascade delete |
| `posts` | `{ _id: 1 }` (built-in) | Single (auto) | `GET /api/posts/:id` and `DELETE /api/posts/:id` |
| `posts` | `{ author: 1, _id: -1 }` | Compound (ESR) | Scenario 2 `$lookup` paginated posts + `$count` sub-pipelines and cascade delete |
| `posts` | `{ updatedAt: -1 }` | Single | `GET /api/posts` global feed sorted by Last Updated with zero blocking `SORT` |

---

## Aggregation Pipelines (MongoDB 5.2+ / 7.0)

### Scenario 1: Group Users by Interests (`GET /api/users/by-interests`)

Executes **exactly one** `User.collection.aggregate()` call with zero auxiliary queries:

- Uses `$match` (`{ interests: filter }` when filtered, `{ interests: { $type: 'string' } }` when unfiltered to exclude empty arrays), `$unwind: '$interests'`, `$group`, `$sort`, and `$facet` for pagination.
- Caps members **inside `$group`** with MongoDB 5.2+ `$firstN` (`n: 50`) rather than `$push` + `$slice`, preventing popular groups from breaching MongoDB's 16 MB BSON limit while keeping exact `userCount`.
- Projects only `{ _id, name }` per member so regular users never see other users' emails or roles.
- Indexing note: `{ interests: 1 }` selectively accelerates `?interest=<value>` via `IXSCAN`; unfiltered grouping across all interests inherently inspects all users with interests.

### Scenario 2: User Posts via `$lookup` (`GET /api/users/:userId/posts`)

Executes a **single** `User.aggregate()` call using MongoDB 5.0+ `localField`/`foreignField` + sub-pipeline syntax:

- Uses two focused `$lookup` stages instead of `$facet` inside `$lookup`:
  1. First `$lookup` runs `[$sort: { _id: -1 }, $skip, $limit]` so MongoDB stops scanning `{ author: 1, _id: -1 }` early (verified via `explain`: examines `2` documents for `limit=2` out of 15 posts).
  2. Second `$lookup` runs `[$count: 'total']` as an index-only scan (`totalDocsExamined: 0`).
- Returns `404` when the user does not exist, and an empty `posts: []` array with `total: 0` when the user exists with no posts.

---

## REST API Reference

All list endpoints accept `?page=1&limit=10` (clamped to `limit <= 50`) and return `{ data, meta: { page, limit, total, totalPages } }`.

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Liveness check |
| `POST` | `/api/auth/register` | Public | Register a `user` account with optional `interests` |
| `POST` | `/api/auth/login` | Public | Authenticate and receive `HS256` JWT |
| `GET` | `/api/auth/me` | User, Admin | Get current authenticated profile |
| `PATCH` | `/api/auth/me` | User, Admin | Update own `name` and `interests` |
| `POST` | `/api/notes` | User, Admin | Create a note owned by caller |
| `GET` | `/api/notes` | User, Admin | Paginated list of caller's own notes |
| `GET` | `/api/notes/all` | Admin | Paginated list of everyone's notes |
| `GET` | `/api/notes/:id` | Owner, Admin | Read a note (`404` for non-owners) |
| `PATCH` | `/api/notes/:id` | Owner | Update own note |
| `DELETE` | `/api/notes/:id` | Owner | Delete own note |
| `GET` | `/api/users/search` | User, Admin | Any-word prefix name autocomplete (`?q=...&limit=8`, returns `_id` and `name` only) |
| `GET` | `/api/users/by-interests` | User, Admin | Scenario 1: Users grouped by interests (`?interest=` optional) |
| `GET` | `/api/users/:userId/posts` | User, Admin | Scenario 2: Paginated posts for a user via `$lookup` |
| `GET` | `/api/users` | Admin | Paginated list of all users |
| `POST` | `/api/users` | Admin | Create a `user` or `admin` |
| `GET` | `/api/users/:id` | Admin, Self | Fetch a user profile |
| `PATCH` | `/api/users/:id` | Admin | Update user fields (protected by last-admin guard) |
| `DELETE` | `/api/users/:id` | Admin | Retry-safe cascade delete (protected by self-delete and last-admin guards) |
| `POST` | `/api/posts` | User, Admin | Publish a public post |
| `GET` | `/api/posts` | User, Admin | Paginated feed of all public posts sorted by Last Updated (`updatedAt: -1`) |
| `GET` | `/api/posts/:id` | User, Admin | Fetch a single public post |
| `DELETE` | `/api/posts/:id` | Author, Admin | Delete a post (Admin allowed for public-content moderation) |

---

## Local Development

### Option 1: Docker MongoDB 7 (Recommended)

```bash
docker compose -f ops/docker-compose.local.yml up -d
cp .env.example .env
npm install
npm run seed
npm run dev
```

### Option 2: Existing MongoDB (Local or Atlas)

```bash
cp .env.example .env
# Update MONGODB_URI and JWT_SECRET (32+ chars) in .env
npm install
npm run seed
npm run dev
```

### Demo Seeded Credentials

- **Admin**: `admin@example.com` / `AdminPass123!`
- **Regular Users**: `alice@example.com`, `bob@example.com`, `carol@example.com`, `dave@example.com` / `Password123!`

---

## Automated Tests & Explain-Plan Audit

Tests run against `mongodb-memory-server` pinned to MongoDB `7.0.14` and require no external database:

```bash
# Run full integration, RBAC, aggregation, and explain-plan test suite (13 tests)
npm test

# Run standalone explain-plan audit in memory (or omit --memory to audit MONGODB_URI)
npm run verify:indexes -- --memory
```

Verified live explain-plan results against MongoDB 7:

- Exactly **6 custom indexes**: `users.email_1`, `users.interests_1`, `users.nameTokens_1`, `notes.owner_1__id_-1`, `posts.author_1__id_-1`, `posts.updatedAt_-1`.
- Zero unintended `COLLSCAN` and zero blocking `SORT` stages across all login, read, list, filtered count, and aggregation queries.
- Scenario 2 `$lookup` early-stop confirmed (`docsExamined=2` for `limit=2` out of 15 posts, and `docsExamined=0` for `$count`).

---

## Deployment

- **VPS (Docker + MongoDB 7 + Nginx + Let's Encrypt)**: See [ops/README.md](ops/README.md) for the Git-guarded `ops/deploy.sh` workflow.
- **Render**: Apply [render.yaml](render.yaml) and configure `MONGODB_URI`, `JWT_SECRET`, and `CORS_ORIGIN`.
