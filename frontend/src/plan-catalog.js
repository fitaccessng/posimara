export const plans = [
  {
    id: 'basic', name: 'Basic', price: 5, currency: 'USD', interval: 'month',
    limits: { branches: 1, products: 500, seats: 2 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
  },
  {
    id: 'pro', name: 'Pro', price: 10, currency: 'USD', interval: 'month',
    limits: { branches: 3, products: 2000, seats: 10 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports'],
  },
  {
    id: 'business', name: 'Business', price: 20, currency: 'USD', interval: 'month',
    limits: { branches: 10, products: 10000, seats: 50 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync', 'integrations'],
  },
];
