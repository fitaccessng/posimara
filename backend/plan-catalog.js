'use strict';

const PLAN_CATALOG = [
  {
    id: 'free',
    name: 'Free',
    price: 0,
    currency: 'USD',
    interval: 'month',
    limits: { branches: 1, products: 100, seats: 2 },
    features: [
      'orders', 'products', 'inventory', 'customers', 'payments', 'reports',
      'branches', 'settings',
    ],
  },
  {
    id: 'basic',
    name: 'Basic',
    price: 5,
    currency: 'USD',
    interval: 'month',
    limits: { branches: 1, products: 500, seats: 2 },
    features: [
      'orders', 'products', 'inventory', 'customers', 'payments', 'reports',
      'branches', 'settings',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: 10,
    currency: 'USD',
    interval: 'month',
    limits: { branches: 3, products: 2000, seats: 10 },
    features: [
      'orders', 'products', 'inventory', 'customers', 'payments', 'reports',
      'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers',
      'expenses', 'refunds', 'advanced_reports',
    ],
  },
  {
    id: 'business',
    name: 'Business',
    price: 20,
    currency: 'USD',
    interval: 'month',
    limits: { branches: 10, products: 10000, seats: 50 },
    features: [
      'orders', 'products', 'inventory', 'customers', 'payments', 'reports',
      'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers',
      'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync',
      'integrations',
    ],
  },
];

const PERMISSION_FEATURES = {
  'orders.create': 'orders', 'orders.view': 'orders', 'orders.manage': 'orders',
  'products.view': 'products', 'products.manage': 'products',
  'inventory.manage': 'inventory', 'inventory.view': 'inventory', 'inventory.adjust': 'inventory',
  'customers.view': 'customers', 'customers.manage': 'customers',
  'payments.view': 'payments', 'payments.create': 'payments', 'payments.verify': 'payments',
  'payments.confirm_manual': 'payments',
  'refunds.manage': 'refunds',
  'reports.view': 'reports',
  'branches.view': 'branches', 'branches.manage': 'branches',
  'expenses.view': 'expenses', 'expenses.manage': 'expenses',
  'suppliers.view': 'suppliers', 'suppliers.manage': 'suppliers',
  'purchases.view': 'purchases', 'purchases.create': 'purchases', 'purchases.receive': 'purchases',
  'settings.manage': 'settings',
};

const QUOTA_CODES = {
  branches: 'BRANCH_QUOTA_EXCEEDED',
  products: 'PRODUCT_QUOTA_EXCEEDED',
  seats: 'SEAT_QUOTA_EXCEEDED',
};

function getPlan(planId) {
  return PLAN_CATALOG.find((plan) => plan.id === planId) || null;
}

function permissionFeature(permission) {
  return PERMISSION_FEATURES[permission] || null;
}

module.exports = {
  PLAN_CATALOG,
  PERMISSION_FEATURES,
  QUOTA_CODES,
  getPlan,
  permissionFeature,
};
