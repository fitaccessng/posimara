export const plans = [
  {
    id: 'free', name: 'Free', price: 0, currency: 'USD', interval: 'month',
    description: 'Get started with essential sales and inventory tools.',
    limits: { branches: 1, products: 100, seats: 2 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
  },
  {
    id: 'basic', name: 'Basic', price: 5, currency: 'USD', interval: 'month',
    description: 'More room for your catalog and everyday operations.',
    limits: { branches: 1, products: 500, seats: 2 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
  },
  {
    id: 'pro', name: 'Pro', price: 10, currency: 'USD', interval: 'month',
    description: 'More control for growing teams and operations.',
    limits: { branches: 3, products: 2000, seats: 10 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports'],
  },
  {
    id: 'business', name: 'Business', price: 20, currency: 'USD', interval: 'month',
    description: 'Higher capacity and advanced business tools.',
    limits: { branches: 10, products: 10000, seats: 50 },
    features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync', 'integrations'],
  },
];
