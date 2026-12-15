'use strict';

const { QUOTA_CODES, permissionFeature } = require('./plan-catalog');

async function resolvePostgresEntitlement(database, businessId, feature) {
  const result = await database.query(
    `SELECT p.features_json,s.status,p.price FROM business_subscriptions s
     JOIN plan_catalog p ON p.id=s.plan_id
     WHERE s.business_id=$1`,
    [businessId],
  );
  const subscription = result.rows[0];
  if (!subscription || subscription.status !== 'active'
    || !Number.isFinite(Number(subscription.price)) || Number(subscription.price) <= 0) {
    return { enabled: false, source: 'subscription' };
  }
  const features = subscription.features_json;
  if (Array.isArray(features)) return { enabled: features.includes(feature), source: 'plan' };
  return { enabled: false, source: 'subscription' };
}

function requirePostgresFeature(database, feature) {
  return async (req, res, next) => {
    try {
      const entitlement = await resolvePostgresEntitlement(
        database, req.user?.business_id, feature,
      );
      if (!entitlement.enabled) {
        return res.status(403).json({
          message: entitlement.source === 'subscription'
            ? 'An active paid plan is required to use business features.'
            : `This feature requires a plan that includes ${feature}.`,
          code: entitlement.source === 'subscription' ? 'SUBSCRIPTION_REQUIRED' : 'FEATURE_DISABLED',
          feature,
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function requirePostgresPermissionFeature(database, permission) {
  const feature = permissionFeature(permission);
  return feature ? requirePostgresFeature(database, feature) : (_req, _res, next) => next();
}

function quotaResponse(res, error) {
  const kind = error?.quota
    || String(error?.message || '').match(/PIM_QUOTA:(branches|products|seats)/)?.[1];
  if (!kind || !QUOTA_CODES[kind]) return false;
  const code = QUOTA_CODES[kind];
  return res.status(403).json({
    code,
    quota: kind,
    message: `Your plan limit for ${kind} has been reached. Upgrade your plan or remove existing ${kind}.`,
  });
}

module.exports = {
  resolvePostgresEntitlement,
  requirePostgresFeature,
  requirePostgresPermissionFeature,
  quotaResponse,
};
