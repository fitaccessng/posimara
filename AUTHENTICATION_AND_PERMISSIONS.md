# Authentication and permissions

The backend uses JWT-based authentication. `POST /api/auth/register` creates a real business, initial branch, and owner user, and returns a bearer token. `POST /api/auth/login` issues a token for an existing active user. `GET /api/auth/session` validates the current token and returns the authenticated user.

Business and account data is not pre-created. For a new installation, register through the application. No shared or default credentials exist.

Private API routes require a valid `Authorization: Bearer <token>` header and use the authenticated user's business for data scoping. Authentication and registration endpoints, health checks, and explicitly public integration/payment/receipt endpoints are exceptions. Sessions can be invalidated when an account's authentication version changes.

The API requires an explicit `JWT_SECRET`; production also requires a non-placeholder secret of at least 32 characters.
