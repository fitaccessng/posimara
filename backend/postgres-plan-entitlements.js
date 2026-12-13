'use strict';

const { PLAN_CATALOG, QUOTA_CODES, permissionFeature } = require('./plan-catalog');

async function resolvePostgresEntitlement(database, businessId, feature) {
  const result = await database.query(
    `SELECT p.features_json,s.status FROM business_subscriptions s
     JOIN plan_catalog p ON p.id=s.plan_id
     WHERE s.business_id=$1`,
    [businessId],
  );
  const features = result.rows[0]?.features_json;
  if (result.rows[0] && result.rows[0].status !== 'active') {
    return { enabled: false, source: 'subscription' };
  }
  if (Array.isArray(features)) return { enabled: features.includes(feature), source: 'plan' };
  const basic = PLAN_CATALOG[0];
  return { enabled: basic.features.includes(feature), source: 'default' };
}

function requirePostgresFeature(database, feature) {
  return async (req, res, next) => {
    try {
      const entitlement = await resolvePostgresEntitlement(
        database, req.user?.business_id, feature,
      );
      if (!entitlement.enabled) {
        return res.status(403).json({
          message: `This feature requires a plan that includes ${feature}.`,
          code: 'FEATURE_DISABLED',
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
