-- 只读预检，不修改业务表，不输出购买者身份或敏感数据。
BEGIN TRANSACTION READ ONLY;
WITH bound AS (
  SELECT e.*, p.id AS purchase_match, p."licenseType" AS purchase_license,
    p."buyerUserId" AS purchase_user, p."buyerOrganizationId" AS purchase_organization,
    p."contestId" AS purchase_contest, p.status AS purchase_status,
    d.id AS product_match, d."problemId" AS product_problem, d.slot AS product_slot
  FROM "DataEntitlement" e
  LEFT JOIN "DataPurchase" p ON p.id = e."purchaseId"
  LEFT JOIN "DataProduct" d ON d.id = p."dataProductId"
), duplicates AS (
  SELECT 1 FROM bound WHERE "revokedAt" IS NULL
  GROUP BY "licenseType", "problemId", product_slot,
    CASE "licenseType" WHEN 'PERSONAL' THEN "buyerUserId"
      WHEN 'ORGANIZATION' THEN "buyerOrganizationId" ELSE "contestId" END
  HAVING COUNT(*) > 1
)
SELECT json_build_object(
  'database', current_database(), 'schema', current_schema(),
  'entitlements', (SELECT COUNT(*) FROM bound),
  'historicalProducts', (SELECT COUNT(*) FROM "DataProduct" WHERE "updatePolicy"::text IN ('SNAPSHOT', 'UPDATE_90D', 'LIFETIME_UPDATES')),
  'duplicateActiveGroups', (SELECT COUNT(*) FROM duplicates),
  'bindingMismatches', (SELECT COUNT(*) FROM bound WHERE purchase_match IS NULL OR product_match IS NULL
    OR "problemId" IS DISTINCT FROM product_problem OR "licenseType" IS DISTINCT FROM purchase_license
    OR "buyerUserId" IS DISTINCT FROM purchase_user OR "buyerOrganizationId" IS DISTINCT FROM purchase_organization
    OR "contestId" IS DISTINCT FROM purchase_contest OR ("revokedAt" IS NULL AND purchase_status <> 'POSTED')),
  'invalidScopes', (SELECT COUNT(*) FROM bound WHERE NOT (
    ("licenseType" = 'PERSONAL' AND "buyerOrganizationId" IS NULL AND "contestId" IS NULL)
    OR ("licenseType" = 'ORGANIZATION' AND "buyerOrganizationId" IS NOT NULL AND "contestId" IS NULL)
    OR ("licenseType" = 'CONTEST' AND "contestId" IS NOT NULL)
  ))
) AS report;
COMMIT;
