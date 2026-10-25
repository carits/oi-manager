-- 两槽模型使用槽位与图身份；保留证书绑定不可变性，允许暂停等状态更新。
CREATE OR REPLACE FUNCTION enforce_data_product_binding_immutable()
RETURNS trigger AS $$
BEGIN
  IF NEW."problemId" IS DISTINCT FROM OLD."problemId"
     OR NEW."slot" IS DISTINCT FROM OLD."slot"
     OR NEW."graphHash" IS DISTINCT FROM OLD."graphHash"
     OR NEW."qualitySnapshotId" IS DISTINCT FROM OLD."qualitySnapshotId" OR NEW."grade" IS DISTINCT FROM OLD."grade"
     OR NEW."sellerType" IS DISTINCT FROM OLD."sellerType" OR NEW."sellerUserId" IS DISTINCT FROM OLD."sellerUserId"
     OR NEW."sellerOrganizationId" IS DISTINCT FROM OLD."sellerOrganizationId" OR NEW."updatePolicy" IS DISTINCT FROM OLD."updatePolicy"
     OR NEW."includes" IS DISTINCT FROM OLD."includes" OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN
    RAISE EXCEPTION 'DataProduct certificate binding is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
