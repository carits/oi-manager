-- 历史重复或归属异常必须停止，禁止猜测、删除、冲正或合并旧权益。
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE "DataProduct", "DataPurchase", "DataEntitlement" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "DataEntitlement" e
    LEFT JOIN "DataPurchase" p ON p.id = e."purchaseId"
    LEFT JOIN "DataProduct" d ON d.id = p."dataProductId"
    WHERE p.id IS NULL OR d.id IS NULL
      OR e."problemId" IS DISTINCT FROM d."problemId"
      OR e."licenseType" IS DISTINCT FROM p."licenseType"
      OR e."buyerUserId" IS DISTINCT FROM p."buyerUserId"
      OR e."buyerOrganizationId" IS DISTINCT FROM p."buyerOrganizationId"
      OR e."contestId" IS DISTINCT FROM p."contestId"
      OR (e."revokedAt" IS NULL AND p.status <> 'POSTED')
      OR NOT (
        (e."licenseType" = 'PERSONAL' AND e."buyerOrganizationId" IS NULL AND e."contestId" IS NULL)
        OR (e."licenseType" = 'ORGANIZATION' AND e."buyerOrganizationId" IS NOT NULL AND e."contestId" IS NULL)
        OR (e."licenseType" = 'CONTEST' AND e."contestId" IS NOT NULL)
      )
  ) THEN
    RAISE EXCEPTION 'Data entitlement migration blocked: historical binding or beneficiary mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "DataEntitlement" e
    JOIN "DataPurchase" p ON p.id = e."purchaseId"
    JOIN "DataProduct" d ON d.id = p."dataProductId"
    WHERE e."revokedAt" IS NULL
    GROUP BY e."licenseType", e."problemId", d.slot,
      CASE e."licenseType" WHEN 'PERSONAL' THEN e."buyerUserId"
        WHEN 'ORGANIZATION' THEN e."buyerOrganizationId" ELSE e."contestId" END
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Data entitlement migration blocked: duplicate active beneficiary and slot; audit historical rights first';
  END IF;
END;
$$;

ALTER TABLE "DataEntitlement" ADD COLUMN "slot" "ProblemTestSetSlotKind";
UPDATE "DataEntitlement" e SET "slot" = d.slot
FROM "DataPurchase" p JOIN "DataProduct" d ON d.id = p."dataProductId"
WHERE e."purchaseId" = p.id;
ALTER TABLE "DataEntitlement" ALTER COLUMN "slot" SET NOT NULL;
ALTER TABLE "DataEntitlement" ADD CONSTRAINT "DataEntitlement_beneficiary_scope_check" CHECK (
  ("licenseType" = 'PERSONAL' AND "buyerOrganizationId" IS NULL AND "contestId" IS NULL)
  OR ("licenseType" = 'ORGANIZATION' AND "buyerOrganizationId" IS NOT NULL AND "contestId" IS NULL)
  OR ("licenseType" = 'CONTEST' AND "contestId" IS NOT NULL)
);

CREATE UNIQUE INDEX "DataEntitlement_active_personal_slot_key"
  ON "DataEntitlement" ("problemId", "slot", "buyerUserId")
  WHERE "revokedAt" IS NULL AND "licenseType" = 'PERSONAL';
CREATE UNIQUE INDEX "DataEntitlement_active_organization_slot_key"
  ON "DataEntitlement" ("problemId", "slot", "buyerOrganizationId")
  WHERE "revokedAt" IS NULL AND "licenseType" = 'ORGANIZATION';
CREATE UNIQUE INDEX "DataEntitlement_active_contest_slot_key"
  ON "DataEntitlement" ("problemId", "slot", "contestId")
  WHERE "revokedAt" IS NULL AND "licenseType" = 'CONTEST';

-- 共享权益的经办人仍保留为原购买者，但不得通过修改受益范围或槽位绕开唯一性。
CREATE FUNCTION enforce_data_entitlement_binding() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(
    NEW."purchaseId", NEW."problemId", NEW.slot, NEW."licenseType",
    NEW."buyerUserId", NEW."buyerOrganizationId", NEW."contestId"
  ) IS DISTINCT FROM ROW(
    OLD."purchaseId", OLD."problemId", OLD.slot, OLD."licenseType",
    OLD."buyerUserId", OLD."buyerOrganizationId", OLD."contestId"
  ) THEN
    RAISE EXCEPTION 'DataEntitlement purchase binding is immutable' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "DataPurchase" p JOIN "DataProduct" d ON d.id = p."dataProductId"
    WHERE p.id = NEW."purchaseId" AND p.status = 'POSTED'
      AND d."problemId" = NEW."problemId" AND d.slot = NEW.slot
      AND p."licenseType" = NEW."licenseType" AND p."buyerUserId" = NEW."buyerUserId"
      AND p."buyerOrganizationId" IS NOT DISTINCT FROM NEW."buyerOrganizationId"
      AND p."contestId" IS NOT DISTINCT FROM NEW."contestId"
  ) THEN
    RAISE EXCEPTION 'DataEntitlement must match its purchase and product slot' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "DataEntitlement_purchase_binding_guard"
BEFORE INSERT OR UPDATE OF "purchaseId", "problemId", slot, "licenseType", "buyerUserId", "buyerOrganizationId", "contestId"
ON "DataEntitlement" FOR EACH ROW EXECUTE FUNCTION enforce_data_entitlement_binding();
COMMIT;
