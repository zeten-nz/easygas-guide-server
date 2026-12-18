/**
 * EASY GAS — OpenAPI 3.1.0 single source of truth (Phase 10F).
 *
 * This module is the ONLY authoritative description of the implemented HTTP API.
 * A generator JSON.stringify()s `openapiSpec`, so the object must stay strictly
 * JSON-serializable: no functions, no `undefined` values (omit optional keys),
 * no imports. It is a plain typed object literal.
 *
 * Conventions encoded here:
 *  - Server URL prefix is `/api/v1` (see `servers`); paths below are relative.
 *  - Auth is a cookie session (`eg_session`) — see `securitySchemes.cookieAuth`.
 *    Global `security` requires it; public operations override `security: []`.
 *  - RBAC is server-authoritative. Each operation states its required permission
 *    in `description` (e.g. "Requires permission: jobs.assign").
 *  - Nullable fields use OpenAPI 3.1 union types, e.g. `type: ['string', 'null']`.
 *  - Two list-envelope shapes coexist and are intentionally NOT unified:
 *      classic CRUD  -> { <resourceKey>, total, page, limit }
 *      safety/assign -> { items, total, page, pageSize }
 */
export const openapiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'EASY GAS API',
    version: '1.0.0',
    description: [
      'Safety-critical CNG/LPG installation checklist system.',
      '',
      'The server is the single source of authority for RBAC, branch scoping, and',
      'the risk policy. Clients never compute risk scores, blocking status,',
      'completion readiness, or content digests — every such value in a response is',
      'server-computed and authoritative; the UI only renders it.',
      '',
      '## Authentication',
      'Session auth via an HttpOnly cookie named `eg_session`. Sign in with',
      '`POST /auth/login`; the session cookie is set on the response.',
      '',
      '## CSRF model',
      'State-changing requests (POST/PATCH/DELETE) that carry the session cookie',
      'MUST send the request header `x-csrf-token`, whose value equals',
      '`HMAC-SHA256(APP_KEY, "csrf:" + <raw session cookie>)`. Origin is also',
      'checked. On failure the API returns 403 with code `CSRF_TOKEN` or',
      '`CSRF_ORIGIN`. Authenticated responses (and `POST /auth/login` and',
      '`GET /auth/me`) return the current token in the `x-csrf-token` response',
      'header plus a monotonic `x-session-rotation` sequence; clients should adopt',
      'the latest values on every response.',
      '',
      '## Pagination — two envelope shapes (NOT unified)',
      'a) Classic CRUD lists return `{ <resourceKey>, total, page, limit }` where',
      '   `resourceKey` is one of `jobs`, `users`, `vehicles`, `customers`.',
      'b) Safety / assignment lists return `{ items, total, page, pageSize }`',
      '   (risks, GPS, my-jobs). GPS returns `{ items, total }` only.',
      '',
      '## Risk policy (fail-closed)',
      'Risk scoring depends on an ACTIVE risk matrix. When none is active the',
      'safety domain fails CLOSED: raising a risk, starting a job, and completing a',
      'job return 409 `RISK_POLICY_NOT_APPROVED` until a matrix is activated.',
    ].join('\n'),
  },
  servers: [{ url: '/api/v1', description: 'API base path' }],
  security: [{ cookieAuth: [] }],
  tags: [
    { name: 'Health', description: 'Liveness and readiness probes.' },
    { name: 'Auth', description: 'Session login/logout, self-registration, password reset.' },
    { name: 'Users', description: 'User administration.' },
    { name: 'Registration', description: 'Review of self-registration requests.' },
    { name: 'Branches', description: 'Branch (filial) management.' },
    { name: 'Customers', description: 'Global customer registry.' },
    { name: 'Vehicles', description: 'Global vehicle registry.' },
    { name: 'Jobs', description: 'Installation jobs (branch-scoped).' },
    { name: 'Assignment', description: 'Technician assignment of jobs.' },
    { name: 'Checklist', description: 'Per-job checklist execution.' },
    { name: 'STOP', description: 'STOP-step approval workflow.' },
    { name: 'Photos/Evidence', description: 'Immutable step photo evidence.' },
    { name: 'Risk', description: 'Job risk register (server-scored).' },
    { name: 'GPS', description: 'GPS evidence capture (server-validated).' },
    { name: 'Completion', description: 'Signature, readiness, and job completion.' },
    { name: 'Quality', description: 'Quality-review confirmation.' },
    { name: 'Templates', description: 'Checklist template authoring.' },
    { name: 'RiskPolicy', description: 'Risk-matrix governance.' },
  ],
  paths: {
    // ---------------------------------------------------------------- Health
    '/health': {
      get: {
        tags: ['Health'],
        operationId: 'healthCheck',
        summary: 'Liveness probe',
        description: 'Public. Returns a static liveness marker.',
        security: [],
        responses: {
          '200': {
            description: 'Service is alive.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { status: { const: 'ok' } }, required: ['status'] },
              },
            },
          },
        },
      },
    },
    '/ready': {
      get: {
        tags: ['Health'],
        operationId: 'readinessCheck',
        summary: 'Readiness probe',
        description:
          'Public. Aggregates dependency checks; returns 503 when the instance should not receive traffic (including during graceful shutdown or when no risk matrix is active).',
        security: [],
        responses: {
          '200': {
            description: 'Ready to receive traffic.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Readiness' } } },
          },
          '503': {
            description: 'Not ready (a dependency failed or the instance is shutting down).',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Readiness' } } },
          },
        },
      },
    },

    // ------------------------------------------------------------------ Auth
    '/auth/login': {
      post: {
        tags: ['Auth'],
        operationId: 'authLogin',
        summary: 'Log in',
        description: 'Public. Sets the `eg_session` cookie and returns the CSRF token and rotation sequence.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['phone', 'password'],
                properties: {
                  phone: { type: 'string', example: '+998900000000' },
                  password: { type: 'string', format: 'password', example: 'demo-password' },
                  rememberMe: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Authenticated.',
            headers: {
              'x-csrf-token': { $ref: '#/components/headers/XCsrfToken' },
              'x-session-rotation': { $ref: '#/components/headers/XSessionRotation' },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthSession' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '422': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        operationId: 'authLogout',
        summary: 'Log out',
        description: 'Clears the current session cookie.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '204': { description: 'Session cleared.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        operationId: 'authMe',
        summary: 'Current session',
        description: 'Returns the authenticated user, current CSRF token, and rotation sequence.',
        responses: {
          '200': {
            description: 'Current user.',
            headers: {
              'x-csrf-token': { $ref: '#/components/headers/XCsrfToken' },
              'x-session-rotation': { $ref: '#/components/headers/XSessionRotation' },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthSession' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        operationId: 'authRegister',
        summary: 'Submit a self-registration request',
        description: 'Public. Creates a PENDING registration request for admin review.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['firstName', 'lastName', 'phone', 'region', 'branchId', 'password'],
                properties: {
                  firstName: { type: 'string', example: 'Demo' },
                  lastName: { type: 'string', example: 'Demo' },
                  phone: { type: 'string', example: '+998900000000' },
                  region: { type: 'string', example: 'Toshkent' },
                  branchId: { type: 'integer', example: 1 },
                  comment: { type: 'string' },
                  password: { type: 'string', format: 'password' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Registration request submitted.' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
        },
      },
    },
    '/auth/change-password': {
      post: {
        tags: ['Auth'],
        operationId: 'authChangePassword',
        summary: 'Change own password',
        description:
          'Authenticated. Changes the caller\'s own password. Required to clear the first-login restriction imposed after an admin issues a temporary password (a temporary-password session may reach ONLY this and /auth/me until it succeeds). Verifies the current password, rejects reuse, then revokes all existing sessions and rotates to a fresh session + CSRF token (returned in the x-csrf-token header and body). SMS/OTP self-service recovery has been removed — recovery is performed manually by an admin.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['currentPassword', 'newPassword'],
                properties: {
                  currentPassword: { type: 'string', format: 'password' },
                  newPassword: { type: 'string', format: 'password', minLength: 8, maxLength: 128 },
                },
              },
            },
          },
        },
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Password changed; a fresh session + CSRF token are issued.',
            headers: {
              'x-csrf-token': { $ref: '#/components/headers/XCsrfToken' },
              'x-session-rotation': { $ref: '#/components/headers/XSessionRotation' },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthSession' } } },
          },
          '400': { description: 'Current password wrong, temp password expired, or new password reused / invalid.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '422': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
        },
      },
    },

    // ----------------------------------------------------------------- Users
    '/users': {
      get: {
        tags: ['Users'],
        operationId: 'usersList',
        summary: 'List users (employee directory)',
        description:
          'Requires permission: users.view. Branch-scoped for non-admin roles. Deterministic order (created_at desc, id desc). Pass excludeSelf=true (the employee directory does) to omit the CURRENT caller from the results BEFORE the COUNT and pagination, so the total and pages never include the caller — every other user (including other administrators) is still listed; off by default, so this stays a general lookup for any other consumer. Use GET /users/me for the caller\'s own profile.',
        parameters: [
          { $ref: '#/components/parameters/SearchQuery' },
          { name: 'role', in: 'query', schema: { $ref: '#/components/schemas/RoleCode' } },
          { name: 'branchId', in: 'query', schema: { type: 'integer' } },
          { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/UserStatus' } },
          {
            name: 'excludeSelf',
            in: 'query',
            description: 'When "true", exclude the current caller from the results (employee directory).',
            schema: { type: 'string', enum: ['true', 'false'] },
          },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: {
          '200': {
            description: 'Classic paginated user list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UsersListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Users'],
        operationId: 'usersCreate',
        summary: 'Create user',
        description: 'Requires permission: users.create.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['firstName', 'lastName', 'phone', 'region', 'role', 'password'],
                properties: {
                  firstName: { type: 'string', example: 'Demo' },
                  lastName: { type: 'string', example: 'Demo' },
                  phone: { type: 'string', example: '+998900000000' },
                  region: { type: 'string', example: 'Toshkent' },
                  role: { $ref: '#/components/schemas/RoleCode' },
                  branchId: { type: ['integer', 'null'] },
                  password: { type: 'string', format: 'password' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'User created.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/users/me': {
      get: {
        tags: ['Users'],
        operationId: 'usersGetOwnProfile',
        summary: 'Get own profile',
        description:
          'Authenticated only — self-scoped, so NO users.view permission is required (every employee may view their own profile). Returns the caller\'s own UserDetail (branch name, status, created/last-login). It never accepts a target id and cannot read another account.',
        responses: {
          '200': { description: 'Own profile.', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserDetail' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/users/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Users'],
        operationId: 'usersGet',
        summary: 'Get user',
        description: 'Requires permission: users.view. Out-of-scope / nonexistent ids return 404 (never 403) so ids cannot be probed across branch boundaries.',
        responses: {
          '200': {
            description: 'User detail.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserDetail' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Users'],
        operationId: 'usersUpdate',
        summary: 'Update user',
        description: 'Requires permission: users.update.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  firstName: { type: 'string' },
                  lastName: { type: 'string' },
                  phone: { type: 'string' },
                  region: { type: 'string' },
                  role: { $ref: '#/components/schemas/RoleCode' },
                  branchId: { type: ['integer', 'null'] },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'User updated.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserDetail' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/users/{id}/master': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      put: {
        tags: ['Users'],
        operationId: 'usersSetMaster',
        summary: 'Link an USTA to their supervising MASTER',
        description:
          'Requires permission: users.assign_master (RAHBAR own branch, ADMIN). masterId null unlinks. When linked, only that MASTER may decide the USTA\'s STOP checkpoints.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['masterId'],
                properties: { masterId: { type: ['integer', 'null'] } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Link updated.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { user: { $ref: '#/components/schemas/UserDetail' } } },
              },
            },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/users/{id}/block': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Users'],
        operationId: 'usersBlock',
        summary: 'Block user',
        description: 'Requires permission: users.block.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'User blocked.', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserDetail' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/users/{id}/unblock': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Users'],
        operationId: 'usersUnblock',
        summary: 'Unblock user',
        description: 'Requires permission: users.block.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'User unblocked.', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserDetail' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/users/{id}/reset-password': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Users'],
        operationId: 'usersResetPassword',
        summary: 'Issue a temporary password (manual admin recovery)',
        description:
          'ADMIN only — requires permission: users.reset_password. Manual employee password recovery: after verifying the employee OUT OF BAND (an admin sends a support request to @EasygasGarantbot; the bot is NOT an automated auth channel), the admin issues a one-time temporary password for a specific employee. The admin re-confirms their OWN current password and gives a mandatory reason. The server generates a cryptographically-random temporary password, atomically sets it (hashed) with must_change_password + a configurable expiry, revokes ALL the employee\'s sessions, and invalidates any prior recovery credentials. A repeated reset invalidates the previous temporary password. The temporary password is returned ONCE in the response (Cache-Control: no-store) and is NEVER logged, cached, put in a URL, or recorded in the audit chain — the audit records only actor/target/reason/timestamp. An admin cannot reset their OWN password here. Blocked / inactive-branch employees stay blocked.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['currentPassword', 'reason'],
                properties: {
                  currentPassword: { type: 'string', format: 'password', description: "The admin's own current password (re-auth)." },
                  reason: { type: 'string', minLength: 5, maxLength: 500 },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Temporary password issued (returned once).',
            headers: { 'Cache-Control': { schema: { type: 'string', example: 'no-store' } } },
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    user: { $ref: '#/components/schemas/UserDetail' },
                    temporaryPassword: { type: 'string', description: 'One-time secret — display to the admin once; never persisted client-side.' },
                    expiresAt: { type: 'string', format: 'date-time' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
          '429': { $ref: '#/components/responses/TooManyRequests' },
        },
      },
    },

    // ---------------------------------------------------------- Registration
    '/admin/registration-requests': {
      get: {
        tags: ['Registration'],
        operationId: 'registrationList',
        summary: 'List registration requests',
        description: 'Requires permission: registration.review.',
        parameters: [{ name: 'status', in: 'query', schema: { $ref: '#/components/schemas/RegistrationStatus' } }],
        responses: {
          '200': {
            description: 'Registration requests.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { requests: { type: 'array', items: { $ref: '#/components/schemas/RegistrationRequest' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/admin/registration-requests/{id}/approve': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Registration'],
        operationId: 'registrationApprove',
        summary: 'Approve a registration request',
        description: 'Requires permission: registration.review. Creates the user account.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { roleCode: { $ref: '#/components/schemas/RoleCode' } } },
            },
          },
        },
        responses: {
          '200': { description: 'Request approved; user created.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/admin/registration-requests/{id}/reject': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Registration'],
        operationId: 'registrationReject',
        summary: 'Reject a registration request',
        description: 'Requires permission: registration.review.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Request rejected.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // -------------------------------------------------------------- Branches
    '/branches': {
      get: {
        tags: ['Branches'],
        operationId: 'branchesList',
        summary: 'List branches',
        description:
          'Optional auth: unauthenticated callers get the minimal public shape (registration picker); authenticated callers with branches.manage get the full administrative shape.',
        security: [{ cookieAuth: [] }, {}],
        responses: {
          '200': {
            description: 'Branches (shape adapts to caller).',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    branches: {
                      type: 'array',
                      items: { oneOf: [{ $ref: '#/components/schemas/Branch' }, { $ref: '#/components/schemas/BranchFull' }] },
                    },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        tags: ['Branches'],
        operationId: 'branchesCreate',
        summary: 'Create branch',
        description: 'Requires permission: branches.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'region'],
                properties: {
                  name: { type: 'string' },
                  region: { type: 'string' },
                  address: { type: 'string' },
                  phone: { type: 'string', example: '+998900000000' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Branch created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/BranchFull' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/branches/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Branches'],
        operationId: 'branchesGet',
        summary: 'Get branch',
        description: 'Requires permission: branches.manage.',
        responses: {
          '200': { description: 'Branch detail.', content: { 'application/json': { schema: { $ref: '#/components/schemas/BranchFull' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Branches'],
        operationId: 'branchesUpdate',
        summary: 'Update branch',
        description: 'Requires permission: branches.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  region: { type: 'string' },
                  address: { type: ['string', 'null'] },
                  phone: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Branch updated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/BranchFull' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/branches/{id}/activate': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Branches'],
        operationId: 'branchesActivate',
        summary: 'Activate branch',
        description: 'Requires permission: branches.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Branch activated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/BranchFull' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/branches/{id}/deactivate': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Branches'],
        operationId: 'branchesDeactivate',
        summary: 'Deactivate branch',
        description: 'Requires permission: branches.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Branch deactivated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/BranchFull' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },

    // ------------------------------------------------------------- Customers
    '/customers': {
      get: {
        tags: ['Customers'],
        operationId: 'customersList',
        summary: 'List customers',
        description: 'Requires permission: customers.view. Global registry (not branch-scoped).',
        parameters: [
          { $ref: '#/components/parameters/SearchQuery' },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: {
          '200': {
            description: 'Classic paginated customer list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CustomersListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Customers'],
        operationId: 'customersCreate',
        summary: 'Create customer',
        description: 'Requires permission: customers.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'phone'],
                properties: { name: { type: 'string', example: 'Demo' }, phone: { type: 'string', example: '+998900000000' } },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Customer created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/customers/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Customers'],
        operationId: 'customersGet',
        summary: 'Get customer',
        description: 'Requires permission: customers.view.',
        responses: {
          '200': { description: 'Customer detail.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Customers'],
        operationId: 'customersUpdate',
        summary: 'Update customer',
        description: 'Requires permission: customers.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', properties: { name: { type: 'string' }, phone: { type: 'string' } } },
            },
          },
        },
        responses: {
          '200': { description: 'Customer updated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Customer' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/customers/{id}/vehicles': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Customers'],
        operationId: 'customersVehicles',
        summary: "List a customer's vehicles",
        description: 'Requires permissions: customers.view and vehicles.view.',
        responses: {
          '200': {
            description: "The customer's vehicles.",
            content: {
              'application/json': {
                schema: { type: 'object', properties: { vehicles: { type: 'array', items: { $ref: '#/components/schemas/Vehicle' } } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },

    // -------------------------------------------------------------- Vehicles
    '/vehicles': {
      get: {
        tags: ['Vehicles'],
        operationId: 'vehiclesList',
        summary: 'List vehicles',
        description: 'Requires permission: vehicles.view. Global registry (not branch-scoped).',
        parameters: [
          { $ref: '#/components/parameters/SearchQuery' },
          { name: 'customerId', in: 'query', schema: { type: 'integer' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: {
          '200': {
            description: 'Classic paginated vehicle list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/VehiclesListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Vehicles'],
        operationId: 'vehiclesCreate',
        summary: 'Create vehicle',
        description: 'Requires permission: vehicles.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['customerId', 'plateNumber', 'make', 'model'],
                properties: {
                  customerId: { type: 'integer', example: 1 },
                  plateNumber: { type: 'string', example: '01A000AA' },
                  vin: { type: 'string' },
                  make: { type: 'string', example: 'Chevrolet' },
                  model: { type: 'string', example: 'Cobalt' },
                  year: { type: 'integer', example: 2020 },
                  engine: { type: 'string' },
                  mileage: { type: 'integer' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Vehicle created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Vehicle' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/vehicles/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Vehicles'],
        operationId: 'vehiclesGet',
        summary: 'Get vehicle',
        description: 'Requires permission: vehicles.view.',
        responses: {
          '200': { description: 'Vehicle detail.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Vehicle' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Vehicles'],
        operationId: 'vehiclesUpdate',
        summary: 'Update vehicle',
        description: 'Requires permission: vehicles.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  plateNumber: { type: 'string' },
                  vin: { type: ['string', 'null'] },
                  make: { type: 'string' },
                  model: { type: 'string' },
                  year: { type: ['integer', 'null'] },
                  engine: { type: ['string', 'null'] },
                  mileage: { type: ['integer', 'null'] },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Vehicle updated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Vehicle' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // ------------------------------------------------------------------ Jobs
    '/jobs': {
      get: {
        tags: ['Jobs'],
        operationId: 'jobsList',
        summary: 'List jobs',
        description: 'Requires permission: jobs.view. Branch-scoped unless the caller has services.view_all.',
        parameters: [
          { $ref: '#/components/parameters/SearchQuery' },
          { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/JobStatus' } },
          { name: 'branchId', in: 'query', schema: { type: 'integer' } },
          { name: 'technicianId', in: 'query', description: 'Filter by current responsible technician (Phase 11C).', schema: { type: 'integer' } },
          { name: 'dateFrom', in: 'query', description: 'Inclusive job-creation date lower bound, YYYY-MM-DD (Phase 11C).', schema: { type: 'string', format: 'date' } },
          { name: 'dateTo', in: 'query', description: 'Inclusive job-creation date upper bound, YYYY-MM-DD (Phase 11C).', schema: { type: 'string', format: 'date' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: {
          '200': {
            description: 'Classic paginated job list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/JobsListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Jobs'],
        operationId: 'jobsCreate',
        summary: 'Create job',
        description: 'Requires permission: jobs.create. Opens a DRAFT job for a customer vehicle.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['customerId', 'vehicleId'],
                properties: { customerId: { type: 'integer', example: 1 }, vehicleId: { type: 'integer', example: 1 } },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Job created.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/mine': {
      get: {
        tags: ['Assignment'],
        operationId: 'jobsMine',
        summary: 'List my assigned jobs',
        description: 'Requires permission: jobs.view. Returns the jobs assigned to the calling technician.',
        parameters: [{ $ref: '#/components/parameters/PageQuery' }, { $ref: '#/components/parameters/PageSizeQuery' }],
        responses: {
          '200': {
            description: 'Items-envelope paginated job list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/MyJobsResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs/technicians': {
      get: {
        tags: ['Jobs'],
        operationId: 'jobsResponsibleTechnicians',
        summary: 'List responsible technicians for the job filter (Phase 11C)',
        description:
          'Requires permission: jobs.view. Distinct responsible technicians (jobs.assigned_technician_id) that have jobs in the caller’s branch scope — for the completed-job list filter. Branch-scoped, name-searchable, bounded. `id` resolves one technician (to show the selected name after reload). This is historical filtering access, not assignment eligibility, and is never the uploader/step-performer.',
        parameters: [
          { $ref: '#/components/parameters/SearchQuery' },
          { name: 'id', in: 'query', description: 'Resolve a single technician by id.', schema: { type: 'integer' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          '200': {
            description: 'Responsible technicians.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    items: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } } },
                    total: { type: 'integer' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Jobs'],
        operationId: 'jobsGet',
        summary: 'Get job',
        description: 'Requires permission: jobs.view.',
        responses: {
          '200': {
            description: 'Job detail.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/assignment': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Assignment'],
        operationId: 'jobsAssignmentHistory',
        summary: 'Get assignment history',
        description: 'Requires permission: jobs.view.',
        responses: {
          '200': {
            description: 'Assignment history.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { history: { type: 'array', items: { $ref: '#/components/schemas/AssignmentHistoryItem' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/assignment/candidates': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Assignment'],
        operationId: 'jobsAssignmentCandidates',
        summary: 'List assignable technicians',
        description: 'Requires permission: jobs.assign.',
        responses: {
          '200': {
            description: 'Candidate technicians.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { candidates: { type: 'array', items: { $ref: '#/components/schemas/AssignmentCandidate' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/assign': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Assignment'],
        operationId: 'jobsAssign',
        summary: 'Assign technician',
        description: 'Requires permission: jobs.assign.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['technicianId'],
                properties: { technicianId: { type: 'integer', example: 1 }, reason: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Technician assigned.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{id}/unassign': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Assignment'],
        operationId: 'jobsUnassign',
        summary: 'Unassign technician',
        description: 'Requires permission: jobs.assign.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { reason: { type: 'string' } } } } },
        },
        responses: {
          '200': { description: 'Technician unassigned.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{id}/start': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Jobs'],
        operationId: 'jobsStart',
        summary: 'Start job',
        description:
          'Requires permission: jobs.create. Moves the job to IN_PROGRESS. Fails closed with 409 RISK_POLICY_NOT_APPROVED if no risk matrix is active.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Job started.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{id}/installation': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      patch: {
        tags: ['Jobs'],
        operationId: 'jobsUpdateInstallation',
        summary: 'Update installation details',
        description: 'Requires permission: jobs.create.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  gasType: { $ref: '#/components/schemas/GasType' },
                  kit: { type: 'string' },
                  ecu: { type: 'string' },
                  cylinder: { type: 'string' },
                  note: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Installation updated.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{id}/completion': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Completion'],
        operationId: 'jobsGetCompletion',
        summary: 'Get completion readiness',
        description: 'Requires permission: jobs.view. Returns server-computed readiness, signature metadata, and job status.',
        responses: {
          '200': {
            description: 'Completion readiness.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    readiness: { $ref: '#/components/schemas/CompletionReadiness' },
                    signature: { anyOf: [{ $ref: '#/components/schemas/SignatureDetail' }, { type: 'null' }] },
                    jobStatus: { $ref: '#/components/schemas/JobStatus' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/signature': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Completion'],
        operationId: 'jobsUploadSignature',
        summary: 'Upload customer signature',
        description:
          'Requires permission: checklist.execute. Accepts the signature image. Optionally send `summaryDigest` to bind the signature to the exact signable summary the customer reviewed (mismatch returns 409 SUMMARY_STALE). With `closeAfter=true`, when the saver performs the job and every completion condition holds, the job closes in the same request: `closedAs` is COMPLETED (or QUALITY_REVIEW for a reopened cycle); null means it stays open.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['signature'],
                properties: {
                  signature: { type: 'string', format: 'binary', description: 'Signature image (png).' },
                  summaryDigest: { type: 'string' },
                  closeAfter: { type: 'string', enum: ['true', 'false'], description: 'Close the job right after the signature when every completion condition holds.' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Signature stored (and the job closed when ready).',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['signature', 'closedAs', 'message'],
                  properties: {
                    signature: { $ref: '#/components/schemas/SignatureDetail' },
                    closedAs: { type: 'string', enum: ['COMPLETED', 'QUALITY_REVIEW'], nullable: true },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{id}/signable-summary': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Completion'],
        operationId: 'jobsGetSignableSummary',
        summary: 'Get signable summary',
        description:
          'Requires permission: jobs.view. Returns the server-built material summary (with its digest) that the customer reviews before signing.',
        responses: {
          '200': {
            description: 'Signable summary.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/SignableSummary' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/completion-snapshot': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Completion'],
        operationId: 'jobsGetCompletionSnapshot',
        summary: 'Get completion snapshot',
        description: 'Requires permission: jobs.view. Returns the immutable completion snapshot for a cycle (defaults to the latest).',
        parameters: [{ name: 'cycle', in: 'query', schema: { type: 'integer' } }],
        responses: {
          '200': {
            description: 'Completion snapshot.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CompletionSnapshot' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/photos': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Completion'],
        operationId: 'jobsListPhotos',
        summary: 'List a job’s photo evidence (Phase 11C)',
        description:
          'Requires permission: jobs.view (branch-scoped 404 for out-of-scope jobs). Job-level, cross-step, cross-cycle photo-evidence listing for completed-job review. Each row carries truthful provenance: verification status (READY/PENDING/UNVERIFIED/FAILED), attempt, uploader (the actual performer of that upload, distinct from the assigned technician), and a completed cycle derived ONLY from immutable completion snapshots (never inferred from the job’s current cycle) plus a server-computed evidence role. Only READY rows are downloadable, via the existing step file endpoint — this listing adds no download bypass. Bounded pagination.',
        parameters: [
          { name: 'cycle', in: 'query', description: 'Confine to a completed cycle’s snapshot evidence.', schema: { type: 'integer' } },
          { name: 'jobStepId', in: 'query', schema: { type: 'integer' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: {
          '200': {
            description: 'Job photo-evidence list.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    job: {
                      type: 'object',
                      properties: {
                        id: { type: 'integer' },
                        status: { type: 'string' },
                        cycle: { type: 'integer' },
                        assignedTechnicianId: { type: ['integer', 'null'] },
                        assignmentStatus: { type: ['string', 'null'] },
                      },
                    },
                    cycles: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { cycle: { type: 'integer' }, provenance: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } },
                      },
                    },
                    photos: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'integer' },
                          jobStepId: { type: 'integer' },
                          stepId: { type: 'integer' },
                          stepName: { type: 'string' },
                          stepOrder: { type: 'integer' },
                          isStop: { type: 'boolean' },
                          requiredPhotos: { type: 'integer' },
                          attempt: { type: 'integer' },
                          status: { type: 'string', enum: ['READY', 'PENDING', 'UNVERIFIED', 'FAILED'] },
                          failureReason: { type: ['string', 'null'] },
                          uploadedById: { type: 'integer' },
                          uploadedByName: { type: 'string' },
                          createdAt: { type: 'string', format: 'date-time' },
                          readyAt: { type: ['string', 'null'], format: 'date-time' },
                          sizeBytes: { type: 'integer' },
                          mimeType: { type: 'string' },
                          cycle: { type: ['integer', 'null'], description: 'Latest completed cycle the photo is snapshot evidence for, or null.' },
                          cycles: { type: 'array', items: { type: 'integer' }, description: 'ALL completed cycles the photo is snapshot evidence for (a photo can span cycles).' },
                          snapshotEvidence: { type: 'boolean' },
                          role: { type: 'string', enum: ['COMPLETED_CYCLE', 'CURRENT', 'SUPERSEDED_ATTEMPT', 'HISTORICAL_UNCLASSIFIED', 'PENDING', 'FAILED', 'UNVERIFIED'] },
                          downloadable: { type: 'boolean' },
                        },
                      },
                    },
                    total: { type: 'integer' },
                    page: { type: 'integer' },
                    limit: { type: 'integer' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/signature/file': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Completion'],
        operationId: 'jobsGetSignatureFile',
        summary: 'Download signature image',
        description: 'Requires permission: jobs.view. Streams the stored signature image.',
        responses: {
          '200': {
            description: 'Signature image bytes.',
            content: { 'image/png': { schema: { type: 'string', format: 'binary' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{id}/complete': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Completion'],
        operationId: 'jobsComplete',
        summary: 'Complete job',
        description:
          'Requires permission: jobs.close. Finalizes the job (moves it to QUALITY_REVIEW/COMPLETED). Rejected unless readiness conditions pass; fails closed with 409 RISK_POLICY_NOT_APPROVED if no risk matrix is active.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Job completed.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{id}/reopen': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Jobs'],
        operationId: 'jobsReopen',
        summary: 'Reopen job',
        description: 'Requires permission: jobs.reopen. Opens a new work cycle.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' } } } },
          },
        },
        responses: {
          '200': {
            description: 'Job reopened.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{id}/cancel': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Jobs'],
        operationId: 'jobsCancel',
        summary: 'Cancel job',
        description: 'Requires permission: jobs.create.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Job cancelled.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // ------------------------------------------------------------- Checklist
    '/jobs/{jobId}/checklist': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      get: {
        tags: ['Checklist'],
        operationId: 'checklistGet',
        summary: 'Get job checklist',
        description: 'Requires permission: jobs.view.',
        responses: {
          '200': {
            description: 'The job checklist.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Checklist'],
        operationId: 'checklistAssign',
        summary: 'Assign a template to the job',
        description: 'Requires permission: checklist.execute. Instantiates a checklist from a published template version.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['templateId'], properties: { templateId: { type: 'integer', example: 1 } } },
            },
          },
        },
        responses: {
          '201': {
            description: 'Checklist assigned.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/checklist/steps/{stepId}/complete': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/StepIdPath' }],
      post: {
        tags: ['Checklist'],
        operationId: 'checklistCompleteStep',
        summary: 'Complete a checklist step',
        description:
          'Requires permission: checklist.execute. Submits measurements and an optional note. Out-of-range measurements are rejected with 422 OUT_OF_RANGE.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['measurements'],
                properties: {
                  note: { type: 'string' },
                  measurements: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['measurementId'],
                      description: 'NUMBER/BOOLEAN answers use value (BOOLEAN: 1 = yes, 0 = no); SELECT/TEXT answers use valueText.',
                      properties: {
                        measurementId: { type: 'integer' },
                        value: { type: ['number', 'null'] },
                        valueText: { type: ['string', 'null'], maxLength: 500 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Step completed.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/checklist/steps/{stepId}/edit': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/StepIdPath' }],
      post: {
        tags: ['Checklist'],
        operationId: 'checklistEditStep',
        summary: 'Edit a done checklist step',
        description:
          'Requires permission: checklist.execute. IN_PROGRESS jobs only: reopens a done step in the SAME attempt so its answers and photos can be changed; an edited STOP needs a fresh Master decision on resubmission.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Step reopened for editing.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{jobId}/checklist/steps/{stepId}/redo': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/StepIdPath' }],
      post: {
        tags: ['Checklist'],
        operationId: 'checklistRedoStep',
        summary: 'Redo a checklist step',
        description: 'Requires permission: checklist.execute. Reopens a completed step for a new attempt.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Step reopened.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },

    // ------------------------------------------------------------------ STOP
    '/jobs/{jobId}/stop': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      get: {
        tags: ['STOP'],
        operationId: 'stopGet',
        summary: 'List STOP approvals',
        description: 'Requires permission: jobs.view.',
        responses: {
          '200': {
            description: 'STOP approvals for the job.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { approvals: { type: 'array', items: { $ref: '#/components/schemas/StepStopApproval' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/stops/pending': {
      get: {
        tags: ['STOP'],
        operationId: 'stopsPending',
        summary: "The Master's approval inbox",
        description:
          'Requires permission: stops.approve. PENDING STOP checkpoints the actor may decide now (branch scope, never their own work, linked USTA only for their master), oldest first, with the submitted values and photo ids.',
        responses: {
          '200': {
            description: 'Pending STOPs.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    total: { type: 'integer' },
                    stops: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          jobId: { type: 'integer' },
                          jobStepId: { type: 'integer' },
                          stepName: { type: 'string' },
                          stepOrder: { type: 'integer' },
                          vehicle: {
                            type: 'object',
                            properties: {
                              make: { type: ['string', 'null'] },
                              model: { type: ['string', 'null'] },
                              plateNumber: { type: ['string', 'null'] },
                            },
                          },
                          submittedByName: { type: 'string' },
                          submittedAt: { type: 'string', format: 'date-time' },
                          attempt: { type: 'integer' },
                          measurements: {
                            type: 'array',
                            items: {
                              type: 'object',
                              properties: {
                                name: { type: 'string' },
                                unit: { type: 'string' },
                                kind: { type: 'string' },
                                value: { type: ['number', 'null'] },
                                valueText: { type: ['string', 'null'] },
                                withinRange: { type: ['boolean', 'null'] },
                              },
                            },
                          },
                          photoIds: { type: 'array', items: { type: 'integer' } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/jobs/{jobId}/stop/approve': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      post: {
        tags: ['STOP'],
        operationId: 'stopApprove',
        summary: 'Approve a STOP step',
        description: 'Requires permission: stops.approve.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'STOP approved.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{jobId}/stop/rework': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      post: {
        tags: ['STOP'],
        operationId: 'stopRework',
        summary: 'Send a STOP step back for rework',
        description: 'Requires permission: checklist.execute.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Sent for rework.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{jobId}/stop/reject': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      post: {
        tags: ['STOP'],
        operationId: 'stopReject',
        summary: 'Reject a STOP step',
        description: 'Requires permission: stops.approve.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'STOP rejected.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { checklist: { $ref: '#/components/schemas/JobChecklist' } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // -------------------------------------------------------- Photos/Evidence
    '/jobs/{jobId}/checklist/steps/{stepId}/photos': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/StepIdPath' }],
      get: {
        tags: ['Photos/Evidence'],
        operationId: 'photosList',
        summary: 'List step photos',
        description: 'Requires permission: jobs.view. Evidence is immutable — there is no delete.',
        responses: {
          '200': {
            description: 'Photos for the step.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { photos: { type: 'array', items: { $ref: '#/components/schemas/StepPhoto' } } } },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Photos/Evidence'],
        operationId: 'photosUpload',
        summary: 'Upload a step photo',
        description:
          'Requires permission: checklist.execute. Accepts image/jpeg, image/png, or image/webp in the `photo` field. Evidence is immutable once stored.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['photo'],
                properties: {
                  photo: { type: 'string', format: 'binary', description: 'image/jpeg, image/png, or image/webp.' },
                  slotId: {
                    type: 'integer',
                    description: 'Named photo slot of this step the photo satisfies. Required when the step defines photo slots.',
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Photo stored.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/StepPhoto' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/checklist/steps/{stepId}/photos/{photoId}': {
      parameters: [
        { $ref: '#/components/parameters/JobIdPath' },
        { $ref: '#/components/parameters/StepIdPath' },
        { $ref: '#/components/parameters/PhotoIdPath' },
      ],
      delete: {
        tags: ['Photos'],
        operationId: 'photosRemove',
        summary: 'Remove a photo of a step being worked on',
        description:
          'Requires permission: checklist.execute. Only while the step is PENDING (in progress or being edited); the stored object is deleted.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Photo removed.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/jobs/{jobId}/checklist/steps/{stepId}/photos/{photoId}/file': {
      parameters: [
        { $ref: '#/components/parameters/JobIdPath' },
        { $ref: '#/components/parameters/StepIdPath' },
        { $ref: '#/components/parameters/PhotoIdPath' },
      ],
      get: {
        tags: ['Photos/Evidence'],
        operationId: 'photosGetFile',
        summary: 'Download a step photo',
        description: 'Requires permission: jobs.view. Streams the stored photo bytes.',
        responses: {
          '200': {
            description: 'Photo image bytes.',
            content: {
              'image/jpeg': { schema: { type: 'string', format: 'binary' } },
              'image/png': { schema: { type: 'string', format: 'binary' } },
              'image/webp': { schema: { type: 'string', format: 'binary' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },

    // ------------------------------------------------------------------ Risk
    '/jobs/{jobId}/risks': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      get: {
        tags: ['Risk'],
        operationId: 'risksList',
        summary: 'List job risks',
        description: 'Requires permission: jobs.view.',
        parameters: [
          { name: 'cycle', in: 'query', schema: { type: 'integer' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/PageSizeQuery' },
        ],
        responses: {
          '200': {
            description: 'Items-envelope paginated risk list.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RiskListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['Risk'],
        operationId: 'risksCreate',
        summary: 'Raise a risk',
        description:
          'Requires permission: risks.create. The client sends only the raw hazard inputs; score, level, and blocking status are SERVER-COMPUTED and never accepted from the client. Fails closed with 409 RISK_POLICY_NOT_APPROVED if no risk matrix is active.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['hazard', 'description', 'severity', 'likelihood'],
                properties: {
                  hazard: { type: 'string', minLength: 2, maxLength: 80 },
                  description: { type: 'string', minLength: 3, maxLength: 2000 },
                  severity: { type: 'integer', minimum: 1, maximum: 4 },
                  likelihood: { type: 'integer', minimum: 1, maximum: 4 },
                  jobStepId: { type: 'integer' },
                  responsibleUserId: { type: 'integer' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Risk created.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { risk: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/risks/{riskId}/resolve': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/RiskIdPath' }],
      post: {
        tags: ['Risk'],
        operationId: 'risksResolve',
        summary: 'Resolve a risk',
        description: 'Requires permission: risks.resolve.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['note'],
                properties: { note: { type: 'string', minLength: 3, maxLength: 2000 }, mitigation: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Risk resolved.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/risks/{riskId}/revise': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/RiskIdPath' }],
      post: {
        tags: ['Risk'],
        operationId: 'risksRevise',
        summary: 'Revise a risk',
        description:
          'Requires permission: risks.resolve. Re-scores the risk from new severity/likelihood inputs (score/level/blocking are re-computed server-side).',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['severity', 'likelihood', 'reason'],
                properties: {
                  severity: { type: 'integer', minimum: 1, maximum: 4 },
                  likelihood: { type: 'integer', minimum: 1, maximum: 4 },
                  hazard: { type: 'string', minLength: 2, maxLength: 80 },
                  description: { type: 'string', minLength: 3, maxLength: 2000 },
                  reason: { type: 'string', minLength: 3, maxLength: 500 },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Risk revised (new revision created).',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { risk: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/risks/{riskId}/override': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }, { $ref: '#/components/parameters/RiskIdPath' }],
      post: {
        tags: ['Risk'],
        operationId: 'risksOverride',
        summary: 'Override a blocking risk',
        description: 'Requires permission: risks.override. Authorized override of a blocking risk; reason is mandatory and audited.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: { reason: { type: 'string', minLength: 3, maxLength: 500 } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Risk overridden.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // ------------------------------------------------------------------- GPS
    '/jobs/{jobId}/gps': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      get: {
        tags: ['GPS'],
        operationId: 'gpsList',
        summary: 'List GPS events',
        description: 'Requires permission: jobs.view. Returns `{ items, total }`.',
        responses: {
          '200': {
            description: 'GPS events for the job.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/GpsListResponse' } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      post: {
        tags: ['GPS'],
        operationId: 'gpsCapture',
        summary: 'Capture a GPS reading',
        description:
          'Requires permission: checklist.execute. The server re-validates the reading and rejects invalid data with 422 GPS_INVALID; the `details[].code` explains why (NAN_OR_INFINITE, OUT_OF_RANGE, NULL_ISLAND, LOW_ACCURACY, BAD_TIMESTAMP, FUTURE_TIMESTAMP, STALE).',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['latitude', 'longitude', 'accuracy', 'clientTimestamp'],
                properties: {
                  latitude: { type: 'number', example: 41.311081 },
                  longitude: { type: 'number', example: 69.240562 },
                  accuracy: { type: 'number', example: 12.5 },
                  clientTimestamp: { type: 'string', format: 'date-time' },
                  purpose: { $ref: '#/components/schemas/GpsPurpose' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'GPS reading stored.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { gps: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/jobs/{jobId}/gps/override': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      post: {
        tags: ['GPS'],
        operationId: 'gpsOverride',
        summary: 'Record a GPS override',
        description: 'Requires permission: gps.override. Records an authorized override when GPS capture is unavailable; reason is mandatory.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                properties: {
                  reason: { type: 'string', minLength: 3, maxLength: 500 },
                  purpose: { $ref: '#/components/schemas/GpsPurpose' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Override recorded.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { gps: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },

    // --------------------------------------------------------------- Quality
    '/jobs/{jobId}/quality': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      get: {
        tags: ['Quality'],
        operationId: 'qualityGet',
        summary: 'Get quality timeline',
        description: 'Requires permission: jobs.reopen. Returns the aggregate quality-review timeline for the job.',
        responses: {
          '200': {
            description: 'Quality-review aggregate.',
            content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/jobs/{jobId}/quality/confirm': {
      parameters: [{ $ref: '#/components/parameters/JobIdPath' }],
      post: {
        tags: ['Quality'],
        operationId: 'qualityConfirm',
        summary: 'Confirm quality review',
        description: 'Requires permission: jobs.reopen. Moves the job from QUALITY_REVIEW to COMPLETED.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Quality review confirmed.',
            content: { 'application/json': { schema: { type: 'object', properties: { job: { $ref: '#/components/schemas/Job' } } } } },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },

    // ------------------------------------------------------------- Templates
    '/checklist-templates/assignable': {
      get: {
        tags: ['Templates'],
        operationId: 'templatesAssignable',
        summary: 'List assignable templates',
        description: 'Requires permission: checklist.execute. Returns templates with a published version that can be assigned to a job.',
        responses: {
          '200': {
            description: 'Assignable templates.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { templates: { type: 'array', items: { $ref: '#/components/schemas/ChecklistTemplate' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/checklist-templates': {
      get: {
        tags: ['Templates'],
        operationId: 'templatesList',
        summary: 'List templates',
        description: 'Requires permission: templates.manage.',
        responses: {
          '200': {
            description: 'Templates.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { templates: { type: 'array', items: { $ref: '#/components/schemas/ChecklistTemplate' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Templates'],
        operationId: 'templatesCreate',
        summary: 'Create template',
        description: 'Requires permission: templates.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: { name: { type: 'string' }, description: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Template created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ChecklistTemplate' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/checklist-templates/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Templates'],
        operationId: 'templatesGet',
        summary: 'Get template',
        description: 'Requires permission: templates.manage. The response carries an advisory `deletable` flag + `deletableReason`.',
        responses: {
          '200': { description: 'Template detail.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ChecklistTemplate' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      delete: {
        tags: ['Templates'],
        operationId: 'templatesDelete',
        summary: 'Permanently delete an unused draft-only template',
        description:
          'Requires permission: templates.manage. Permanently deletes a template ONLY when every version is still DRAFT and no job references it — eligibility is re-checked under a row lock. A template with a published/archived version (409 TEMPLATE_HAS_HISTORY) must be archived instead; one referenced by a job returns 409 TEMPLATE_IN_USE. History and audit integrity are never weakened to permit deletion.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': {
            description: 'Template deleted.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    deleted: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/checklist-templates/{id}/versions': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Templates'],
        operationId: 'templatesCreateVersion',
        summary: 'Create a draft version',
        description: 'Requires permission: templates.manage. Creates a new DRAFT version of the template.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '201': { description: 'Version created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/TemplateVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/checklist-templates/{id}/versions/{versionId}/steps': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }, { $ref: '#/components/parameters/VersionIdPath' }],
      post: {
        tags: ['Templates'],
        operationId: 'templatesCreateStep',
        summary: 'Add a step to a version',
        description: 'Requires permission: templates.manage. Only DRAFT versions are editable.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'isStop', 'riskWeight', 'requiredPhotos'],
                properties: {
                  name: { type: 'string' },
                  description: { type: 'string' },
                  requirements: { type: 'string' },
                  isStop: { type: 'boolean' },
                  riskWeight: { type: 'integer' },
                  requiredPhotos: { type: 'integer', description: 'Ignored when photoSlots is non-empty (slot count is the requirement).' },
                  measurements: { type: 'array', items: { $ref: '#/components/schemas/MeasurementInput' } },
                  photoSlots: { type: 'array', items: { $ref: '#/components/schemas/PhotoSlotInput' } },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Step created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/TemplateStep' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/checklist-templates/{id}/versions/{versionId}/steps/{stepId}': {
      parameters: [
        { $ref: '#/components/parameters/IdPath' },
        { $ref: '#/components/parameters/VersionIdPath' },
        { $ref: '#/components/parameters/StepIdPath' },
      ],
      patch: {
        tags: ['Templates'],
        operationId: 'templatesUpdateStep',
        summary: 'Update a template step',
        description: 'Requires permission: templates.manage. Only DRAFT versions are editable.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  description: { type: ['string', 'null'] },
                  requirements: { type: ['string', 'null'] },
                  isStop: { type: 'boolean' },
                  riskWeight: { type: 'integer' },
                  requiredPhotos: { type: 'integer', description: 'Ignored when photoSlots is non-empty (slot count is the requirement).' },
                  measurements: { type: 'array', items: { $ref: '#/components/schemas/MeasurementInput' } },
                  photoSlots: { type: 'array', items: { $ref: '#/components/schemas/PhotoSlotInput' } },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Step updated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/TemplateStep' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
      delete: {
        tags: ['Templates'],
        operationId: 'templatesDeleteStep',
        summary: 'Delete a template step',
        description: 'Requires permission: templates.manage. Only DRAFT versions are editable.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '204': { description: 'Step deleted.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/checklist-templates/{id}/versions/{versionId}/steps/{stepId}/move': {
      parameters: [
        { $ref: '#/components/parameters/IdPath' },
        { $ref: '#/components/parameters/VersionIdPath' },
        { $ref: '#/components/parameters/StepIdPath' },
      ],
      post: {
        tags: ['Templates'],
        operationId: 'templatesMoveStep',
        summary: 'Reorder a template step',
        description: 'Requires permission: templates.manage. Moves the step up or down within the version.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['direction'],
                properties: { direction: { type: 'string', enum: ['up', 'down'] } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Step reordered.' },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/checklist-templates/{id}/versions/{versionId}/publish': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }, { $ref: '#/components/parameters/VersionIdPath' }],
      post: {
        tags: ['Templates'],
        operationId: 'templatesPublishVersion',
        summary: 'Publish a version',
        description: 'Requires permission: templates.manage. Publishes a DRAFT version, making it assignable.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Version published.', content: { 'application/json': { schema: { $ref: '#/components/schemas/TemplateVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },
    '/checklist-templates/{id}/versions/{versionId}/archive': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }, { $ref: '#/components/parameters/VersionIdPath' }],
      post: {
        tags: ['Templates'],
        operationId: 'templatesArchiveVersion',
        summary: 'Archive a version',
        description: 'Requires permission: templates.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Version archived.', content: { 'application/json': { schema: { $ref: '#/components/schemas/TemplateVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },

    // ------------------------------------------------------------ RiskPolicy
    '/risk-policy': {
      get: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyState',
        summary: 'Get active risk-policy state',
        description: 'Requires an authenticated session. Reports whether a matrix is active and, if so, its version.',
        responses: {
          '200': {
            description: 'Risk-policy state.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { active: { type: 'boolean' }, version: { type: ['string', 'null'] } },
                  required: ['active', 'version'],
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/risk-policy/versions': {
      get: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyVersions',
        summary: 'List risk-matrix versions',
        description: 'Requires an authenticated session.',
        responses: {
          '200': {
            description: 'Matrix versions.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { versions: { type: 'array', items: { $ref: '#/components/schemas/MatrixVersion' } } },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
      post: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyCreateVersion',
        summary: 'Create a risk-matrix version',
        description: 'Requires permission: risk.matrix.approve. Creates a DRAFT matrix version.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['version', 'definition'],
                properties: {
                  version: { type: 'string', minLength: 1, maxLength: 32 },
                  definition: { $ref: '#/components/schemas/MatrixDefinition' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Matrix version created.', content: { 'application/json': { schema: { $ref: '#/components/schemas/MatrixVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/risk-policy/versions/{version}': {
      parameters: [{ $ref: '#/components/parameters/VersionPath' }],
      get: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyVersionDetail',
        summary: 'Get one risk-matrix version in full',
        description:
          'Requires permission: risk.matrix.approve. Returns the immutable definition, the server-computed classified severity×likelihood grid (the client never re-computes levels), approver/rationale provenance, and the operations a blocking-level risk prevents. Read-only.',
        responses: {
          '200': {
            description: 'Matrix version detail.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    version: {
                      type: 'object',
                      properties: {
                        version: { type: 'string' },
                        status: { type: 'string', enum: ['DRAFT', 'ACTIVE', 'RETIRED'] },
                        isActive: { type: 'boolean' },
                        definition: { $ref: '#/components/schemas/MatrixDefinition' },
                        cells: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              severity: { type: 'integer' },
                              likelihood: { type: 'integer' },
                              score: { type: 'integer' },
                              level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
                              blocking: { type: 'boolean' },
                            },
                          },
                        },
                        approvedBy: { type: ['integer', 'null'] },
                        approvedByName: { type: ['string', 'null'] },
                        approvedAt: { type: ['string', 'null'], format: 'date-time' },
                        rationale: { type: ['string', 'null'] },
                        createdAt: { type: 'string', format: 'date-time' },
                        supersededBy: { type: ['integer', 'null'] },
                        blockedOperations: { type: 'array', items: { type: 'string' } },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/risk-policy/versions/{version}/preview': {
      parameters: [{ $ref: '#/components/parameters/VersionPath' }],
      get: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyVersionPreview',
        summary: 'Illustrative classification against a matrix version',
        description:
          'Requires permission: risk.matrix.approve. Classifies a chosen severity/likelihood/source against the version’s definition using the SHARED authoritative evaluator. Read-only — creates NO risk event, activates nothing, and works for DRAFT/ACTIVE/RETIRED. It is an EXAMPLE, distinct from production assessRisk (which still requires an ACTIVE policy).',
        parameters: [
          { name: 'severity', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 10 } },
          { name: 'likelihood', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 10 } },
          { name: 'source', in: 'query', required: false, schema: { type: 'string', enum: ['MANUAL', 'STOP_REJECTED', 'MEASUREMENT_OUT_OF_RANGE', 'CHECKLIST_FLAG'] } },
        ],
        responses: {
          '200': {
            description: 'Illustrative classification.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    preview: {
                      type: 'object',
                      properties: {
                        version: { type: 'string' },
                        status: { type: 'string' },
                        severity: { type: 'integer' },
                        likelihood: { type: 'integer' },
                        source: { type: 'string' },
                        score: { type: 'integer' },
                        level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
                        blocking: { type: 'boolean' },
                        example: { type: 'boolean' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/risk-policy/{version}/activate': {
      parameters: [{ $ref: '#/components/parameters/VersionPath' }],
      post: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyActivate',
        summary: 'Activate a risk-matrix version',
        description: 'Requires permission: risk.matrix.approve. Activates the version (retiring any currently active one). Rationale is mandatory.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['rationale'],
                properties: { rationale: { type: 'string', minLength: 3, maxLength: 1000 } },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Version activated.', content: { 'application/json': { schema: { $ref: '#/components/schemas/MatrixVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/risk-policy/{version}/retire': {
      parameters: [{ $ref: '#/components/parameters/VersionPath' }],
      post: {
        tags: ['RiskPolicy'],
        operationId: 'riskPolicyRetire',
        summary: 'Retire a risk-matrix version',
        description:
          'Requires permission: risk.matrix.approve. Retiring the only ACTIVE matrix leaves the safety domain fail-closed (RISK_POLICY_NOT_APPROVED).',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Version retired.', content: { 'application/json': { schema: { $ref: '#/components/schemas/MatrixVersion' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
        },
      },
    },

    // ------------------------------------------------------------------ Phase 11B
    '/products': {
      get: {
        tags: ['Catalog'],
        operationId: 'productsList',
        summary: 'List products (price base)',
        description: 'Requires permission: catalog.view. Bounded pagination (limit 1–100, default 25), deterministic sort with id tie-breaker, accurate filtered total.',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'search', in: 'query', schema: { type: 'string' }, description: 'code or name' },
          { name: 'companyId', in: 'query', schema: { type: 'integer' } },
          { name: 'brandId', in: 'query', schema: { type: 'integer' } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['name', 'code', 'price', 'createdAt', 'updatedAt'] } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: {
          '200': { description: 'Paginated products.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ProductList' } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
      post: {
        tags: ['Catalog'],
        operationId: 'productsCreate',
        summary: 'Create product',
        description: 'Requires permission: catalog.manage (ADMIN). priceMinor is exact integer minor units (scale 2); null = unknown, 0 = free.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProductCreate' } } } },
        responses: {
          '201': { description: 'Product created.', content: { 'application/json': { schema: { type: 'object', properties: { product: { $ref: '#/components/schemas/Product' } } } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
    },
    '/products/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'],
        operationId: 'productsGet',
        summary: 'Get product',
        description: 'Requires permission: catalog.view.',
        responses: {
          '200': { description: 'Product detail.', content: { 'application/json': { schema: { type: 'object', properties: { product: { $ref: '#/components/schemas/Product' } } } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
      patch: {
        tags: ['Catalog'],
        operationId: 'productsUpdate',
        summary: 'Update product (optimistic concurrency)',
        description: 'Requires permission: catalog.manage. Body MUST include the current `version`; a stale version returns 409 STALE_WRITE. A price change is recorded in price history atomically.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProductUpdate' } } } },
        responses: {
          '200': { description: 'Product updated.', content: { 'application/json': { schema: { type: 'object', properties: { product: { $ref: '#/components/schemas/Product' } } } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/Conflict' },
          '422': { $ref: '#/components/responses/ValidationError' },
        },
      },
      delete: {
        tags: ['Catalog'],
        operationId: 'productsDelete',
        summary: 'Delete product',
        description: 'Requires permission: catalog.manage. Removes the product and its price history (the audit chain retains the evidence).',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: {
          '200': { description: 'Deleted.', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, message: { type: 'string' } } } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/products/{id}/price-history': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'],
        operationId: 'productsPriceHistory',
        summary: 'Product price history',
        description: 'Requires permission: catalog.view. Newest first; actor, time, previous and new values.',
        responses: {
          '200': { description: 'Price history.', content: { 'application/json': { schema: { type: 'object', properties: { history: { type: 'array', items: { $ref: '#/components/schemas/PriceHistoryEntry' } } } } } } },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/products/{id}/archive': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'productsArchive', summary: 'Archive product', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Archived.', content: { 'application/json': { schema: { type: 'object', properties: { product: { $ref: '#/components/schemas/Product' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/products/{id}/reactivate': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'productsReactivate', summary: 'Reactivate product', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Reactivated.', content: { 'application/json': { schema: { type: 'object', properties: { product: { $ref: '#/components/schemas/Product' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/services': {
      get: {
        tags: ['Catalog'],
        operationId: 'servicesList',
        summary: 'List services',
        description: 'Requires permission: catalog.view. Bounded pagination, deterministic sort with id tie-breaker.',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['name', 'code', 'price', 'createdAt', 'updatedAt'] } },
          { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
        ],
        responses: { '200': { description: 'Paginated services.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceList' } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      post: {
        tags: ['Catalog'], operationId: 'servicesCreate', summary: 'Create service',
        description: 'Requires permission: catalog.manage. priceBasis is explicit (NET/GROSS/UNKNOWN); tax is stored only when known — the prototype 12% VAT is not assumed.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceCreate' } } } },
        responses: { '201': { description: 'Service created.', content: { 'application/json': { schema: { type: 'object', properties: { service: { $ref: '#/components/schemas/Service' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
    },
    '/services/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'], operationId: 'servicesGet', summary: 'Get service', description: 'Requires permission: catalog.view.',
        responses: { '200': { description: 'Service detail.', content: { 'application/json': { schema: { type: 'object', properties: { service: { $ref: '#/components/schemas/Service' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
      patch: {
        tags: ['Catalog'], operationId: 'servicesUpdate', summary: 'Update service (optimistic concurrency)',
        description: 'Requires permission: catalog.manage. Body MUST include `version`; a stale version returns 409 STALE_WRITE. Price changes recorded in history atomically.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceUpdate' } } } },
        responses: { '200': { description: 'Service updated.', content: { 'application/json': { schema: { type: 'object', properties: { service: { $ref: '#/components/schemas/Service' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      delete: {
        tags: ['Catalog'], operationId: 'servicesDelete', summary: 'Delete service', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Deleted.', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
    },
    '/services/{id}/price-history': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'], operationId: 'servicesPriceHistory', summary: 'Service price history', description: 'Requires permission: catalog.view.',
        responses: { '200': { description: 'Price history.', content: { 'application/json': { schema: { type: 'object', properties: { history: { type: 'array', items: { $ref: '#/components/schemas/PriceHistoryEntry' } } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
    },
    '/services/{id}/archive': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'servicesArchive', summary: 'Archive service', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Archived.', content: { 'application/json': { schema: { type: 'object', properties: { service: { $ref: '#/components/schemas/Service' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/services/{id}/reactivate': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'servicesReactivate', summary: 'Reactivate service', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Reactivated.', content: { 'application/json': { schema: { type: 'object', properties: { service: { $ref: '#/components/schemas/Service' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/reference/{kind}': {
      parameters: [{ $ref: '#/components/parameters/ReferenceKindPath' }],
      get: {
        tags: ['Catalog'], operationId: 'referenceList', summary: 'List reference data',
        description: 'Requires permission: catalog.view. kind ∈ companies | brands | product-categories | service-categories | units.',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] } },
        ],
        responses: { '200': { description: 'Paginated reference items.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ReferenceList' } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      post: {
        tags: ['Catalog'], operationId: 'referenceCreate', summary: 'Create reference value', description: 'Requires permission: catalog.manage. `code` is required for units only.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, code: { type: 'string' } } } } } },
        responses: { '201': { description: 'Created.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/ReferenceItem' } } } } } }, '400': { $ref: '#/components/responses/ValidationError' }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
    },
    '/reference/{kind}/{id}': {
      parameters: [{ $ref: '#/components/parameters/ReferenceKindPath' }, { $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'], operationId: 'referenceGet', summary: 'Get reference value', description: 'Requires permission: catalog.view.',
        responses: { '200': { description: 'Reference item.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/ReferenceItem' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
      patch: {
        tags: ['Catalog'], operationId: 'referenceUpdate', summary: 'Update reference value', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, code: { type: 'string' } } } } } },
        responses: { '200': { description: 'Updated.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/ReferenceItem' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      delete: {
        tags: ['Catalog'], operationId: 'referenceDelete', summary: 'Delete reference value (unused only)', description: 'Requires permission: catalog.manage. Referenced values return 409 REFERENCE_IN_USE — archive them instead.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Deleted.', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/reference/{kind}/{id}/archive': {
      parameters: [{ $ref: '#/components/parameters/ReferenceKindPath' }, { $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'referenceArchive', summary: 'Archive reference value', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Archived.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/ReferenceItem' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/reference/{kind}/{id}/reactivate': {
      parameters: [{ $ref: '#/components/parameters/ReferenceKindPath' }, { $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'referenceReactivate', summary: 'Reactivate reference value', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Reactivated.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/ReferenceItem' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/injection-reference': {
      get: {
        tags: ['Catalog'], operationId: 'injectionList', summary: 'List engine injection reference',
        description: 'Requires permission: catalog.view. technology (port/multipoint vs direct) is independent of forcedInduction (Turbo is not an injection technology); UNKNOWN is supported.',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] } },
          { name: 'technology', in: 'query', schema: { type: 'string', enum: ['PORT_MULTIPOINT', 'DIRECT', 'UNKNOWN'] } },
        ],
        responses: { '200': { description: 'Paginated injection reference.', content: { 'application/json': { schema: { $ref: '#/components/schemas/InjectionList' } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      post: {
        tags: ['Catalog'], operationId: 'injectionCreate', summary: 'Create injection reference', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/InjectionCreate' } } } },
        responses: { '201': { description: 'Created.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/InjectionReference' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
    },
    '/injection-reference/{id}': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      get: {
        tags: ['Catalog'], operationId: 'injectionGet', summary: 'Get injection reference', description: 'Requires permission: catalog.view.',
        responses: { '200': { description: 'Injection reference.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/InjectionReference' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
      patch: {
        tags: ['Catalog'], operationId: 'injectionUpdate', summary: 'Update injection reference', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/InjectionUpdate' } } } },
        responses: { '200': { description: 'Updated.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/InjectionReference' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' }, '422': { $ref: '#/components/responses/ValidationError' } },
      },
      delete: {
        tags: ['Catalog'], operationId: 'injectionDelete', summary: 'Delete injection reference', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Deleted.', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' } },
      },
    },
    '/injection-reference/{id}/archive': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'injectionArchive', summary: 'Archive injection reference', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Archived.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/InjectionReference' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
    '/injection-reference/{id}/reactivate': {
      parameters: [{ $ref: '#/components/parameters/IdPath' }],
      post: {
        tags: ['Catalog'], operationId: 'injectionReactivate', summary: 'Reactivate injection reference', description: 'Requires permission: catalog.manage.',
        parameters: [{ $ref: '#/components/parameters/CsrfTokenHeader' }],
        responses: { '200': { description: 'Reactivated.', content: { 'application/json': { schema: { type: 'object', properties: { item: { $ref: '#/components/schemas/InjectionReference' }, message: { type: 'string' } } } } } }, '401': { $ref: '#/components/responses/Unauthorized' }, '403': { $ref: '#/components/responses/Forbidden' }, '404': { $ref: '#/components/responses/NotFound' }, '409': { $ref: '#/components/responses/Conflict' } },
      },
    },
  },

  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'eg_session',
        description:
          'HttpOnly session cookie set by POST /auth/login. State-changing requests must also send the x-csrf-token header (see the CSRF model in the API description).',
      },
    },

    parameters: {
      IdPath: { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
      JobIdPath: { name: 'jobId', in: 'path', required: true, schema: { type: 'integer' } },
      StepIdPath: { name: 'stepId', in: 'path', required: true, schema: { type: 'integer' } },
      RiskIdPath: { name: 'riskId', in: 'path', required: true, schema: { type: 'integer' } },
      PhotoIdPath: { name: 'photoId', in: 'path', required: true, schema: { type: 'integer' } },
      VersionIdPath: { name: 'versionId', in: 'path', required: true, schema: { type: 'integer' } },
      ReferenceKindPath: {
        name: 'kind',
        in: 'path',
        required: true,
        description: 'Reference data kind.',
        schema: { type: 'string', enum: ['companies', 'brands', 'product-categories', 'service-categories', 'units'] },
      },
      VersionPath: { name: 'version', in: 'path', required: true, schema: { type: 'string' }, description: 'Risk-matrix version identifier.' },
      PageQuery: { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 1 } },
      LimitQuery: { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 20 } },
      PageSizeQuery: { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 20 } },
      SearchQuery: { name: 'search', in: 'query', required: false, schema: { type: 'string' } },
      CsrfTokenHeader: {
        name: 'x-csrf-token',
        in: 'header',
        required: true,
        description:
          'CSRF token = HMAC-SHA256(APP_KEY, "csrf:" + raw session cookie). Required on all state-changing (POST/PATCH/DELETE) requests that carry the session cookie. Invalid/missing token or bad origin returns 403 (CSRF_TOKEN / CSRF_ORIGIN).',
        schema: { type: 'string' },
      },
    },

    headers: {
      XCsrfToken: {
        description: 'Current CSRF token for the session; adopt this value for subsequent state-changing requests.',
        schema: { type: 'string' },
      },
      XSessionRotation: {
        description: 'Monotonic session rotation sequence. Increases when the session is rotated; clients should track the latest value.',
        schema: { type: 'string' },
      },
    },

    responses: {
      BadRequest: {
        description: 'Malformed request. Stable codes: BAD_REQUEST.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Unauthorized: {
        description: 'Not authenticated or invalid credentials. Stable codes: UNAUTHORIZED.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Forbidden: {
        description: 'Authenticated but not permitted, or CSRF check failed. Stable codes: FORBIDDEN, CSRF_TOKEN, CSRF_ORIGIN.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      NotFound: {
        description: 'Resource not found (or hidden by branch scope). Stable codes: NOT_FOUND.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      Conflict: {
        description:
          'State conflict. Stable codes: CONFLICT, RISK_POLICY_NOT_APPROVED (fail-closed when no risk matrix is active), SUMMARY_STALE (signable summary changed).',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      ValidationError: {
        description:
          'Request failed validation. Stable codes: VALIDATION_ERROR, GPS_INVALID (details[].code one of NAN_OR_INFINITE, OUT_OF_RANGE, NULL_ISLAND, LOW_ACCURACY, BAD_TIMESTAMP, FUTURE_TIMESTAMP, STALE), OUT_OF_RANGE (checklist measurement out of range).',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
      TooManyRequests: {
        description: 'Rate limit exceeded. Stable codes: TOO_MANY_REQUESTS. See the Retry-After / RateLimit-* headers.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },

    schemas: {
      // ---- Error envelope ----
      ErrorDetail: {
        type: 'object',
        required: ['message'],
        properties: {
          field: { type: 'string' },
          code: { type: 'string' },
          message: { type: 'string' },
        },
      },
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', description: 'Stable business error code.' },
              message: { type: 'string' },
              details: { type: 'array', items: { $ref: '#/components/schemas/ErrorDetail' } },
            },
          },
        },
      },

      // ---- Enums ----
      RoleCode: { type: 'string', enum: ['USTA', 'MASTER', 'RAHBAR', 'SIFAT', 'ADMIN'] },
      UserStatus: { type: 'string', enum: ['ACTIVE', 'BLOCKED'] },
      RegistrationStatus: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] },
      GasType: { type: 'string', enum: ['LPG', 'CNG'] },
      JobStatus: {
        type: 'string',
        enum: ['DRAFT', 'IN_PROGRESS', 'WAITING_STOP_APPROVAL', 'REJECTED', 'QUALITY_REVIEW', 'COMPLETED', 'REOPENED', 'CANCELLED'],
      },
      VersionStatus: { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] },
      RiskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
      GpsPurpose: {
        type: 'string',
        enum: ['JOB_START', 'CHECKLIST_COMPLETE', 'CUSTOMER_SIGNATURE', 'JOB_COMPLETE', 'RISK_STOP_EVENT'],
      },

      // ---- Auth / users ----
      User: {
        type: 'object',
        description: 'Authenticated user with the server-issued permission list.',
        required: ['id', 'firstName', 'lastName', 'phone', 'region', 'role', 'status', 'permissions'],
        properties: {
          id: { type: 'integer' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          phone: { type: 'string' },
          region: { type: 'string' },
          branchId: { type: ['integer', 'null'] },
          role: { $ref: '#/components/schemas/RoleCode' },
          status: { $ref: '#/components/schemas/UserStatus' },
          avatarUrl: { type: ['string', 'null'] },
          permissions: { type: 'array', items: { type: 'string' } },
        },
      },
      UserDetail: {
        type: 'object',
        required: ['id', 'firstName', 'lastName', 'phone', 'region', 'role', 'status', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          phone: { type: 'string' },
          region: { type: 'string' },
          role: { $ref: '#/components/schemas/RoleCode' },
          branchId: { type: ['integer', 'null'] },
          branchName: { type: ['string', 'null'] },
          masterId: { type: ['integer', 'null'] },
          masterName: { type: ['string', 'null'] },
          status: { $ref: '#/components/schemas/UserStatus' },
          lastLoginAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthSession: {
        type: 'object',
        description: 'The current user plus CSRF token and rotation sequence (also mirrored in response headers).',
        required: ['user', 'csrfToken', 'rotationSeq'],
        properties: {
          user: { $ref: '#/components/schemas/User' },
          csrfToken: { type: 'string' },
          rotationSeq: { type: 'integer' },
        },
      },
      RegistrationRequest: {
        type: 'object',
        required: ['id', 'firstName', 'lastName', 'phone', 'region', 'branchId', 'status', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          phone: { type: 'string' },
          region: { type: 'string' },
          branchId: { type: 'integer' },
          branchName: { type: 'string' },
          comment: { type: ['string', 'null'] },
          status: { $ref: '#/components/schemas/RegistrationStatus' },
          rejectReason: { type: ['string', 'null'] },
          reviewedAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },

      // ---- Branch ----
      Branch: {
        type: 'object',
        description: 'Minimal public branch shape.',
        required: ['id', 'name', 'region'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          region: { type: 'string' },
        },
      },
      BranchFull: {
        allOf: [
          { $ref: '#/components/schemas/Branch' },
          {
            type: 'object',
            required: ['status'],
            properties: {
              address: { type: ['string', 'null'] },
              phone: { type: ['string', 'null'] },
              status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
              userCount: { type: 'integer' },
            },
          },
        ],
      },

      // ---- Customer / vehicle ----
      Customer: {
        type: 'object',
        required: ['id', 'name', 'phone', 'vehicleCount', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          phone: { type: 'string' },
          vehicleCount: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Vehicle: {
        type: 'object',
        required: ['id', 'customerId', 'plateNumber', 'make', 'model', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          customerId: { type: 'integer' },
          customerName: { type: 'string' },
          customerPhone: { type: 'string' },
          plateNumber: { type: 'string' },
          vin: { type: ['string', 'null'] },
          make: { type: 'string' },
          model: { type: 'string' },
          year: { type: ['integer', 'null'] },
          engine: { type: ['string', 'null'] },
          mileage: { type: ['integer', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },

      // ---- Job ----
      JobInstallation: {
        type: 'object',
        properties: {
          gasType: { anyOf: [{ $ref: '#/components/schemas/GasType' }, { type: 'null' }] },
          kit: { type: ['string', 'null'] },
          ecu: { type: ['string', 'null'] },
          cylinder: { type: ['string', 'null'] },
          note: { type: ['string', 'null'] },
        },
      },
      Job: {
        type: 'object',
        description: 'Installation job (branch-scoped). Lifecycle fields reflect the current cycle.',
        required: ['id', 'status', 'customerId', 'vehicleId', 'branchId', 'cycle', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          status: { $ref: '#/components/schemas/JobStatus' },
          customerId: { type: 'integer' },
          customerName: { type: 'string' },
          customerPhone: { type: 'string' },
          vehicleId: { type: 'integer' },
          plateNumber: { type: 'string' },
          vin: { type: ['string', 'null'] },
          make: { type: 'string' },
          model: { type: 'string' },
          year: { type: ['integer', 'null'] },
          branchId: { type: 'integer' },
          branchName: { type: 'string' },
          createdById: { type: 'integer' },
          createdByName: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          startedAt: { type: ['string', 'null'], format: 'date-time' },
          cancelledAt: { type: ['string', 'null'], format: 'date-time' },
          cancelReason: { type: ['string', 'null'] },
          cancelledByName: { type: ['string', 'null'] },
          closedAt: { type: ['string', 'null'], format: 'date-time' },
          closedByName: { type: ['string', 'null'] },
          reopenReason: { type: ['string', 'null'] },
          reopenedAt: { type: ['string', 'null'], format: 'date-time' },
          reopenedByName: { type: ['string', 'null'] },
          assignedTechnicianId: { type: ['integer', 'null'] },
          assignedTechnicianName: { type: ['string', 'null'] },
          assignmentStatus: { type: 'string' },
          cycle: { type: 'integer' },
          installation: { $ref: '#/components/schemas/JobInstallation' },
        },
      },

      // ---- Assignment ----
      AssignmentHistoryItem: {
        type: 'object',
        required: ['id', 'assignedBy', 'provenance', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          technicianId: { type: ['integer', 'null'] },
          assignedBy: { type: 'integer' },
          provenance: { type: 'string' },
          reason: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AssignmentCandidate: {
        type: 'object',
        required: ['id', 'name', 'role'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          role: { type: 'string' },
        },
      },

      // ---- Checklist template ----
      MeasurementKind: {
        type: 'string',
        enum: ['NUMBER', 'BOOLEAN', 'SELECT', 'TEXT'],
        description: 'NUMBER: unit + min/max. BOOLEAN: expectedValue 1/0. SELECT: options + expectedText. TEXT: free text.',
      },
      LimitMode: {
        type: 'string',
        enum: ['HARD', 'NOTE'],
        description: 'HARD: an out-of-rule answer blocks the step. NOTE: allowed with a step note; raises a MEASUREMENT_OUT_OF_RANGE risk.',
      },
      MeasurementInput: {
        type: 'object',
        description: 'Measurement definition supplied when authoring a template step. Fields that do not apply to the kind are dropped.',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          kind: { $ref: '#/components/schemas/MeasurementKind' },
          unit: { type: 'string', description: 'Required for NUMBER.' },
          minValue: { type: ['number', 'null'] },
          maxValue: { type: ['number', 'null'] },
          expectedValue: { type: ['number', 'null'] },
          options: { type: ['array', 'null'], items: { type: 'string' }, description: 'SELECT only, at least 2 distinct values.' },
          expectedText: { type: ['string', 'null'], description: 'SELECT only: must be one of options.' },
          limitMode: { $ref: '#/components/schemas/LimitMode' },
          required: { type: 'boolean' },
        },
      },
      PhotoSlotInput: {
        type: 'object',
        required: ['code', 'label'],
        properties: {
          code: { type: 'string', maxLength: 20, description: 'Short code, unique within the step (e.g. P02).' },
          label: { type: 'string', maxLength: 150 },
        },
      },
      PhotoSlot: {
        type: 'object',
        required: ['id', 'code', 'label'],
        properties: {
          id: { type: 'integer' },
          code: { type: 'string' },
          label: { type: 'string' },
        },
      },
      MeasurementDef: {
        type: 'object',
        required: ['id', 'name', 'kind', 'unit', 'limitMode', 'required'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          kind: { $ref: '#/components/schemas/MeasurementKind' },
          unit: { type: 'string' },
          minValue: { type: ['number', 'null'] },
          maxValue: { type: ['number', 'null'] },
          expectedValue: { type: ['number', 'null'] },
          options: { type: ['array', 'null'], items: { type: 'string' } },
          expectedText: { type: ['string', 'null'] },
          limitMode: { $ref: '#/components/schemas/LimitMode' },
          required: { type: 'boolean' },
        },
      },
      TemplateStep: {
        type: 'object',
        required: ['id', 'sortOrder', 'name', 'isStop', 'riskWeight', 'requiredPhotos', 'measurements'],
        properties: {
          id: { type: 'integer' },
          sortOrder: { type: 'integer' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          requirements: { type: ['string', 'null'] },
          isStop: { type: 'boolean' },
          riskWeight: { type: 'integer' },
          requiredPhotos: { type: 'integer' },
          measurements: { type: 'array', items: { $ref: '#/components/schemas/MeasurementDef' } },
          photoSlots: { type: 'array', items: { $ref: '#/components/schemas/PhotoSlot' } },
        },
      },
      TemplateVersion: {
        type: 'object',
        required: ['id', 'version', 'status', 'stepCount'],
        properties: {
          id: { type: 'integer' },
          version: { type: 'integer' },
          status: { $ref: '#/components/schemas/VersionStatus' },
          publishedAt: { type: ['string', 'null'], format: 'date-time' },
          stepCount: { type: 'integer' },
          steps: { type: 'array', items: { $ref: '#/components/schemas/TemplateStep' } },
        },
      },
      ChecklistTemplate: {
        type: 'object',
        required: ['id', 'name', 'versions', 'deletable'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          versions: { type: 'array', items: { $ref: '#/components/schemas/TemplateVersion' } },
          deletable: {
            type: 'boolean',
            description: 'Advisory: true only when every version is DRAFT (never published). Re-checked on DELETE.',
          },
          deletableReason: {
            type: ['string', 'null'],
            enum: ['HAS_PUBLISHED_OR_ARCHIVED_HISTORY', null],
            description: 'Why the template is not permanently deletable (null when deletable).',
          },
        },
      },

      // ---- Checklist execution ----
      JobStepMeasurement: {
        allOf: [
          { $ref: '#/components/schemas/MeasurementDef' },
          {
            type: 'object',
            properties: {
              submittedValue: { type: ['number', 'null'] },
              submittedText: { type: ['string', 'null'] },
              isWithinRange: { type: ['boolean', 'null'] },
            },
          },
        ],
      },
      StepStopApproval: {
        type: 'object',
        required: ['status', 'attempt', 'submittedById', 'submittedByName', 'submittedAt'],
        properties: {
          status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] },
          attempt: { type: 'integer' },
          submittedById: { type: 'integer' },
          teamMasterId: { type: ['integer', 'null'], description: 'Linked master who alone may decide this PENDING STOP; null = any branch master.' },
          submittedByName: { type: 'string' },
          submittedAt: { type: 'string', format: 'date-time' },
          decidedByName: { type: ['string', 'null'] },
          decidedAt: { type: ['string', 'null'], format: 'date-time' },
          rejectReason: { type: ['string', 'null'] },
        },
      },
      StepPhoto: {
        type: 'object',
        required: ['id', 'attempt', 'originalName', 'mimeType', 'sizeBytes', 'uploadedByName', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          attempt: { type: 'integer' },
          slotId: { type: ['integer', 'null'] },
          originalName: { type: 'string' },
          mimeType: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/webp'] },
          sizeBytes: { type: 'integer' },
          uploadedByName: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      JobStep: {
        type: 'object',
        required: ['id', 'templateStepId', 'sortOrder', 'name', 'isStop', 'status', 'measurements', 'photos'],
        properties: {
          id: { type: 'integer' },
          templateStepId: { type: 'integer' },
          sortOrder: { type: 'integer' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          requirements: { type: ['string', 'null'] },
          isStop: { type: 'boolean' },
          riskWeight: { type: 'integer' },
          requiredPhotos: { type: 'integer' },
          measurements: { type: 'array', items: { $ref: '#/components/schemas/JobStepMeasurement' } },
          status: { type: 'string', enum: ['PENDING', 'COMPLETED', 'WAITING_APPROVAL', 'APPROVED', 'REJECTED'] },
          note: { type: ['string', 'null'] },
          completedByName: { type: ['string', 'null'] },
          completedAt: { type: ['string', 'null'], format: 'date-time' },
          isCurrent: { type: 'boolean' },
          stopApproval: { anyOf: [{ $ref: '#/components/schemas/StepStopApproval' }, { type: 'null' }] },
          currentAttempt: { type: 'integer' },
          photos: { type: 'array', items: { $ref: '#/components/schemas/StepPhoto' } },
          photoSlots: {
            type: 'array',
            items: {
              allOf: [
                { $ref: '#/components/schemas/PhotoSlot' },
                { type: 'object', required: ['covered'], properties: { covered: { type: 'boolean' } } },
              ],
            },
          },
          photoProgress: {
            type: 'object',
            properties: { have: { type: 'integer' }, need: { type: 'integer' } },
          },
        },
      },
      JobChecklist: {
        type: 'object',
        required: ['id', 'templateName', 'version', 'steps'],
        properties: {
          id: { type: 'integer' },
          templateName: { type: 'string' },
          version: { type: 'integer' },
          assignedAt: { type: 'string', format: 'date-time' },
          completedAt: { type: ['string', 'null'], format: 'date-time' },
          progress: {
            type: 'object',
            properties: { completed: { type: 'integer' }, total: { type: 'integer' } },
          },
          currentStepId: { type: ['integer', 'null'] },
          steps: { type: 'array', items: { $ref: '#/components/schemas/JobStep' } },
        },
      },

      // ---- Risk ----
      RiskListItem: {
        type: 'object',
        description: 'A risk in the job register. level/blocking are server-computed from the active matrix.',
        required: ['id', 'cycle', 'hazard', 'description', 'level', 'blocking', 'status', 'matrixVersion', 'source', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          cycle: { type: 'integer' },
          hazard: { type: 'string' },
          description: { type: 'string' },
          level: { $ref: '#/components/schemas/RiskLevel' },
          blocking: { type: 'boolean' },
          status: { type: 'string' },
          matrixVersion: { type: 'string' },
          source: { type: 'string' },
          jobStepId: { type: ['integer', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },

      // ---- GPS ----
      GpsEvent: {
        type: 'object',
        description: 'A stored GPS event. Field names mirror the persisted record (snake_case) as returned by the API.',
        required: ['id', 'cycle', 'purpose', 'provenance', 'actor_id'],
        properties: {
          id: { type: 'integer' },
          cycle: { type: 'integer' },
          purpose: { type: 'string' },
          latitude: { type: ['number', 'null'] },
          longitude: { type: ['number', 'null'] },
          accuracy_m: { type: ['number', 'null'] },
          client_timestamp: { type: ['string', 'null'], format: 'date-time' },
          server_received_at: { type: ['string', 'null'], format: 'date-time' },
          provenance: { type: 'string' },
          actor_id: { type: 'integer' },
        },
      },

      // ---- Completion ----
      CompletionReadiness: {
        type: 'object',
        description: 'Server-computed completion readiness. The job may be completed only when every condition is satisfied.',
        required: ['canComplete', 'reasons', 'conditions'],
        properties: {
          canComplete: { type: 'boolean' },
          reasons: {
            type: 'array',
            items: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string' }, message: { type: 'string' } },
            },
          },
          conditions: {
            type: 'object',
            required: ['checklist', 'stops', 'photos', 'measurements', 'risks', 'signature'],
            properties: {
              checklist: { type: 'boolean' },
              stops: { type: 'boolean' },
              photos: { type: 'boolean' },
              measurements: { type: 'boolean' },
              risks: { type: 'boolean' },
              signature: { type: 'boolean' },
            },
          },
        },
      },
      SignatureDetail: {
        type: 'object',
        required: ['id', 'mimeType', 'sizeBytes', 'createdAt'],
        properties: {
          id: { type: 'integer' },
          mimeType: { type: 'string' },
          sizeBytes: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      SignableSummaryContent: {
        type: 'object',
        description: 'The server-built material summary the customer reviews before signing (§23).',
        required: ['schemaVersion', 'jobId', 'cycle', 'branchId', 'steps', 'stops', 'openBlockingRiskIds'],
        properties: {
          schemaVersion: { type: 'string' },
          jobId: { type: 'integer' },
          cycle: { type: 'integer' },
          branchId: { type: 'integer' },
          assignedTechnicianId: { type: ['integer', 'null'] },
          checklistTemplateId: { type: ['integer', 'null'] },
          checklistVersion: { type: ['integer', 'null'] },
          installation: {
            type: 'object',
            properties: {
              gasType: { type: ['string', 'null'] },
              kit: { type: ['string', 'null'] },
              ecu: { type: ['string', 'null'] },
              cylinder: { type: ['string', 'null'] },
              note: { type: ['string', 'null'] },
            },
          },
          customer: {
            anyOf: [
              {
                type: 'object',
                properties: { id: { type: 'integer' }, name: { type: 'string' }, phoneMasked: { type: 'string' } },
              },
              { type: 'null' },
            ],
          },
          vehicle: {
            anyOf: [
              {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  plate: { type: 'string' },
                  vin: { type: ['string', 'null'] },
                  make: { type: ['string', 'null'] },
                  model: { type: ['string', 'null'] },
                  year: { type: ['integer', 'null'] },
                },
              },
              { type: 'null' },
            ],
          },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'integer' },
                stepId: { type: 'integer' },
                name: { type: 'string' },
                status: { type: 'string' },
                isStop: { type: 'boolean' },
              },
            },
          },
          stops: {
            type: 'array',
            items: {
              type: 'object',
              properties: { jobStepId: { type: 'integer' }, attempt: { type: 'integer' }, status: { type: 'string' } },
            },
          },
          openBlockingRiskIds: { type: 'array', items: { type: 'integer' } },
        },
      },
      SignableSummary: {
        type: 'object',
        required: ['schemaVersion', 'cycle', 'digest', 'summary'],
        properties: {
          schemaVersion: { type: 'string' },
          cycle: { type: 'integer' },
          digest: { type: 'string', description: 'Server-computed content digest; bind the signature to this value.' },
          summary: { $ref: '#/components/schemas/SignableSummaryContent' },
        },
      },
      CompletionSnapshot: {
        type: 'object',
        description: 'Immutable per-cycle completion snapshot. content is open-ended; key sub-objects are described.',
        required: ['cycle', 'digest', 'schemaVersion', 'provenance', 'content'],
        properties: {
          cycle: { type: 'integer' },
          digest: { type: 'string' },
          schemaVersion: { type: 'string' },
          provenance: { type: 'string' },
          content: {
            type: 'object',
            additionalProperties: true,
            properties: {
              schemaVersion: { type: 'string' },
              provenance: { type: 'string' },
              summary: { $ref: '#/components/schemas/SignableSummaryContent' },
              summaryDigest: { type: 'string' },
              assignment: {
                type: 'object',
                properties: { technicianId: { type: ['integer', 'null'] }, status: { type: ['string', 'null'] } },
              },
              signature: {
                anyOf: [
                  {
                    type: 'object',
                    properties: {
                      id: { type: 'integer' },
                      sha256: { type: 'string' },
                      sizeBytes: { type: 'integer' },
                      summaryDigest: { type: ['string', 'null'] },
                    },
                  },
                  { type: 'null' },
                ],
              },
              risks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer' },
                    level: { type: 'string' },
                    blocking: { type: 'boolean' },
                    status: { type: 'string' },
                    source: { type: 'string' },
                    matrixVersion: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },

      // ---- Risk policy ----
      MatrixDefinition: {
        type: 'object',
        description: 'Risk-matrix definition: score thresholds and the levels that block completion.',
        additionalProperties: true,
        properties: {
          thresholds: {
            type: 'array',
            items: {
              type: 'object',
              required: ['min', 'level'],
              properties: { min: { type: 'integer' }, level: { type: 'string' } },
            },
          },
          blockingLevels: { type: 'array', items: { type: 'string' } },
        },
      },
      MatrixVersion: {
        type: 'object',
        required: ['version', 'status', 'createdAt', 'definition'],
        properties: {
          version: { type: 'string' },
          status: { type: 'string', enum: ['DRAFT', 'ACTIVE', 'RETIRED'] },
          approvedBy: { type: ['integer', 'null'] },
          approvedByName: { type: ['string', 'null'], description: 'Approver display name where the user still exists; null → use approvedBy as fallback.' },
          approvedAt: { type: ['string', 'null'], format: 'date-time' },
          rationale: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          supersededBy: { type: ['integer', 'null'] },
          definition: { $ref: '#/components/schemas/MatrixDefinition' },
        },
      },

      // ---- Health ----
      Readiness: {
        type: 'object',
        required: ['status', 'checks'],
        properties: {
          status: { type: 'string', enum: ['ok', 'unavailable'] },
          checks: {
            type: 'object',
            required: ['db', 'redis', 'storage', 'sms', 'riskPolicy', 'shuttingDown'],
            properties: {
              db: { type: 'boolean' },
              redis: { type: 'boolean' },
              storage: { type: 'boolean' },
              sms: { type: 'boolean' },
              riskPolicy: { type: 'boolean' },
              shuttingDown: { type: 'boolean' },
            },
          },
        },
      },

      // ---- Pagination envelopes (two shapes; intentionally NOT unified) ----
      ClassicListMeta: {
        type: 'object',
        description: 'Classic CRUD list envelope metadata: { total, page, limit }.',
        required: ['total', 'page', 'limit'],
        properties: {
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
        },
      },
      ItemsListMeta: {
        type: 'object',
        description: 'Safety/assignment list envelope metadata: { total, page, pageSize }.',
        required: ['total', 'page', 'pageSize'],
        properties: {
          total: { type: 'integer' },
          page: { type: 'integer' },
          pageSize: { type: 'integer' },
        },
      },
      UsersListResponse: {
        allOf: [
          { $ref: '#/components/schemas/ClassicListMeta' },
          { type: 'object', required: ['users'], properties: { users: { type: 'array', items: { $ref: '#/components/schemas/UserDetail' } } } },
        ],
      },
      CustomersListResponse: {
        allOf: [
          { $ref: '#/components/schemas/ClassicListMeta' },
          {
            type: 'object',
            required: ['customers'],
            properties: { customers: { type: 'array', items: { $ref: '#/components/schemas/Customer' } } },
          },
        ],
      },
      VehiclesListResponse: {
        allOf: [
          { $ref: '#/components/schemas/ClassicListMeta' },
          {
            type: 'object',
            required: ['vehicles'],
            properties: { vehicles: { type: 'array', items: { $ref: '#/components/schemas/Vehicle' } } },
          },
        ],
      },
      JobsListResponse: {
        allOf: [
          { $ref: '#/components/schemas/ClassicListMeta' },
          { type: 'object', required: ['jobs'], properties: { jobs: { type: 'array', items: { $ref: '#/components/schemas/Job' } } } },
        ],
      },
      MyJobsResponse: {
        allOf: [
          { $ref: '#/components/schemas/ItemsListMeta' },
          { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Job' } } } },
        ],
      },
      RiskListResponse: {
        allOf: [
          { $ref: '#/components/schemas/ItemsListMeta' },
          {
            type: 'object',
            required: ['items'],
            properties: { items: { type: 'array', items: { $ref: '#/components/schemas/RiskListItem' } } },
          },
        ],
      },
      GpsListResponse: {
        type: 'object',
        description: 'GPS list envelope: { items, total } (no page/pageSize).',
        required: ['items', 'total'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/GpsEvent' } },
          total: { type: 'integer' },
        },
      },

      // ---------------------------------------------------------- Phase 11B
      Product: {
        type: 'object',
        description: 'Catalogue product. priceMinor is exact integer minor units (scale 2); null = unknown price, 0 = free.',
        properties: {
          id: { type: 'integer' },
          code: { type: 'string' },
          name: { type: 'string' },
          companyId: { type: 'integer' },
          companyName: { type: 'string' },
          brandId: { type: ['integer', 'null'] },
          brandName: { type: ['string', 'null'] },
          categoryId: { type: 'integer' },
          categoryName: { type: 'string' },
          unitId: { type: ['integer', 'null'] },
          unitCode: { type: ['string', 'null'] },
          unitName: { type: ['string', 'null'] },
          priceMinor: { type: ['integer', 'null'] },
          currency: { type: 'string', example: 'UZS' },
          status: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] },
          version: { type: 'integer', description: 'Optimistic-concurrency token — echo back on update.' },
          source: { type: 'string', enum: ['MANUAL', 'IMPORT'] },
          sourceRef: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ProductList: {
        type: 'object',
        required: ['items', 'total', 'page', 'limit'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Product' } },
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
        },
      },
      ProductCreate: {
        type: 'object',
        required: ['code', 'name', 'companyId', 'categoryId'],
        properties: {
          code: { type: 'string' },
          name: { type: 'string' },
          companyId: { type: 'integer' },
          categoryId: { type: 'integer' },
          brandId: { type: ['integer', 'null'] },
          unitId: { type: ['integer', 'null'] },
          priceMinor: { type: ['integer', 'null'], minimum: 0 },
          currency: { type: 'string', enum: ['UZS'] },
          priceReason: { type: 'string' },
        },
      },
      ProductUpdate: {
        type: 'object',
        required: ['version'],
        properties: {
          version: { type: 'integer', minimum: 1 },
          code: { type: 'string' },
          name: { type: 'string' },
          companyId: { type: 'integer' },
          categoryId: { type: 'integer' },
          brandId: { type: ['integer', 'null'] },
          unitId: { type: ['integer', 'null'] },
          priceMinor: { type: ['integer', 'null'], minimum: 0 },
          currency: { type: 'string', enum: ['UZS'] },
          priceReason: { type: 'string' },
        },
      },
      Service: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          code: { type: 'string' },
          name: { type: 'string' },
          categoryId: { type: 'integer' },
          categoryName: { type: 'string' },
          durationMinutes: { type: ['integer', 'null'], description: 'Explicit unit: minutes.' },
          priceMinor: { type: ['integer', 'null'] },
          currency: { type: 'string', example: 'UZS' },
          priceBasis: { type: 'string', enum: ['NET', 'GROSS', 'UNKNOWN'] },
          taxRateBp: { type: ['integer', 'null'], description: 'Basis points; 1200 = 12.00%. Null = unknown (not assumed).' },
          priceInclusiveMinor: { type: ['integer', 'null'] },
          status: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] },
          version: { type: 'integer' },
          source: { type: 'string', enum: ['MANUAL', 'IMPORT'] },
          sourceRef: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ServiceList: {
        type: 'object',
        required: ['items', 'total', 'page', 'limit'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Service' } },
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
        },
      },
      ServiceCreate: {
        type: 'object',
        required: ['code', 'name', 'categoryId'],
        properties: {
          code: { type: 'string' },
          name: { type: 'string' },
          categoryId: { type: 'integer' },
          durationMinutes: { type: ['integer', 'null'], minimum: 0 },
          priceMinor: { type: ['integer', 'null'], minimum: 0 },
          currency: { type: 'string', enum: ['UZS'] },
          priceBasis: { type: 'string', enum: ['NET', 'GROSS', 'UNKNOWN'] },
          taxRateBp: { type: ['integer', 'null'], minimum: 0 },
          priceInclusiveMinor: { type: ['integer', 'null'], minimum: 0 },
          priceReason: { type: 'string' },
        },
      },
      ServiceUpdate: {
        type: 'object',
        required: ['version'],
        properties: {
          version: { type: 'integer', minimum: 1 },
          code: { type: 'string' },
          name: { type: 'string' },
          categoryId: { type: 'integer' },
          durationMinutes: { type: ['integer', 'null'], minimum: 0 },
          priceMinor: { type: ['integer', 'null'], minimum: 0 },
          currency: { type: 'string', enum: ['UZS'] },
          priceBasis: { type: 'string', enum: ['NET', 'GROSS', 'UNKNOWN'] },
          taxRateBp: { type: ['integer', 'null'], minimum: 0 },
          priceInclusiveMinor: { type: ['integer', 'null'], minimum: 0 },
          priceReason: { type: 'string' },
        },
      },
      ReferenceItem: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          code: { type: ['string', 'null'], description: 'Units only.' },
          status: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] },
          inUseCount: { type: 'integer', description: 'How many products/services reference it (advisory).' },
          deletable: { type: 'boolean', description: 'True when unused; referenced values must be archived, not deleted.' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ReferenceList: {
        type: 'object',
        required: ['items', 'total', 'page', 'limit'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/ReferenceItem' } },
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
        },
      },
      InjectionReference: {
        type: 'object',
        description: 'Engine injection reference. technology (injection type) is independent of forcedInduction (Turbo is a separate attribute, never a technology).',
        properties: {
          id: { type: 'integer' },
          designation: { type: 'string', description: 'Manufacturer label, e.g. MPI/GDI/FSI.' },
          technology: { type: 'string', enum: ['PORT_MULTIPOINT', 'DIRECT', 'UNKNOWN'] },
          forcedInduction: { type: 'string', enum: ['NONE', 'TURBO', 'SUPERCHARGED', 'UNKNOWN'] },
          description: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['ACTIVE', 'ARCHIVED'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      InjectionList: {
        type: 'object',
        required: ['items', 'total', 'page', 'limit'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/InjectionReference' } },
          total: { type: 'integer' },
          page: { type: 'integer' },
          limit: { type: 'integer' },
        },
      },
      InjectionCreate: {
        type: 'object',
        required: ['designation'],
        properties: {
          designation: { type: 'string' },
          technology: { type: 'string', enum: ['PORT_MULTIPOINT', 'DIRECT', 'UNKNOWN'] },
          forcedInduction: { type: 'string', enum: ['NONE', 'TURBO', 'SUPERCHARGED', 'UNKNOWN'] },
          description: { type: ['string', 'null'] },
        },
      },
      InjectionUpdate: {
        type: 'object',
        properties: {
          designation: { type: 'string' },
          technology: { type: 'string', enum: ['PORT_MULTIPOINT', 'DIRECT', 'UNKNOWN'] },
          forcedInduction: { type: 'string', enum: ['NONE', 'TURBO', 'SUPERCHARGED', 'UNKNOWN'] },
          description: { type: ['string', 'null'] },
        },
      },
      PriceHistoryEntry: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          oldPriceMinor: { type: ['integer', 'null'] },
          newPriceMinor: { type: ['integer', 'null'] },
          currency: { type: 'string' },
          changedById: { type: ['integer', 'null'] },
          changedByName: { type: ['string', 'null'] },
          reason: { type: ['string', 'null'] },
          source: { type: 'string', enum: ['MANUAL', 'IMPORT'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
};
