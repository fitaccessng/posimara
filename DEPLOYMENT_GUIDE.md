# Deployment guide

1. Configure environment variables in `backend/.env`.
2. Set a strong JWT secret.
3. Provision a new or existing SQLite database path. On startup, the backend creates the schema and applies migrations without inserting business data or resetting existing records.
4. Run the backend using `npm start`.
5. Build the frontend with `npm run build`.
6. Serve the built frontend or use a host configured for static assets. Register the first owner through the application.

Use HTTPS and keep secrets out of source control.

There is no sample-data seed command or default owner account. Review and back up any pre-existing database before making manual data changes; do not wipe it as part of deployment.
