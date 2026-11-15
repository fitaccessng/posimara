# Testing guide

Run the app locally:

```bash
npm install
npm run dev
```

Register a new owner through the application's registration form. Startup creates the schema but does not insert sample or default business data. Tests use isolated temporary databases and register their own fixture accounts.

Smoke tests:

- Backend health: CURL `http://localhost:3001/api/health`
- Login: POST to `/api/auth/login`
- Product listing: GET `/api/products`
- Create order: POST `/api/orders`

Production build validation:

```bash
npm run build --prefix frontend
```
