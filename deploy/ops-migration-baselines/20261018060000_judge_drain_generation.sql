--
-- PostgreSQL database dump
--


-- Dumped from database version 14.24 (Ubuntu 14.24-0ubuntu0.22.04.1)
-- Dumped by pg_dump version 14.24 (Ubuntu 14.24-0ubuntu0.22.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: ops_monitor; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA ops_monitor;


--
-- Name: AssignmentChallengeScoringPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentChallengeScoringPolicy" AS ENUM (
    'NONE',
    'EXTRA_CREDIT'
);


--
-- Name: AssignmentCompletionPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentCompletionPolicy" AS ENUM (
    'AC',
    'TARGET_SCORE',
    'ATTEMPT',
    'MANUAL'
);


--
-- Name: AssignmentCorrectionPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentCorrectionPolicy" AS ENUM (
    'NONE',
    'BELOW_TARGET',
    'NON_AC',
    'TEACHER_ASSIGNED',
    'ALL_INCOMPLETE'
);


--
-- Name: AssignmentCorrectionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentCorrectionStatus" AS ENUM (
    'NONE',
    'NEEDS_CORRECTION',
    'CORRECTING',
    'CORRECTED',
    'WAIVED',
    'EXPIRED'
);


--
-- Name: AssignmentGradeSnapshotType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentGradeSnapshotType" AS ENUM (
    'DUE',
    'CLOSE',
    'POST_CORRECTION',
    'FINAL_RELEASE',
    'REGRADE'
);


--
-- Name: AssignmentGradingPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentGradingPolicy" AS ENUM (
    'BEST_BEFORE_DUE',
    'BEST',
    'LATEST',
    'FIRST_TARGET_MET',
    'MANUAL'
);


--
-- Name: AssignmentLatePolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentLatePolicy" AS ENUM (
    'DISALLOW',
    'ALLOW_MARK_LATE',
    'ALLOW_NO_PENALTY',
    'ALLOW_WITH_PENALTY'
);


--
-- Name: AssignmentLearningStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentLearningStatus" AS ENUM (
    'NOT_STARTED',
    'IN_PROGRESS',
    'SUBMITTED',
    'TARGET_MET',
    'COMPLETED',
    'EXEMPT'
);


--
-- Name: AssignmentOptionalScoringPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentOptionalScoringPolicy" AS ENUM (
    'NONE',
    'BONUS',
    'BEST_N'
);


--
-- Name: AssignmentProblemCategory; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentProblemCategory" AS ENUM (
    'REQUIRED',
    'OPTIONAL',
    'CHALLENGE'
);


--
-- Name: AssignmentRecipientStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentRecipientStatus" AS ENUM (
    'ASSIGNED',
    'ACTIVE',
    'COMPLETED',
    'EXEMPT',
    'REMOVED'
);


--
-- Name: AssignmentRosterMode; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentRosterMode" AS ENUM (
    'SNAPSHOT',
    'DYNAMIC'
);


--
-- Name: AssignmentSolutionReleasePolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentSolutionReleasePolicy" AS ENUM (
    'NEVER',
    'AFTER_DUE',
    'AFTER_CLOSE',
    'AFTER_RELEASE'
);


--
-- Name: AssignmentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentStatus" AS ENUM (
    'DRAFT',
    'SCHEDULED',
    'OPEN',
    'OVERDUE',
    'CLOSED',
    'REVIEWING',
    'RELEASED',
    'ARCHIVED',
    'CANCELLED'
);


--
-- Name: AssignmentTimelinessStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentTimelinessStatus" AS ENUM (
    'ON_TIME',
    'LATE'
);


--
-- Name: BlogPostStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogPostStatus" AS ENUM (
    'DRAFT',
    'PUBLISHED',
    'ARCHIVED',
    'HIDDEN',
    'MODERATION_HOLD',
    'REMOVED'
);


--
-- Name: BlogPostType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogPostType" AS ENUM (
    'ARTICLE',
    'SOLUTION_NOTE',
    'CONTEST_REVIEW',
    'TRAINING_LOG',
    'LEARNING_LOG',
    'TUTORIAL',
    'COLLECTION',
    'ANNOUNCEMENT'
);


--
-- Name: BlogPostVersionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogPostVersionStatus" AS ENUM (
    'CURRENT',
    'SUPERSEDED'
);


--
-- Name: BlogReferenceDisplayMode; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogReferenceDisplayMode" AS ENUM (
    'INLINE',
    'CARD',
    'COMPACT',
    'EMBED',
    'HIDDEN_METADATA'
);


--
-- Name: BlogReferenceRelationType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogReferenceRelationType" AS ENUM (
    'PRIMARY_SUBJECT',
    'MENTION',
    'SOURCE',
    'RESULT',
    'SOLUTION',
    'FOLLOW_UP'
);


--
-- Name: BlogReferenceStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogReferenceStatus" AS ENUM (
    'CURRENT',
    'STALE',
    'SUPERSEDED',
    'BROKEN',
    'ACCESS_REVOKED'
);


--
-- Name: BlogReferenceType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogReferenceType" AS ENUM (
    'PROBLEM',
    'SOLUTION_VERSION',
    'CONTEST_STANDING',
    'RATING_CHANGE',
    'SUBMISSION_SNAPSHOT'
);


--
-- Name: BlogTagKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogTagKind" AS ENUM (
    'SYSTEM',
    'USER'
);


--
-- Name: BlogVisibility; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BlogVisibility" AS ENUM (
    'PRIVATE',
    'ORGANIZATION',
    'PLATFORM',
    'UNLISTED',
    'PUBLIC'
);


--
-- Name: CaritsAccountOwnerType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CaritsAccountOwnerType" AS ENUM (
    'USER',
    'ORGANIZATION',
    'SYSTEM'
);


--
-- Name: ContestFinalizationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ContestFinalizationStatus" AS ENUM (
    'LIVE',
    'JUDGING',
    'FINALIZING',
    'FINALIZED',
    'HELD',
    'FAILED'
);


--
-- Name: DataEntitlementGrantReason; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataEntitlementGrantReason" AS ENUM (
    'PURCHASE',
    'POLICY_UPGRADE',
    'CRITICAL_FIX'
);


--
-- Name: DataLicenseType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataLicenseType" AS ENUM (
    'PERSONAL',
    'ORGANIZATION',
    'CONTEST'
);


--
-- Name: DataProductGrade; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataProductGrade" AS ENUM (
    'COMMUNITY',
    'VERIFIED',
    'COMPETITION_GRADE'
);


--
-- Name: DataProductSellerType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataProductSellerType" AS ENUM (
    'USER',
    'ORGANIZATION'
);


--
-- Name: DataProductStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataProductStatus" AS ENUM (
    'ACTIVE',
    'SUSPENDED',
    'RETIRED'
);


--
-- Name: DataProductUpdatePolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataProductUpdatePolicy" AS ENUM (
    'SNAPSHOT',
    'UPDATE_90D',
    'LIFETIME_UPDATES'
);


--
-- Name: DataPurchaseStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DataPurchaseStatus" AS ENUM (
    'POSTED',
    'REFUNDED'
);


--
-- Name: JudgeAttemptState; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."JudgeAttemptState" AS ENUM (
    'QUEUED',
    'CLAIMED',
    'COMPILING',
    'RUNNING',
    'FINALIZING',
    'SUCCEEDED',
    'USER_ERROR',
    'INFRA_ERROR',
    'CANCELLED'
);


--
-- Name: JudgeCapacityReservationState; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."JudgeCapacityReservationState" AS ENUM (
    'HELD',
    'SETTLING',
    'RELEASED'
);


--
-- Name: JudgeRunStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."JudgeRunStatus" AS ENUM (
    'QUEUED',
    'RUNNING',
    'FINALIZED',
    'CANCELLED'
);


--
-- Name: JudgeRunType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."JudgeRunType" AS ENUM (
    'NORMAL',
    'REJUDGE',
    'HACK_REJUDGE',
    'MANUAL',
    'MIGRATION_VERIFY'
);


--
-- Name: ProblemQualityAssessmentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemQualityAssessmentStatus" AS ENUM (
    'AUTOMATED_READY',
    'EXPERT_REVIEWED',
    'STALE'
);


--
-- Name: ProblemSolutionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemSolutionStatus" AS ENUM (
    'PUBLISHED',
    'SUPERSEDED',
    'RETRACTED',
    'DISPUTED'
);


--
-- Name: ProblemSolutionVersionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemSolutionVersionStatus" AS ENUM (
    'PUBLISHED',
    'SUPERSEDED',
    'RETRACTED'
);


--
-- Name: ProblemTestSetReaderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemTestSetReaderStatus" AS ENUM (
    'ACTIVE',
    'RELEASED',
    'EXPIRED'
);


--
-- Name: ProblemTestSetReplicaStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemTestSetReplicaStatus" AS ENUM (
    'PLANNED',
    'SYNCING',
    'VERIFYING',
    'READY',
    'STALE',
    'FAILED',
    'CORRUPTED',
    'CANCELLED'
);


--
-- Name: ProblemTestSetSlotKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemTestSetSlotKind" AS ENUM (
    'STABLE',
    'EVOLVING'
);


--
-- Name: ProblemTestSetWriterStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProblemTestSetWriterStatus" AS ENUM (
    'QUEUED',
    'DRAINING',
    'APPLYING',
    'SUCCEEDED',
    'FAILED',
    'CANCELLED',
    'REPLICATING'
);


--
-- Name: QualityConfidenceLevel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."QualityConfidenceLevel" AS ENUM (
    'VERY_LOW',
    'LOW',
    'MEDIUM',
    'HIGH',
    'VERY_HIGH'
);


--
-- Name: QualityEvaluationJobStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."QualityEvaluationJobStatus" AS ENUM (
    'QUEUED',
    'RUNNING',
    'SUCCEEDED',
    'FAILED',
    'CANCELLED'
);


--
-- Name: QualityMaturityLevel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."QualityMaturityLevel" AS ENUM (
    'EXPERIMENTAL',
    'VALIDATED',
    'PROVEN',
    'MATURE',
    'BATTLE_TESTED'
);


--
-- Name: RatingBatchStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RatingBatchStatus" AS ENUM (
    'PENDING',
    'CALCULATING',
    'READY',
    'APPLIED',
    'SKIPPED',
    'STALE',
    'RECALCULATING',
    'SUPERSEDED',
    'FAILED'
);


--
-- Name: RatingParticipantDisposition; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RatingParticipantDisposition" AS ENUM (
    'NORMAL',
    'EXCLUDE',
    'KEEP_RESULT',
    'FORCE_LAST'
);


--
-- Name: RatingParticipantStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RatingParticipantStatus" AS ENUM (
    'REGISTERED',
    'RATING_LOCKED',
    'NO_SHOW',
    'EXCLUDED'
);


--
-- Name: RatingScope; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RatingScope" AS ENUM (
    'NONE',
    'ORGANIZATION',
    'GLOBAL',
    'BOTH'
);


--
-- Name: RatingTrack; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RatingTrack" AS ENUM (
    'OI',
    'IOI',
    'ACM'
);


--
-- Name: RejudgeBatchStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RejudgeBatchStatus" AS ENUM (
    'CREATED',
    'QUEUING',
    'COMPLETED',
    'FAILED',
    'CANCELLED'
);


--
-- Name: SolutionContributionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionContributionStatus" AS ENUM (
    'DRAFT',
    'SUBMITTED',
    'AUTO_CHECKING',
    'TECHNICALLY_VALID',
    'UNDER_REVIEW',
    'NEEDS_REVISION',
    'REJECTED',
    'ACCEPTED',
    'PUBLISHED'
);


--
-- Name: SolutionReviewDecision; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionReviewDecision" AS ENUM (
    'APPROVE',
    'REQUEST_CHANGES',
    'REJECT'
);


--
-- Name: SolutionReviewType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionReviewType" AS ENUM (
    'TECHNICAL',
    'CONTENT',
    'COPYRIGHT'
);


--
-- Name: SolutionSimilarityRisk; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionSimilarityRisk" AS ENUM (
    'LOW',
    'MEDIUM',
    'HIGH'
);


--
-- Name: SolutionSourceType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionSourceType" AS ENUM (
    'ORIGINAL',
    'DERIVED',
    'TRANSLATED',
    'AUTHORIZED'
);


--
-- Name: SolutionType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionType" AS ENUM (
    'OFFICIAL_EDITORIAL',
    'COMMUNITY_EDITORIAL',
    'ALTERNATIVE_SOLUTION',
    'EXPLANATION',
    'CORRECTION',
    'TRANSLATION'
);


--
-- Name: SolutionVerificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionVerificationStatus" AS ENUM (
    'QUEUED',
    'RUNNING',
    'PASSED',
    'FAILED',
    'INFRA_ERROR',
    'SKIPPED'
);


--
-- Name: SolutionVisibilityPolicy; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SolutionVisibilityPolicy" AS ENUM (
    'PUBLIC',
    'AFTER_AC',
    'MANAGER_ONLY'
);


--
-- Name: StandingSnapshotStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."StandingSnapshotStatus" AS ENUM (
    'BUILDING',
    'FINALIZED',
    'SUPERSEDED'
);


--
-- Name: TestSetQualityIncidentSeverity; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TestSetQualityIncidentSeverity" AS ENUM (
    'INFO',
    'MINOR',
    'MAJOR',
    'CRITICAL'
);


--
-- Name: TestSetQualityIncidentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TestSetQualityIncidentStatus" AS ENUM (
    'OPEN',
    'CONFIRMED',
    'RESOLVED'
);


--
-- Name: TestSetQualityStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TestSetQualityStatus" AS ENUM (
    'NOT_READY',
    'READY',
    'CRITICAL',
    'STALE'
);


--
-- Name: TestcaseCandidateStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TestcaseCandidateStatus" AS ENUM (
    'VALIDATED',
    'PROMOTING',
    'PROMOTED',
    'REDUNDANT',
    'REJECTED',
    'FAILED',
    'STALE',
    'UPLOADED',
    'ADMITTED',
    'VALIDATING',
    'EVALUATING_L1',
    'EVALUATING_L2',
    'EVALUATING_HOLDOUT',
    'ELIGIBLE',
    'SELECTED',
    'EXPIRED',
    'ELIGIBLE_NOT_SELECTED',
    'WAITING_REPLACEMENT'
);


--
-- Name: TrainingEngineProgressStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrainingEngineProgressStatus" AS ENUM (
    'NOT_STARTED',
    'WORKING',
    'COMPLETED'
);


--
-- Name: TrainingEngineTargetType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrainingEngineTargetType" AS ENUM (
    'ALL',
    'GROUP',
    'USER'
);


--
-- Name: TrainingRoundEndReason; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrainingRoundEndReason" AS ENUM (
    'TIME_REACHED',
    'TEACHER_ADVANCED',
    'SESSION_ENDED'
);


--
-- Name: TrainingRoundLifecycle; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrainingRoundLifecycle" AS ENUM (
    'PENDING',
    'RUNNING',
    'ENDED',
    'PAUSED'
);


--
-- Name: TrainingStageFormat; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrainingStageFormat" AS ENUM (
    'OI',
    'IOI',
    'ACM'
);


--
-- Name: blog_reference_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.blog_reference_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '已发布博客引用不可修改或删除';
END;
$$;


--
-- Name: blog_version_content_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.blog_version_content_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '已发布博客版本不可删除';
  END IF;
  IF NEW."postId" IS DISTINCT FROM OLD."postId"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."summary" IS DISTINCT FROM OLD."summary"
    OR NEW."contentMarkdown" IS DISTINCT FROM OLD."contentMarkdown"
    OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
    OR NEW."sourceVersionId" IS DISTINCT FROM OLD."sourceVersionId"
    OR NEW."visibility" IS DISTINCT FROM OLD."visibility"
    OR NEW."organizationIdSnapshot" IS DISTINCT FROM OLD."organizationIdSnapshot"
    OR NEW."classificationSnapshot" IS DISTINCT FROM OLD."classificationSnapshot"
    OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN
    RAISE EXCEPTION '已发布博客版本内容不可修改，只能创建新版本';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status"
    AND NOT (OLD."status" = 'CURRENT' AND NEW."status" = 'SUPERSEDED') THEN
    RAISE EXCEPTION '博客版本状态只能从 CURRENT 单向变为 SUPERSEDED';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: carits_prevent_ledger_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.carits_prevent_ledger_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM "CaritsTransaction" WHERE "id" = NEW."transactionId" AND "status" = 'posted'
  ) THEN
    RAISE EXCEPTION '已入账交易不可追加账本分录';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION '账本分录不可修改或删除';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: carits_prevent_posted_transaction_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.carits_prevent_posted_transaction_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" = 'posted' THEN
    RAISE EXCEPTION '已入账交易不可修改或删除，只能创建冲正交易';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: carits_validate_posted_transaction(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.carits_validate_posted_transaction() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  entry_total BIGINT;
  entry_count INTEGER;
BEGIN
  IF NEW."status" = 'posted' THEN
    SELECT COALESCE(SUM("amount"), 0), COUNT(*) INTO entry_total, entry_count
    FROM "CaritsLedgerEntry"
    WHERE "transactionId" = NEW."id";
    IF entry_count < 2 OR entry_total <> 0 THEN
      RAISE EXCEPTION '已入账交易必须至少有两条分录且金额总和为 0';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_data_entitlement_identity_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_data_entitlement_identity_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."purchaseId" IS DISTINCT FROM OLD."purchaseId" OR NEW."buyerUserId" IS DISTINCT FROM OLD."buyerUserId"
     OR NEW."buyerOrganizationId" IS DISTINCT FROM OLD."buyerOrganizationId" OR NEW."contestId" IS DISTINCT FROM OLD."contestId"
     OR NEW."licenseType" IS DISTINCT FROM OLD."licenseType" OR NEW."updatesUntil" IS DISTINCT FROM OLD."updatesUntil"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'DataEntitlement identity is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_data_product_binding_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_data_product_binding_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."problemId" IS DISTINCT FROM OLD."problemId" OR NEW."revisionId" IS DISTINCT FROM OLD."revisionId"
     OR NEW."qualitySnapshotId" IS DISTINCT FROM OLD."qualitySnapshotId" OR NEW."grade" IS DISTINCT FROM OLD."grade"
     OR NEW."sellerType" IS DISTINCT FROM OLD."sellerType" OR NEW."sellerUserId" IS DISTINCT FROM OLD."sellerUserId"
     OR NEW."sellerOrganizationId" IS DISTINCT FROM OLD."sellerOrganizationId" OR NEW."updatePolicy" IS DISTINCT FROM OLD."updatePolicy"
     OR NEW."includes" IS DISTINCT FROM OLD."includes" OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN
    RAISE EXCEPTION 'DataProduct certificate binding is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: enforce_problem_home_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_problem_home_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ProblemTestSetReplica" r JOIN "ProblemJudgeHome" h ON h."problemId" = r."problemId"
    WHERE r."problemId" = NEW."problemId" AND
      (r."homeEpoch" IS NULL OR r."judgeId" <> h."judgeId" OR r."homeEpoch" <> h."homeEpoch")
  ) THEN
    RAISE EXCEPTION 'PROBLEM_HOME_PLACEMENT_CONFLICT' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;


--
-- Name: evaluation_credit_ledger_entry_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluation_credit_ledger_entry_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Evaluation Credit 日额度流水不可修改或删除';
END;
$$;


--
-- Name: evaluation_credit_wallet_entry_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluation_credit_wallet_entry_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Evaluation Credit 钱包流水不可修改或删除';
END;
$$;


--
-- Name: judge_task_home_valid(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.judge_task_home_valid(identity jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT
    AS $_$
  SELECT CASE WHEN jsonb_typeof(identity) = 'object' THEN
    (SELECT count(*) FROM jsonb_object_keys(identity)) = 5
    AND identity ?& ARRAY['homeJudgeId', 'homeEpoch', 'connectionId', 'processBootId', 'dataVolumeId']
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(identity) item
      WHERE jsonb_typeof(item.value) <> 'string'
         OR length(item.value #>> '{}') NOT BETWEEN 1 AND 256
    )
    AND CASE WHEN identity->>'homeEpoch' ~ '^[1-9][0-9]{0,18}$'
      THEN (identity->>'homeEpoch')::numeric <= 9223372036854775807 ELSE false END
  ELSE false END
$_$;


--
-- Name: prevent_problem_quality_automatic_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_problem_quality_automatic_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" = 'EXPERT_REVIEWED' THEN
    RAISE EXCEPTION 'ProblemQualityAssessment expert conclusion is immutable';
  END IF;
  IF NEW."problemId" IS DISTINCT FROM OLD."problemId"
    OR NEW."ruleVersion" IS DISTINCT FROM OLD."ruleVersion"
    OR NEW."subjectVersionHash" IS DISTINCT FROM OLD."subjectVersionHash"
    OR NEW."statementScore" IS DISTINCT FROM OLD."statementScore"
    OR NEW."solutionCorrectnessScore" IS DISTINCT FROM OLD."solutionCorrectnessScore"
    OR NEW."difficultyDesignScore" IS DISTINCT FROM OLD."difficultyDesignScore"
    OR NEW."constraintDesignScore" IS DISTINCT FROM OLD."constraintDesignScore"
    OR NEW."subtaskDesignScore" IS DISTINCT FROM OLD."subtaskDesignScore"
    OR NEW."automatedScore" IS DISTINCT FROM OLD."automatedScore"
    OR NEW."confidenceScore" IS DISTINCT FROM OLD."confidenceScore"
    OR NEW."confidenceLevel" IS DISTINCT FROM OLD."confidenceLevel"
    OR NEW."automatedEvidence" IS DISTINCT FROM OLD."automatedEvidence"
    OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
    OR NEW."evaluatedAt" IS DISTINCT FROM OLD."evaluatedAt"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
  THEN
    RAISE EXCEPTION 'ProblemQualityAssessment automated evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_quality_job_input_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_quality_job_input_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."verificationStatus" = 'complete' AND (
    NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus"
    OR NEW."verificationReport" IS DISTINCT FROM OLD."verificationReport"
  ) THEN
    RAISE EXCEPTION 'QualityEvaluationJob verification evidence is immutable';
  END IF;
  IF NEW."problemId" IS DISTINCT FROM OLD."problemId"
    OR NEW."slot" IS DISTINCT FROM OLD."slot"
    OR NEW."graphHash" IS DISTINCT FROM OLD."graphHash"
    OR NEW."corpusRevisionId" IS DISTINCT FROM OLD."corpusRevisionId"
    OR NEW."qualityRuleVersion" IS DISTINCT FROM OLD."qualityRuleVersion"
    OR NEW."ruleConfig" IS DISTINCT FROM OLD."ruleConfig"
    OR NEW."inputSnapshot" IS DISTINCT FROM OLD."inputSnapshot"
    OR NEW."inputHash" IS DISTINCT FROM OLD."inputHash"
    OR NEW."featureSchemaHash" IS DISTINCT FROM OLD."featureSchemaHash"
    OR NEW."solutionProfileSchemaHash" IS DISTINCT FROM OLD."solutionProfileSchemaHash"
    OR NEW."standardVersionId" IS DISTINCT FROM OLD."standardVersionId"
    OR NEW."validatorVersionId" IS DISTINCT FROM OLD."validatorVersionId"
    OR NEW."classifierVersionId" IS DISTINCT FROM OLD."classifierVersionId"
    OR NEW."checkerHash" IS DISTINCT FROM OLD."checkerHash"
    OR NEW."judgeConfigHash" IS DISTINCT FROM OLD."judgeConfigHash"
    OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt"
  THEN
    RAISE EXCEPTION 'QualityEvaluationJob pinned inputs are immutable';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: prevent_quality_snapshot_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_quality_snapshot_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'TestSetQualitySnapshot is immutable';
END;
$$;


--
-- Name: protect_problem_home_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_problem_home_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."problemId" <> OLD."problemId" OR NEW."judgeId" <> OLD."judgeId" OR NEW."homeEpoch" <> OLD."homeEpoch" THEN
    RAISE EXCEPTION 'PROBLEM_HOME_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_unsettled_capacity_reservation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_unsettled_capacity_reservation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."reservationState" IN ('HELD', 'SETTLING') THEN
    IF TG_OP = 'DELETE' OR NEW."reservationToken" IS DISTINCT FROM OLD."reservationToken"
      OR NEW."reservedBytes" < OLD."reservedBytes" THEN
      RAISE EXCEPTION 'CAPACITY_RESERVATION_UNSETTLED' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;


--
-- Name: reject_blog_submission_snapshot_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_blog_submission_snapshot_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'BlogSubmissionSnapshot is immutable';
END;
$$;


--
-- Name: reject_data_market_immutable_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_data_market_immutable_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;


--
-- Name: solution_snapshot_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.solution_snapshot_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '题解投稿快照与审核记录不可修改或删除';
END;
$$;


--
-- Name: solution_version_content_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.solution_version_content_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '已发布题解版本不可删除';
  END IF;
  IF NEW."solutionId" IS DISTINCT FROM OLD."solutionId"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."contentMarkdown" IS DISTINCT FROM OLD."contentMarkdown"
    OR NEW."algorithmTags" IS DISTINCT FROM OLD."algorithmTags"
    OR NEW."approachKey" IS DISTINCT FROM OLD."approachKey"
    OR NEW."complexityTime" IS DISTINCT FROM OLD."complexityTime"
    OR NEW."complexityMemory" IS DISTINCT FROM OLD."complexityMemory"
    OR NEW."language" IS DISTINCT FROM OLD."language"
    OR NEW."referenceCode" IS DISTINCT FROM OLD."referenceCode"
    OR NEW."sourceType" IS DISTINCT FROM OLD."sourceType"
    OR NEW."sourceUrl" IS DISTINCT FROM OLD."sourceUrl"
    OR NEW."citation" IS DISTINCT FROM OLD."citation"
    OR NEW."licenseDeclarationVersion" IS DISTINCT FROM OLD."licenseDeclarationVersion"
    OR NEW."statementSnapshot" IS DISTINCT FROM OLD."statementSnapshot"
    OR NEW."statementSnapshotHash" IS DISTINCT FROM OLD."statementSnapshotHash"
    OR NEW."verifiedTestSetSlot" IS DISTINCT FROM OLD."verifiedTestSetSlot"
    OR NEW."verifiedTestSetGraphHash" IS DISTINCT FROM OLD."verifiedTestSetGraphHash"
    OR NEW."sourceContributionRevisionId" IS DISTINCT FROM OLD."sourceContributionRevisionId"
    OR NEW."verificationId" IS DISTINCT FROM OLD."verificationId"
    OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
    OR NEW."publishedByUserId" IS DISTINCT FROM OLD."publishedByUserId"
    OR NEW."visibilityPolicy" IS DISTINCT FROM OLD."visibilityPolicy"
    OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION '已发布题解版本内容不可修改，只能创建新版本';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: training_stage_runtime_snapshot_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.training_stage_runtime_snapshot_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'TrainingSessionStageRuntimeSnapshot is immutable' USING ERRCODE = '55000';
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: CandidateEvaluationRun; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CandidateEvaluationRun" (
    id text NOT NULL,
    "candidateId" text NOT NULL,
    "problemId" text NOT NULL,
    "corpusRevisionId" text,
    stage text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "budgetTaskId" text,
    "budgetCredits" integer DEFAULT 400 NOT NULL,
    "executionCount" integer DEFAULT 0 NOT NULL,
    "cpuMilliseconds" integer DEFAULT 0 NOT NULL,
    "generatedBytes" bigint DEFAULT 0 NOT NULL,
    "newClusterWeight" integer DEFAULT 0 NOT NULL,
    "newCategoryCount" integer DEFAULT 0 NOT NULL,
    "newFeatureCount" integer DEFAULT 0 NOT NULL,
    similarity double precision DEFAULT 0 NOT NULL,
    value double precision DEFAULT 0 NOT NULL,
    message text,
    "judgeId" text,
    "fencingToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    attempts integer DEFAULT 0 NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone,
    "testSetReaderId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "homeIdentity" jsonb,
    "executionDeadlineAt" timestamp(3) without time zone,
    CONSTRAINT "CandidateEvaluationRun_home_identity_shape" CHECK ((("homeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("homeIdentity"), false)))
);


--
-- Name: ContributionEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContributionEvent" (
    id integer NOT NULL,
    "actorUserId" integer NOT NULL,
    type text NOT NULL,
    "sourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    score integer NOT NULL,
    "ruleCode" text NOT NULL,
    "ruleVersion" integer NOT NULL,
    "dedupeKey" text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    evidence jsonb,
    "occurredAt" timestamp(3) without time zone NOT NULL,
    "acceptedAt" timestamp(3) without time zone,
    "revokedAt" timestamp(3) without time zone,
    "revokeReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ContributionEvent_score_positive_check" CHECK ((score > 0))
);


--
-- Name: ContributionRewardDelivery; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContributionRewardDelivery" (
    id integer NOT NULL,
    "contributionId" integer NOT NULL,
    "policyCode" text NOT NULL,
    "policyVersion" integer NOT NULL,
    "userCarits" bigint NOT NULL,
    "organizationCarits" bigint DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "transactionId" integer,
    "reversalTransactionId" integer,
    "attemptCount" integer DEFAULT 0 NOT NULL,
    "fencingToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "nextAttemptAt" timestamp(3) without time zone,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "postedAt" timestamp(3) without time zone,
    "reversedAt" timestamp(3) without time zone,
    CONSTRAINT "ContributionRewardDelivery_amount_check" CHECK ((("userCarits" > 0) AND ("organizationCarits" >= 0)))
);


--
-- Name: ProblemTestSetReader; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetReader" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "ownerType" text NOT NULL,
    "ownerId" text NOT NULL,
    status public."ProblemTestSetReaderStatus" DEFAULT 'ACTIVE'::public."ProblemTestSetReaderStatus" NOT NULL,
    "fencingToken" integer NOT NULL,
    "acquiredAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "renewedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp(3) without time zone,
    "releasedAt" timestamp(3) without time zone
);


--
-- Name: ProblemTestSetWriter; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetWriter" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "sourceType" text NOT NULL,
    "sourceId" text,
    "requestedBy" text,
    "requestHash" text NOT NULL,
    status public."ProblemTestSetWriterStatus" DEFAULT 'QUEUED'::public."ProblemTestSetWriterStatus" NOT NULL,
    "requestedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "datasetManifestHash" text,
    "datasetManifest" jsonb,
    "finishedAt" timestamp(3) without time zone,
    "errorCode" text,
    "errorMessage" text,
    "stagingPath" text,
    "phaseStartedAt" timestamp(3) without time zone,
    "nextCheckAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "applyOperationId" text,
    "applyLeaseExpiresAt" timestamp(3) without time zone,
    CONSTRAINT "ProblemTestSetWriter_apply_operation_shape" CHECK (((("applyOperationId" IS NULL) AND (("applyLeaseExpiresAt" IS NULL) OR (status = 'APPLYING'::public."ProblemTestSetWriterStatus"))) OR (("applyOperationId" IS NOT NULL) AND (length(TRIM(BOTH FROM "applyOperationId")) > 0) AND ("phaseStartedAt" IS NOT NULL))))
);


--
-- Name: TestcaseCandidate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestcaseCandidate" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    "hackAttemptId" integer,
    source text DEFAULT 'hack'::text NOT NULL,
    "targetRole" text DEFAULT 'hack_gate'::text NOT NULL,
    status public."TestcaseCandidateStatus" DEFAULT 'VALIDATED'::public."TestcaseCandidateStatus" NOT NULL,
    "evaluationStage" text DEFAULT 'admission'::text NOT NULL,
    "baseSlot" public."ProblemTestSetSlotKind" DEFAULT 'EVOLVING'::public."ProblemTestSetSlotKind" NOT NULL,
    "baseGraphHash" text,
    "baseFencingToken" integer,
    "inputObjectId" integer,
    "outputObjectId" integer,
    "inputSha256" text NOT NULL,
    "outputSha256" text NOT NULL,
    "inputSize" integer NOT NULL,
    "outputSize" integer NOT NULL,
    "inputFileName" text NOT NULL,
    "outputFileName" text NOT NULL,
    "affectedSubtaskIds" text,
    "standardVersionId" text,
    "validatorVersionId" text,
    "classifierVersionId" text,
    "generatorVersionId" text,
    "corpusRevisionId" text,
    "killVectorObjectId" text,
    "featureFingerprint" text,
    "semanticFingerprint" text,
    "currentValue" double precision DEFAULT 0 NOT NULL,
    "marginalValue" double precision DEFAULT 0 NOT NULL,
    "runtimeCost" double precision DEFAULT 0 NOT NULL,
    "isProtected" boolean DEFAULT false NOT NULL,
    "protectedUntil" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone,
    "selectedAt" timestamp(3) without time zone,
    "createdBy" text NOT NULL,
    "contributionOrganizationId" integer,
    "promotedTestcaseId" text,
    "promotedGraphHash" text,
    message text,
    provenance jsonb,
    "selectionOutcome" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "promotedAt" timestamp(3) without time zone
);


--
-- Name: business_v1; Type: VIEW; Schema: ops_monitor; Owner: -
--

CREATE VIEW ops_monitor.business_v1 WITH (security_barrier='true') AS
 SELECT (( SELECT count(*) AS count
           FROM public."CandidateEvaluationRun"
          WHERE ("CandidateEvaluationRun".status = 'queued'::text)))::text AS processing_queued,
    (( SELECT count(*) AS count
           FROM public."CandidateEvaluationRun"
          WHERE ("CandidateEvaluationRun".status = 'running'::text)))::text AS processing_running,
    (( SELECT count(*) AS count
           FROM public."CandidateEvaluationRun"
          WHERE ("CandidateEvaluationRun".status = 'failed'::text)))::text AS processing_failed,
    (( SELECT count(*) AS count
           FROM public."ProblemTestSetWriter"
          WHERE ("ProblemTestSetWriter".status = ANY (ARRAY['QUEUED'::public."ProblemTestSetWriterStatus", 'DRAINING'::public."ProblemTestSetWriterStatus"]))))::text AS writer_waiting,
    (( SELECT count(*) AS count
           FROM public."ProblemTestSetReader"
          WHERE ("ProblemTestSetReader".status = 'ACTIVE'::public."ProblemTestSetReaderStatus")))::text AS reader_occupied,
    (( SELECT count(*) AS count
           FROM public."TestcaseCandidate"
          WHERE ("TestcaseCandidate"."promotedGraphHash" IS NOT NULL)))::text AS promoted,
    (( SELECT count(*) AS count
           FROM public."ContributionEvent"
          WHERE ("ContributionEvent".status = 'pending'::text)))::text AS recognition_pending,
    (( SELECT count(*) AS count
           FROM public."ContributionEvent"
          WHERE (("ContributionEvent".status = 'accepted'::text) AND ("ContributionEvent"."revokedAt" IS NULL))))::text AS recognized,
    (( SELECT count(*) AS count
           FROM public."ContributionEvent"
          WHERE ("ContributionEvent"."revokedAt" IS NOT NULL)))::text AS revoked,
    (( SELECT count(*) AS count
           FROM public."ContributionRewardDelivery"
          WHERE ("ContributionRewardDelivery".status = 'pending'::text)))::text AS reward_pending,
    (( SELECT count(*) AS count
           FROM public."ContributionRewardDelivery"
          WHERE ("ContributionRewardDelivery".status = 'deferred_budget'::text)))::text AS deferred,
    (( SELECT count(*) AS count
           FROM public."ContributionRewardDelivery"
          WHERE ("ContributionRewardDelivery".status = 'posted'::text)))::text AS delivered,
    (( SELECT count(*) AS count
           FROM public."ContributionRewardDelivery"
          WHERE ("ContributionRewardDelivery".status = 'failed'::text)))::text AS reward_failed;


--
-- Name: _prisma_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public._prisma_migrations (
    id character varying(36) NOT NULL,
    checksum character varying(64) NOT NULL,
    finished_at timestamp with time zone,
    migration_name character varying(255) NOT NULL,
    logs text,
    rolled_back_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_steps_count integer DEFAULT 0 NOT NULL
);


--
-- Name: database_v1; Type: VIEW; Schema: ops_monitor; Owner: -
--

CREATE VIEW ops_monitor.database_v1 WITH (security_barrier='true') AS
 SELECT (( SELECT count(*) AS count
           FROM pg_stat_activity
          WHERE (pg_stat_activity.datname = current_database())))::text AS connections,
    (current_setting('max_connections'::text))::integer AS connection_limit,
    (( SELECT count(*) AS count
           FROM pg_stat_activity
          WHERE ((pg_stat_activity.datname = current_database()) AND (pg_stat_activity.pid <> pg_backend_pid()) AND (pg_stat_activity.xact_start < (now() - '00:05:00'::interval)))))::text AS long_transactions,
    (( SELECT count(*) AS count
           FROM pg_locks
          WHERE ((NOT pg_locks.granted) AND (pg_locks.database = ( SELECT pg_database.oid
                   FROM pg_database
                  WHERE (pg_database.datname = current_database()))))))::text AS lock_waits,
    (pg_database_size(current_database()))::text AS bytes,
    ( SELECT _prisma_migrations.migration_name
           FROM public._prisma_migrations
          WHERE ((_prisma_migrations.finished_at IS NOT NULL) AND (_prisma_migrations.rolled_back_at IS NULL))
          ORDER BY _prisma_migrations.finished_at DESC, _prisma_migrations.migration_name DESC
         LIMIT 1) AS migration_version;


--
-- Name: AiGenerationRequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AiGenerationRequest" (
    id integer NOT NULL,
    "userId" text NOT NULL,
    "problemId" text NOT NULL,
    "statementId" text,
    action text NOT NULL,
    model text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "parentRequestId" text,
    "repairDepth" integer DEFAULT 0 NOT NULL,
    "reservedTokens" integer DEFAULT 0 NOT NULL,
    "promptTokens" integer,
    "completionTokens" integer,
    "totalTokens" integer,
    "promptHash" text NOT NULL,
    response jsonb,
    "errorCode" text,
    "errorMessage" text,
    "compileStatus" text,
    "compileMessage" text,
    "programVersionId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone
);


--
-- Name: AiGenerationRequest_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AiGenerationRequest_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AiGenerationRequest_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AiGenerationRequest_id_seq" OWNED BY public."AiGenerationRequest".id;


--
-- Name: AiTokenLedgerEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AiTokenLedgerEntry" (
    id integer NOT NULL,
    "poolId" text NOT NULL,
    type text NOT NULL,
    amount bigint NOT NULL,
    "availableAfter" bigint NOT NULL,
    "reservedAfter" bigint NOT NULL,
    "consumedAfter" bigint NOT NULL,
    "idempotencyKey" text NOT NULL,
    "requestId" text,
    "operatorUserId" text,
    reason text,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AiTokenLedgerEntry_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AiTokenLedgerEntry_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AiTokenLedgerEntry_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AiTokenLedgerEntry_id_seq" OWNED BY public."AiTokenLedgerEntry".id;


--
-- Name: AiTokenPool; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AiTokenPool" (
    id integer NOT NULL,
    "availableTokens" bigint DEFAULT 0 NOT NULL,
    "reservedTokens" bigint DEFAULT 0 NOT NULL,
    "consumedTokens" bigint DEFAULT 0 NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: AiTokenPool_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AiTokenPool_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AiTokenPool_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AiTokenPool_id_seq" OWNED BY public."AiTokenPool".id;


--
-- Name: AiUsageLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AiUsageLog" (
    id integer NOT NULL,
    "userId" text NOT NULL,
    "problemId" text NOT NULL,
    action text NOT NULL,
    "sourceLang" text,
    "targetLang" text,
    model text,
    "tokensUsed" integer DEFAULT 0 NOT NULL,
    "promptTokens" integer,
    "completionTokens" integer,
    "totalTokens" integer,
    "requestId" text,
    status text DEFAULT 'success'::text NOT NULL,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "statementId" text
);


--
-- Name: AiUsageLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AiUsageLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AiUsageLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AiUsageLog_id_seq" OWNED BY public."AiUsageLog".id;


--
-- Name: Assignment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Assignment" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "teamId" integer,
    title text NOT NULL,
    description text,
    "learningObjectives" text,
    status public."AssignmentStatus" DEFAULT 'DRAFT'::public."AssignmentStatus" NOT NULL,
    "rosterMode" public."AssignmentRosterMode" DEFAULT 'SNAPSHOT'::public."AssignmentRosterMode" NOT NULL,
    "gradingPolicy" public."AssignmentGradingPolicy" DEFAULT 'BEST_BEFORE_DUE'::public."AssignmentGradingPolicy" NOT NULL,
    "gradingVersion" integer DEFAULT 2 NOT NULL,
    "baseScoreMax" integer DEFAULT 100 NOT NULL,
    "optionalScoringPolicy" public."AssignmentOptionalScoringPolicy" DEFAULT 'NONE'::public."AssignmentOptionalScoringPolicy" NOT NULL,
    "optionalBestCount" integer,
    "optionalBonusMax" integer DEFAULT 0 NOT NULL,
    "challengeScoringPolicy" public."AssignmentChallengeScoringPolicy" DEFAULT 'NONE'::public."AssignmentChallengeScoringPolicy" NOT NULL,
    "challengeBonusMax" integer DEFAULT 0 NOT NULL,
    "latePolicy" public."AssignmentLatePolicy" DEFAULT 'DISALLOW'::public."AssignmentLatePolicy" NOT NULL,
    "correctionPolicy" public."AssignmentCorrectionPolicy" DEFAULT 'NONE'::public."AssignmentCorrectionPolicy" NOT NULL,
    "solutionReleasePolicy" public."AssignmentSolutionReleasePolicy" DEFAULT 'AFTER_RELEASE'::public."AssignmentSolutionReleasePolicy" NOT NULL,
    "latePenaltyPercent" integer,
    "publishAt" timestamp(3) without time zone,
    "openAt" timestamp(3) without time zone NOT NULL,
    "dueAt" timestamp(3) without time zone NOT NULL,
    "closeAt" timestamp(3) without time zone NOT NULL,
    "correctionDueAt" timestamp(3) without time zone,
    "createdByMembershipId" integer NOT NULL,
    "statusRevision" integer DEFAULT 0 NOT NULL,
    "eventSeq" integer DEFAULT 0 NOT NULL,
    "publishedAt" timestamp(3) without time zone,
    "closedAt" timestamp(3) without time zone,
    "releasedAt" timestamp(3) without time zone,
    "archivedAt" timestamp(3) without time zone,
    "cancelledAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "Assignment_grading_limits_check" CHECK ((("gradingVersion" >= 1) AND (("baseScoreMax" >= 1) AND ("baseScoreMax" <= 1000)) AND (("optionalBonusMax" >= 0) AND ("optionalBonusMax" <= 1000)) AND (("challengeBonusMax" >= 0) AND ("challengeBonusMax" <= 1000)) AND (("optionalBestCount" IS NULL) OR (("optionalBestCount" >= 1) AND ("optionalBestCount" <= 1000))))),
    CONSTRAINT "Assignment_late_penalty_check" CHECK (((("latePolicy" = 'ALLOW_WITH_PENALTY'::public."AssignmentLatePolicy") AND (("latePenaltyPercent" >= 0) AND ("latePenaltyPercent" <= 100))) OR (("latePolicy" <> 'ALLOW_WITH_PENALTY'::public."AssignmentLatePolicy") AND ("latePenaltyPercent" IS NULL)))),
    CONSTRAINT "Assignment_timeline_check" CHECK ((("openAt" < "dueAt") AND ("dueAt" <= "closeAt") AND (("publishAt" IS NULL) OR ("publishAt" <= "openAt")) AND (("correctionDueAt" IS NULL) OR ("correctionDueAt" >= "closeAt"))))
);


--
-- Name: AssignmentCorrection; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentCorrection" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "assignmentProblemId" integer NOT NULL,
    "recipientId" integer NOT NULL,
    status public."AssignmentCorrectionStatus" DEFAULT 'NEEDS_CORRECTION'::public."AssignmentCorrectionStatus" NOT NULL,
    "assignedBy" text NOT NULL,
    source text DEFAULT 'teacher'::text NOT NULL,
    "policyCode" public."AssignmentCorrectionPolicy",
    "policyEvaluationKey" text,
    "policyEvaluatedAt" timestamp(3) without time zone,
    reason text,
    "requiredScore" integer,
    "dueAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "waivedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "AssignmentCorrection_required_score_check" CHECK ((("requiredScore" IS NULL) OR ("requiredScore" >= 0)))
);


--
-- Name: AssignmentCorrection_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentCorrection_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentCorrection_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentCorrection_id_seq" OWNED BY public."AssignmentCorrection".id;


--
-- Name: AssignmentEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentEvent" (
    id bigint NOT NULL,
    "assignmentId" integer NOT NULL,
    seq integer NOT NULL,
    type text NOT NULL,
    "actorUserId" text,
    payload jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AssignmentEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentEvent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentEvent_id_seq" OWNED BY public."AssignmentEvent".id;


--
-- Name: AssignmentFeedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentFeedback" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "assignmentProblemId" integer,
    "recipientId" integer NOT NULL,
    "authorUserId" text NOT NULL,
    visibility text DEFAULT 'recipient'::text NOT NULL,
    content text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: AssignmentFeedback_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentFeedback_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentFeedback_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentFeedback_id_seq" OWNED BY public."AssignmentFeedback".id;


--
-- Name: AssignmentGradeSnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentGradeSnapshot" (
    id text NOT NULL,
    "assignmentId" integer NOT NULL,
    "recipientId" integer NOT NULL,
    type public."AssignmentGradeSnapshotType" NOT NULL,
    revision integer NOT NULL,
    "totalScore" integer NOT NULL,
    "maxScore" integer NOT NULL,
    "gradeData" jsonb NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AssignmentProblem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentProblem" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "problemId" integer NOT NULL,
    "orderIndex" integer NOT NULL,
    category public."AssignmentProblemCategory" DEFAULT 'REQUIRED'::public."AssignmentProblemCategory" NOT NULL,
    required boolean DEFAULT true NOT NULL,
    "maxScore" integer DEFAULT 100 NOT NULL,
    "judgeMaxScore" integer DEFAULT 100 NOT NULL,
    "targetScore" integer DEFAULT 100 NOT NULL,
    weight integer DEFAULT 100 NOT NULL,
    "completionPolicy" public."AssignmentCompletionPolicy" DEFAULT 'TARGET_SCORE'::public."AssignmentCompletionPolicy" NOT NULL,
    "judgeConfigSnapshot" text NOT NULL,
    "judgeConfigHash" text NOT NULL,
    settings jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "AssignmentProblem_judge_max_score_check" CHECK (("judgeMaxScore" > 0)),
    CONSTRAINT "AssignmentProblem_order_check" CHECK (("orderIndex" >= 0)),
    CONSTRAINT "AssignmentProblem_score_check" CHECK ((("maxScore" > 0) AND (("targetScore" >= 0) AND ("targetScore" <= "maxScore")) AND (weight > 0)))
);


--
-- Name: AssignmentProblemProgress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentProblemProgress" (
    id text NOT NULL,
    "assignmentId" integer NOT NULL,
    "assignmentProblemId" integer NOT NULL,
    "recipientId" integer NOT NULL,
    "learningStatus" public."AssignmentLearningStatus" DEFAULT 'NOT_STARTED'::public."AssignmentLearningStatus" NOT NULL,
    "timelinessStatus" public."AssignmentTimelinessStatus" DEFAULT 'ON_TIME'::public."AssignmentTimelinessStatus" NOT NULL,
    "correctionStatus" public."AssignmentCorrectionStatus" DEFAULT 'NONE'::public."AssignmentCorrectionStatus" NOT NULL,
    "attemptCount" integer DEFAULT 0 NOT NULL,
    "originalAttemptCount" integer DEFAULT 0 NOT NULL,
    "correctionAttemptCount" integer DEFAULT 0 NOT NULL,
    "bestScore" integer,
    "bestVerdict" text,
    "originalScore" integer,
    "correctionScore" integer,
    "finalScore" integer,
    "firstSubmissionId" integer,
    "bestSubmissionId" integer,
    "latestSubmissionId" integer,
    "targetMetAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "manualCompletionVersion" integer DEFAULT 0 NOT NULL,
    "manualCompletedAt" timestamp(3) without time zone,
    "manualCompletedByUserId" integer,
    "manualCompletionReason" text,
    "firstSubmittedAt" timestamp(3) without time zone,
    "lastSubmittedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "AssignmentProblemProgress_attempts_check" CHECK ((("attemptCount" >= 0) AND ("originalAttemptCount" >= 0) AND ("correctionAttemptCount" >= 0)))
);


--
-- Name: AssignmentProblem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentProblem_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentProblem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentProblem_id_seq" OWNED BY public."AssignmentProblem".id;


--
-- Name: AssignmentRecipient; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentRecipient" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "userId" integer NOT NULL,
    "membershipId" integer NOT NULL,
    source text DEFAULT 'snapshot'::text NOT NULL,
    status public."AssignmentRecipientStatus" DEFAULT 'ASSIGNED'::public."AssignmentRecipientStatus" NOT NULL,
    "assignedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "dueAtEffective" timestamp(3) without time zone NOT NULL,
    "closeAtEffective" timestamp(3) without time zone NOT NULL,
    "exemptReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "AssignmentRecipient_timeline_check" CHECK (("dueAtEffective" <= "closeAtEffective"))
);


--
-- Name: AssignmentRecipientOverride; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentRecipientOverride" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "recipientId" integer NOT NULL,
    "dueAt" timestamp(3) without time zone,
    "closeAt" timestamp(3) without time zone,
    "latePolicy" public."AssignmentLatePolicy",
    "correctionPolicy" public."AssignmentCorrectionPolicy",
    reason text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "revokedAt" timestamp(3) without time zone,
    CONSTRAINT "AssignmentRecipientOverride_timeline_check" CHECK ((("dueAt" IS NULL) OR ("closeAt" IS NULL) OR ("dueAt" <= "closeAt")))
);


--
-- Name: AssignmentRecipientOverride_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentRecipientOverride_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentRecipientOverride_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentRecipientOverride_id_seq" OWNED BY public."AssignmentRecipientOverride".id;


--
-- Name: AssignmentRecipient_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentRecipient_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentRecipient_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentRecipient_id_seq" OWNED BY public."AssignmentRecipient".id;


--
-- Name: AssignmentScoreAdjustment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AssignmentScoreAdjustment" (
    id integer NOT NULL,
    "assignmentId" integer NOT NULL,
    "assignmentProblemId" integer,
    "recipientId" integer NOT NULL,
    delta integer NOT NULL,
    reason text NOT NULL,
    "createdBy" text NOT NULL,
    "reversedAdjustmentId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AssignmentScoreAdjustment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."AssignmentScoreAdjustment_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: AssignmentScoreAdjustment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."AssignmentScoreAdjustment_id_seq" OWNED BY public."AssignmentScoreAdjustment".id;


--
-- Name: Assignment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Assignment_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Assignment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Assignment_id_seq" OWNED BY public."Assignment".id;


--
-- Name: BlobObject; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlobObject" (
    id integer NOT NULL,
    sha256 text NOT NULL,
    size bigint NOT NULL,
    "storageKey" text NOT NULL,
    "storageTier" text DEFAULT 'hot'::text NOT NULL,
    "contentType" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deleteAfter" timestamp(3) without time zone
);


--
-- Name: BlobObject_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlobObject_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlobObject_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlobObject_id_seq" OWNED BY public."BlobObject".id;


--
-- Name: BlobReference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlobReference" (
    id text NOT NULL,
    "blobId" integer NOT NULL,
    "ownerType" text NOT NULL,
    "ownerId" text NOT NULL,
    role text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogBookmark; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogBookmark" (
    "postId" integer NOT NULL,
    "userId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogComment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogComment" (
    id integer NOT NULL,
    "postId" integer NOT NULL,
    "authorUserId" integer NOT NULL,
    "parentId" integer,
    content text NOT NULL,
    status text DEFAULT 'visible'::text NOT NULL,
    "editedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogComment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogComment_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogComment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogComment_id_seq" OWNED BY public."BlogComment".id;


--
-- Name: BlogFeature; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogFeature" (
    id integer NOT NULL,
    "postId" integer NOT NULL,
    "createdByUserId" integer NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    reason text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "retiredAt" timestamp(3) without time zone
);


--
-- Name: BlogFeature_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogFeature_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogFeature_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogFeature_id_seq" OWNED BY public."BlogFeature".id;


--
-- Name: BlogPost; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogPost" (
    id integer NOT NULL,
    "authorUserId" integer NOT NULL,
    "organizationId" integer,
    type public."BlogPostType" DEFAULT 'ARTICLE'::public."BlogPostType" NOT NULL,
    slug text NOT NULL,
    status public."BlogPostStatus" DEFAULT 'DRAFT'::public."BlogPostStatus" NOT NULL,
    visibility public."BlogVisibility" DEFAULT 'PRIVATE'::public."BlogVisibility" NOT NULL,
    "currentVersionId" integer,
    "publishedAt" timestamp(3) without time zone,
    "archivedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: BlogPostDraft; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogPostDraft" (
    "postId" integer NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    title text NOT NULL,
    summary text,
    "contentMarkdown" text NOT NULL,
    "references" jsonb NOT NULL,
    classification jsonb DEFAULT '{}'::jsonb NOT NULL,
    "baseVersionId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "BlogPostDraft_classification_object_check" CHECK ((jsonb_typeof(classification) = 'object'::text)),
    CONSTRAINT "BlogPostDraft_references_array_check" CHECK ((jsonb_typeof("references") = 'array'::text)),
    CONSTRAINT "BlogPostDraft_revision_check" CHECK ((revision > 0))
);


--
-- Name: BlogPostTag; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogPostTag" (
    "postId" integer NOT NULL,
    "tagId" integer NOT NULL,
    "addedByUserId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogPostVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogPostVersion" (
    id integer NOT NULL,
    "postId" integer NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    summary text,
    "contentMarkdown" text NOT NULL,
    "contentHash" text NOT NULL,
    "sourceVersionId" integer,
    status public."BlogPostVersionStatus" DEFAULT 'CURRENT'::public."BlogPostVersionStatus" NOT NULL,
    visibility public."BlogVisibility" NOT NULL,
    "organizationIdSnapshot" text,
    "classificationSnapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "createdByUserId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "publishedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BlogPostVersion_version_check" CHECK ((version > 0))
);


--
-- Name: BlogPostVersion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogPostVersion_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogPostVersion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogPostVersion_id_seq" OWNED BY public."BlogPostVersion".id;


--
-- Name: BlogPost_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogPost_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogPost_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogPost_id_seq" OWNED BY public."BlogPost".id;


--
-- Name: BlogReaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogReaction" (
    "postId" integer NOT NULL,
    "userId" integer NOT NULL,
    type text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogReference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogReference" (
    id text NOT NULL,
    "postVersionId" integer NOT NULL,
    ordinal integer NOT NULL,
    "referenceType" public."BlogReferenceType" NOT NULL,
    "referenceId" text NOT NULL,
    "referenceVersionId" text,
    "relationType" public."BlogReferenceRelationType" DEFAULT 'MENTION'::public."BlogReferenceRelationType" NOT NULL,
    "displayMode" public."BlogReferenceDisplayMode" DEFAULT 'CARD'::public."BlogReferenceDisplayMode" NOT NULL,
    "positionKey" text,
    "snapshotData" jsonb NOT NULL,
    "accessMode" public."BlogVisibility" NOT NULL,
    status public."BlogReferenceStatus" DEFAULT 'CURRENT'::public."BlogReferenceStatus" NOT NULL,
    "problemId" integer,
    "solutionVersionId" integer,
    "contestId" integer,
    "standingSnapshotId" integer,
    "ratingChangeId" integer,
    "submissionSnapshotId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BlogReference_ordinal_check" CHECK ((ordinal >= 0)),
    CONSTRAINT "BlogReference_target_shape_check" CHECK (((("referenceType" = 'PROBLEM'::public."BlogReferenceType") AND ("problemId" IS NOT NULL) AND ("solutionVersionId" IS NULL) AND ("contestId" IS NULL) AND ("standingSnapshotId" IS NULL) AND ("ratingChangeId" IS NULL) AND ("submissionSnapshotId" IS NULL)) OR (("referenceType" = 'SOLUTION_VERSION'::public."BlogReferenceType") AND ("problemId" IS NULL) AND ("solutionVersionId" IS NOT NULL) AND ("contestId" IS NULL) AND ("standingSnapshotId" IS NULL) AND ("ratingChangeId" IS NULL) AND ("submissionSnapshotId" IS NULL)) OR (("referenceType" = 'CONTEST_STANDING'::public."BlogReferenceType") AND ("problemId" IS NULL) AND ("solutionVersionId" IS NULL) AND ("contestId" IS NOT NULL) AND ("standingSnapshotId" IS NOT NULL) AND ("ratingChangeId" IS NULL) AND ("submissionSnapshotId" IS NULL)) OR (("referenceType" = 'RATING_CHANGE'::public."BlogReferenceType") AND ("problemId" IS NULL) AND ("solutionVersionId" IS NULL) AND ("contestId" IS NOT NULL) AND ("standingSnapshotId" IS NULL) AND ("ratingChangeId" IS NOT NULL) AND ("submissionSnapshotId" IS NULL)) OR (("referenceType" = 'SUBMISSION_SNAPSHOT'::public."BlogReferenceType") AND ("problemId" IS NULL) AND ("solutionVersionId" IS NULL) AND ("contestId" IS NULL) AND ("standingSnapshotId" IS NULL) AND ("ratingChangeId" IS NULL) AND ("submissionSnapshotId" IS NOT NULL))))
);


--
-- Name: BlogReport; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogReport" (
    id integer NOT NULL,
    "postId" integer NOT NULL,
    "commentId" integer,
    "reporterUserId" integer NOT NULL,
    reason text NOT NULL,
    details text,
    "evidenceSnapshot" jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "reviewedByUserId" integer,
    "reviewedAt" timestamp(3) without time zone,
    "resolutionNote" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogReport_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogReport_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogReport_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogReport_id_seq" OWNED BY public."BlogReport".id;


--
-- Name: BlogSeries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogSeries" (
    id integer NOT NULL,
    "ownerUserId" integer NOT NULL,
    "organizationId" integer,
    "scopeKey" text NOT NULL,
    "normalizedKey" text NOT NULL,
    title text NOT NULL,
    description text,
    visibility public."BlogVisibility" DEFAULT 'PRIVATE'::public."BlogVisibility" NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "archivedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "BlogSeries_revision_check" CHECK ((revision > 0)),
    CONSTRAINT "BlogSeries_scope_check" CHECK (((("organizationId" IS NULL) AND ("scopeKey" = ('user:'::text || "ownerUserId"))) OR (("organizationId" IS NOT NULL) AND ("scopeKey" = ('organization:'::text || "organizationId")))))
);


--
-- Name: BlogSeriesEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogSeriesEntry" (
    "seriesId" integer NOT NULL,
    "postId" integer NOT NULL,
    "orderIndex" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BlogSeriesEntry_order_check" CHECK (("orderIndex" >= 0))
);


--
-- Name: BlogSeries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogSeries_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogSeries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogSeries_id_seq" OWNED BY public."BlogSeries".id;


--
-- Name: BlogSubmissionSnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogSubmissionSnapshot" (
    id integer NOT NULL,
    "submissionId" integer NOT NULL,
    "ownerUserId" integer NOT NULL,
    visibility public."BlogVisibility" DEFAULT 'PRIVATE'::public."BlogVisibility" NOT NULL,
    "includeCode" boolean DEFAULT false NOT NULL,
    "sourcePlatform" text NOT NULL,
    "sourceProblemId" text NOT NULL,
    "problemTitle" text,
    result text NOT NULL,
    score integer,
    "timeUsed" integer,
    "memoryUsed" integer,
    language text NOT NULL,
    "inputFilename" text,
    "outputFilename" text,
    code text,
    "submittedAt" timestamp(3) without time zone NOT NULL,
    "contentHash" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BlogSubmissionSnapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogSubmissionSnapshot_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogSubmissionSnapshot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogSubmissionSnapshot_id_seq" OWNED BY public."BlogSubmissionSnapshot".id;


--
-- Name: BlogTag; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BlogTag" (
    id integer NOT NULL,
    kind public."BlogTagKind" NOT NULL,
    "scopeKey" text NOT NULL,
    "ownerUserId" integer,
    name text NOT NULL,
    "normalizedKey" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "BlogTag_owner_shape_check" CHECK ((((kind = 'SYSTEM'::public."BlogTagKind") AND ("ownerUserId" IS NULL) AND ("scopeKey" = 'system'::text)) OR ((kind = 'USER'::public."BlogTagKind") AND ("ownerUserId" IS NOT NULL) AND ("scopeKey" = ('user:'::text || "ownerUserId")))))
);


--
-- Name: BlogTag_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."BlogTag_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: BlogTag_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."BlogTag_id_seq" OWNED BY public."BlogTag".id;


--
-- Name: BugCategory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BugCategory" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    weight integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: CanonicalSelectionRun; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CanonicalSelectionRun" (
    id integer NOT NULL,
    "problemId" text NOT NULL,
    "baseGraphHash" text NOT NULL,
    "corpusRevisionId" text,
    "policyRevision" integer NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    mode text DEFAULT 'observe'::text NOT NULL,
    "baselineQuality" double precision DEFAULT 0 NOT NULL,
    "candidateQuality" double precision DEFAULT 0 NOT NULL,
    "qualityDelta" double precision DEFAULT 0 NOT NULL,
    "holdoutRegressed" boolean DEFAULT false NOT NULL,
    "selectedCandidateIds" jsonb,
    "promotedGraphHash" text,
    "publishReason" text,
    "errorCode" text,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "finishedAt" timestamp(3) without time zone
);


--
-- Name: CanonicalSelectionRun_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."CanonicalSelectionRun_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: CanonicalSelectionRun_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."CanonicalSelectionRun_id_seq" OWNED BY public."CanonicalSelectionRun".id;


--
-- Name: CaritsAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CaritsAccount" (
    id integer NOT NULL,
    "ownerType" public."CaritsAccountOwnerType" NOT NULL,
    "userId" integer,
    "organizationId" integer,
    "systemKey" text,
    balance bigint DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "CaritsAccount_owner_shape_check" CHECK (((("ownerType" = 'USER'::public."CaritsAccountOwnerType") AND ("userId" IS NOT NULL) AND ("organizationId" IS NULL) AND ("systemKey" IS NULL)) OR (("ownerType" = 'ORGANIZATION'::public."CaritsAccountOwnerType") AND ("userId" IS NULL) AND ("organizationId" IS NOT NULL) AND ("systemKey" IS NULL)) OR (("ownerType" = 'SYSTEM'::public."CaritsAccountOwnerType") AND ("userId" IS NULL) AND ("organizationId" IS NULL) AND ("systemKey" IS NOT NULL))))
);


--
-- Name: CaritsAccount_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."CaritsAccount_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: CaritsAccount_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."CaritsAccount_id_seq" OWNED BY public."CaritsAccount".id;


--
-- Name: CaritsLedgerEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CaritsLedgerEntry" (
    id text NOT NULL,
    "transactionId" integer NOT NULL,
    "accountId" integer NOT NULL,
    amount bigint NOT NULL,
    "balanceAfter" bigint NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: CaritsTransaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CaritsTransaction" (
    id integer NOT NULL,
    type text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    "idempotencyKey" text NOT NULL,
    "requestFingerprint" text,
    "referenceType" text,
    "referenceId" text,
    "operatorUserId" integer,
    "organizationId" integer,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "postedAt" timestamp(3) without time zone
);


--
-- Name: CaritsTransaction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."CaritsTransaction_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: CaritsTransaction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."CaritsTransaction_id_seq" OWNED BY public."CaritsTransaction".id;


--
-- Name: ChatMaintenanceCursor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatMaintenanceCursor" (
    name text NOT NULL,
    cursor text,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ChatPrivacySetting; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatPrivacySetting" (
    "userId" integer NOT NULL,
    "allowExactUsernameDiscovery" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ChatReport; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatReport" (
    id integer NOT NULL,
    "conversationId" integer NOT NULL,
    "messageId" integer,
    "reporterUserId" integer NOT NULL,
    "targetUserId" integer NOT NULL,
    reason text NOT NULL,
    details text,
    "evidenceSnapshot" jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "reviewedByUserId" integer,
    "reviewedAt" timestamp(3) without time zone,
    "resolutionNote" text,
    "evidenceHoldUntil" timestamp(3) without time zone,
    "evidenceReleasedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ChatReport_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ChatReport_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ChatReport_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ChatReport_id_seq" OWNED BY public."ChatReport".id;


--
-- Name: ChatSticker; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatSticker" (
    id integer NOT NULL,
    "packId" integer NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    "assetBlobId" integer NOT NULL,
    "posterBlobId" integer NOT NULL,
    "mimeType" text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    "frameCount" integer DEFAULT 1 NOT NULL,
    "durationMs" integer DEFAULT 0 NOT NULL,
    sha256 text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ChatSticker_animation_check" CHECK (((("frameCount" >= 1) AND ("frameCount" <= 120)) AND (("durationMs" >= 0) AND ("durationMs" <= 8000)))),
    CONSTRAINT "ChatSticker_dimensions_check" CHECK ((((width >= 1) AND (width <= 512)) AND ((height >= 1) AND (height <= 512)))),
    CONSTRAINT "ChatSticker_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text])))
);


--
-- Name: ChatStickerImport; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatStickerImport" (
    id integer NOT NULL,
    "uploadedByUserId" integer NOT NULL,
    status text DEFAULT 'staged'::text NOT NULL,
    "reportHash" text NOT NULL,
    manifest jsonb NOT NULL,
    report jsonb NOT NULL,
    "publishedPackId" integer,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ChatStickerImport_status_check" CHECK ((status = ANY (ARRAY['staged'::text, 'published'::text, 'failed'::text, 'expired'::text])))
);


--
-- Name: ChatStickerImport_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ChatStickerImport_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ChatStickerImport_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ChatStickerImport_id_seq" OWNED BY public."ChatStickerImport".id;


--
-- Name: ChatStickerPack; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatStickerPack" (
    id integer NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    version integer NOT NULL,
    status text DEFAULT 'staged'::text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdByUserId" integer NOT NULL,
    "publishedAt" timestamp(3) without time zone,
    "retiredAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ChatStickerPack_status_check" CHECK ((status = ANY (ARRAY['staged'::text, 'active'::text, 'retired'::text])))
);


--
-- Name: ChatStickerPack_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ChatStickerPack_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ChatStickerPack_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ChatStickerPack_id_seq" OWNED BY public."ChatStickerPack".id;


--
-- Name: ChatSticker_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ChatSticker_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ChatSticker_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ChatSticker_id_seq" OWNED BY public."ChatSticker".id;


--
-- Name: ChatUserEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ChatUserEvent" (
    id bigint NOT NULL,
    "userId" integer NOT NULL,
    "eventType" text NOT NULL,
    "conversationId" text,
    "messageId" text,
    payload jsonb,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ChatUserEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ChatUserEvent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ChatUserEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ChatUserEvent_id_seq" OWNED BY public."ChatUserEvent".id;


--
-- Name: Contest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Contest" (
    id integer NOT NULL,
    "publicId" integer NOT NULL,
    "createdBy" text,
    "organizationId" integer,
    title text NOT NULL,
    description text,
    "contestDate" timestamp(3) without time zone NOT NULL,
    "startAt" timestamp(3) without time zone,
    "endAt" timestamp(3) without time zone,
    format text,
    "statusRevision" integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'upcoming'::text NOT NULL,
    type text DEFAULT 'mock'::text NOT NULL,
    "teamId" integer,
    "countRating" boolean DEFAULT false NOT NULL,
    scope text DEFAULT 'public'::text NOT NULL,
    "problemIdVisible" boolean DEFAULT false NOT NULL,
    "solutionVisible" boolean DEFAULT false NOT NULL,
    "includeAdminInRanking" boolean DEFAULT false NOT NULL,
    "finalizationStatus" public."ContestFinalizationStatus" DEFAULT 'LIVE'::public."ContestFinalizationStatus" NOT NULL,
    "finalizedStandingId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestInvitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestInvitation" (
    id text NOT NULL,
    "contestId" integer NOT NULL,
    "inviteeUserId" integer NOT NULL,
    "invitedBy" integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "acceptedAt" timestamp(3) without time zone,
    "rejectedAt" timestamp(3) without time zone,
    "cancelledAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestParticipant; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestParticipant" (
    id text NOT NULL,
    "contestId" integer NOT NULL,
    "userId" text NOT NULL,
    "userType" text NOT NULL,
    "joinedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "organizationIdSnapshot" text,
    "ratingStatus" public."RatingParticipantStatus" DEFAULT 'REGISTERED'::public."RatingParticipantStatus" NOT NULL,
    "ratingDisposition" public."RatingParticipantDisposition" DEFAULT 'NORMAL'::public."RatingParticipantDisposition" NOT NULL,
    "ratingDispositionReason" text,
    "ratingDispositionBy" text,
    "ratingDispositionAt" timestamp(3) without time zone,
    "firstSubmissionAt" timestamp(3) without time zone,
    "ratingLockedAt" timestamp(3) without time zone,
    "accessStatus" text DEFAULT 'active'::text NOT NULL,
    "accessSource" text DEFAULT 'legacy'::text NOT NULL,
    "accessRevokedAt" timestamp(3) without time zone
);


--
-- Name: ContestProblem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestProblem" (
    id integer NOT NULL,
    "contestId" integer NOT NULL,
    "canonicalProblemId" integer,
    "testSetSlot" public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "testSetGraphHash" text,
    "testSetJudgeConfigHash" text,
    "testSetFencingToken" integer,
    "testSetReaderId" integer,
    "orderIndex" integer NOT NULL,
    alias text,
    title text,
    description text,
    "ojName" text,
    "problemId" text,
    "isCustom" boolean DEFAULT false NOT NULL,
    difficulty text,
    points integer,
    "statementType" text DEFAULT 'none'::text NOT NULL,
    "statementMarkdown" text,
    "solutionType" text DEFAULT 'none'::text NOT NULL,
    "solutionMarkdown" text,
    "solutionVisible" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestProblemScore; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestProblemScore" (
    id text NOT NULL,
    "contestId" integer NOT NULL,
    "problemId" integer NOT NULL,
    "studentProfileId" integer NOT NULL,
    "studentNameSnapshot" text NOT NULL,
    "usernameSnapshot" text NOT NULL,
    score double precision,
    note text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestProblem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContestProblem_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContestProblem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContestProblem_id_seq" OWNED BY public."ContestProblem".id;


--
-- Name: ContestRecord; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestRecord" (
    id text NOT NULL,
    "canonicalContestId" integer,
    "userId" text NOT NULL,
    "userType" text NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestResource; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestResource" (
    id integer NOT NULL,
    "contestId" integer NOT NULL,
    "contestProblemId" integer,
    "fileName" text NOT NULL,
    "fileType" text NOT NULL,
    "fileFormat" text DEFAULT 'pdf'::text NOT NULL,
    "fileUrl" text NOT NULL,
    "visibleRoles" text DEFAULT 'all'::text NOT NULL,
    "uploadedBy" text NOT NULL,
    "uploadedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestResource_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContestResource_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContestResource_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContestResource_id_seq" OWNED BY public."ContestResource".id;


--
-- Name: ContestResult; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestResult" (
    id text NOT NULL,
    "contestId" integer NOT NULL,
    "studentProfileId" integer NOT NULL,
    "studentNameSnapshot" text NOT NULL,
    "usernameSnapshot" text NOT NULL,
    rank integer,
    score double precision,
    "ratingBefore" integer NOT NULL,
    "ratingAfter" integer NOT NULL,
    "ratingChange" integer NOT NULL,
    note text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestStandingEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestStandingEntry" (
    id text NOT NULL,
    "snapshotId" integer NOT NULL,
    "userId" integer NOT NULL,
    "organizationIdSnapshot" text,
    rank integer NOT NULL,
    "ratingTieGroup" text NOT NULL,
    "totalScore" numeric(14,4),
    "solvedCount" integer,
    "penaltySeconds" integer,
    "lastAcceptedAt" timestamp(3) without time zone,
    "fullScoreCount" integer,
    "ratingEligible" boolean DEFAULT true NOT NULL,
    "participantDisposition" public."RatingParticipantDisposition" DEFAULT 'NORMAL'::public."RatingParticipantDisposition" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ContestStandingSnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestStandingSnapshot" (
    id integer NOT NULL,
    "contestId" integer NOT NULL,
    revision integer NOT NULL,
    "scoringMode" public."RatingTrack" NOT NULL,
    "rulesHash" text NOT NULL,
    status public."StandingSnapshotStatus" DEFAULT 'BUILDING'::public."StandingSnapshotStatus" NOT NULL,
    "inputHash" text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "finalizedAt" timestamp(3) without time zone,
    "supersededAt" timestamp(3) without time zone
);


--
-- Name: ContestStandingSnapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContestStandingSnapshot_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContestStandingSnapshot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContestStandingSnapshot_id_seq" OWNED BY public."ContestStandingSnapshot".id;


--
-- Name: ContestUserProblemStatus; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContestUserProblemStatus" (
    id text NOT NULL,
    "contestId" integer NOT NULL,
    "userId" integer NOT NULL,
    "contestProblemId" integer NOT NULL,
    "bestScore" integer,
    "bestResult" text,
    "attemptCount" integer DEFAULT 0 NOT NULL,
    "acAt" timestamp(3) without time zone,
    "frozenScore" integer,
    "frozenResult" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Contest_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Contest_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Contest_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Contest_id_seq" OWNED BY public."Contest".id;


--
-- Name: Contest_publicId_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Contest_publicId_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Contest_publicId_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Contest_publicId_seq" OWNED BY public."Contest"."publicId";


--
-- Name: ContributionEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContributionEvent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContributionEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContributionEvent_id_seq" OWNED BY public."ContributionEvent".id;


--
-- Name: ContributionProject; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ContributionProject" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    name text NOT NULL,
    description text,
    "resourceType" text,
    "resourceId" text,
    status text DEFAULT 'active'::text NOT NULL,
    "createdByMembershipId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) without time zone
);


--
-- Name: ContributionProject_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContributionProject_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContributionProject_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContributionProject_id_seq" OWNED BY public."ContributionProject".id;


--
-- Name: ContributionRewardDelivery_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ContributionRewardDelivery_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ContributionRewardDelivery_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ContributionRewardDelivery_id_seq" OWNED BY public."ContributionRewardDelivery".id;


--
-- Name: DataEntitlement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DataEntitlement" (
    id text NOT NULL,
    "purchaseId" integer NOT NULL,
    "problemId" integer NOT NULL,
    "buyerUserId" integer NOT NULL,
    "buyerOrganizationId" integer,
    "contestId" integer,
    "licenseType" public."DataLicenseType" NOT NULL,
    "downloadAllowed" boolean DEFAULT true NOT NULL,
    "importAllowed" boolean DEFAULT true NOT NULL,
    "updatesUntil" timestamp(3) without time zone,
    "revokedAt" timestamp(3) without time zone,
    "revokeReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "DataEntitlement_scope_check" CHECK (((("licenseType" = 'PERSONAL'::public."DataLicenseType") AND ("buyerOrganizationId" IS NULL) AND ("contestId" IS NULL)) OR (("licenseType" = 'ORGANIZATION'::public."DataLicenseType") AND ("buyerOrganizationId" IS NOT NULL) AND ("contestId" IS NULL)) OR (("licenseType" = 'CONTEST'::public."DataLicenseType") AND ("contestId" IS NOT NULL))))
);


--
-- Name: DataProduct; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DataProduct" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "graphHash" text NOT NULL,
    "qualitySnapshotId" integer NOT NULL,
    "sellerType" public."DataProductSellerType" NOT NULL,
    "sellerUserId" integer NOT NULL,
    "sellerOrganizationId" integer,
    grade public."DataProductGrade" NOT NULL,
    "updatePolicy" public."DataProductUpdatePolicy" DEFAULT 'SNAPSHOT'::public."DataProductUpdatePolicy" NOT NULL,
    status public."DataProductStatus" DEFAULT 'ACTIVE'::public."DataProductStatus" NOT NULL,
    includes jsonb NOT NULL,
    "publishedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "suspendedAt" timestamp(3) without time zone,
    "suspensionReason" text,
    "suspensionIncidentId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "DataProduct_seller_scope_check" CHECK (((("sellerType" = 'USER'::public."DataProductSellerType") AND ("sellerOrganizationId" IS NULL)) OR (("sellerType" = 'ORGANIZATION'::public."DataProductSellerType") AND ("sellerOrganizationId" IS NOT NULL))))
);


--
-- Name: DataProductPrice; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DataProductPrice" (
    id integer NOT NULL,
    "dataProductId" integer NOT NULL,
    "licenseType" public."DataLicenseType" NOT NULL,
    "amountCarits" bigint NOT NULL,
    "pricingVersion" integer DEFAULT 1 NOT NULL,
    "pricingEvidence" jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "DataProductPrice_positive_amount_check" CHECK (("amountCarits" > 0))
);


--
-- Name: DataProductPrice_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DataProductPrice_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DataProductPrice_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DataProductPrice_id_seq" OWNED BY public."DataProductPrice".id;


--
-- Name: DataProduct_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DataProduct_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DataProduct_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DataProduct_id_seq" OWNED BY public."DataProduct".id;


--
-- Name: DataPurchase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DataPurchase" (
    id integer NOT NULL,
    "dataProductId" integer NOT NULL,
    "priceId" integer NOT NULL,
    "buyerUserId" integer NOT NULL,
    "buyerOrganizationId" integer,
    "contestId" integer,
    "licenseType" public."DataLicenseType" NOT NULL,
    "purchasedGraphHash" text NOT NULL,
    "qualitySnapshotId" integer NOT NULL,
    "amountCarits" bigint NOT NULL,
    status public."DataPurchaseStatus" DEFAULT 'POSTED'::public."DataPurchaseStatus" NOT NULL,
    "idempotencyKey" text NOT NULL,
    "requestFingerprint" text NOT NULL,
    "caritsTransactionId" integer NOT NULL,
    "qualityCertificateSnapshot" jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "DataPurchase_positive_amount_check" CHECK (("amountCarits" > 0)),
    CONSTRAINT "DataPurchase_scope_check" CHECK (((("licenseType" = 'PERSONAL'::public."DataLicenseType") AND ("buyerOrganizationId" IS NULL) AND ("contestId" IS NULL)) OR (("licenseType" = 'ORGANIZATION'::public."DataLicenseType") AND ("buyerOrganizationId" IS NOT NULL) AND ("contestId" IS NULL)) OR (("licenseType" = 'CONTEST'::public."DataLicenseType") AND ("contestId" IS NOT NULL))))
);


--
-- Name: DataPurchase_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DataPurchase_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DataPurchase_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DataPurchase_id_seq" OWNED BY public."DataPurchase".id;


--
-- Name: DirectConversation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DirectConversation" (
    id integer NOT NULL,
    "userLowId" integer NOT NULL,
    "userHighId" integer NOT NULL,
    "lastMessageSeq" integer DEFAULT 0 NOT NULL,
    "lastMessagePreview" text,
    "lastMessageAt" timestamp(3) without time zone,
    "lastActivityAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "DirectConversation_ordered_users" CHECK (("userLowId" < "userHighId"))
);


--
-- Name: DirectConversationMember; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DirectConversationMember" (
    id text NOT NULL,
    "conversationId" integer NOT NULL,
    "userId" integer NOT NULL,
    "lastReadSeq" integer DEFAULT 0 NOT NULL,
    "unreadCount" integer DEFAULT 0 NOT NULL,
    "archivedAt" timestamp(3) without time zone,
    "mutedUntil" timestamp(3) without time zone,
    "clearedThroughSeq" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: DirectConversation_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DirectConversation_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DirectConversation_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DirectConversation_id_seq" OWNED BY public."DirectConversation".id;


--
-- Name: DirectMessage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DirectMessage" (
    id integer NOT NULL,
    "conversationId" integer NOT NULL,
    "senderUserId" integer NOT NULL,
    "clientMessageId" text NOT NULL,
    seq integer NOT NULL,
    content text NOT NULL,
    "messageType" text DEFAULT 'text'::text NOT NULL,
    "stickerId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "DirectMessage_type_check" CHECK (((("messageType" = 'text'::text) AND ("stickerId" IS NULL)) OR (("messageType" = 'sticker'::text) AND ("stickerId" IS NOT NULL))))
);


--
-- Name: DirectMessage_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DirectMessage_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: DirectMessage_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DirectMessage_id_seq" OWNED BY public."DirectMessage".id;


--
-- Name: EvaluationCreditAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EvaluationCreditAccount" (
    id integer NOT NULL,
    "subjectType" text NOT NULL,
    "subjectId" text NOT NULL,
    "periodStart" timestamp(3) without time zone NOT NULL,
    "limitCredits" integer NOT NULL,
    "availableCredits" integer NOT NULL,
    "reservedCredits" integer DEFAULT 0 NOT NULL,
    "consumedCredits" integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: EvaluationCreditAccount_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."EvaluationCreditAccount_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: EvaluationCreditAccount_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."EvaluationCreditAccount_id_seq" OWNED BY public."EvaluationCreditAccount".id;


--
-- Name: EvaluationCreditLedgerEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EvaluationCreditLedgerEntry" (
    id integer NOT NULL,
    "accountId" integer NOT NULL,
    type text NOT NULL,
    amount integer NOT NULL,
    "idempotencyKey" text NOT NULL,
    "taskType" text NOT NULL,
    "taskId" text NOT NULL,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: EvaluationCreditLedgerEntry_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."EvaluationCreditLedgerEntry_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: EvaluationCreditLedgerEntry_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."EvaluationCreditLedgerEntry_id_seq" OWNED BY public."EvaluationCreditLedgerEntry".id;


--
-- Name: EvaluationCreditReservation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EvaluationCreditReservation" (
    id text NOT NULL,
    "userId" integer NOT NULL,
    "taskType" text NOT NULL,
    "taskId" text NOT NULL,
    "periodStart" timestamp(3) without time zone NOT NULL,
    "freeAccountId" integer NOT NULL,
    "platformAccountId" integer NOT NULL,
    "walletId" integer,
    "freeReserved" integer DEFAULT 0 NOT NULL,
    "paidReserved" integer DEFAULT 0 NOT NULL,
    "platformReserved" integer NOT NULL,
    "actualCredits" integer,
    status text DEFAULT 'reserved'::text NOT NULL,
    "idempotencyKey" text NOT NULL,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "settledAt" timestamp(3) without time zone,
    CONSTRAINT "EvaluationCreditReservation_shape_check" CHECK ((("freeReserved" >= 0) AND ("paidReserved" >= 0) AND ("platformReserved" >= 0) AND ("platformReserved" = ("freeReserved" + "paidReserved"))))
);


--
-- Name: EvaluationCreditWallet; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EvaluationCreditWallet" (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "availableCredits" integer DEFAULT 0 NOT NULL,
    "reservedCredits" integer DEFAULT 0 NOT NULL,
    "consumedCredits" bigint DEFAULT 0 NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "EvaluationCreditWallet_nonnegative_check" CHECK ((("availableCredits" >= 0) AND ("reservedCredits" >= 0) AND ("consumedCredits" >= 0)))
);


--
-- Name: EvaluationCreditWalletEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."EvaluationCreditWalletEntry" (
    id integer NOT NULL,
    "walletId" integer NOT NULL,
    type text NOT NULL,
    amount integer NOT NULL,
    "balanceAfter" integer NOT NULL,
    "idempotencyKey" text NOT NULL,
    "referenceType" text NOT NULL,
    "referenceId" text NOT NULL,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: EvaluationCreditWalletEntry_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."EvaluationCreditWalletEntry_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: EvaluationCreditWalletEntry_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."EvaluationCreditWalletEntry_id_seq" OWNED BY public."EvaluationCreditWalletEntry".id;


--
-- Name: EvaluationCreditWallet_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."EvaluationCreditWallet_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: EvaluationCreditWallet_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."EvaluationCreditWallet_id_seq" OWNED BY public."EvaluationCreditWallet".id;


--
-- Name: File; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."File" (
    id integer NOT NULL,
    "storageType" text DEFAULT 'local'::text NOT NULL,
    disk text DEFAULT 'default'::text NOT NULL,
    "relativePath" text NOT NULL,
    "fileName" text NOT NULL,
    "originalName" text NOT NULL,
    "mimeType" text NOT NULL,
    "fileSize" integer NOT NULL,
    "md5Hash" text,
    "sha256Hash" text,
    "accessLevel" text DEFAULT 'private'::text NOT NULL,
    "isPublic" boolean DEFAULT false NOT NULL,
    "ownerType" text NOT NULL,
    "ownerId" text NOT NULL,
    category text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: File_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."File_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: File_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."File_id_seq" OWNED BY public."File".id;


--
-- Name: FriendRequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."FriendRequest" (
    id integer NOT NULL,
    "requesterId" integer NOT NULL,
    "addresseeId" integer NOT NULL,
    message character varying(500),
    status text DEFAULT 'pending'::text NOT NULL,
    "respondedAt" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "FriendRequest_distinct_users" CHECK (("requesterId" <> "addresseeId"))
);


--
-- Name: FriendRequest_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."FriendRequest_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: FriendRequest_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."FriendRequest_id_seq" OWNED BY public."FriendRequest".id;


--
-- Name: Friendship; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Friendship" (
    id text NOT NULL,
    "userLowId" integer NOT NULL,
    "userHighId" integer NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "acceptedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "removedAt" timestamp(3) without time zone,
    "removedById" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "Friendship_ordered_users" CHECK (("userLowId" < "userHighId"))
);


--
-- Name: JudgeAttempt_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."JudgeAttempt_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: JudgeAttempt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."JudgeAttempt" (
    "attemptNumber" integer NOT NULL,
    state public."JudgeAttemptState" DEFAULT 'QUEUED'::public."JudgeAttemptState" NOT NULL,
    "judgeId" text,
    "fencingToken" text NOT NULL,
    "leaseUntil" timestamp(3) without time zone,
    result text,
    score integer,
    cases text,
    subtasks text,
    "errorMessage" text,
    "timeUsed" integer,
    "wallTimeUsed" integer,
    "memoryUsed" integer,
    "timeoutReason" text,
    "metricSource" text,
    "queueLatencyMs" integer,
    "dispatchLatencyMs" integer,
    "compileLatencyMs" integer,
    "runLatencyMs" integer,
    "persistLatencyMs" integer,
    "totalLatencyMs" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "claimedAt" timestamp(3) without time zone,
    "startedAt" timestamp(3) without time zone,
    "finalizedAt" timestamp(3) without time zone,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "homeIdentity" jsonb,
    "executionDeadlineAt" timestamp(3) without time zone,
    id integer DEFAULT nextval('public."JudgeAttempt_id_seq"'::regclass) NOT NULL,
    "judgeRunId" integer NOT NULL,
    "retryOfAttemptId" integer,
    CONSTRAINT "JudgeAttempt_home_identity_shape" CHECK ((("homeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("homeIdentity"), false)))
);


--
-- Name: JudgeNode; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."JudgeNode" (
    "judgeId" text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    "allowStable" boolean DEFAULT true NOT NULL,
    "allowEvolving" boolean DEFAULT true NOT NULL,
    "contestEligible" boolean DEFAULT false NOT NULL,
    draining boolean DEFAULT false NOT NULL,
    connected boolean DEFAULT false NOT NULL,
    "connectionId" text,
    "runtimeVersion" text,
    "protocolVersion" integer,
    capabilities text[],
    "lastSeenAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "acceptNewProblems" boolean DEFAULT false NOT NULL,
    "budgetApprovedAt" timestamp(3) without time zone,
    "budgetApprovedBy" text,
    "capacityHealthy" boolean DEFAULT false NOT NULL,
    "capacityReportSeq" bigint DEFAULT 0 NOT NULL,
    "capacityReportedAt" timestamp(3) without time zone,
    "capacityWritable" boolean DEFAULT false NOT NULL,
    "datasetBudgetBytes" bigint,
    "effectiveJudgeSlots" integer,
    "expectedDataMount" text,
    "expectedDataVolumeId" text,
    "physicalReserveBytes" bigint,
    "processBootId" text,
    "reportedAvailableBytes" bigint,
    "reportedAvailableInodes" bigint,
    "reportedDataMount" text,
    "reportedDataVolumeId" text,
    "reportedDatasetUsedBytes" bigint,
    "reportedTotalBytes" bigint,
    "runtimeScratchReserveBytes" bigint,
    "reportedConnectionId" text,
    "reportedProcessBootId" text,
    "executionProfile" jsonb,
    CONSTRAINT "JudgeNode_capacity_bounds" CHECK ((("capacityReportSeq" >= 0) AND (("datasetBudgetBytes" IS NULL) OR ("datasetBudgetBytes" > 0)) AND (("physicalReserveBytes" IS NULL) OR ("physicalReserveBytes" >= 0)) AND (("runtimeScratchReserveBytes" IS NULL) OR ("runtimeScratchReserveBytes" > 0)) AND (("effectiveJudgeSlots" IS NULL) OR (("effectiveJudgeSlots" >= 1) AND ("effectiveJudgeSlots" <= 4096))) AND (("reportedTotalBytes" IS NULL) OR ("reportedTotalBytes" > 0)) AND (("reportedAvailableBytes" IS NULL) OR (("reportedAvailableBytes" >= 0) AND ("reportedAvailableBytes" <= "reportedTotalBytes"))) AND (("reportedDatasetUsedBytes" IS NULL) OR (("reportedDatasetUsedBytes" >= 0) AND ("reportedDatasetUsedBytes" <= "reportedTotalBytes"))) AND (("reportedAvailableInodes" IS NULL) OR ("reportedAvailableInodes" >= 0)))),
    CONSTRAINT "JudgeNode_capacity_report_shape" CHECK (((("capacityReportSeq" = 0) AND ("capacityReportedAt" IS NULL) AND ("reportedConnectionId" IS NULL) AND ("reportedProcessBootId" IS NULL) AND ("reportedDataVolumeId" IS NULL) AND ("reportedDataMount" IS NULL) AND ("reportedTotalBytes" IS NULL) AND ("reportedAvailableBytes" IS NULL) AND ("reportedDatasetUsedBytes" IS NULL) AND ("reportedAvailableInodes" IS NULL) AND (NOT "capacityHealthy") AND (NOT "capacityWritable")) OR (("capacityReportSeq" > 0) AND ("capacityReportedAt" IS NOT NULL) AND ("reportedConnectionId" IS NOT NULL) AND (length(TRIM(BOTH FROM "reportedConnectionId")) > 0) AND ("reportedProcessBootId" IS NOT NULL) AND (length(TRIM(BOTH FROM "reportedProcessBootId")) > 0) AND ("reportedDataVolumeId" IS NOT NULL) AND (length(TRIM(BOTH FROM "reportedDataVolumeId")) > 0) AND ("reportedDataMount" IS NOT NULL) AND ("reportedTotalBytes" IS NOT NULL) AND ("reportedTotalBytes" > 0) AND ("reportedAvailableBytes" IS NOT NULL) AND (("reportedAvailableBytes" >= 0) AND ("reportedAvailableBytes" <= "reportedTotalBytes")) AND ("reportedDatasetUsedBytes" IS NOT NULL) AND (("reportedDatasetUsedBytes" >= 0) AND ("reportedDatasetUsedBytes" <= "reportedTotalBytes")) AND ("reportedAvailableInodes" IS NOT NULL) AND ("reportedAvailableInodes" >= 0)))),
    CONSTRAINT "JudgeNode_new_problem_approval" CHECK (((NOT "acceptNewProblems") OR (("expectedDataVolumeId" IS NOT NULL) AND (length(TRIM(BOTH FROM "expectedDataVolumeId")) > 0) AND ("expectedDataMount" IS NOT NULL) AND ("datasetBudgetBytes" IS NOT NULL) AND ("runtimeScratchReserveBytes" IS NOT NULL) AND ("physicalReserveBytes" IS NOT NULL) AND ("effectiveJudgeSlots" IS NOT NULL) AND ("budgetApprovedBy" IS NOT NULL) AND ("budgetApprovedAt" IS NOT NULL))))
);


--
-- Name: JudgeRun_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."JudgeRun_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: JudgeRun; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."JudgeRun" (
    "submissionId" integer NOT NULL,
    "runNumber" integer NOT NULL,
    "runType" public."JudgeRunType" NOT NULL,
    status public."JudgeRunStatus" DEFAULT 'QUEUED'::public."JudgeRunStatus" NOT NULL,
    "testSetSlot" public."ProblemTestSetSlotKind",
    "testSetManifestHash" text,
    "testSetFencingToken" integer,
    "testSetGraphHash" text,
    "testSetReaderId" integer,
    "judgeConfigHash" text,
    "judgeConfigSnapshot" text,
    "inputFilename" text,
    "outputFilename" text,
    "ioAdapterVersion" integer DEFAULT 1 NOT NULL,
    "requestedBy" text,
    result text,
    score integer,
    cases text,
    subtasks text,
    "errorMessage" text,
    "timeUsed" integer,
    "wallTimeUsed" integer,
    "memoryUsed" integer,
    "timeoutReason" text,
    "metricSource" text,
    "trainingScoreGoalIndex" integer,
    "trainingScoreGoalSnapshot" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finalizedAt" timestamp(3) without time zone,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    id integer DEFAULT nextval('public."JudgeRun_id_seq"'::regclass) NOT NULL,
    "currentAttemptId" integer,
    "rejudgeBatchId" integer
);


--
-- Name: LoginLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."LoginLog" (
    "userId" integer,
    username text NOT NULL,
    "accountRoleSnapshot" text,
    result text NOT NULL,
    "failureReason" text,
    "ipAddress" text,
    "userAgent" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    id integer NOT NULL
);


--
-- Name: LoginLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."LoginLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: LoginLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."LoginLog_id_seq" OWNED BY public."LoginLog".id;


--
-- Name: Milestone; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Milestone" (
    id integer NOT NULL,
    "studentMembershipId" integer NOT NULL,
    "teacherMembershipId" integer NOT NULL,
    "studentNameSnapshot" text NOT NULL,
    "teacherNameSnapshot" text NOT NULL,
    title text NOT NULL,
    description text,
    "milestoneDate" timestamp(3) without time zone NOT NULL,
    type text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Milestone_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Milestone_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Milestone_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Milestone_id_seq" OWNED BY public."Milestone".id;


--
-- Name: OjAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OjAccount" (
    id integer NOT NULL,
    platform text NOT NULL,
    username text NOT NULL,
    password text,
    "passwordIV" text,
    cookie text,
    "cookieRaw" text,
    status text DEFAULT 'unverified'::text NOT NULL,
    "lastVerifiedAt" timestamp(3) without time zone,
    "lastErrorMessage" text,
    "loginMethod" text DEFAULT 'cookie'::text NOT NULL,
    "addedBy" text NOT NULL,
    "lastLoginAt" timestamp(3) without time zone,
    "lastLoginFailureAt" timestamp(3) without time zone,
    "lastSubmitAt" timestamp(3) without time zone,
    "lastRateLimitAt" timestamp(3) without time zone,
    "consecutiveFailures" integer DEFAULT 0 NOT NULL,
    "rateLimitCount" integer DEFAULT 0 NOT NULL,
    "totalSubmissions" integer DEFAULT 0 NOT NULL,
    "totalSubmissionErrors" integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    "maxConsecutiveFailures" integer DEFAULT 3 NOT NULL,
    "freezeDurationMinutes" integer DEFAULT 30 NOT NULL,
    "submitMaxRetries" integer DEFAULT 1 NOT NULL,
    "retryIntervalSeconds" integer DEFAULT 10 NOT NULL,
    "minSubmitIntervalSeconds" integer DEFAULT 30 NOT NULL,
    "minRequestIntervalSeconds" integer DEFAULT 3 NOT NULL,
    "maxConcurrentSubmissions" integer DEFAULT 1 NOT NULL,
    "maxConcurrentRequests" integer DEFAULT 2 NOT NULL,
    "loginFailureCooldownMinutes" integer DEFAULT 15 NOT NULL,
    "cookieValidMinutes" integer DEFAULT 3600 NOT NULL,
    "renewLoginThresholdMinutes" integer DEFAULT 10 NOT NULL,
    "reverifyIntervalMinutes" integer DEFAULT 30 NOT NULL,
    "autoVerifyIntervalMinutes" integer DEFAULT 1440 NOT NULL,
    "firstPollDelaySeconds" integer DEFAULT 5 NOT NULL,
    "pollIntervalSeconds" integer DEFAULT 5 NOT NULL,
    "maxWaitDurationMinutes" integer DEFAULT 10 NOT NULL,
    "rateLimitThreshold" integer DEFAULT 2 NOT NULL,
    "banSuspicionCooldownHours" integer DEFAULT 6 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OjAccount_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OjAccount_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OjAccount_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OjAccount_id_seq" OWNED BY public."OjAccount".id;


--
-- Name: OjFetchJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OjFetchJob" (
    id text NOT NULL,
    platform text NOT NULL,
    "problemId" text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    message text,
    "hasAttachment" boolean DEFAULT false NOT NULL,
    "attachmentStatus" text,
    "createdProblemId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OjPlatformConfig; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OjPlatformConfig" (
    platform text NOT NULL,
    cookies text,
    "lastUsedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Organization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Organization" (
    id integer NOT NULL,
    name text NOT NULL,
    type text DEFAULT 'school'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "joinPolicy" text DEFAULT 'invite_only'::text NOT NULL,
    description text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OrganizationAuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationAuditLog" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "actorUserId" text,
    "actorMembershipId" text,
    action text NOT NULL,
    "targetUserId" text,
    "sourceType" text,
    "sourceId" text,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OrganizationAuditLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationAuditLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationAuditLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationAuditLog_id_seq" OWNED BY public."OrganizationAuditLog".id;


--
-- Name: OrganizationContributionAttribution; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationContributionAttribution" (
    "contributionId" integer NOT NULL,
    "organizationId" integer NOT NULL,
    reason text NOT NULL,
    evidence jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OrganizationCreationApplication; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationCreationApplication" (
    id integer NOT NULL,
    "applicantUserId" integer NOT NULL,
    "organizationType" text DEFAULT 'school'::text NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "shortName" text,
    region text NOT NULL,
    "schoolType" text NOT NULL,
    "schoolNature" text,
    "educationSystem" text,
    "contactPerson" text,
    "contactPhone" text,
    "contactEmail" text,
    "applicantRealName" text NOT NULL,
    "applicantTitle" text,
    description text NOT NULL,
    "evidenceData" jsonb,
    status text DEFAULT 'pending'::text NOT NULL,
    "reviewedByUserId" integer,
    "reviewedAt" timestamp(3) without time zone,
    "decisionMessage" text,
    "internalReviewNote" text,
    "createdOrganizationId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "OrganizationCreationApplication_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text]))),
    CONSTRAINT "OrganizationCreationApplication_type_check" CHECK (("organizationType" = 'school'::text))
);


--
-- Name: OrganizationCreationApplication_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationCreationApplication_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationCreationApplication_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationCreationApplication_id_seq" OWNED BY public."OrganizationCreationApplication".id;


--
-- Name: OrganizationInvitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationInvitation" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "userId" integer NOT NULL,
    "memberRole" text NOT NULL,
    "relationType" text NOT NULL,
    "invitedByUserId" integer NOT NULL,
    "invitedByMembershipId" integer NOT NULL,
    "headTeacherMembershipId" integer,
    "profileData" jsonb,
    message text,
    status text DEFAULT 'pending'::text NOT NULL,
    "expiresAt" timestamp(3) without time zone,
    "respondedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OrganizationInvitation_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationInvitation_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationInvitation_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationInvitation_id_seq" OWNED BY public."OrganizationInvitation".id;


--
-- Name: OrganizationJoinApplication; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationJoinApplication" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "userId" integer NOT NULL,
    "requestedRole" text NOT NULL,
    "requestedRelationType" text NOT NULL,
    "realName" text NOT NULL,
    "profileData" jsonb,
    message text,
    status text DEFAULT 'pending'::text NOT NULL,
    "reviewedByUserId" integer,
    "reviewedByMembershipId" integer,
    "reviewedAt" timestamp(3) without time zone,
    "decisionMessage" text,
    "internalReviewNote" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OrganizationJoinApplication_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationJoinApplication_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationJoinApplication_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationJoinApplication_id_seq" OWNED BY public."OrganizationJoinApplication".id;


--
-- Name: OrganizationMembership; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationMembership" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "userId" integer NOT NULL,
    "memberRole" text NOT NULL,
    "relationType" text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "joinedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "OrganizationMembership_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'archived'::text])))
);


--
-- Name: OrganizationMembershipCapability; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationMembershipCapability" (
    "membershipId" integer NOT NULL,
    "capabilityKey" text NOT NULL,
    source text DEFAULT 'explicit'::text NOT NULL,
    "grantedBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OrganizationMembershipRole; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationMembershipRole" (
    "membershipId" integer NOT NULL,
    "roleKey" text NOT NULL,
    source text DEFAULT 'application'::text NOT NULL,
    "grantedBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: OrganizationMembership_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationMembership_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationMembership_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationMembership_id_seq" OWNED BY public."OrganizationMembership".id;


--
-- Name: OrganizationStudentProfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationStudentProfile" (
    id integer NOT NULL,
    "membershipId" integer NOT NULL,
    name text NOT NULL,
    gender text,
    "enrollmentYear" integer,
    "targetContest" text,
    "headTeacherMembershipId" integer,
    tags text,
    notes text,
    avatar text,
    rating integer DEFAULT 1200 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: OrganizationStudentProfile_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."OrganizationStudentProfile_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: OrganizationStudentProfile_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."OrganizationStudentProfile_id_seq" OWNED BY public."OrganizationStudentProfile".id;


--
-- Name: OrganizationTeacherProfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."OrganizationTeacherProfile" (
    id text NOT NULL,
    "membershipId" integer NOT NULL,
    name text NOT NULL,
    email text,
    phone text,
    avatar text,
    bio text,
    title text,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: Organization_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Organization_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Organization_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Organization_id_seq" OWNED BY public."Organization".id;


--
-- Name: PasswordResetLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PasswordResetLog" (
    id integer NOT NULL,
    "operatorRole" text NOT NULL,
    "resetMethod" text NOT NULL,
    result text NOT NULL,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "operatorId" text NOT NULL,
    "targetId" text NOT NULL
);


--
-- Name: PasswordResetLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PasswordResetLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: PasswordResetLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PasswordResetLog_id_seq" OWNED BY public."PasswordResetLog".id;


--
-- Name: PersonalProfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PersonalProfile" (
    "userId" integer NOT NULL,
    rating integer DEFAULT 1200 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: PlatformAuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PlatformAuditLog" (
    id integer NOT NULL,
    "actorUserId" integer,
    action text NOT NULL,
    "targetType" text,
    "targetId" text,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: PlatformAuditLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PlatformAuditLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: PlatformAuditLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PlatformAuditLog_id_seq" OWNED BY public."PlatformAuditLog".id;


--
-- Name: PrincipalTransferLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PrincipalTransferLog" (
    id integer NOT NULL,
    "organizationId" integer NOT NULL,
    "oldPrincipalMembershipId" integer,
    "newPrincipalMembershipId" integer NOT NULL,
    "oldPrincipalNameSnapshot" text,
    "newPrincipalNameSnapshot" text NOT NULL,
    result text NOT NULL,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "operatorId" text NOT NULL
);


--
-- Name: PrincipalTransferLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PrincipalTransferLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: PrincipalTransferLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PrincipalTransferLog_id_seq" OWNED BY public."PrincipalTransferLog".id;


--
-- Name: Problem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Problem" (
    id integer NOT NULL,
    platform text NOT NULL,
    "problemId" text NOT NULL,
    title text NOT NULL,
    description text,
    "statementType" text DEFAULT 'none'::text NOT NULL,
    "statementPdfUrl" text,
    "solutionType" text DEFAULT 'none'::text NOT NULL,
    "solutionMarkdown" text,
    "solutionPdfUrl" text,
    "solutionVisible" boolean DEFAULT false NOT NULL,
    difficulty text,
    "timeLimit" integer,
    "memoryLimit" integer,
    "judgeConfig" text,
    "problemType" text DEFAULT 'default'::text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    "ownerType" text DEFAULT 'teacher'::text NOT NULL,
    "ownerId" integer NOT NULL,
    "libraryScope" text DEFAULT 'platform'::text NOT NULL,
    "libraryKey" text DEFAULT 'platform'::text NOT NULL,
    "organizationId" integer,
    "sourceProblemId" integer,
    status text DEFAULT 'draft'::text NOT NULL,
    "publishedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "testGraphRevision" integer DEFAULT 0 NOT NULL,
    "dataContributionEnabled" boolean DEFAULT false NOT NULL,
    "allowedLanguages" text,
    "ojBindings" text
);


--
-- Name: ProblemAttachment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemAttachment" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "fileName" text NOT NULL,
    "fileSize" integer NOT NULL,
    "fileUrl" text NOT NULL,
    description text,
    "uploadedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemAttachment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemAttachment_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemAttachment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemAttachment_id_seq" OWNED BY public."ProblemAttachment".id;


--
-- Name: ProblemCandidatePolicy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemCandidatePolicy" (
    id integer NOT NULL,
    "problemId" text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "selectorMode" text DEFAULT 'auto'::text NOT NULL,
    "maxHotCandidates" integer DEFAULT 2000 NOT NULL,
    "maxHotBytes" bigint DEFAULT 1073741824 NOT NULL,
    "topK" integer DEFAULT 500 NOT NULL,
    "maxCanonicalCases" integer DEFAULT 100 NOT NULL,
    "maxOiCanonicalCases" integer DEFAULT 300 NOT NULL,
    "qualityThreshold" double precision DEFAULT 0.01 NOT NULL,
    "maxAutoPublishesPerHour" integer DEFAULT 3 NOT NULL,
    "updatedBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemCandidatePolicy_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemCandidatePolicy_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemCandidatePolicy_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemCandidatePolicy_id_seq" OWNED BY public."ProblemCandidatePolicy".id;


--
-- Name: ProblemChecker; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemChecker" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    "fileName" text NOT NULL,
    "fileSize" integer NOT NULL,
    "fileUrl" text NOT NULL,
    language text,
    "uploadedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemDataGenerationCase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemDataGenerationCase" (
    id text NOT NULL,
    "jobId" integer NOT NULL,
    "problemId" text NOT NULL,
    "orderIndex" integer NOT NULL,
    name text NOT NULL,
    args jsonb NOT NULL,
    seed text,
    status text DEFAULT 'queued'::text NOT NULL,
    "failureStage" text,
    message text,
    "inputObjectId" text,
    "outputObjectId" text,
    "inputSha256" text,
    "outputSha256" text,
    "inputSize" integer,
    "outputSize" integer,
    "inputPreview" text,
    "outputPreview" text,
    "generatorTimeMs" integer,
    "validatorTimeMs" integer,
    "standardTimeMs" integer,
    "promotedTestcaseId" text,
    "candidateId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemDataGenerationJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemDataGenerationJob" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "createdBy" text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "baseTestSetGraphHash" text,
    "baseTestSetFencingToken" integer,
    "expectedEvolvingFence" integer,
    "generatorVersionId" text,
    "standardVersionId" text NOT NULL,
    "validatorVersionId" text NOT NULL,
    config jsonb NOT NULL,
    "judgeId" text,
    "fencingToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone,
    "promotedGraphHash" text,
    "errorCode" text,
    "errorMessage" text,
    contribution boolean DEFAULT false NOT NULL,
    "targetRole" text DEFAULT 'official'::text NOT NULL,
    "reservedCredits" integer DEFAULT 0 NOT NULL,
    "contributionOrganizationId" integer,
    "testSetReaderId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "homeIdentity" jsonb,
    "executionDeadlineAt" timestamp(3) without time zone,
    CONSTRAINT "ProblemDataGenerationJob_home_identity_shape" CHECK ((("homeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("homeIdentity"), false)))
);


--
-- Name: ProblemDataGenerationJob_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemDataGenerationJob_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemDataGenerationJob_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemDataGenerationJob_id_seq" OWNED BY public."ProblemDataGenerationJob".id;


--
-- Name: ProblemFeatureDefinition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemFeatureDefinition" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    config jsonb NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemHackAttempt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemHackAttempt" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "userId" integer NOT NULL,
    "contributionOrganizationId" integer,
    status text DEFAULT 'queuing'::text NOT NULL,
    "inputMode" text NOT NULL,
    "inputData" text,
    "generatorSource" text,
    "generatorLanguage" text,
    "generatorProtocol" text,
    "hackSource" text NOT NULL,
    "hackLanguage" text NOT NULL,
    "inputFilename" text,
    "outputFilename" text,
    "hackConfigRevision" integer NOT NULL,
    "judgeConfigHash" text NOT NULL,
    "baselineResult" text,
    "baselineScore" integer,
    "candidateResult" text,
    "candidateScore" integer,
    "scoreDelta" integer,
    "affectedSubtaskIds" text,
    "acceptedTestcaseId" text,
    "testGraphRevision" integer DEFAULT 0 NOT NULL,
    "baseSlot" public."ProblemTestSetSlotKind" DEFAULT 'EVOLVING'::public."ProblemTestSetSlotKind" NOT NULL,
    "baseGraphHash" text,
    "baseFencingToken" integer,
    "testSetReaderId" integer,
    "candidateTestcaseId" text,
    "promotedGraphHash" text,
    "canonicalStatus" text,
    "promotionRetries" integer DEFAULT 0 NOT NULL,
    "failureStage" text,
    message text,
    "inputSha256" text,
    "outputSha256" text,
    "acceptedInputFile" text,
    "acceptedOutputFile" text,
    "judgeId" text,
    "judgeStarted" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "finishedAt" timestamp(3) without time zone,
    "homeIdentity" jsonb,
    "fencingToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "executionDeadlineAt" timestamp(3) without time zone,
    CONSTRAINT "ProblemHackAttempt_home_identity_shape" CHECK ((("homeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("homeIdentity"), false)))
);


--
-- Name: ProblemHackAttempt_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemHackAttempt_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemHackAttempt_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemHackAttempt_id_seq" OWNED BY public."ProblemHackAttempt".id;


--
-- Name: ProblemHackConfig; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemHackConfig" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    mode text DEFAULT 'acm'::text NOT NULL,
    "standardSource" text NOT NULL,
    "standardLanguage" text DEFAULT 'cpp17'::text NOT NULL,
    "validatorSource" text NOT NULL,
    "validatorLanguage" text DEFAULT 'cpp17'::text NOT NULL,
    "classifierSource" text DEFAULT ''::text NOT NULL,
    "classifierLanguage" text DEFAULT 'cpp17'::text NOT NULL,
    "standardProgramVersionId" text,
    "validatorProgramVersionId" text,
    "classifierProgramVersionId" text,
    revision integer DEFAULT 1 NOT NULL,
    "updatedBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemJudgeHome; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeHome" (
    "problemId" integer NOT NULL,
    "judgeId" text NOT NULL,
    "homeEpoch" bigint DEFAULT 1 NOT NULL,
    "assignedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "assignedBy" text NOT NULL,
    reason text NOT NULL,
    "policyVersion" text DEFAULT 'single-home-v1'::text NOT NULL,
    CONSTRAINT "ProblemJudgeHome_positive_epoch" CHECK ((("homeEpoch" > 0) AND ("policyVersion" = 'single-home-v1'::text) AND (length(TRIM(BOTH FROM "assignedBy")) > 0) AND (length(TRIM(BOTH FROM reason)) > 0)))
);


--
-- Name: ProblemJudgeProgram; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgram" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    language text NOT NULL,
    "currentVersionId" text,
    status text DEFAULT 'active'::text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemJudgeProgramAuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgramAuditLog" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "programId" integer NOT NULL,
    "versionId" integer,
    "actorUserId" text NOT NULL,
    action text NOT NULL,
    metadata jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemJudgeProgramAuditLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemJudgeProgramAuditLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemJudgeProgramAuditLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemJudgeProgramAuditLog_id_seq" OWNED BY public."ProblemJudgeProgramAuditLog".id;


--
-- Name: ProblemJudgeProgramDraft; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgramDraft" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    "programId" integer,
    "userId" text NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    language text NOT NULL,
    protocol text NOT NULL,
    "templateId" text,
    "templateVersion" integer,
    source text NOT NULL,
    "protocolConfig" jsonb,
    fixtures jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "ProblemJudgeProgramDraft_kind_check" CHECK ((kind = ANY (ARRAY['standard'::text, 'validator'::text, 'classifier'::text, 'generator'::text]))),
    CONSTRAINT "ProblemJudgeProgramDraft_revision_check" CHECK ((revision > 0))
);


--
-- Name: ProblemJudgeProgramFixtureSet; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgramFixtureSet" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "programId" integer NOT NULL,
    revision integer NOT NULL,
    fixtures jsonb NOT NULL,
    "fixtureHash" text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ProblemJudgeProgramFixtureSet_revision_check" CHECK ((revision > 0))
);


--
-- Name: ProblemJudgeProgramFixtureSet_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemJudgeProgramFixtureSet_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemJudgeProgramFixtureSet_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemJudgeProgramFixtureSet_id_seq" OWNED BY public."ProblemJudgeProgramFixtureSet".id;


--
-- Name: ProblemJudgeProgramVerificationJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgramVerificationJob" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "programId" integer NOT NULL,
    "versionId" integer NOT NULL,
    "fixtureSetId" integer NOT NULL,
    mode text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "judgeId" text,
    "fencingToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "attemptCount" integer DEFAULT 0 NOT NULL,
    report jsonb,
    "errorCode" text,
    "errorMessage" text,
    "createdBy" text NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "homeIdentity" jsonb,
    "executionDeadlineAt" timestamp(3) without time zone,
    CONSTRAINT "ProblemJudgeProgramVerificationJob_attempt_check" CHECK ((("attemptCount" >= 0) AND ("attemptCount" <= 10))),
    CONSTRAINT "ProblemJudgeProgramVerificationJob_home_identity_shape" CHECK ((("homeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("homeIdentity"), false))),
    CONSTRAINT "ProblemJudgeProgramVerificationJob_mode_check" CHECK ((mode = ANY (ARRAY['compile'::text, 'preflight'::text]))),
    CONSTRAINT "ProblemJudgeProgramVerificationJob_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: ProblemJudgeProgramVerificationJob_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemJudgeProgramVerificationJob_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemJudgeProgramVerificationJob_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemJudgeProgramVerificationJob_id_seq" OWNED BY public."ProblemJudgeProgramVerificationJob".id;


--
-- Name: ProblemJudgeProgramVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemJudgeProgramVersion" (
    id integer NOT NULL,
    "programId" integer NOT NULL,
    "problemId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    language text NOT NULL,
    source text NOT NULL,
    "sourceSha256" text NOT NULL,
    origin text DEFAULT 'manual'::text NOT NULL,
    "aiRequestId" text,
    "compileStatus" text NOT NULL,
    "compileMessage" text,
    protocol text DEFAULT 'legacy'::text NOT NULL,
    "protocolVersion" integer DEFAULT 1 NOT NULL,
    "templateId" text,
    "templateVersion" integer,
    "lifecycleStatus" text DEFAULT 'compiled'::text NOT NULL,
    "runtimeMetadata" jsonb,
    "protocolConfig" jsonb,
    "preflightReport" jsonb,
    "fixtureSetId" integer,
    "verifiedAt" timestamp(3) without time zone,
    "activatedAt" timestamp(3) without time zone,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemJudgeProgramVersion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemJudgeProgramVersion_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemJudgeProgramVersion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemJudgeProgramVersion_id_seq" OWNED BY public."ProblemJudgeProgramVersion".id;


--
-- Name: ProblemJudgeProgram_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemJudgeProgram_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemJudgeProgram_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemJudgeProgram_id_seq" OWNED BY public."ProblemJudgeProgram".id;


--
-- Name: ProblemList; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemList" (
    id integer NOT NULL,
    title text NOT NULL,
    description text,
    "coverUrl" text,
    "organizationId" integer,
    "ownerId" text NOT NULL,
    "ownerType" text DEFAULT 'teacher'::text NOT NULL,
    scope text DEFAULT 'campus'::text NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemListEntry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemListEntry" (
    id text NOT NULL,
    "sectionId" integer NOT NULL,
    "problemId" integer NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    alias text,
    notes text,
    "ojName" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemListSection; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemListSection" (
    id integer NOT NULL,
    "problemListId" integer NOT NULL,
    title text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemListSection_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemListSection_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemListSection_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemListSection_id_seq" OWNED BY public."ProblemListSection".id;


--
-- Name: ProblemListShare; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemListShare" (
    id text NOT NULL,
    "problemListId" integer NOT NULL,
    "targetType" text NOT NULL,
    "targetId" text NOT NULL,
    permission text DEFAULT 'view'::text NOT NULL,
    "sharedBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemList_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemList_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemList_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemList_id_seq" OWNED BY public."ProblemList".id;


--
-- Name: ProblemNote; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemNote" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    "userId" text NOT NULL,
    "userType" text NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemQualityAssessment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemQualityAssessment" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    "ruleVersion" text NOT NULL,
    "subjectVersionHash" text NOT NULL,
    status public."ProblemQualityAssessmentStatus" DEFAULT 'AUTOMATED_READY'::public."ProblemQualityAssessmentStatus" NOT NULL,
    "statementScore" integer NOT NULL,
    "solutionCorrectnessScore" integer NOT NULL,
    "algorithmicValueScore" integer,
    "difficultyDesignScore" integer NOT NULL,
    "constraintDesignScore" integer NOT NULL,
    "subtaskDesignScore" integer NOT NULL,
    "editorialScore" integer,
    "originalityScore" integer,
    "automatedScore" integer NOT NULL,
    "expertScore" integer,
    "overallScore" integer,
    "confidenceScore" integer NOT NULL,
    "confidenceLevel" public."QualityConfidenceLevel" NOT NULL,
    "automatedEvidence" jsonb NOT NULL,
    "expertEvidence" jsonb,
    "createdBy" integer NOT NULL,
    "reviewedBy" integer,
    "evaluatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "reviewedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "ProblemQualityAssessment_score_composition_check" CHECK ((("automatedScore" = (((("statementScore" + "solutionCorrectnessScore") + "difficultyDesignScore") + "constraintDesignScore") + "subtaskDesignScore")) AND (((status = 'AUTOMATED_READY'::public."ProblemQualityAssessmentStatus") AND ("algorithmicValueScore" IS NULL) AND ("editorialScore" IS NULL) AND ("originalityScore" IS NULL) AND ("expertScore" IS NULL) AND ("overallScore" IS NULL) AND ("reviewedBy" IS NULL) AND ("reviewedAt" IS NULL) AND ("expertEvidence" IS NULL)) OR ((status = 'EXPERT_REVIEWED'::public."ProblemQualityAssessmentStatus") AND ("algorithmicValueScore" IS NOT NULL) AND ("editorialScore" IS NOT NULL) AND ("originalityScore" IS NOT NULL) AND ("expertScore" = (("algorithmicValueScore" + "editorialScore") + "originalityScore")) AND ("overallScore" = ("automatedScore" + "expertScore")) AND ("reviewedBy" IS NOT NULL) AND ("reviewedAt" IS NOT NULL) AND ("expertEvidence" IS NOT NULL)) OR (status = 'STALE'::public."ProblemQualityAssessmentStatus")))),
    CONSTRAINT "ProblemQualityAssessment_scores_check" CHECK ((("statementScore" >= 0) AND ("statementScore" <= 20) AND (("solutionCorrectnessScore" >= 0) AND ("solutionCorrectnessScore" <= 20)) AND (("algorithmicValueScore" IS NULL) OR (("algorithmicValueScore" >= 0) AND ("algorithmicValueScore" <= 20))) AND (("difficultyDesignScore" >= 0) AND ("difficultyDesignScore" <= 15)) AND (("constraintDesignScore" >= 0) AND ("constraintDesignScore" <= 10)) AND (("subtaskDesignScore" >= 0) AND ("subtaskDesignScore" <= 5)) AND (("editorialScore" IS NULL) OR (("editorialScore" >= 0) AND ("editorialScore" <= 5))) AND (("originalityScore" IS NULL) OR (("originalityScore" >= 0) AND ("originalityScore" <= 5))) AND (("automatedScore" >= 0) AND ("automatedScore" <= 70)) AND (("expertScore" IS NULL) OR (("expertScore" >= 0) AND ("expertScore" <= 30))) AND (("overallScore" IS NULL) OR (("overallScore" >= 0) AND ("overallScore" <= 100))) AND (("confidenceScore" >= 0) AND ("confidenceScore" <= 100))))
);


--
-- Name: ProblemSolution; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSolution" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    type public."SolutionType" NOT NULL,
    "authorUserId" integer,
    "organizationId" integer,
    "approachKey" text,
    title text NOT NULL,
    status public."ProblemSolutionStatus" DEFAULT 'PUBLISHED'::public."ProblemSolutionStatus" NOT NULL,
    "primary" boolean DEFAULT false NOT NULL,
    recommended boolean DEFAULT false NOT NULL,
    "visibilityPolicy" public."SolutionVisibilityPolicy" DEFAULT 'PUBLIC'::public."SolutionVisibilityPolicy" NOT NULL,
    "currentVersionId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemSolutionProfile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSolutionProfile" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    "expectedClass" text NOT NULL,
    "expectedComplexity" text,
    "expectedScoreMin" integer NOT NULL,
    "expectedScoreMax" integer NOT NULL,
    "expectedSubtaskScores" jsonb,
    "sourceType" text DEFAULT 'submission'::text NOT NULL,
    "submissionId" integer NOT NULL,
    "definitionHash" text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdBy" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "ProblemSolutionProfile_revision_check" CHECK ((revision > 0)),
    CONSTRAINT "ProblemSolutionProfile_score_range_check" CHECK ((("expectedScoreMin" >= 0) AND ("expectedScoreMin" <= 100) AND (("expectedScoreMax" >= 0) AND ("expectedScoreMax" <= 100)) AND ("expectedScoreMin" <= "expectedScoreMax"))),
    CONSTRAINT "ProblemSolutionProfile_source_check" CHECK (("sourceType" = 'submission'::text)),
    CONSTRAINT "ProblemSolutionProfile_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text])))
);


--
-- Name: ProblemSolutionVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSolutionVersion" (
    id integer NOT NULL,
    "solutionId" integer NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    "contentMarkdown" text NOT NULL,
    "algorithmTags" jsonb,
    "approachKey" text,
    "complexityTime" text,
    "complexityMemory" text,
    language text,
    "referenceCode" text,
    "sourceType" public."SolutionSourceType" NOT NULL,
    "sourceUrl" text,
    citation text,
    "licenseDeclarationVersion" integer NOT NULL,
    "statementSnapshot" jsonb NOT NULL,
    "statementSnapshotHash" text NOT NULL,
    "verifiedTestSetSlot" public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "verifiedTestSetGraphHash" text NOT NULL,
    "sourceContributionRevisionId" integer NOT NULL,
    "verificationId" integer NOT NULL,
    "contentHash" text NOT NULL,
    status public."ProblemSolutionVersionStatus" DEFAULT 'PUBLISHED'::public."ProblemSolutionVersionStatus" NOT NULL,
    "visibilityPolicy" public."SolutionVisibilityPolicy" DEFAULT 'PUBLIC'::public."SolutionVisibilityPolicy" NOT NULL,
    "publishedByUserId" integer NOT NULL,
    "publishedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ProblemSolutionVersion_license_check" CHECK (("licenseDeclarationVersion" > 0)),
    CONSTRAINT "ProblemSolutionVersion_version_check" CHECK ((version > 0))
);


--
-- Name: ProblemSolutionVersion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemSolutionVersion_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemSolutionVersion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemSolutionVersion_id_seq" OWNED BY public."ProblemSolutionVersion".id;


--
-- Name: ProblemSolution_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemSolution_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemSolution_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemSolution_id_seq" OWNED BY public."ProblemSolution".id;


--
-- Name: ProblemStatement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemStatement" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    type text NOT NULL,
    format text NOT NULL,
    language text,
    content text,
    "fileUrl" text,
    "isVisible" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemSubtask; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSubtask" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "subtaskId" integer NOT NULL,
    score integer NOT NULL,
    "orderIndex" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemSubtaskDependency; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSubtaskDependency" (
    id text NOT NULL,
    "subtaskId" integer NOT NULL,
    "dependsOnId" integer NOT NULL
);


--
-- Name: ProblemSubtaskRule; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemSubtaskRule" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    "subtaskId" integer NOT NULL,
    rule jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemSubtask_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemSubtask_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemSubtask_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemSubtask_id_seq" OWNED BY public."ProblemSubtask".id;


--
-- Name: ProblemTestGroup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestGroup" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "subtaskId" integer NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    aggregation text DEFAULT 'min'::text NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemTestGroup_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestGroup_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestGroup_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestGroup_id_seq" OWNED BY public."ProblemTestGroup".id;


--
-- Name: ProblemTestSetPromotionJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetPromotionJob" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "evolvingGraphHash" text NOT NULL,
    "evolvingFencingToken" integer NOT NULL,
    "validationReport" jsonb,
    "validatorPassed" boolean,
    "standardPassed" boolean,
    "acceptedReplayPassed" boolean,
    "knownWrongReplaySummary" jsonb,
    "requestedBy" text,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone,
    "failureReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemTestSetPromotionJob_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestSetPromotionJob_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestSetPromotionJob_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestSetPromotionJob_id_seq" OWNED BY public."ProblemTestSetPromotionJob".id;


--
-- Name: ProblemTestSetReader_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestSetReader_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestSetReader_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestSetReader_id_seq" OWNED BY public."ProblemTestSetReader".id;


--
-- Name: ProblemTestSetReplica; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetReplica" (
    id text NOT NULL,
    "judgeId" text NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "manifestHash" text NOT NULL,
    "writerId" text,
    status public."ProblemTestSetReplicaStatus" DEFAULT 'PLANNED'::public."ProblemTestSetReplicaStatus" NOT NULL,
    "expectedObjectCount" integer NOT NULL,
    "expectedBytes" bigint NOT NULL,
    "verifiedObjectCount" integer DEFAULT 0 NOT NULL,
    "graphHash" text NOT NULL,
    "transferredBytes" bigint DEFAULT 0 NOT NULL,
    "errorCode" text,
    "heartbeatAt" timestamp(3) without time zone,
    "readyAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "homeEpoch" bigint,
    "lastProgressAt" timestamp(3) without time zone,
    "nextCheckAt" timestamp(3) without time zone,
    "readyConnectionId" text,
    "readyDataVolumeId" text,
    "readyProcessBootId" text,
    "reservationConnectionId" text,
    "reservationDataVolumeId" text,
    "reservationProcessBootId" text,
    "reservationQuoteId" text,
    "reservationReportSeq" bigint,
    "reservationState" public."JudgeCapacityReservationState",
    "reservationToken" text,
    "reservedAt" timestamp(3) without time zone,
    "reservedBytes" bigint DEFAULT 0 NOT NULL,
    "settledAt" timestamp(3) without time zone,
    "settledOperationId" text,
    "settledDisposition" text,
    CONSTRAINT "ProblemTestSetReplica_home_ready_identity" CHECK ((("homeEpoch" IS NULL) OR (status <> 'READY'::public."ProblemTestSetReplicaStatus") OR (("readyConnectionId" IS NOT NULL) AND (length(TRIM(BOTH FROM "readyConnectionId")) > 0) AND ("readyProcessBootId" IS NOT NULL) AND (length(TRIM(BOTH FROM "readyProcessBootId")) > 0) AND ("readyDataVolumeId" IS NOT NULL) AND (length(TRIM(BOTH FROM "readyDataVolumeId")) > 0) AND ("readyAt" IS NOT NULL) AND ("expectedObjectCount" >= 0) AND ("verifiedObjectCount" = "expectedObjectCount")))),
    CONSTRAINT "ProblemTestSetReplica_reservation_required" CHECK ((("reservationState" IS NULL) OR (("reservationReportSeq" IS NOT NULL) AND ("reservationReportSeq" > 0) AND (length(TRIM(BOTH FROM "reservationToken")) > 0) AND (length(TRIM(BOTH FROM "reservationConnectionId")) > 0) AND (length(TRIM(BOTH FROM "reservationProcessBootId")) > 0) AND (length(TRIM(BOTH FROM "reservationDataVolumeId")) > 0)))),
    CONSTRAINT "ProblemTestSetReplica_reservation_shape" CHECK (((("homeEpoch" IS NULL) OR ("homeEpoch" > 0)) AND ("reservedBytes" >= 0) AND ((("reservationState" IS NULL) AND ("reservationToken" IS NULL) AND ("reservedBytes" = 0)) OR (("reservationState" IS NOT NULL) AND ("reservationToken" IS NOT NULL) AND ("homeEpoch" IS NOT NULL) AND ("reservedAt" IS NOT NULL) AND ("reservationConnectionId" IS NOT NULL) AND ("reservationProcessBootId" IS NOT NULL) AND ("reservationDataVolumeId" IS NOT NULL) AND ("reservationReportSeq" > 0) AND (("reservationState" <> 'RELEASED'::public."JudgeCapacityReservationState") OR (("settledAt" IS NOT NULL) AND ("settledOperationId" IS NOT NULL))))))),
    CONSTRAINT "ProblemTestSetReplica_settlement_identity" CHECK (((("reservationState" = 'RELEASED'::public."JudgeCapacityReservationState") AND ("settledDisposition" IS NOT NULL) AND ("settledDisposition" = ANY (ARRAY['completed'::text, 'cancelled'::text])) AND (length(TRIM(BOTH FROM "settledOperationId")) > 0)) OR ((("reservationState" IS NULL) OR ("reservationState" <> 'RELEASED'::public."JudgeCapacityReservationState")) AND ("settledDisposition" IS NULL))))
);


--
-- Name: ProblemTestSetSlot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlot" (
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    mode text NOT NULL,
    source text NOT NULL,
    "judgeConfig" text NOT NULL,
    "judgeConfigHash" text NOT NULL,
    "graphHash" text NOT NULL,
    "datasetManifestHash" text,
    "datasetObjectCount" integer,
    "datasetTotalBytes" bigint,
    "materializedPath" text NOT NULL,
    "fencingToken" integer DEFAULT 1 NOT NULL,
    "writerGateClosed" boolean DEFAULT false NOT NULL,
    "activeReaderCount" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: ProblemTestSetSlotCase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlotCase" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "testcaseId" integer,
    "inputObjectId" integer NOT NULL,
    "outputObjectId" integer NOT NULL,
    "inputName" text NOT NULL,
    "outputName" text NOT NULL,
    "orderIndex" integer NOT NULL,
    score integer,
    "time" text,
    memory text,
    source text DEFAULT 'official'::text NOT NULL
);


--
-- Name: ProblemTestSetSlotDependency; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlotDependency" (
    id text NOT NULL,
    "subtaskId" integer NOT NULL,
    "dependsOnId" integer NOT NULL
);


--
-- Name: ProblemTestSetSlotGroup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlotGroup" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "subtaskId" integer NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    aggregation text DEFAULT 'min'::text NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL
);


--
-- Name: ProblemTestSetSlotGroupCase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlotGroupCase" (
    id text NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "groupId" integer NOT NULL,
    "testcaseId" integer,
    "inputObjectId" integer NOT NULL,
    "outputObjectId" integer NOT NULL,
    "inputName" text NOT NULL,
    "outputName" text NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    score integer,
    "time" text,
    memory text,
    source text DEFAULT 'official'::text NOT NULL
);


--
-- Name: ProblemTestSetSlotGroup_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestSetSlotGroup_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestSetSlotGroup_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestSetSlotGroup_id_seq" OWNED BY public."ProblemTestSetSlotGroup".id;


--
-- Name: ProblemTestSetSlotSubtask; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestSetSlotSubtask" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "subtaskId" integer NOT NULL,
    score integer NOT NULL,
    "orderIndex" integer NOT NULL
);


--
-- Name: ProblemTestSetSlotSubtask_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestSetSlotSubtask_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestSetSlotSubtask_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestSetSlotSubtask_id_seq" OWNED BY public."ProblemTestSetSlotSubtask".id;


--
-- Name: ProblemTestcase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestcase" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "inputFileId" integer NOT NULL,
    "outputFileId" integer NOT NULL,
    source text DEFAULT 'official'::text NOT NULL,
    "hackerId" text,
    "hackAttemptId" text,
    "inputSha256" text,
    "outputSha256" text,
    "semanticFingerprint" text,
    enabled boolean DEFAULT true NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    "isProtected" boolean DEFAULT false NOT NULL,
    "protectionReason" text,
    "protectedUntil" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ProblemTestcaseGroup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProblemTestcaseGroup" (
    id text NOT NULL,
    "testcaseId" integer NOT NULL,
    "groupId" integer NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    score integer,
    "time" text,
    memory text
);


--
-- Name: ProblemTestcase_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProblemTestcase_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ProblemTestcase_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProblemTestcase_id_seq" OWNED BY public."ProblemTestcase".id;


--
-- Name: Problem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Problem_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Problem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Problem_id_seq" OWNED BY public."Problem".id;


--
-- Name: QualityEvaluationJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."QualityEvaluationJob" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "graphHash" text NOT NULL,
    "corpusRevisionId" integer NOT NULL,
    "qualityRuleVersion" text NOT NULL,
    "ruleConfig" jsonb NOT NULL,
    "inputSnapshot" jsonb NOT NULL,
    "inputHash" text NOT NULL,
    "featureSchemaHash" text NOT NULL,
    "solutionProfileSchemaHash" text NOT NULL,
    "standardVersionId" text,
    "validatorVersionId" text,
    "classifierVersionId" text,
    "checkerHash" text NOT NULL,
    "judgeConfigHash" text NOT NULL,
    "verificationStatus" text DEFAULT 'pending'::text NOT NULL,
    "testSetReaderId" integer,
    "verificationReport" jsonb,
    "verificationJudgeId" text,
    "verificationLeaseExpiresAt" timestamp(3) without time zone,
    "verificationFencingToken" text,
    "verificationAttempts" integer DEFAULT 0 NOT NULL,
    status public."QualityEvaluationJobStatus" DEFAULT 'QUEUED'::public."QualityEvaluationJobStatus" NOT NULL,
    "leaseOwner" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "fencingToken" text,
    attempts integer DEFAULT 0 NOT NULL,
    "errorCode" text,
    "errorMessage" text,
    "createdBy" integer NOT NULL,
    "queuedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "verificationHomeIdentity" jsonb,
    "executionDeadlineAt" timestamp(3) without time zone,
    CONSTRAINT "QualityEvaluationJob_attempts_check" CHECK ((attempts >= 0)),
    CONSTRAINT "QualityEvaluationJob_home_identity_shape" CHECK ((("verificationHomeIdentity" IS NULL) OR COALESCE(public.judge_task_home_valid("verificationHomeIdentity"), false))),
    CONSTRAINT "QualityEvaluationJob_verification_attempts_check" CHECK (("verificationAttempts" >= 0)),
    CONSTRAINT "QualityEvaluationJob_verification_status_check" CHECK (((("verificationStatus" = 'pending'::text) AND ("verificationReport" IS NULL) AND ("verificationJudgeId" IS NULL) AND ("verificationFencingToken" IS NULL) AND ("verificationLeaseExpiresAt" IS NULL)) OR (("verificationStatus" = 'running'::text) AND ("verificationReport" IS NULL) AND ("verificationJudgeId" IS NOT NULL) AND ("verificationFencingToken" IS NOT NULL) AND ("verificationLeaseExpiresAt" IS NOT NULL)) OR (("verificationStatus" = 'complete'::text) AND ("verificationReport" IS NOT NULL) AND ("verificationJudgeId" IS NULL) AND ("verificationFencingToken" IS NULL) AND ("verificationLeaseExpiresAt" IS NULL))))
);


--
-- Name: QualityEvaluationJob_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."QualityEvaluationJob_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: QualityEvaluationJob_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."QualityEvaluationJob_id_seq" OWNED BY public."QualityEvaluationJob".id;


--
-- Name: RatingAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RatingAccount" (
    id integer NOT NULL,
    "poolId" integer NOT NULL,
    "userId" integer NOT NULL,
    rating integer DEFAULT 1500 NOT NULL,
    "peakRating" integer DEFAULT 1500 NOT NULL,
    "ratedContestCount" integer DEFAULT 0 NOT NULL,
    provisional boolean DEFAULT true NOT NULL,
    "lastRatedAt" timestamp(3) without time zone,
    version integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: RatingAccount_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RatingAccount_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RatingAccount_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RatingAccount_id_seq" OWNED BY public."RatingAccount".id;


--
-- Name: RatingBatch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RatingBatch" (
    id integer NOT NULL,
    "contestId" integer NOT NULL,
    "poolId" integer NOT NULL,
    "standingSnapshotId" integer NOT NULL,
    "algorithmCode" text NOT NULL,
    "algorithmVersion" integer NOT NULL,
    "batchRevision" integer DEFAULT 1 NOT NULL,
    "fieldSize" integer NOT NULL,
    status public."RatingBatchStatus" DEFAULT 'PENDING'::public."RatingBatchStatus" NOT NULL,
    "inputHash" text NOT NULL,
    "sequenceAt" timestamp(3) without time zone NOT NULL,
    "skipReason" text,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "calculatedAt" timestamp(3) without time zone,
    "appliedAt" timestamp(3) without time zone,
    "supersededAt" timestamp(3) without time zone,
    "supersedesBatchId" integer
);


--
-- Name: RatingBatch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RatingBatch_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RatingBatch_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RatingBatch_id_seq" OWNED BY public."RatingBatch".id;


--
-- Name: RatingChange; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RatingChange" (
    id integer NOT NULL,
    "batchId" integer NOT NULL,
    "accountId" integer NOT NULL,
    "userId" integer NOT NULL,
    "ratingBefore" integer NOT NULL,
    "expectedPerformance" numeric(8,7) NOT NULL,
    "actualPerformance" numeric(8,7) NOT NULL,
    rank integer NOT NULL,
    "fieldSize" integer NOT NULL,
    "rawDelta" numeric(12,6) NOT NULL,
    "appliedDelta" integer NOT NULL,
    "ratingAfter" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: RatingChange_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RatingChange_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RatingChange_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RatingChange_id_seq" OWNED BY public."RatingChange".id;


--
-- Name: RatingPool; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RatingPool" (
    id integer NOT NULL,
    "scopeType" public."RatingScope" NOT NULL,
    "organizationId" integer,
    track public."RatingTrack" NOT NULL,
    "baseRating" integer DEFAULT 1500 NOT NULL,
    scale integer DEFAULT 400 NOT NULL,
    "kFactor" integer DEFAULT 96 NOT NULL,
    "algorithmCode" text DEFAULT 'CARITS_MULTI_ELO'::text NOT NULL,
    "algorithmVersion" integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "RatingPool_scope_shape" CHECK (((("scopeType" = 'GLOBAL'::public."RatingScope") AND ("organizationId" IS NULL)) OR (("scopeType" = 'ORGANIZATION'::public."RatingScope") AND ("organizationId" IS NOT NULL))))
);


--
-- Name: RatingPool_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RatingPool_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RatingPool_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RatingPool_id_seq" OWNED BY public."RatingPool".id;


--
-- Name: RatingRebuildJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RatingRebuildJob" (
    id integer NOT NULL,
    "poolId" integer NOT NULL,
    "fromContestId" integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "requestedBy" text NOT NULL,
    report jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone
);


--
-- Name: RatingRebuildJob_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RatingRebuildJob_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RatingRebuildJob_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RatingRebuildJob_id_seq" OWNED BY public."RatingRebuildJob".id;


--
-- Name: RejudgeBatch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RejudgeBatch_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: RejudgeBatch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RejudgeBatch" (
    "contestId" integer,
    "scopeType" text NOT NULL,
    "scopePayload" jsonb,
    status public."RejudgeBatchStatus" DEFAULT 'CREATED'::public."RejudgeBatchStatus" NOT NULL,
    "requestedBy" text NOT NULL,
    "matchedCount" integer DEFAULT 0 NOT NULL,
    "queuedCount" integer DEFAULT 0 NOT NULL,
    "skippedCount" integer DEFAULT 0 NOT NULL,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    id integer DEFAULT nextval('public."RejudgeBatch_id_seq"'::regclass) NOT NULL
);


--
-- Name: ResourceIdMigrationMap; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ResourceIdMigrationMap" (
    "modelName" text NOT NULL,
    "oldId" text NOT NULL,
    "newId" bigint NOT NULL,
    "mappedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ResourceIdMigrationMap_newId_positive_check" CHECK (("newId" > 0))
);


--
-- Name: ResourcePurchase; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ResourcePurchase" (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    "packageCode" text NOT NULL,
    "caritsAmount" bigint NOT NULL,
    "evaluationCredits" integer NOT NULL,
    "policyCode" text NOT NULL,
    "policyVersion" integer NOT NULL,
    status text DEFAULT 'posted'::text NOT NULL,
    "idempotencyKey" text NOT NULL,
    "caritsTransactionId" integer NOT NULL,
    "walletEntryId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ResourcePurchase_amount_check" CHECK ((("caritsAmount" > 0) AND ("evaluationCredits" > 0)))
);


--
-- Name: ResourcePurchase_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ResourcePurchase_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ResourcePurchase_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ResourcePurchase_id_seq" OWNED BY public."ResourcePurchase".id;


--
-- Name: School; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."School" (
    id integer NOT NULL,
    name text NOT NULL,
    "nameKey" text,
    "shortName" text,
    description text,
    announcement text,
    region text,
    "schoolType" text,
    "schoolNature" text,
    "educationSystem" text DEFAULT '6-3-3'::text,
    "educationSystemDetail" jsonb,
    "informaticsEnabled" boolean DEFAULT false NOT NULL,
    "informaticsStages" jsonb,
    "informaticsContests" jsonb,
    "informaticsTracks" jsonb,
    "contactPerson" text,
    "contactPhone" text,
    "contactEmail" text,
    status text DEFAULT 'active'::text NOT NULL,
    "directoryStatus" text DEFAULT 'pending'::text NOT NULL,
    "currentPrincipalMembershipId" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "organizationId" integer,
    CONSTRAINT "School_directoryStatus_check" CHECK (("directoryStatus" = ANY (ARRAY['pending'::text, 'verified'::text, 'hidden'::text, 'legacy'::text])))
);


--
-- Name: SchoolProblemList; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SchoolProblemList" (
    id text NOT NULL,
    "organizationId" integer NOT NULL,
    "problemListId" integer NOT NULL,
    "addedBy" text NOT NULL,
    "addedByRole" text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: SolutionContentFingerprint; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionContentFingerprint" (
    id text NOT NULL,
    "targetType" text NOT NULL,
    "targetId" text NOT NULL,
    "contentHash" text NOT NULL,
    "algorithmVersion" integer DEFAULT 2 NOT NULL,
    "textSignature" jsonb NOT NULL,
    "codeSignature" jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: SolutionContribution; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionContribution" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "authorUserId" integer NOT NULL,
    "organizationId" integer,
    type public."SolutionType" NOT NULL,
    "baseSolutionId" integer,
    "baseVersionId" integer,
    title text NOT NULL,
    summary text,
    "contentMarkdown" text NOT NULL,
    "algorithmTags" jsonb,
    "approachKey" text,
    "complexityTime" text,
    "complexityMemory" text,
    language text,
    "referenceCode" text,
    "sourceType" public."SolutionSourceType" NOT NULL,
    "sourceUrl" text,
    citation text,
    "licenseDeclarationVersion" integer NOT NULL,
    "licenseAcceptedAt" timestamp(3) without time zone NOT NULL,
    "targetTestSetSlot" public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "targetTestSetGraphHash" text NOT NULL,
    "statementSnapshotHash" text NOT NULL,
    status public."SolutionContributionStatus" DEFAULT 'DRAFT'::public."SolutionContributionStatus" NOT NULL,
    "currentRevision" integer DEFAULT 0 NOT NULL,
    "submittedAt" timestamp(3) without time zone,
    "acceptedAt" timestamp(3) without time zone,
    "publishedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "SolutionContribution_license_check" CHECK (("licenseDeclarationVersion" > 0)),
    CONSTRAINT "SolutionContribution_revision_check" CHECK (("currentRevision" >= 0))
);


--
-- Name: SolutionContributionRevision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionContributionRevision" (
    id integer NOT NULL,
    "contributionId" integer NOT NULL,
    revision integer NOT NULL,
    title text NOT NULL,
    summary text,
    "contentMarkdown" text NOT NULL,
    "algorithmTags" jsonb,
    "approachKey" text,
    "complexityTime" text,
    "complexityMemory" text,
    language text,
    "referenceCode" text,
    "sourceType" public."SolutionSourceType" NOT NULL,
    "sourceUrl" text,
    citation text,
    "licenseDeclarationVersion" integer NOT NULL,
    "licenseAcceptedAt" timestamp(3) without time zone NOT NULL,
    "statementSnapshot" jsonb NOT NULL,
    "statementSnapshotHash" text NOT NULL,
    "targetTestSetSlot" public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "targetTestSetGraphHash" text NOT NULL,
    "contentHash" text NOT NULL,
    "submittedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "SolutionContributionRevision_license_check" CHECK (("licenseDeclarationVersion" > 0)),
    CONSTRAINT "SolutionContributionRevision_revision_check" CHECK ((revision > 0))
);


--
-- Name: SolutionContributionRevision_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SolutionContributionRevision_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: SolutionContributionRevision_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SolutionContributionRevision_id_seq" OWNED BY public."SolutionContributionRevision".id;


--
-- Name: SolutionContribution_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SolutionContribution_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: SolutionContribution_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SolutionContribution_id_seq" OWNED BY public."SolutionContribution".id;


--
-- Name: SolutionReview; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionReview" (
    id integer NOT NULL,
    "contributionId" integer NOT NULL,
    "contributionRevisionId" integer NOT NULL,
    "reviewerUserId" integer NOT NULL,
    "reviewType" public."SolutionReviewType" NOT NULL,
    decision public."SolutionReviewDecision" NOT NULL,
    checklist jsonb,
    comment text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: SolutionReview_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SolutionReview_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: SolutionReview_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SolutionReview_id_seq" OWNED BY public."SolutionReview".id;


--
-- Name: SolutionSimilarityCheck; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionSimilarityCheck" (
    id text NOT NULL,
    "contributionRevisionId" integer NOT NULL,
    "textSimilarityBasisPoints" integer NOT NULL,
    "codeSimilarityBasisPoints" integer NOT NULL,
    "maximumSimilarityBasisPoints" integer NOT NULL,
    "riskLevel" public."SolutionSimilarityRisk" NOT NULL,
    "matchedSolutionVersionId" integer,
    "matchedContributionRevisionId" integer,
    "sourceDeclared" boolean NOT NULL,
    "comparisonCount" integer NOT NULL,
    "algorithmVersion" integer DEFAULT 1 NOT NULL,
    details jsonb,
    "checkedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "SolutionSimilarityCheck_score_range_check" CHECK (((("textSimilarityBasisPoints" >= 0) AND ("textSimilarityBasisPoints" <= 10000)) AND (("codeSimilarityBasisPoints" >= 0) AND ("codeSimilarityBasisPoints" <= 10000)) AND (("maximumSimilarityBasisPoints" >= 0) AND ("maximumSimilarityBasisPoints" <= 10000)) AND ("comparisonCount" >= 0)))
);


--
-- Name: SolutionSimilarityJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionSimilarityJob" (
    id text NOT NULL,
    "contributionRevisionId" integer NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    "leaseOwner" text,
    "leaseToken" text,
    "leaseExpiresAt" timestamp(3) without time zone,
    "nextAttemptAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastError" text,
    "startedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: SolutionVerification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SolutionVerification" (
    id integer NOT NULL,
    "contributionRevisionId" integer NOT NULL,
    "submissionId" integer,
    "verifiedTestSetSlot" public."ProblemTestSetSlotKind" DEFAULT 'STABLE'::public."ProblemTestSetSlotKind" NOT NULL,
    "verifiedTestSetGraphHash" text NOT NULL,
    status public."SolutionVerificationStatus" DEFAULT 'QUEUED'::public."SolutionVerificationStatus" NOT NULL,
    "compilePassed" boolean,
    "officialVerdict" text,
    "officialScore" integer,
    "errorMessage" text,
    "startedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "SolutionVerification_score_check" CHECK ((("officialScore" IS NULL) OR (("officialScore" >= 0) AND ("officialScore" <= 100))))
);


--
-- Name: SolutionVerification_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SolutionVerification_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: SolutionVerification_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SolutionVerification_id_seq" OWNED BY public."SolutionVerification".id;


--
-- Name: Submission; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Submission" (
    id integer NOT NULL,
    "userId" integer NOT NULL,
    oj text NOT NULL,
    "problemId" text NOT NULL,
    language text NOT NULL,
    code text NOT NULL,
    "codeLength" integer NOT NULL,
    "submitMethod" text NOT NULL,
    "ojAccountId" integer,
    "ojRemoteId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "problemInternalId" text,
    "isGlobalVisible" boolean DEFAULT true NOT NULL,
    "sourceId" text,
    "submitSource" text,
    "submitScope" text DEFAULT 'problem'::text NOT NULL,
    "workspaceScope" text DEFAULT 'campus'::text NOT NULL,
    "organizationId" integer,
    "trainingSessionId" integer,
    "trainingSessionProblemId" integer,
    "trainingRoundId" integer,
    "trainingElapsedSeconds" integer,
    "trainingScoreGoalIndex" integer,
    "trainingScoreGoalSnapshot" jsonb,
    "assignmentId" integer,
    "assignmentProblemId" integer,
    "assignmentRecipientId" integer,
    "submissionPhase" text,
    "canonicalContestId" integer,
    "canonicalContestProblemId" integer,
    "testSetManifestHash" text,
    "testSetSlot" public."ProblemTestSetSlotKind",
    "testSetFencingToken" integer,
    "testSetGraphHash" text,
    "judgeConfigHash" text,
    "judgeConfigSnapshot" text,
    "inputFilename" text,
    "outputFilename" text,
    "ioAdapterVersion" integer DEFAULT 1 NOT NULL,
    "currentJudgeRunId" integer,
    CONSTRAINT "Submission_assignment_scope_check" CHECK (((("assignmentId" IS NULL) AND ("assignmentProblemId" IS NULL) AND ("assignmentRecipientId" IS NULL) AND ("submissionPhase" IS NULL)) OR (("assignmentId" IS NOT NULL) AND ("assignmentProblemId" IS NOT NULL) AND ("assignmentRecipientId" IS NOT NULL) AND ("submissionPhase" = ANY (ARRAY['ORIGINAL'::text, 'LATE'::text, 'CORRECTION'::text]))))),
    CONSTRAINT "Submission_assignment_scope_requires_context" CHECK ((("submitScope" <> 'assignment'::text) OR ("assignmentId" IS NOT NULL))),
    CONSTRAINT "Submission_contest_requires_canonical_identity_check" CHECK (((("submitScope" = 'contest'::text) AND ("canonicalContestId" IS NOT NULL) AND ("canonicalContestProblemId" IS NOT NULL)) OR (("submitScope" <> 'contest'::text) AND ("canonicalContestId" IS NULL) AND ("canonicalContestProblemId" IS NULL)))),
    CONSTRAINT "Submission_submitMethod_no_archive_ck" CHECK (("submitMethod" <> 'archive'::text)),
    CONSTRAINT "Submission_submitMethod_no_remote_archive" CHECK (("submitMethod" <> 'archive'::text))
);


--
-- Name: Submission_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Submission_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Submission_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Submission_id_seq" OWNED BY public."Submission".id;


--
-- Name: Team; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Team" (
    id integer NOT NULL,
    name text NOT NULL,
    avatar text,
    description text,
    announcement text,
    "organizationId" integer,
    scope text DEFAULT 'campus'::text NOT NULL,
    "isPublic" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TeamJoinRequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamJoinRequest" (
    id text NOT NULL,
    "teamId" integer NOT NULL,
    "userId" integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "processedAt" timestamp(3) without time zone,
    "processedBy" text
);


--
-- Name: TeamMember; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamMember" (
    id text NOT NULL,
    "teamId" integer NOT NULL,
    "userId" integer NOT NULL,
    "userType" text NOT NULL,
    role text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "joinedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "invitedBy" text
);


--
-- Name: TeamMemberExternalAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamMemberExternalAccount" (
    id text NOT NULL,
    "teamId" integer NOT NULL,
    "studentProfileId" integer,
    "studentNameSnapshot" text,
    platform text NOT NULL,
    "platformUsername" text NOT NULL,
    "displayName" text,
    status text DEFAULT 'pending'::text NOT NULL,
    "inviteId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TeamMemberImportBatch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamMemberImportBatch" (
    id integer NOT NULL,
    "teamId" integer,
    "organizationId" text,
    "operatorId" text NOT NULL,
    platform text NOT NULL,
    "totalCount" integer NOT NULL,
    "successCount" integer DEFAULT 0 NOT NULL,
    "skipCount" integer DEFAULT 0 NOT NULL,
    "errorCount" integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "rawInput" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "completedAt" timestamp(3) without time zone
);


--
-- Name: TeamMemberImportBatch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TeamMemberImportBatch_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TeamMemberImportBatch_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TeamMemberImportBatch_id_seq" OWNED BY public."TeamMemberImportBatch".id;


--
-- Name: TeamMemberImportItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamMemberImportItem" (
    id integer NOT NULL,
    "batchId" integer NOT NULL,
    "lineNumber" integer NOT NULL,
    "rawUsername" text NOT NULL,
    "rawStudentName" text,
    "parsedUsername" text,
    "candidateDisplayName" text,
    "matchType" text NOT NULL,
    "matchStatus" text DEFAULT 'pending'::text NOT NULL,
    "matchedStudentProfileId" text,
    "matchedStudentName" text,
    "createdStudentProfileId" text,
    action text,
    "userChoice" text,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "processedAt" timestamp(3) without time zone
);


--
-- Name: TeamMemberImportItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TeamMemberImportItem_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TeamMemberImportItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TeamMemberImportItem_id_seq" OWNED BY public."TeamMemberImportItem".id;


--
-- Name: TeamOperationLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamOperationLog" (
    id integer NOT NULL,
    "teamId" text NOT NULL,
    "operatorId" text NOT NULL,
    "operatorType" text NOT NULL,
    action text NOT NULL,
    "targetId" text,
    "targetType" text,
    "oldValue" text,
    "newValue" text,
    metadata text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TeamOperationLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TeamOperationLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TeamOperationLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TeamOperationLog_id_seq" OWNED BY public."TeamOperationLog".id;


--
-- Name: TeamProblemList; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TeamProblemList" (
    id text NOT NULL,
    "teamId" integer NOT NULL,
    "problemListId" integer NOT NULL,
    "addedBy" text NOT NULL,
    "addedByRole" text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Team_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Team_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: Team_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Team_id_seq" OWNED BY public."Team".id;


--
-- Name: TestSetQualityIncident; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestSetQualityIncident" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "affectedGraphHash" text NOT NULL,
    severity public."TestSetQualityIncidentSeverity" NOT NULL,
    type text NOT NULL,
    description text NOT NULL,
    evidence jsonb NOT NULL,
    status public."TestSetQualityIncidentStatus" DEFAULT 'OPEN'::public."TestSetQualityIncidentStatus" NOT NULL,
    "discoveredByUserId" integer NOT NULL,
    "confirmedByUserId" integer,
    "resolvedByUserId" integer,
    "fixedByGraphHash" text,
    "discoveredAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "confirmedAt" timestamp(3) without time zone,
    "resolvedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TestSetQualityIncident_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TestSetQualityIncident_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TestSetQualityIncident_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TestSetQualityIncident_id_seq" OWNED BY public."TestSetQualityIncident".id;


--
-- Name: TestSetQualitySnapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestSetQualitySnapshot" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    slot public."ProblemTestSetSlotKind" NOT NULL,
    "graphHash" text NOT NULL,
    "corpusRevisionId" integer NOT NULL,
    "evaluationJobId" integer NOT NULL,
    "qualityRuleVersion" text NOT NULL,
    "inputHash" text NOT NULL,
    "correctnessScore" integer NOT NULL,
    "discriminationScore" integer NOT NULL,
    "coverageScore" integer NOT NULL,
    "diversityScore" integer NOT NULL,
    "subtaskQualityScore" integer NOT NULL,
    "stabilityScore" integer NOT NULL,
    "overallScore" integer,
    "confidenceScore" integer NOT NULL,
    "confidenceLevel" public."QualityConfidenceLevel" NOT NULL,
    "maturityLevel" public."QualityMaturityLevel" NOT NULL,
    "wrongProgramCount" integer DEFAULT 0 NOT NULL,
    "behaviorClusterCount" integer DEFAULT 0 NOT NULL,
    "evaluationClusterCount" integer DEFAULT 0 NOT NULL,
    "holdoutClusterCount" integer DEFAULT 0 NOT NULL,
    "weightedKillCoverage" double precision DEFAULT 0 NOT NULL,
    "evaluationCoverage" double precision DEFAULT 0 NOT NULL,
    "holdoutCoverage" double precision DEFAULT 0 NOT NULL,
    "featureCoverage" double precision DEFAULT 0 NOT NULL,
    "criticalFeatureCoverage" double precision DEFAULT 0 NOT NULL,
    "realSubmissionCount" integer DEFAULT 0 NOT NULL,
    "validHackCount" integer DEFAULT 0 NOT NULL,
    "testSetAgeDays" integer DEFAULT 0 NOT NULL,
    "criticalIssueCount" integer DEFAULT 0 NOT NULL,
    "warningCount" integer DEFAULT 0 NOT NULL,
    "qualityStatus" public."TestSetQualityStatus" NOT NULL,
    evidence jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "TestSetQualitySnapshot_critical_gate_check" CHECK (((("qualityStatus" = ANY (ARRAY['NOT_READY'::public."TestSetQualityStatus", 'CRITICAL'::public."TestSetQualityStatus"])) AND ("overallScore" IS NULL)) OR (("qualityStatus" = 'READY'::public."TestSetQualityStatus") AND ("overallScore" IS NOT NULL)) OR ("qualityStatus" = 'STALE'::public."TestSetQualityStatus"))),
    CONSTRAINT "TestSetQualitySnapshot_ratios_check" CHECK (((("weightedKillCoverage" >= (0)::double precision) AND ("weightedKillCoverage" <= (1)::double precision)) AND (("evaluationCoverage" >= (0)::double precision) AND ("evaluationCoverage" <= (1)::double precision)) AND (("holdoutCoverage" >= (0)::double precision) AND ("holdoutCoverage" <= (1)::double precision)) AND (("featureCoverage" >= (0)::double precision) AND ("featureCoverage" <= (1)::double precision)) AND (("criticalFeatureCoverage" >= (0)::double precision) AND ("criticalFeatureCoverage" <= (1)::double precision)))),
    CONSTRAINT "TestSetQualitySnapshot_scores_check" CHECK (((("correctnessScore" >= 0) AND ("correctnessScore" <= 30)) AND (("discriminationScore" >= 0) AND ("discriminationScore" <= 25)) AND (("coverageScore" >= 0) AND ("coverageScore" <= 15)) AND (("diversityScore" >= 0) AND ("diversityScore" <= 10)) AND (("subtaskQualityScore" >= 0) AND ("subtaskQualityScore" <= 10)) AND (("stabilityScore" >= 0) AND ("stabilityScore" <= 10)) AND (("overallScore" IS NULL) OR (("overallScore" >= 0) AND ("overallScore" <= 100))) AND (("overallScore" IS NULL) OR ("overallScore" = ((((("correctnessScore" + "discriminationScore") + "coverageScore") + "diversityScore") + "subtaskQualityScore") + "stabilityScore"))) AND (("confidenceScore" >= 0) AND ("confidenceScore" <= 100))))
);


--
-- Name: TestSetQualitySnapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TestSetQualitySnapshot_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TestSetQualitySnapshot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TestSetQualitySnapshot_id_seq" OWNED BY public."TestSetQualitySnapshot".id;


--
-- Name: TestcaseMembershipRetirement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestcaseMembershipRetirement" (
    id integer NOT NULL,
    "problemId" text NOT NULL,
    "testcaseId" text NOT NULL,
    "subtaskId" integer NOT NULL,
    "groupKey" text NOT NULL,
    "replacementCandidateId" text,
    "replacementTestcaseId" text,
    "fromGraphHash" text NOT NULL,
    "toGraphHash" text NOT NULL,
    "oldMarginalValue" double precision DEFAULT 0 NOT NULL,
    "newMarginalValue" double precision DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    metadata jsonb,
    "createdBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TestcaseMembershipRetirement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TestcaseMembershipRetirement_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TestcaseMembershipRetirement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TestcaseMembershipRetirement_id_seq" OWNED BY public."TestcaseMembershipRetirement".id;


--
-- Name: TestdataFile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestdataFile" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    filename text NOT NULL,
    size integer NOT NULL,
    md5 text,
    sha256 text,
    "uploadedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TestdataFile_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TestdataFile_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TestdataFile_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TestdataFile_id_seq" OWNED BY public."TestdataFile".id;


--
-- Name: TestdataObject; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TestdataObject" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    sha256 text NOT NULL,
    size integer NOT NULL,
    "storageKey" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TestdataObject_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TestdataObject_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TestdataObject_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TestdataObject_id_seq" OWNED BY public."TestdataObject".id;


--
-- Name: TrainingInvitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingInvitation" (
    id text NOT NULL,
    "sessionId" integer NOT NULL,
    "inviteeUserId" integer NOT NULL,
    "invitedBy" integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "expiresAt" timestamp(3) without time zone NOT NULL,
    "acceptedAt" timestamp(3) without time zone,
    "rejectedAt" timestamp(3) without time zone,
    "cancelledAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingRatingConfig; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingRatingConfig" (
    "contestId" integer NOT NULL,
    scope public."RatingScope" DEFAULT 'NONE'::public."RatingScope" NOT NULL,
    track public."RatingTrack" NOT NULL,
    "weightBasisPoints" integer DEFAULT 10000 NOT NULL,
    "algorithmCode" text DEFAULT 'CARITS_MULTI_ELO'::text NOT NULL,
    "algorithmVersion" integer DEFAULT 1 NOT NULL,
    "organizationMinParticipants" integer DEFAULT 5 NOT NULL,
    "globalMinParticipants" integer DEFAULT 20 NOT NULL,
    "scoringRules" jsonb NOT NULL,
    "rulesHash" text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "lockedAt" timestamp(3) without time zone,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "TrainingRatingConfig_participant_minimums" CHECK ((("organizationMinParticipants" >= 2) AND ("globalMinParticipants" >= 2))),
    CONSTRAINT "TrainingRatingConfig_weight_range" CHECK ((("weightBasisPoints" >= 1000) AND ("weightBasisPoints" <= 10000)))
);


--
-- Name: TrainingRoundMember; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingRoundMember" (
    id text NOT NULL,
    "roundId" integer NOT NULL,
    "groupId" integer NOT NULL,
    "participantId" integer,
    "invitedUserId" integer,
    status text DEFAULT 'confirmed'::text NOT NULL,
    "confirmedAt" timestamp(3) without time zone,
    "activeFrom" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "TrainingRoundMember_identity_check" CHECK (((("participantId" IS NOT NULL) AND ("invitedUserId" IS NULL)) OR (("participantId" IS NULL) AND ("invitedUserId" IS NOT NULL))))
);


--
-- Name: TrainingRoundProblemAccess; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingRoundProblemAccess" (
    id text NOT NULL,
    "roundId" integer NOT NULL,
    "groupId" integer NOT NULL,
    "participantId" integer NOT NULL,
    "sessionProblemId" integer NOT NULL,
    "grantedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TrainingRoundProblemAssignment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingRoundProblemAssignment" (
    id text NOT NULL,
    "roundId" integer NOT NULL,
    "groupId" integer NOT NULL,
    "sessionProblemId" integer NOT NULL,
    "orderIndex" integer NOT NULL,
    alias text,
    active boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSession; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSession" (
    id integer NOT NULL,
    title text NOT NULL,
    description text,
    "organizationId" integer,
    "teamId" integer,
    "createdBy" text NOT NULL,
    "requestKey" text,
    "currentRoundId" integer,
    "statusRevision" integer DEFAULT 0 NOT NULL,
    "commandSeq" integer DEFAULT 0 NOT NULL,
    "eventSeq" integer DEFAULT 0 NOT NULL,
    "legacyState" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "TrainingSession_exactly_one_scope" CHECK ((((("organizationId" IS NOT NULL))::integer + (("teamId" IS NOT NULL))::integer) = 1))
);


--
-- Name: TrainingSessionCommand; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionCommand" (
    id text NOT NULL,
    "sessionId" integer NOT NULL,
    seq integer NOT NULL,
    type text NOT NULL,
    "targetType" public."TrainingEngineTargetType" DEFAULT 'ALL'::public."TrainingEngineTargetType" NOT NULL,
    "targetId" text,
    payload jsonb,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TrainingSessionEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionEvent" (
    id bigint NOT NULL,
    "sessionId" integer NOT NULL,
    seq integer NOT NULL,
    type text NOT NULL,
    "targetType" public."TrainingEngineTargetType" DEFAULT 'ALL'::public."TrainingEngineTargetType" NOT NULL,
    "targetId" text,
    payload jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionEvent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionEvent_id_seq" OWNED BY public."TrainingSessionEvent".id;


--
-- Name: TrainingSessionGroup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionGroup" (
    id integer NOT NULL,
    "roundId" integer NOT NULL,
    name text NOT NULL,
    "orderIndex" integer DEFAULT 0 NOT NULL,
    format public."TrainingStageFormat" DEFAULT 'OI'::public."TrainingStageFormat" NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionGroupChange; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionGroupChange" (
    id integer NOT NULL,
    "sessionId" integer NOT NULL,
    "participantId" integer NOT NULL,
    "fromGroupId" integer,
    "toGroupId" integer NOT NULL,
    "targetRoundId" integer,
    reason text NOT NULL,
    "changedBy" text NOT NULL,
    "appliedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TrainingSessionGroupChange_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionGroupChange_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionGroupChange_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionGroupChange_id_seq" OWNED BY public."TrainingSessionGroupChange".id;


--
-- Name: TrainingSessionGroup_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionGroup_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionGroup_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionGroup_id_seq" OWNED BY public."TrainingSessionGroup".id;


--
-- Name: TrainingSessionOverlay; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionOverlay" (
    id integer NOT NULL,
    "sessionId" integer NOT NULL,
    type text NOT NULL,
    "targetType" public."TrainingEngineTargetType" DEFAULT 'ALL'::public."TrainingEngineTargetType" NOT NULL,
    "targetId" text,
    "sessionProblemId" integer,
    payload jsonb,
    status text DEFAULT 'active'::text NOT NULL,
    "startedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "endedAt" timestamp(3) without time zone,
    "createdBy" text NOT NULL
);


--
-- Name: TrainingSessionOverlay_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionOverlay_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionOverlay_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionOverlay_id_seq" OWNED BY public."TrainingSessionOverlay".id;


--
-- Name: TrainingSessionParticipant; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionParticipant" (
    id integer NOT NULL,
    "sessionId" integer NOT NULL,
    "userId" integer NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "joinSource" text DEFAULT 'direct'::text NOT NULL,
    "accessRevokedAt" timestamp(3) without time zone,
    "currentSessionProblemId" integer,
    "returnSessionProblemId" integer,
    "joinedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastHeartbeatAt" timestamp(3) without time zone,
    "activeSeconds" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionParticipant_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionParticipant_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionParticipant_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionParticipant_id_seq" OWNED BY public."TrainingSessionParticipant".id;


--
-- Name: TrainingSessionProblem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionProblem" (
    id integer NOT NULL,
    "sessionId" integer NOT NULL,
    "problemId" integer NOT NULL,
    alias text,
    "titleSnapshot" text NOT NULL,
    "statementsSnapshot" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionProblemDraft; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionProblemDraft" (
    id text NOT NULL,
    "sessionId" integer NOT NULL,
    "userId" text NOT NULL,
    "sessionProblemId" integer NOT NULL,
    language text NOT NULL,
    code text NOT NULL,
    "inputFilename" text,
    "outputFilename" text,
    revision integer DEFAULT 1 NOT NULL,
    "editorFocused" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionProblemProgress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionProblemProgress" (
    id text NOT NULL,
    "participantId" integer NOT NULL,
    "sessionProblemId" integer NOT NULL,
    status public."TrainingEngineProgressStatus" DEFAULT 'NOT_STARTED'::public."TrainingEngineProgressStatus" NOT NULL,
    "firstOpenedAt" timestamp(3) without time zone,
    "lastOpenedAt" timestamp(3) without time zone,
    "activeSeconds" integer DEFAULT 0 NOT NULL,
    "attemptCount" integer DEFAULT 0 NOT NULL,
    "bestScore" integer,
    "bestVerdict" text,
    "acAt" timestamp(3) without time zone,
    "lastSubmissionAt" timestamp(3) without time zone,
    "lastProgressAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionProblem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionProblem_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionProblem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionProblem_id_seq" OWNED BY public."TrainingSessionProblem".id;


--
-- Name: TrainingSessionRound; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionRound" (
    id integer NOT NULL,
    "sessionId" integer NOT NULL,
    name text NOT NULL,
    "orderIndex" integer NOT NULL,
    "requestKey" text,
    lifecycle public."TrainingRoundLifecycle" DEFAULT 'PENDING'::public."TrainingRoundLifecycle" NOT NULL,
    "timeLimitSeconds" integer,
    "startedAt" timestamp(3) without time zone,
    "runningSince" timestamp(3) without time zone,
    "activeElapsedSeconds" integer DEFAULT 0 NOT NULL,
    "endedAt" timestamp(3) without time zone,
    "endReason" public."TrainingRoundEndReason",
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: TrainingSessionRound_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionRound_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionRound_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionRound_id_seq" OWNED BY public."TrainingSessionRound".id;


--
-- Name: TrainingSessionScoreEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TrainingSessionScoreEvent" (
    id integer NOT NULL,
    "sessionId" text NOT NULL,
    "participantId" integer NOT NULL,
    "sessionProblemId" integer NOT NULL,
    "submissionId" integer NOT NULL,
    score integer,
    verdict text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TrainingSessionScoreEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSessionScoreEvent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSessionScoreEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSessionScoreEvent_id_seq" OWNED BY public."TrainingSessionScoreEvent".id;


--
-- Name: TrainingSession_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TrainingSession_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: TrainingSession_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TrainingSession_id_seq" OWNED BY public."TrainingSession".id;


--
-- Name: User; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."User" (
    id integer NOT NULL,
    username text NOT NULL,
    "passwordHash" text NOT NULL,
    "sessionVersion" integer DEFAULT 1 NOT NULL,
    role text DEFAULT 'user'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    avatar text,
    phone text,
    email text,
    bio text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: UserBlock; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserBlock" (
    id text NOT NULL,
    "blockerId" integer NOT NULL,
    "blockedId" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "UserBlock_distinct_users" CHECK (("blockerId" <> "blockedId"))
);


--
-- Name: UserNotification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserNotification" (
    id text NOT NULL,
    "userId" integer NOT NULL,
    scope text NOT NULL,
    "contextType" text DEFAULT 'account'::text NOT NULL,
    "contextKey" text DEFAULT 'account'::text NOT NULL,
    "organizationId" text,
    type text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    href text,
    "sourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    "readAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: UserPlatformBinding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserPlatformBinding" (
    id text NOT NULL,
    "userId" integer NOT NULL,
    platform text NOT NULL,
    "platformUsername" text,
    "bindingStatus" text DEFAULT 'unbound'::text NOT NULL,
    "bindingData" text,
    "verifiedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "platformConfig" text,
    "platformUid" text,
    "statusMessage" text
);


--
-- Name: UserProblemContent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserProblemContent" (
    id integer NOT NULL,
    "problemId" integer NOT NULL,
    "userId" integer NOT NULL,
    kind text NOT NULL,
    name text,
    "nameKey" text,
    title text,
    format text NOT NULL,
    language text,
    content text,
    "fileId" text,
    visibility text DEFAULT 'private'::text NOT NULL,
    "sourceType" text DEFAULT 'blank'::text NOT NULL,
    "sourceId" text,
    "sourceNameSnapshot" text,
    "sourceAuthorSnapshot" text,
    revision integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "deletedAt" timestamp(3) without time zone
);


--
-- Name: UserProblemContent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."UserProblemContent_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: UserProblemContent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."UserProblemContent_id_seq" OWNED BY public."UserProblemContent".id;


--
-- Name: UserStatusLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserStatusLog" (
    id integer NOT NULL,
    "operatorRole" text NOT NULL,
    "oldStatus" text NOT NULL,
    "newStatus" text NOT NULL,
    reason text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "operatorId" integer NOT NULL,
    "targetId" integer NOT NULL
);


--
-- Name: UserStatusLog_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."UserStatusLog_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: UserStatusLog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."UserStatusLog_id_seq" OWNED BY public."UserStatusLog".id;


--
-- Name: User_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."User_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: User_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."User_id_seq" OWNED BY public."User".id;


--
-- Name: ValidatorSpec; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ValidatorSpec" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    "versionNumber" integer NOT NULL,
    spec jsonb NOT NULL,
    "specHash" text NOT NULL,
    "generatedSource" text NOT NULL,
    "templateVersion" text NOT NULL,
    "compileStatus" text NOT NULL,
    "compileMessage" text,
    verification jsonb,
    origin text DEFAULT 'manual'::text NOT NULL,
    "aiRequestId" text,
    "programVersionId" text,
    status text DEFAULT 'draft'::text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "activatedAt" timestamp(3) without time zone
);


--
-- Name: WrongBehaviorCluster; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."WrongBehaviorCluster" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    "corpusRevisionId" text,
    "representativeSampleId" text NOT NULL,
    "behaviorHash" text NOT NULL,
    "subtaskIds" text,
    "categoryId" text,
    weight integer DEFAULT 1 NOT NULL,
    frequency integer DEFAULT 1 NOT NULL,
    partition text DEFAULT 'evaluation'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: WrongCorpusRevision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."WrongCorpusRevision" (
    id integer NOT NULL,
    "problemId" text NOT NULL,
    "revisionNumber" integer NOT NULL,
    status text DEFAULT 'building'::text NOT NULL,
    "sampleCount" integer DEFAULT 0 NOT NULL,
    "clusterCount" integer DEFAULT 0 NOT NULL,
    "evaluationCount" integer DEFAULT 0 NOT NULL,
    "holdoutCount" integer DEFAULT 0 NOT NULL,
    "corpusHash" text,
    "createdBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "activatedAt" timestamp(3) without time zone
);


--
-- Name: WrongCorpusRevision_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."WrongCorpusRevision_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: WrongCorpusRevision_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."WrongCorpusRevision_id_seq" OWNED BY public."WrongCorpusRevision".id;


--
-- Name: WrongSolutionSample; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."WrongSolutionSample" (
    id text NOT NULL,
    "problemId" text NOT NULL,
    source text NOT NULL,
    "submissionId" integer,
    language text NOT NULL,
    "sourceSha256" text NOT NULL,
    "inputFilename" text,
    "outputFilename" text,
    "executionFingerprint" text NOT NULL,
    "sourceObjectId" text,
    result text,
    score integer,
    status text DEFAULT 'pending'::text NOT NULL,
    "behaviorHash" text,
    "subtaskIds" text,
    "clusterId" text,
    "categoryId" text,
    "createdBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: carits_sequence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.carits_sequence (
    id integer DEFAULT 1 NOT NULL,
    "nextId" integer DEFAULT 1000 NOT NULL
);


--
-- Name: AiGenerationRequest id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiGenerationRequest" ALTER COLUMN id SET DEFAULT nextval('public."AiGenerationRequest_id_seq"'::regclass);


--
-- Name: AiTokenLedgerEntry id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiTokenLedgerEntry" ALTER COLUMN id SET DEFAULT nextval('public."AiTokenLedgerEntry_id_seq"'::regclass);


--
-- Name: AiTokenPool id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiTokenPool" ALTER COLUMN id SET DEFAULT nextval('public."AiTokenPool_id_seq"'::regclass);


--
-- Name: AiUsageLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiUsageLog" ALTER COLUMN id SET DEFAULT nextval('public."AiUsageLog_id_seq"'::regclass);


--
-- Name: Assignment id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Assignment" ALTER COLUMN id SET DEFAULT nextval('public."Assignment_id_seq"'::regclass);


--
-- Name: AssignmentCorrection id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentCorrection" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentCorrection_id_seq"'::regclass);


--
-- Name: AssignmentEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentEvent" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentEvent_id_seq"'::regclass);


--
-- Name: AssignmentFeedback id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentFeedback" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentFeedback_id_seq"'::regclass);


--
-- Name: AssignmentProblem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblem" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentProblem_id_seq"'::regclass);


--
-- Name: AssignmentRecipient id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipient" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentRecipient_id_seq"'::regclass);


--
-- Name: AssignmentRecipientOverride id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipientOverride" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentRecipientOverride_id_seq"'::regclass);


--
-- Name: AssignmentScoreAdjustment id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment" ALTER COLUMN id SET DEFAULT nextval('public."AssignmentScoreAdjustment_id_seq"'::regclass);


--
-- Name: BlobObject id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlobObject" ALTER COLUMN id SET DEFAULT nextval('public."BlobObject_id_seq"'::regclass);


--
-- Name: BlogComment id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogComment" ALTER COLUMN id SET DEFAULT nextval('public."BlogComment_id_seq"'::regclass);


--
-- Name: BlogFeature id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogFeature" ALTER COLUMN id SET DEFAULT nextval('public."BlogFeature_id_seq"'::regclass);


--
-- Name: BlogPost id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPost" ALTER COLUMN id SET DEFAULT nextval('public."BlogPost_id_seq"'::regclass);


--
-- Name: BlogPostVersion id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostVersion" ALTER COLUMN id SET DEFAULT nextval('public."BlogPostVersion_id_seq"'::regclass);


--
-- Name: BlogReport id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport" ALTER COLUMN id SET DEFAULT nextval('public."BlogReport_id_seq"'::regclass);


--
-- Name: BlogSeries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeries" ALTER COLUMN id SET DEFAULT nextval('public."BlogSeries_id_seq"'::regclass);


--
-- Name: BlogSubmissionSnapshot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSubmissionSnapshot" ALTER COLUMN id SET DEFAULT nextval('public."BlogSubmissionSnapshot_id_seq"'::regclass);


--
-- Name: BlogTag id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogTag" ALTER COLUMN id SET DEFAULT nextval('public."BlogTag_id_seq"'::regclass);


--
-- Name: CanonicalSelectionRun id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CanonicalSelectionRun" ALTER COLUMN id SET DEFAULT nextval('public."CanonicalSelectionRun_id_seq"'::regclass);


--
-- Name: CaritsAccount id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsAccount" ALTER COLUMN id SET DEFAULT nextval('public."CaritsAccount_id_seq"'::regclass);


--
-- Name: CaritsTransaction id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsTransaction" ALTER COLUMN id SET DEFAULT nextval('public."CaritsTransaction_id_seq"'::regclass);


--
-- Name: ChatReport id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport" ALTER COLUMN id SET DEFAULT nextval('public."ChatReport_id_seq"'::regclass);


--
-- Name: ChatSticker id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatSticker" ALTER COLUMN id SET DEFAULT nextval('public."ChatSticker_id_seq"'::regclass);


--
-- Name: ChatStickerImport id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerImport" ALTER COLUMN id SET DEFAULT nextval('public."ChatStickerImport_id_seq"'::regclass);


--
-- Name: ChatStickerPack id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerPack" ALTER COLUMN id SET DEFAULT nextval('public."ChatStickerPack_id_seq"'::regclass);


--
-- Name: ChatUserEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatUserEvent" ALTER COLUMN id SET DEFAULT nextval('public."ChatUserEvent_id_seq"'::regclass);


--
-- Name: Contest id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest" ALTER COLUMN id SET DEFAULT nextval('public."Contest_id_seq"'::regclass);


--
-- Name: Contest publicId; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest" ALTER COLUMN "publicId" SET DEFAULT nextval('public."Contest_publicId_seq"'::regclass);


--
-- Name: ContestProblem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblem" ALTER COLUMN id SET DEFAULT nextval('public."ContestProblem_id_seq"'::regclass);


--
-- Name: ContestResource id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResource" ALTER COLUMN id SET DEFAULT nextval('public."ContestResource_id_seq"'::regclass);


--
-- Name: ContestStandingSnapshot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingSnapshot" ALTER COLUMN id SET DEFAULT nextval('public."ContestStandingSnapshot_id_seq"'::regclass);


--
-- Name: ContributionEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionEvent" ALTER COLUMN id SET DEFAULT nextval('public."ContributionEvent_id_seq"'::regclass);


--
-- Name: ContributionProject id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionProject" ALTER COLUMN id SET DEFAULT nextval('public."ContributionProject_id_seq"'::regclass);


--
-- Name: ContributionRewardDelivery id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionRewardDelivery" ALTER COLUMN id SET DEFAULT nextval('public."ContributionRewardDelivery_id_seq"'::regclass);


--
-- Name: DataProduct id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct" ALTER COLUMN id SET DEFAULT nextval('public."DataProduct_id_seq"'::regclass);


--
-- Name: DataProductPrice id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProductPrice" ALTER COLUMN id SET DEFAULT nextval('public."DataProductPrice_id_seq"'::regclass);


--
-- Name: DataPurchase id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase" ALTER COLUMN id SET DEFAULT nextval('public."DataPurchase_id_seq"'::regclass);


--
-- Name: DirectConversation id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversation" ALTER COLUMN id SET DEFAULT nextval('public."DirectConversation_id_seq"'::regclass);


--
-- Name: DirectMessage id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectMessage" ALTER COLUMN id SET DEFAULT nextval('public."DirectMessage_id_seq"'::regclass);


--
-- Name: EvaluationCreditAccount id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditAccount" ALTER COLUMN id SET DEFAULT nextval('public."EvaluationCreditAccount_id_seq"'::regclass);


--
-- Name: EvaluationCreditLedgerEntry id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditLedgerEntry" ALTER COLUMN id SET DEFAULT nextval('public."EvaluationCreditLedgerEntry_id_seq"'::regclass);


--
-- Name: EvaluationCreditWallet id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWallet" ALTER COLUMN id SET DEFAULT nextval('public."EvaluationCreditWallet_id_seq"'::regclass);


--
-- Name: EvaluationCreditWalletEntry id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWalletEntry" ALTER COLUMN id SET DEFAULT nextval('public."EvaluationCreditWalletEntry_id_seq"'::regclass);


--
-- Name: File id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."File" ALTER COLUMN id SET DEFAULT nextval('public."File_id_seq"'::regclass);


--
-- Name: FriendRequest id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FriendRequest" ALTER COLUMN id SET DEFAULT nextval('public."FriendRequest_id_seq"'::regclass);


--
-- Name: LoginLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LoginLog" ALTER COLUMN id SET DEFAULT nextval('public."LoginLog_id_seq"'::regclass);


--
-- Name: Milestone id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Milestone" ALTER COLUMN id SET DEFAULT nextval('public."Milestone_id_seq"'::regclass);


--
-- Name: OjAccount id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OjAccount" ALTER COLUMN id SET DEFAULT nextval('public."OjAccount_id_seq"'::regclass);


--
-- Name: Organization id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Organization" ALTER COLUMN id SET DEFAULT nextval('public."Organization_id_seq"'::regclass);


--
-- Name: OrganizationAuditLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationAuditLog" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationAuditLog_id_seq"'::regclass);


--
-- Name: OrganizationCreationApplication id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationCreationApplication" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationCreationApplication_id_seq"'::regclass);


--
-- Name: OrganizationInvitation id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationInvitation_id_seq"'::regclass);


--
-- Name: OrganizationJoinApplication id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationJoinApplication_id_seq"'::regclass);


--
-- Name: OrganizationMembership id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembership" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationMembership_id_seq"'::regclass);


--
-- Name: OrganizationStudentProfile id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationStudentProfile" ALTER COLUMN id SET DEFAULT nextval('public."OrganizationStudentProfile_id_seq"'::regclass);


--
-- Name: PasswordResetLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PasswordResetLog" ALTER COLUMN id SET DEFAULT nextval('public."PasswordResetLog_id_seq"'::regclass);


--
-- Name: PlatformAuditLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PlatformAuditLog" ALTER COLUMN id SET DEFAULT nextval('public."PlatformAuditLog_id_seq"'::regclass);


--
-- Name: PrincipalTransferLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PrincipalTransferLog" ALTER COLUMN id SET DEFAULT nextval('public."PrincipalTransferLog_id_seq"'::regclass);


--
-- Name: Problem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Problem" ALTER COLUMN id SET DEFAULT nextval('public."Problem_id_seq"'::regclass);


--
-- Name: ProblemAttachment id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemAttachment" ALTER COLUMN id SET DEFAULT nextval('public."ProblemAttachment_id_seq"'::regclass);


--
-- Name: ProblemCandidatePolicy id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemCandidatePolicy" ALTER COLUMN id SET DEFAULT nextval('public."ProblemCandidatePolicy_id_seq"'::regclass);


--
-- Name: ProblemDataGenerationJob id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationJob" ALTER COLUMN id SET DEFAULT nextval('public."ProblemDataGenerationJob_id_seq"'::regclass);


--
-- Name: ProblemHackAttempt id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt" ALTER COLUMN id SET DEFAULT nextval('public."ProblemHackAttempt_id_seq"'::regclass);


--
-- Name: ProblemJudgeProgram id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgram" ALTER COLUMN id SET DEFAULT nextval('public."ProblemJudgeProgram_id_seq"'::regclass);


--
-- Name: ProblemJudgeProgramAuditLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramAuditLog" ALTER COLUMN id SET DEFAULT nextval('public."ProblemJudgeProgramAuditLog_id_seq"'::regclass);


--
-- Name: ProblemJudgeProgramFixtureSet id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramFixtureSet" ALTER COLUMN id SET DEFAULT nextval('public."ProblemJudgeProgramFixtureSet_id_seq"'::regclass);


--
-- Name: ProblemJudgeProgramVerificationJob id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob" ALTER COLUMN id SET DEFAULT nextval('public."ProblemJudgeProgramVerificationJob_id_seq"'::regclass);


--
-- Name: ProblemJudgeProgramVersion id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVersion" ALTER COLUMN id SET DEFAULT nextval('public."ProblemJudgeProgramVersion_id_seq"'::regclass);


--
-- Name: ProblemList id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemList" ALTER COLUMN id SET DEFAULT nextval('public."ProblemList_id_seq"'::regclass);


--
-- Name: ProblemListSection id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListSection" ALTER COLUMN id SET DEFAULT nextval('public."ProblemListSection_id_seq"'::regclass);


--
-- Name: ProblemSolution id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution" ALTER COLUMN id SET DEFAULT nextval('public."ProblemSolution_id_seq"'::regclass);


--
-- Name: ProblemSolutionVersion id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion" ALTER COLUMN id SET DEFAULT nextval('public."ProblemSolutionVersion_id_seq"'::regclass);


--
-- Name: ProblemSubtask id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtask" ALTER COLUMN id SET DEFAULT nextval('public."ProblemSubtask_id_seq"'::regclass);


--
-- Name: ProblemTestGroup id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestGroup" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestGroup_id_seq"'::regclass);


--
-- Name: ProblemTestSetPromotionJob id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetPromotionJob" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestSetPromotionJob_id_seq"'::regclass);


--
-- Name: ProblemTestSetReader id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReader" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestSetReader_id_seq"'::regclass);


--
-- Name: ProblemTestSetSlotGroup id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroup" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestSetSlotGroup_id_seq"'::regclass);


--
-- Name: ProblemTestSetSlotSubtask id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotSubtask" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestSetSlotSubtask_id_seq"'::regclass);


--
-- Name: ProblemTestcase id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcase" ALTER COLUMN id SET DEFAULT nextval('public."ProblemTestcase_id_seq"'::regclass);


--
-- Name: QualityEvaluationJob id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob" ALTER COLUMN id SET DEFAULT nextval('public."QualityEvaluationJob_id_seq"'::regclass);


--
-- Name: RatingAccount id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingAccount" ALTER COLUMN id SET DEFAULT nextval('public."RatingAccount_id_seq"'::regclass);


--
-- Name: RatingBatch id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch" ALTER COLUMN id SET DEFAULT nextval('public."RatingBatch_id_seq"'::regclass);


--
-- Name: RatingChange id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingChange" ALTER COLUMN id SET DEFAULT nextval('public."RatingChange_id_seq"'::regclass);


--
-- Name: RatingPool id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingPool" ALTER COLUMN id SET DEFAULT nextval('public."RatingPool_id_seq"'::regclass);


--
-- Name: RatingRebuildJob id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingRebuildJob" ALTER COLUMN id SET DEFAULT nextval('public."RatingRebuildJob_id_seq"'::regclass);


--
-- Name: ResourcePurchase id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourcePurchase" ALTER COLUMN id SET DEFAULT nextval('public."ResourcePurchase_id_seq"'::regclass);


--
-- Name: SolutionContribution id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution" ALTER COLUMN id SET DEFAULT nextval('public."SolutionContribution_id_seq"'::regclass);


--
-- Name: SolutionContributionRevision id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContributionRevision" ALTER COLUMN id SET DEFAULT nextval('public."SolutionContributionRevision_id_seq"'::regclass);


--
-- Name: SolutionReview id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionReview" ALTER COLUMN id SET DEFAULT nextval('public."SolutionReview_id_seq"'::regclass);


--
-- Name: SolutionVerification id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionVerification" ALTER COLUMN id SET DEFAULT nextval('public."SolutionVerification_id_seq"'::regclass);


--
-- Name: Submission id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission" ALTER COLUMN id SET DEFAULT nextval('public."Submission_id_seq"'::regclass);


--
-- Name: Team id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Team" ALTER COLUMN id SET DEFAULT nextval('public."Team_id_seq"'::regclass);


--
-- Name: TeamMemberImportBatch id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportBatch" ALTER COLUMN id SET DEFAULT nextval('public."TeamMemberImportBatch_id_seq"'::regclass);


--
-- Name: TeamMemberImportItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportItem" ALTER COLUMN id SET DEFAULT nextval('public."TeamMemberImportItem_id_seq"'::regclass);


--
-- Name: TeamOperationLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamOperationLog" ALTER COLUMN id SET DEFAULT nextval('public."TeamOperationLog_id_seq"'::regclass);


--
-- Name: TestSetQualityIncident id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident" ALTER COLUMN id SET DEFAULT nextval('public."TestSetQualityIncident_id_seq"'::regclass);


--
-- Name: TestSetQualitySnapshot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualitySnapshot" ALTER COLUMN id SET DEFAULT nextval('public."TestSetQualitySnapshot_id_seq"'::regclass);


--
-- Name: TestcaseMembershipRetirement id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseMembershipRetirement" ALTER COLUMN id SET DEFAULT nextval('public."TestcaseMembershipRetirement_id_seq"'::regclass);


--
-- Name: TestdataFile id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataFile" ALTER COLUMN id SET DEFAULT nextval('public."TestdataFile_id_seq"'::regclass);


--
-- Name: TestdataObject id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataObject" ALTER COLUMN id SET DEFAULT nextval('public."TestdataObject_id_seq"'::regclass);


--
-- Name: TrainingSession id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSession" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSession_id_seq"'::regclass);


--
-- Name: TrainingSessionEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionEvent" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionEvent_id_seq"'::regclass);


--
-- Name: TrainingSessionGroup id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroup" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionGroup_id_seq"'::regclass);


--
-- Name: TrainingSessionGroupChange id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionGroupChange_id_seq"'::regclass);


--
-- Name: TrainingSessionOverlay id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionOverlay" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionOverlay_id_seq"'::regclass);


--
-- Name: TrainingSessionParticipant id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionParticipant_id_seq"'::regclass);


--
-- Name: TrainingSessionProblem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblem" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionProblem_id_seq"'::regclass);


--
-- Name: TrainingSessionRound id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionRound" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionRound_id_seq"'::regclass);


--
-- Name: TrainingSessionScoreEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionScoreEvent" ALTER COLUMN id SET DEFAULT nextval('public."TrainingSessionScoreEvent_id_seq"'::regclass);


--
-- Name: User id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User" ALTER COLUMN id SET DEFAULT nextval('public."User_id_seq"'::regclass);


--
-- Name: UserProblemContent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserProblemContent" ALTER COLUMN id SET DEFAULT nextval('public."UserProblemContent_id_seq"'::regclass);


--
-- Name: UserStatusLog id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserStatusLog" ALTER COLUMN id SET DEFAULT nextval('public."UserStatusLog_id_seq"'::regclass);


--
-- Name: WrongCorpusRevision id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WrongCorpusRevision" ALTER COLUMN id SET DEFAULT nextval('public."WrongCorpusRevision_id_seq"'::regclass);


--
-- Name: AiGenerationRequest AiGenerationRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiGenerationRequest"
    ADD CONSTRAINT "AiGenerationRequest_pkey" PRIMARY KEY (id);


--
-- Name: AiTokenLedgerEntry AiTokenLedgerEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiTokenLedgerEntry"
    ADD CONSTRAINT "AiTokenLedgerEntry_pkey" PRIMARY KEY (id);


--
-- Name: AiTokenPool AiTokenPool_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiTokenPool"
    ADD CONSTRAINT "AiTokenPool_pkey" PRIMARY KEY (id);


--
-- Name: AiUsageLog AiUsageLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AiUsageLog"
    ADD CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentCorrection AssignmentCorrection_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentCorrection"
    ADD CONSTRAINT "AssignmentCorrection_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentEvent AssignmentEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentEvent"
    ADD CONSTRAINT "AssignmentEvent_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentFeedback AssignmentFeedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentFeedback"
    ADD CONSTRAINT "AssignmentFeedback_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentGradeSnapshot AssignmentGradeSnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentGradeSnapshot"
    ADD CONSTRAINT "AssignmentGradeSnapshot_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentProblemProgress AssignmentProblemProgress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblemProgress"
    ADD CONSTRAINT "AssignmentProblemProgress_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentProblem AssignmentProblem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblem"
    ADD CONSTRAINT "AssignmentProblem_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentRecipientOverride AssignmentRecipientOverride_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipientOverride"
    ADD CONSTRAINT "AssignmentRecipientOverride_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentRecipient AssignmentRecipient_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipient"
    ADD CONSTRAINT "AssignmentRecipient_pkey" PRIMARY KEY (id);


--
-- Name: AssignmentScoreAdjustment AssignmentScoreAdjustment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment"
    ADD CONSTRAINT "AssignmentScoreAdjustment_pkey" PRIMARY KEY (id);


--
-- Name: Assignment Assignment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Assignment"
    ADD CONSTRAINT "Assignment_pkey" PRIMARY KEY (id);


--
-- Name: BlobObject BlobObject_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlobObject"
    ADD CONSTRAINT "BlobObject_pkey" PRIMARY KEY (id);


--
-- Name: BlobReference BlobReference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlobReference"
    ADD CONSTRAINT "BlobReference_pkey" PRIMARY KEY (id);


--
-- Name: BlogBookmark BlogBookmark_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogBookmark"
    ADD CONSTRAINT "BlogBookmark_pkey" PRIMARY KEY ("postId", "userId");


--
-- Name: BlogComment BlogComment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogComment"
    ADD CONSTRAINT "BlogComment_pkey" PRIMARY KEY (id);


--
-- Name: BlogFeature BlogFeature_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogFeature"
    ADD CONSTRAINT "BlogFeature_pkey" PRIMARY KEY (id);


--
-- Name: BlogPostDraft BlogPostDraft_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostDraft"
    ADD CONSTRAINT "BlogPostDraft_pkey" PRIMARY KEY ("postId");


--
-- Name: BlogPostTag BlogPostTag_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostTag"
    ADD CONSTRAINT "BlogPostTag_pkey" PRIMARY KEY ("postId", "tagId");


--
-- Name: BlogPostVersion BlogPostVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostVersion"
    ADD CONSTRAINT "BlogPostVersion_pkey" PRIMARY KEY (id);


--
-- Name: BlogPost BlogPost_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPost"
    ADD CONSTRAINT "BlogPost_pkey" PRIMARY KEY (id);


--
-- Name: BlogReaction BlogReaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReaction"
    ADD CONSTRAINT "BlogReaction_pkey" PRIMARY KEY ("postId", "userId", type);


--
-- Name: BlogReference BlogReference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_pkey" PRIMARY KEY (id);


--
-- Name: BlogReport BlogReport_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport"
    ADD CONSTRAINT "BlogReport_pkey" PRIMARY KEY (id);


--
-- Name: BlogSeriesEntry BlogSeriesEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeriesEntry"
    ADD CONSTRAINT "BlogSeriesEntry_pkey" PRIMARY KEY ("seriesId", "postId");


--
-- Name: BlogSeries BlogSeries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeries"
    ADD CONSTRAINT "BlogSeries_pkey" PRIMARY KEY (id);


--
-- Name: BlogSubmissionSnapshot BlogSubmissionSnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSubmissionSnapshot"
    ADD CONSTRAINT "BlogSubmissionSnapshot_pkey" PRIMARY KEY (id);


--
-- Name: BlogTag BlogTag_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogTag"
    ADD CONSTRAINT "BlogTag_pkey" PRIMARY KEY (id);


--
-- Name: BugCategory BugCategory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BugCategory"
    ADD CONSTRAINT "BugCategory_pkey" PRIMARY KEY (id);


--
-- Name: CandidateEvaluationRun CandidateEvaluationRun_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CandidateEvaluationRun"
    ADD CONSTRAINT "CandidateEvaluationRun_pkey" PRIMARY KEY (id);


--
-- Name: CanonicalSelectionRun CanonicalSelectionRun_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CanonicalSelectionRun"
    ADD CONSTRAINT "CanonicalSelectionRun_pkey" PRIMARY KEY (id);


--
-- Name: CaritsAccount CaritsAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsAccount"
    ADD CONSTRAINT "CaritsAccount_pkey" PRIMARY KEY (id);


--
-- Name: CaritsLedgerEntry CaritsLedgerEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsLedgerEntry"
    ADD CONSTRAINT "CaritsLedgerEntry_pkey" PRIMARY KEY (id);


--
-- Name: CaritsTransaction CaritsTransaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsTransaction"
    ADD CONSTRAINT "CaritsTransaction_pkey" PRIMARY KEY (id);


--
-- Name: ChatMaintenanceCursor ChatMaintenanceCursor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatMaintenanceCursor"
    ADD CONSTRAINT "ChatMaintenanceCursor_pkey" PRIMARY KEY (name);


--
-- Name: ChatPrivacySetting ChatPrivacySetting_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatPrivacySetting"
    ADD CONSTRAINT "ChatPrivacySetting_pkey" PRIMARY KEY ("userId");


--
-- Name: ChatReport ChatReport_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_pkey" PRIMARY KEY (id);


--
-- Name: ChatStickerImport ChatStickerImport_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerImport"
    ADD CONSTRAINT "ChatStickerImport_pkey" PRIMARY KEY (id);


--
-- Name: ChatStickerPack ChatStickerPack_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerPack"
    ADD CONSTRAINT "ChatStickerPack_pkey" PRIMARY KEY (id);


--
-- Name: ChatSticker ChatSticker_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatSticker"
    ADD CONSTRAINT "ChatSticker_pkey" PRIMARY KEY (id);


--
-- Name: ChatUserEvent ChatUserEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatUserEvent"
    ADD CONSTRAINT "ChatUserEvent_pkey" PRIMARY KEY (id);


--
-- Name: ContestInvitation ContestInvitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestInvitation"
    ADD CONSTRAINT "ContestInvitation_pkey" PRIMARY KEY (id);


--
-- Name: ContestParticipant ContestParticipant_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestParticipant"
    ADD CONSTRAINT "ContestParticipant_pkey" PRIMARY KEY (id);


--
-- Name: ContestProblemScore ContestProblemScore_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblemScore"
    ADD CONSTRAINT "ContestProblemScore_pkey" PRIMARY KEY (id);


--
-- Name: ContestProblem ContestProblem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblem"
    ADD CONSTRAINT "ContestProblem_pkey" PRIMARY KEY (id);


--
-- Name: ContestRecord ContestRecord_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestRecord"
    ADD CONSTRAINT "ContestRecord_pkey" PRIMARY KEY (id);


--
-- Name: ContestResource ContestResource_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResource"
    ADD CONSTRAINT "ContestResource_pkey" PRIMARY KEY (id);


--
-- Name: ContestResult ContestResult_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResult"
    ADD CONSTRAINT "ContestResult_pkey" PRIMARY KEY (id);


--
-- Name: ContestStandingEntry ContestStandingEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingEntry"
    ADD CONSTRAINT "ContestStandingEntry_pkey" PRIMARY KEY (id);


--
-- Name: ContestStandingSnapshot ContestStandingSnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingSnapshot"
    ADD CONSTRAINT "ContestStandingSnapshot_pkey" PRIMARY KEY (id);


--
-- Name: ContestUserProblemStatus ContestUserProblemStatus_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestUserProblemStatus"
    ADD CONSTRAINT "ContestUserProblemStatus_pkey" PRIMARY KEY (id);


--
-- Name: Contest Contest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest"
    ADD CONSTRAINT "Contest_pkey" PRIMARY KEY (id);


--
-- Name: ContributionEvent ContributionEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionEvent"
    ADD CONSTRAINT "ContributionEvent_pkey" PRIMARY KEY (id);


--
-- Name: ContributionProject ContributionProject_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionProject"
    ADD CONSTRAINT "ContributionProject_pkey" PRIMARY KEY (id);


--
-- Name: ContributionRewardDelivery ContributionRewardDelivery_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionRewardDelivery"
    ADD CONSTRAINT "ContributionRewardDelivery_pkey" PRIMARY KEY (id);


--
-- Name: DataEntitlement DataEntitlement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_pkey" PRIMARY KEY (id);


--
-- Name: DataProductPrice DataProductPrice_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProductPrice"
    ADD CONSTRAINT "DataProductPrice_pkey" PRIMARY KEY (id);


--
-- Name: DataProduct DataProduct_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_pkey" PRIMARY KEY (id);


--
-- Name: DataPurchase DataPurchase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_pkey" PRIMARY KEY (id);


--
-- Name: DirectConversationMember DirectConversationMember_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversationMember"
    ADD CONSTRAINT "DirectConversationMember_pkey" PRIMARY KEY (id);


--
-- Name: DirectConversation DirectConversation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversation"
    ADD CONSTRAINT "DirectConversation_pkey" PRIMARY KEY (id);


--
-- Name: DirectMessage DirectMessage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectMessage"
    ADD CONSTRAINT "DirectMessage_pkey" PRIMARY KEY (id);


--
-- Name: EvaluationCreditAccount EvaluationCreditAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditAccount"
    ADD CONSTRAINT "EvaluationCreditAccount_pkey" PRIMARY KEY (id);


--
-- Name: EvaluationCreditLedgerEntry EvaluationCreditLedgerEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditLedgerEntry"
    ADD CONSTRAINT "EvaluationCreditLedgerEntry_pkey" PRIMARY KEY (id);


--
-- Name: EvaluationCreditReservation EvaluationCreditReservation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditReservation"
    ADD CONSTRAINT "EvaluationCreditReservation_pkey" PRIMARY KEY (id);


--
-- Name: EvaluationCreditWalletEntry EvaluationCreditWalletEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWalletEntry"
    ADD CONSTRAINT "EvaluationCreditWalletEntry_pkey" PRIMARY KEY (id);


--
-- Name: EvaluationCreditWallet EvaluationCreditWallet_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWallet"
    ADD CONSTRAINT "EvaluationCreditWallet_pkey" PRIMARY KEY (id);


--
-- Name: File File_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."File"
    ADD CONSTRAINT "File_pkey" PRIMARY KEY (id);


--
-- Name: FriendRequest FriendRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FriendRequest"
    ADD CONSTRAINT "FriendRequest_pkey" PRIMARY KEY (id);


--
-- Name: Friendship Friendship_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Friendship"
    ADD CONSTRAINT "Friendship_pkey" PRIMARY KEY (id);


--
-- Name: JudgeAttempt JudgeAttempt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeAttempt"
    ADD CONSTRAINT "JudgeAttempt_pkey" PRIMARY KEY (id);


--
-- Name: JudgeNode JudgeNode_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeNode"
    ADD CONSTRAINT "JudgeNode_pkey" PRIMARY KEY ("judgeId");


--
-- Name: JudgeRun JudgeRun_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeRun"
    ADD CONSTRAINT "JudgeRun_pkey" PRIMARY KEY (id);


--
-- Name: LoginLog LoginLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LoginLog"
    ADD CONSTRAINT "LoginLog_pkey" PRIMARY KEY (id);


--
-- Name: Milestone Milestone_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Milestone"
    ADD CONSTRAINT "Milestone_pkey" PRIMARY KEY (id);


--
-- Name: OjAccount OjAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OjAccount"
    ADD CONSTRAINT "OjAccount_pkey" PRIMARY KEY (id);


--
-- Name: OjFetchJob OjFetchJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OjFetchJob"
    ADD CONSTRAINT "OjFetchJob_pkey" PRIMARY KEY (id);


--
-- Name: OjPlatformConfig OjPlatformConfig_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OjPlatformConfig"
    ADD CONSTRAINT "OjPlatformConfig_pkey" PRIMARY KEY (platform);


--
-- Name: OrganizationAuditLog OrganizationAuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationAuditLog"
    ADD CONSTRAINT "OrganizationAuditLog_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationContributionAttribution OrganizationContributionAttribution_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationContributionAttribution"
    ADD CONSTRAINT "OrganizationContributionAttribution_pkey" PRIMARY KEY ("contributionId");


--
-- Name: OrganizationCreationApplication OrganizationCreationApplication_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationCreationApplication"
    ADD CONSTRAINT "OrganizationCreationApplication_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationInvitation OrganizationInvitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationJoinApplication OrganizationJoinApplication_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication"
    ADD CONSTRAINT "OrganizationJoinApplication_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationMembershipCapability OrganizationMembershipCapability_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembershipCapability"
    ADD CONSTRAINT "OrganizationMembershipCapability_pkey" PRIMARY KEY ("membershipId", "capabilityKey");


--
-- Name: OrganizationMembershipRole OrganizationMembershipRole_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembershipRole"
    ADD CONSTRAINT "OrganizationMembershipRole_pkey" PRIMARY KEY ("membershipId", "roleKey");


--
-- Name: OrganizationMembership OrganizationMembership_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembership"
    ADD CONSTRAINT "OrganizationMembership_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationStudentProfile OrganizationStudentProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationStudentProfile"
    ADD CONSTRAINT "OrganizationStudentProfile_pkey" PRIMARY KEY (id);


--
-- Name: OrganizationTeacherProfile OrganizationTeacherProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationTeacherProfile"
    ADD CONSTRAINT "OrganizationTeacherProfile_pkey" PRIMARY KEY (id);


--
-- Name: Organization Organization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Organization"
    ADD CONSTRAINT "Organization_pkey" PRIMARY KEY (id);


--
-- Name: PasswordResetLog PasswordResetLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PasswordResetLog"
    ADD CONSTRAINT "PasswordResetLog_pkey" PRIMARY KEY (id);


--
-- Name: PersonalProfile PersonalProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PersonalProfile"
    ADD CONSTRAINT "PersonalProfile_pkey" PRIMARY KEY ("userId");


--
-- Name: PlatformAuditLog PlatformAuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PlatformAuditLog"
    ADD CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY (id);


--
-- Name: PrincipalTransferLog PrincipalTransferLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PrincipalTransferLog"
    ADD CONSTRAINT "PrincipalTransferLog_pkey" PRIMARY KEY (id);


--
-- Name: ProblemAttachment ProblemAttachment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemAttachment"
    ADD CONSTRAINT "ProblemAttachment_pkey" PRIMARY KEY (id);


--
-- Name: ProblemCandidatePolicy ProblemCandidatePolicy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemCandidatePolicy"
    ADD CONSTRAINT "ProblemCandidatePolicy_pkey" PRIMARY KEY (id);


--
-- Name: ProblemChecker ProblemChecker_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemChecker"
    ADD CONSTRAINT "ProblemChecker_pkey" PRIMARY KEY (id);


--
-- Name: ProblemDataGenerationCase ProblemDataGenerationCase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationCase"
    ADD CONSTRAINT "ProblemDataGenerationCase_pkey" PRIMARY KEY (id);


--
-- Name: ProblemDataGenerationJob ProblemDataGenerationJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationJob"
    ADD CONSTRAINT "ProblemDataGenerationJob_pkey" PRIMARY KEY (id);


--
-- Name: ProblemFeatureDefinition ProblemFeatureDefinition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemFeatureDefinition"
    ADD CONSTRAINT "ProblemFeatureDefinition_pkey" PRIMARY KEY (id);


--
-- Name: ProblemHackAttempt ProblemHackAttempt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt"
    ADD CONSTRAINT "ProblemHackAttempt_pkey" PRIMARY KEY (id);


--
-- Name: ProblemHackConfig ProblemHackConfig_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackConfig"
    ADD CONSTRAINT "ProblemHackConfig_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeHome ProblemJudgeHome_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeHome"
    ADD CONSTRAINT "ProblemJudgeHome_pkey" PRIMARY KEY ("problemId");


--
-- Name: ProblemJudgeProgramAuditLog ProblemJudgeProgramAuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramAuditLog"
    ADD CONSTRAINT "ProblemJudgeProgramAuditLog_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeProgramDraft ProblemJudgeProgramDraft_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramDraft"
    ADD CONSTRAINT "ProblemJudgeProgramDraft_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeProgramFixtureSet ProblemJudgeProgramFixtureSet_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramFixtureSet"
    ADD CONSTRAINT "ProblemJudgeProgramFixtureSet_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeProgramVerificationJob ProblemJudgeProgramVerificationJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob"
    ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeProgramVersion ProblemJudgeProgramVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVersion"
    ADD CONSTRAINT "ProblemJudgeProgramVersion_pkey" PRIMARY KEY (id);


--
-- Name: ProblemJudgeProgram ProblemJudgeProgram_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgram"
    ADD CONSTRAINT "ProblemJudgeProgram_pkey" PRIMARY KEY (id);


--
-- Name: ProblemListEntry ProblemListEntry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListEntry"
    ADD CONSTRAINT "ProblemListEntry_pkey" PRIMARY KEY (id);


--
-- Name: ProblemListSection ProblemListSection_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListSection"
    ADD CONSTRAINT "ProblemListSection_pkey" PRIMARY KEY (id);


--
-- Name: ProblemListShare ProblemListShare_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListShare"
    ADD CONSTRAINT "ProblemListShare_pkey" PRIMARY KEY (id);


--
-- Name: ProblemList ProblemList_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemList"
    ADD CONSTRAINT "ProblemList_pkey" PRIMARY KEY (id);


--
-- Name: ProblemNote ProblemNote_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemNote"
    ADD CONSTRAINT "ProblemNote_pkey" PRIMARY KEY (id);


--
-- Name: ProblemQualityAssessment ProblemQualityAssessment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemQualityAssessment"
    ADD CONSTRAINT "ProblemQualityAssessment_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSolutionProfile ProblemSolutionProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionProfile"
    ADD CONSTRAINT "ProblemSolutionProfile_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion"
    ADD CONSTRAINT "ProblemSolutionVersion_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSolution ProblemSolution_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution"
    ADD CONSTRAINT "ProblemSolution_pkey" PRIMARY KEY (id);


--
-- Name: ProblemStatement ProblemStatement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemStatement"
    ADD CONSTRAINT "ProblemStatement_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSubtaskDependency ProblemSubtaskDependency_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtaskDependency"
    ADD CONSTRAINT "ProblemSubtaskDependency_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSubtaskRule ProblemSubtaskRule_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtaskRule"
    ADD CONSTRAINT "ProblemSubtaskRule_pkey" PRIMARY KEY (id);


--
-- Name: ProblemSubtask ProblemSubtask_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtask"
    ADD CONSTRAINT "ProblemSubtask_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestGroup ProblemTestGroup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestGroup"
    ADD CONSTRAINT "ProblemTestGroup_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetPromotionJob ProblemTestSetPromotionJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetPromotionJob"
    ADD CONSTRAINT "ProblemTestSetPromotionJob_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetReader ProblemTestSetReader_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReader"
    ADD CONSTRAINT "ProblemTestSetReader_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetReplica ProblemTestSetReplica_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReplica"
    ADD CONSTRAINT "ProblemTestSetReplica_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlotCase ProblemTestSetSlotCase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotCase"
    ADD CONSTRAINT "ProblemTestSetSlotCase_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlotDependency ProblemTestSetSlotDependency_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotDependency"
    ADD CONSTRAINT "ProblemTestSetSlotDependency_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlotGroup ProblemTestSetSlotGroup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroup"
    ADD CONSTRAINT "ProblemTestSetSlotGroup_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlotSubtask ProblemTestSetSlotSubtask_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotSubtask"
    ADD CONSTRAINT "ProblemTestSetSlotSubtask_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestSetSlot ProblemTestSetSlot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlot"
    ADD CONSTRAINT "ProblemTestSetSlot_pkey" PRIMARY KEY ("problemId", slot);


--
-- Name: ProblemTestSetWriter ProblemTestSetWriter_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetWriter"
    ADD CONSTRAINT "ProblemTestSetWriter_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestcaseGroup ProblemTestcaseGroup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcaseGroup"
    ADD CONSTRAINT "ProblemTestcaseGroup_pkey" PRIMARY KEY (id);


--
-- Name: ProblemTestcase ProblemTestcase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcase"
    ADD CONSTRAINT "ProblemTestcase_pkey" PRIMARY KEY (id);


--
-- Name: Problem Problem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Problem"
    ADD CONSTRAINT "Problem_pkey" PRIMARY KEY (id);


--
-- Name: QualityEvaluationJob QualityEvaluationJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob"
    ADD CONSTRAINT "QualityEvaluationJob_pkey" PRIMARY KEY (id);


--
-- Name: RatingAccount RatingAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingAccount"
    ADD CONSTRAINT "RatingAccount_pkey" PRIMARY KEY (id);


--
-- Name: RatingBatch RatingBatch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch"
    ADD CONSTRAINT "RatingBatch_pkey" PRIMARY KEY (id);


--
-- Name: RatingChange RatingChange_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingChange"
    ADD CONSTRAINT "RatingChange_pkey" PRIMARY KEY (id);


--
-- Name: RatingPool RatingPool_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingPool"
    ADD CONSTRAINT "RatingPool_pkey" PRIMARY KEY (id);


--
-- Name: RatingRebuildJob RatingRebuildJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingRebuildJob"
    ADD CONSTRAINT "RatingRebuildJob_pkey" PRIMARY KEY (id);


--
-- Name: RejudgeBatch RejudgeBatch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RejudgeBatch"
    ADD CONSTRAINT "RejudgeBatch_pkey" PRIMARY KEY (id);


--
-- Name: ResourceIdMigrationMap ResourceIdMigrationMap_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourceIdMigrationMap"
    ADD CONSTRAINT "ResourceIdMigrationMap_pkey" PRIMARY KEY ("modelName", "oldId");


--
-- Name: ResourcePurchase ResourcePurchase_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourcePurchase"
    ADD CONSTRAINT "ResourcePurchase_pkey" PRIMARY KEY (id);


--
-- Name: SchoolProblemList SchoolProblemList_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SchoolProblemList"
    ADD CONSTRAINT "SchoolProblemList_pkey" PRIMARY KEY (id);


--
-- Name: School School_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."School"
    ADD CONSTRAINT "School_pkey" PRIMARY KEY (id);


--
-- Name: SolutionContentFingerprint SolutionContentFingerprint_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContentFingerprint"
    ADD CONSTRAINT "SolutionContentFingerprint_pkey" PRIMARY KEY (id);


--
-- Name: SolutionContributionRevision SolutionContributionRevision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContributionRevision"
    ADD CONSTRAINT "SolutionContributionRevision_pkey" PRIMARY KEY (id);


--
-- Name: SolutionContribution SolutionContribution_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_pkey" PRIMARY KEY (id);


--
-- Name: SolutionReview SolutionReview_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionReview"
    ADD CONSTRAINT "SolutionReview_pkey" PRIMARY KEY (id);


--
-- Name: SolutionSimilarityCheck SolutionSimilarityCheck_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityCheck"
    ADD CONSTRAINT "SolutionSimilarityCheck_pkey" PRIMARY KEY (id);


--
-- Name: SolutionSimilarityJob SolutionSimilarityJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityJob"
    ADD CONSTRAINT "SolutionSimilarityJob_pkey" PRIMARY KEY (id);


--
-- Name: SolutionVerification SolutionVerification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionVerification"
    ADD CONSTRAINT "SolutionVerification_pkey" PRIMARY KEY (id);


--
-- Name: Submission Submission_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_pkey" PRIMARY KEY (id);


--
-- Name: TeamJoinRequest TeamJoinRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamJoinRequest"
    ADD CONSTRAINT "TeamJoinRequest_pkey" PRIMARY KEY (id);


--
-- Name: TeamMemberExternalAccount TeamMemberExternalAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberExternalAccount"
    ADD CONSTRAINT "TeamMemberExternalAccount_pkey" PRIMARY KEY (id);


--
-- Name: TeamMemberImportBatch TeamMemberImportBatch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportBatch"
    ADD CONSTRAINT "TeamMemberImportBatch_pkey" PRIMARY KEY (id);


--
-- Name: TeamMemberImportItem TeamMemberImportItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportItem"
    ADD CONSTRAINT "TeamMemberImportItem_pkey" PRIMARY KEY (id);


--
-- Name: TeamMember TeamMember_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMember"
    ADD CONSTRAINT "TeamMember_pkey" PRIMARY KEY (id);


--
-- Name: TeamOperationLog TeamOperationLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamOperationLog"
    ADD CONSTRAINT "TeamOperationLog_pkey" PRIMARY KEY (id);


--
-- Name: TeamProblemList TeamProblemList_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamProblemList"
    ADD CONSTRAINT "TeamProblemList_pkey" PRIMARY KEY (id);


--
-- Name: Team Team_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Team"
    ADD CONSTRAINT "Team_pkey" PRIMARY KEY (id);


--
-- Name: TestSetQualityIncident TestSetQualityIncident_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident"
    ADD CONSTRAINT "TestSetQualityIncident_pkey" PRIMARY KEY (id);


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualitySnapshot"
    ADD CONSTRAINT "TestSetQualitySnapshot_pkey" PRIMARY KEY (id);


--
-- Name: TestcaseCandidate TestcaseCandidate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_pkey" PRIMARY KEY (id);


--
-- Name: TestcaseMembershipRetirement TestcaseMembershipRetirement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseMembershipRetirement"
    ADD CONSTRAINT "TestcaseMembershipRetirement_pkey" PRIMARY KEY (id);


--
-- Name: TestdataFile TestdataFile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataFile"
    ADD CONSTRAINT "TestdataFile_pkey" PRIMARY KEY (id);


--
-- Name: TestdataObject TestdataObject_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataObject"
    ADD CONSTRAINT "TestdataObject_pkey" PRIMARY KEY (id);


--
-- Name: TrainingInvitation TrainingInvitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingInvitation"
    ADD CONSTRAINT "TrainingInvitation_pkey" PRIMARY KEY (id);


--
-- Name: TrainingRatingConfig TrainingRatingConfig_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRatingConfig"
    ADD CONSTRAINT "TrainingRatingConfig_pkey" PRIMARY KEY ("contestId");


--
-- Name: TrainingRoundMember TrainingRoundMember_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundMember"
    ADD CONSTRAINT "TrainingRoundMember_pkey" PRIMARY KEY (id);


--
-- Name: TrainingRoundProblemAccess TrainingRoundProblemAccess_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAccess"
    ADD CONSTRAINT "TrainingRoundProblemAccess_pkey" PRIMARY KEY (id);


--
-- Name: TrainingRoundProblemAssignment TrainingRoundProblemAssignment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAssignment"
    ADD CONSTRAINT "TrainingRoundProblemAssignment_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionCommand TrainingSessionCommand_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionCommand"
    ADD CONSTRAINT "TrainingSessionCommand_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionEvent TrainingSessionEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionEvent"
    ADD CONSTRAINT "TrainingSessionEvent_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionGroup TrainingSessionGroup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroup"
    ADD CONSTRAINT "TrainingSessionGroup_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionOverlay TrainingSessionOverlay_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionOverlay"
    ADD CONSTRAINT "TrainingSessionOverlay_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionParticipant TrainingSessionParticipant_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant"
    ADD CONSTRAINT "TrainingSessionParticipant_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionProblemDraft TrainingSessionProblemDraft_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemDraft"
    ADD CONSTRAINT "TrainingSessionProblemDraft_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionProblemProgress TrainingSessionProblemProgress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemProgress"
    ADD CONSTRAINT "TrainingSessionProblemProgress_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionProblem TrainingSessionProblem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblem"
    ADD CONSTRAINT "TrainingSessionProblem_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionRound TrainingSessionRound_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionRound"
    ADD CONSTRAINT "TrainingSessionRound_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSessionScoreEvent TrainingSessionScoreEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionScoreEvent"
    ADD CONSTRAINT "TrainingSessionScoreEvent_pkey" PRIMARY KEY (id);


--
-- Name: TrainingSession TrainingSession_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSession"
    ADD CONSTRAINT "TrainingSession_pkey" PRIMARY KEY (id);


--
-- Name: UserBlock UserBlock_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserBlock"
    ADD CONSTRAINT "UserBlock_pkey" PRIMARY KEY (id);


--
-- Name: UserNotification UserNotification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserNotification"
    ADD CONSTRAINT "UserNotification_pkey" PRIMARY KEY (id);


--
-- Name: UserPlatformBinding UserPlatformBinding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserPlatformBinding"
    ADD CONSTRAINT "UserPlatformBinding_pkey" PRIMARY KEY (id);


--
-- Name: UserProblemContent UserProblemContent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserProblemContent"
    ADD CONSTRAINT "UserProblemContent_pkey" PRIMARY KEY (id);


--
-- Name: UserStatusLog UserStatusLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserStatusLog"
    ADD CONSTRAINT "UserStatusLog_pkey" PRIMARY KEY (id);


--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);


--
-- Name: ValidatorSpec ValidatorSpec_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ValidatorSpec"
    ADD CONSTRAINT "ValidatorSpec_pkey" PRIMARY KEY (id);


--
-- Name: WrongBehaviorCluster WrongBehaviorCluster_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WrongBehaviorCluster"
    ADD CONSTRAINT "WrongBehaviorCluster_pkey" PRIMARY KEY (id);


--
-- Name: WrongCorpusRevision WrongCorpusRevision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WrongCorpusRevision"
    ADD CONSTRAINT "WrongCorpusRevision_pkey" PRIMARY KEY (id);


--
-- Name: WrongSolutionSample WrongSolutionSample_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."WrongSolutionSample"
    ADD CONSTRAINT "WrongSolutionSample_pkey" PRIMARY KEY (id);


--
-- Name: _prisma_migrations _prisma_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public._prisma_migrations
    ADD CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id);


--
-- Name: carits_sequence carits_sequence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.carits_sequence
    ADD CONSTRAINT carits_sequence_pkey PRIMARY KEY (id);


--
-- Name: AiGenerationRequest_parentRequestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiGenerationRequest_parentRequestId_idx" ON public."AiGenerationRequest" USING btree ("parentRequestId");


--
-- Name: AiGenerationRequest_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiGenerationRequest_problemId_createdAt_idx" ON public."AiGenerationRequest" USING btree ("problemId", "createdAt");


--
-- Name: AiGenerationRequest_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiGenerationRequest_status_createdAt_idx" ON public."AiGenerationRequest" USING btree (status, "createdAt");


--
-- Name: AiGenerationRequest_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiGenerationRequest_userId_createdAt_idx" ON public."AiGenerationRequest" USING btree ("userId", "createdAt");


--
-- Name: AiTokenLedgerEntry_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AiTokenLedgerEntry_idempotencyKey_key" ON public."AiTokenLedgerEntry" USING btree ("idempotencyKey");


--
-- Name: AiTokenLedgerEntry_poolId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiTokenLedgerEntry_poolId_createdAt_idx" ON public."AiTokenLedgerEntry" USING btree ("poolId", "createdAt");


--
-- Name: AiTokenLedgerEntry_requestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiTokenLedgerEntry_requestId_idx" ON public."AiTokenLedgerEntry" USING btree ("requestId");


--
-- Name: AiUsageLog_requestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiUsageLog_requestId_idx" ON public."AiUsageLog" USING btree ("requestId");


--
-- Name: AiUsageLog_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiUsageLog_userId_createdAt_idx" ON public."AiUsageLog" USING btree ("userId", "createdAt");


--
-- Name: AiUsageLog_userId_problemId_action_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiUsageLog_userId_problemId_action_createdAt_idx" ON public."AiUsageLog" USING btree ("userId", "problemId", action, "createdAt");


--
-- Name: AssignmentCorrection_assignmentId_status_dueAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentCorrection_assignmentId_status_dueAt_idx" ON public."AssignmentCorrection" USING btree ("assignmentId", status, "dueAt");


--
-- Name: AssignmentCorrection_policyEvaluationKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentCorrection_policyEvaluationKey_key" ON public."AssignmentCorrection" USING btree ("policyEvaluationKey");


--
-- Name: AssignmentCorrection_recipientId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentCorrection_recipientId_status_idx" ON public."AssignmentCorrection" USING btree ("recipientId", status);


--
-- Name: AssignmentEvent_assignmentId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentEvent_assignmentId_createdAt_idx" ON public."AssignmentEvent" USING btree ("assignmentId", "createdAt");


--
-- Name: AssignmentEvent_assignmentId_seq_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentEvent_assignmentId_seq_key" ON public."AssignmentEvent" USING btree ("assignmentId", seq);


--
-- Name: AssignmentFeedback_assignmentId_recipientId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentFeedback_assignmentId_recipientId_createdAt_idx" ON public."AssignmentFeedback" USING btree ("assignmentId", "recipientId", "createdAt");


--
-- Name: AssignmentGradeSnapshot_assignmentId_type_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentGradeSnapshot_assignmentId_type_createdAt_idx" ON public."AssignmentGradeSnapshot" USING btree ("assignmentId", type, "createdAt");


--
-- Name: AssignmentGradeSnapshot_assignment_recipient_type_rev_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentGradeSnapshot_assignment_recipient_type_rev_key" ON public."AssignmentGradeSnapshot" USING btree ("assignmentId", "recipientId", type, revision);


--
-- Name: AssignmentProblemProgress_assignmentId_learningStatus_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentProblemProgress_assignmentId_learningStatus_idx" ON public."AssignmentProblemProgress" USING btree ("assignmentId", "learningStatus");


--
-- Name: AssignmentProblemProgress_assignmentProblemId_recipientId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentProblemProgress_assignmentProblemId_recipientId_key" ON public."AssignmentProblemProgress" USING btree ("assignmentProblemId", "recipientId");


--
-- Name: AssignmentProblemProgress_recipientId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentProblemProgress_recipientId_updatedAt_idx" ON public."AssignmentProblemProgress" USING btree ("recipientId", "updatedAt");


--
-- Name: AssignmentProblem_assignmentId_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentProblem_assignmentId_orderIndex_key" ON public."AssignmentProblem" USING btree ("assignmentId", "orderIndex");


--
-- Name: AssignmentProblem_assignmentId_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentProblem_assignmentId_problemId_key" ON public."AssignmentProblem" USING btree ("assignmentId", "problemId");


--
-- Name: AssignmentProblem_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentProblem_problemId_idx" ON public."AssignmentProblem" USING btree ("problemId");


--
-- Name: AssignmentRecipientOverride_assignmentId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentRecipientOverride_assignmentId_createdAt_idx" ON public."AssignmentRecipientOverride" USING btree ("assignmentId", "createdAt");


--
-- Name: AssignmentRecipientOverride_recipientId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentRecipientOverride_recipientId_createdAt_idx" ON public."AssignmentRecipientOverride" USING btree ("recipientId", "createdAt");


--
-- Name: AssignmentRecipient_assignmentId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentRecipient_assignmentId_status_idx" ON public."AssignmentRecipient" USING btree ("assignmentId", status);


--
-- Name: AssignmentRecipient_assignmentId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AssignmentRecipient_assignmentId_userId_key" ON public."AssignmentRecipient" USING btree ("assignmentId", "userId");


--
-- Name: AssignmentRecipient_membershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentRecipient_membershipId_idx" ON public."AssignmentRecipient" USING btree ("membershipId");


--
-- Name: AssignmentRecipient_userId_status_dueAtEffective_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentRecipient_userId_status_dueAtEffective_idx" ON public."AssignmentRecipient" USING btree ("userId", status, "dueAtEffective");


--
-- Name: AssignmentScoreAdjustment_assignment_recipient_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentScoreAdjustment_assignment_recipient_created_idx" ON public."AssignmentScoreAdjustment" USING btree ("assignmentId", "recipientId", "createdAt");


--
-- Name: AssignmentScoreAdjustment_reversedAdjustmentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AssignmentScoreAdjustment_reversedAdjustmentId_idx" ON public."AssignmentScoreAdjustment" USING btree ("reversedAdjustmentId");


--
-- Name: Assignment_createdByMembershipId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_createdByMembershipId_createdAt_idx" ON public."Assignment" USING btree ("createdByMembershipId", "createdAt");


--
-- Name: Assignment_organizationId_status_openAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_organizationId_status_openAt_idx" ON public."Assignment" USING btree ("organizationId", status, "openAt");


--
-- Name: Assignment_status_closeAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_status_closeAt_idx" ON public."Assignment" USING btree (status, "closeAt");


--
-- Name: Assignment_status_dueAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_status_dueAt_idx" ON public."Assignment" USING btree (status, "dueAt");


--
-- Name: Assignment_status_publishAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_status_publishAt_idx" ON public."Assignment" USING btree (status, "publishAt");


--
-- Name: Assignment_teamId_status_openAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Assignment_teamId_status_openAt_idx" ON public."Assignment" USING btree ("teamId", status, "openAt");


--
-- Name: BlobObject_sha256_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlobObject_sha256_key" ON public."BlobObject" USING btree (sha256);


--
-- Name: BlobObject_storageKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlobObject_storageKey_key" ON public."BlobObject" USING btree ("storageKey");


--
-- Name: BlobObject_storageTier_deleteAfter_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlobObject_storageTier_deleteAfter_idx" ON public."BlobObject" USING btree ("storageTier", "deleteAfter");


--
-- Name: BlobReference_blobId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlobReference_blobId_idx" ON public."BlobReference" USING btree ("blobId");


--
-- Name: BlobReference_ownerType_ownerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlobReference_ownerType_ownerId_idx" ON public."BlobReference" USING btree ("ownerType", "ownerId");


--
-- Name: BlobReference_ownerType_ownerId_role_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlobReference_ownerType_ownerId_role_key" ON public."BlobReference" USING btree ("ownerType", "ownerId", role);


--
-- Name: BlogBookmark_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogBookmark_userId_createdAt_idx" ON public."BlogBookmark" USING btree ("userId", "createdAt");


--
-- Name: BlogComment_authorUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogComment_authorUserId_createdAt_idx" ON public."BlogComment" USING btree ("authorUserId", "createdAt");


--
-- Name: BlogComment_parentId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogComment_parentId_createdAt_idx" ON public."BlogComment" USING btree ("parentId", "createdAt");


--
-- Name: BlogComment_postId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogComment_postId_status_createdAt_idx" ON public."BlogComment" USING btree ("postId", status, "createdAt");


--
-- Name: BlogFeature_postId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogFeature_postId_status_idx" ON public."BlogFeature" USING btree ("postId", status);


--
-- Name: BlogFeature_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogFeature_status_createdAt_idx" ON public."BlogFeature" USING btree (status, "createdAt");


--
-- Name: BlogPostDraft_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostDraft_updatedAt_idx" ON public."BlogPostDraft" USING btree ("updatedAt");


--
-- Name: BlogPostTag_addedByUserId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostTag_addedByUserId_idx" ON public."BlogPostTag" USING btree ("addedByUserId");


--
-- Name: BlogPostTag_tagId_postId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostTag_tagId_postId_idx" ON public."BlogPostTag" USING btree ("tagId", "postId");


--
-- Name: BlogPostVersion_contentHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostVersion_contentHash_idx" ON public."BlogPostVersion" USING btree ("contentHash");


--
-- Name: BlogPostVersion_postId_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostVersion_postId_publishedAt_idx" ON public."BlogPostVersion" USING btree ("postId", "publishedAt");


--
-- Name: BlogPostVersion_postId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogPostVersion_postId_version_key" ON public."BlogPostVersion" USING btree ("postId", version);


--
-- Name: BlogPostVersion_sourceVersionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostVersion_sourceVersionId_idx" ON public."BlogPostVersion" USING btree ("sourceVersionId");


--
-- Name: BlogPostVersion_visibility_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPostVersion_visibility_publishedAt_idx" ON public."BlogPostVersion" USING btree (visibility, "publishedAt");


--
-- Name: BlogPost_authorUserId_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogPost_authorUserId_slug_key" ON public."BlogPost" USING btree ("authorUserId", slug);


--
-- Name: BlogPost_authorUserId_status_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPost_authorUserId_status_updatedAt_idx" ON public."BlogPost" USING btree ("authorUserId", status, "updatedAt");


--
-- Name: BlogPost_currentVersionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogPost_currentVersionId_key" ON public."BlogPost" USING btree ("currentVersionId");


--
-- Name: BlogPost_organizationId_status_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPost_organizationId_status_publishedAt_idx" ON public."BlogPost" USING btree ("organizationId", status, "publishedAt");


--
-- Name: BlogPost_status_visibility_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogPost_status_visibility_publishedAt_idx" ON public."BlogPost" USING btree (status, visibility, "publishedAt");


--
-- Name: BlogReaction_postId_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReaction_postId_type_idx" ON public."BlogReaction" USING btree ("postId", type);


--
-- Name: BlogReaction_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReaction_userId_createdAt_idx" ON public."BlogReaction" USING btree ("userId", "createdAt");


--
-- Name: BlogReference_contestId_relationType_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_contestId_relationType_idx" ON public."BlogReference" USING btree ("contestId", "relationType");


--
-- Name: BlogReference_postVersionId_ordinal_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogReference_postVersionId_ordinal_key" ON public."BlogReference" USING btree ("postVersionId", ordinal);


--
-- Name: BlogReference_problemId_relationType_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_problemId_relationType_idx" ON public."BlogReference" USING btree ("problemId", "relationType");


--
-- Name: BlogReference_ratingChangeId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_ratingChangeId_idx" ON public."BlogReference" USING btree ("ratingChangeId");


--
-- Name: BlogReference_referenceType_referenceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_referenceType_referenceId_idx" ON public."BlogReference" USING btree ("referenceType", "referenceId");


--
-- Name: BlogReference_solutionVersionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_solutionVersionId_idx" ON public."BlogReference" USING btree ("solutionVersionId");


--
-- Name: BlogReference_standingSnapshotId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_standingSnapshotId_idx" ON public."BlogReference" USING btree ("standingSnapshotId");


--
-- Name: BlogReference_submissionSnapshotId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReference_submissionSnapshotId_idx" ON public."BlogReference" USING btree ("submissionSnapshotId");


--
-- Name: BlogReport_commentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReport_commentId_idx" ON public."BlogReport" USING btree ("commentId");


--
-- Name: BlogReport_postId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReport_postId_status_idx" ON public."BlogReport" USING btree ("postId", status);


--
-- Name: BlogReport_reporterUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReport_reporterUserId_createdAt_idx" ON public."BlogReport" USING btree ("reporterUserId", "createdAt");


--
-- Name: BlogReport_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogReport_status_createdAt_idx" ON public."BlogReport" USING btree (status, "createdAt");


--
-- Name: BlogSeriesEntry_postId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSeriesEntry_postId_idx" ON public."BlogSeriesEntry" USING btree ("postId");


--
-- Name: BlogSeriesEntry_seriesId_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogSeriesEntry_seriesId_orderIndex_key" ON public."BlogSeriesEntry" USING btree ("seriesId", "orderIndex");


--
-- Name: BlogSeries_organizationId_visibility_archivedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSeries_organizationId_visibility_archivedAt_idx" ON public."BlogSeries" USING btree ("organizationId", visibility, "archivedAt");


--
-- Name: BlogSeries_ownerUserId_archivedAt_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSeries_ownerUserId_archivedAt_updatedAt_idx" ON public."BlogSeries" USING btree ("ownerUserId", "archivedAt", "updatedAt");


--
-- Name: BlogSeries_scopeKey_normalizedKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogSeries_scopeKey_normalizedKey_key" ON public."BlogSeries" USING btree ("scopeKey", "normalizedKey");


--
-- Name: BlogSubmissionSnapshot_contentHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSubmissionSnapshot_contentHash_idx" ON public."BlogSubmissionSnapshot" USING btree ("contentHash");


--
-- Name: BlogSubmissionSnapshot_ownerUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSubmissionSnapshot_ownerUserId_createdAt_idx" ON public."BlogSubmissionSnapshot" USING btree ("ownerUserId", "createdAt");


--
-- Name: BlogSubmissionSnapshot_submissionId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogSubmissionSnapshot_submissionId_createdAt_idx" ON public."BlogSubmissionSnapshot" USING btree ("submissionId", "createdAt");


--
-- Name: BlogTag_kind_normalizedKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogTag_kind_normalizedKey_idx" ON public."BlogTag" USING btree (kind, "normalizedKey");


--
-- Name: BlogTag_ownerUserId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BlogTag_ownerUserId_updatedAt_idx" ON public."BlogTag" USING btree ("ownerUserId", "updatedAt");


--
-- Name: BlogTag_scopeKey_normalizedKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BlogTag_scopeKey_normalizedKey_key" ON public."BlogTag" USING btree ("scopeKey", "normalizedKey");


--
-- Name: BugCategory_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BugCategory_problemId_idx" ON public."BugCategory" USING btree ("problemId");


--
-- Name: BugCategory_problemId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "BugCategory_problemId_key_key" ON public."BugCategory" USING btree ("problemId", key);


--
-- Name: CandidateEvaluationRun_budgetTaskId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CandidateEvaluationRun_budgetTaskId_idx" ON public."CandidateEvaluationRun" USING btree ("budgetTaskId");


--
-- Name: CandidateEvaluationRun_candidateId_stage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CandidateEvaluationRun_candidateId_stage_idx" ON public."CandidateEvaluationRun" USING btree ("candidateId", stage);


--
-- Name: CandidateEvaluationRun_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CandidateEvaluationRun_problemId_status_createdAt_idx" ON public."CandidateEvaluationRun" USING btree ("problemId", status, "createdAt");


--
-- Name: CandidateEvaluationRun_status_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CandidateEvaluationRun_status_leaseExpiresAt_idx" ON public."CandidateEvaluationRun" USING btree (status, "leaseExpiresAt");


--
-- Name: CandidateEvaluationRun_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CandidateEvaluationRun_testSetReaderId_key" ON public."CandidateEvaluationRun" USING btree ("testSetReaderId");


--
-- Name: CanonicalSelectionRun_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CanonicalSelectionRun_problemId_status_createdAt_idx" ON public."CanonicalSelectionRun" USING btree ("problemId", status, "createdAt");


--
-- Name: CanonicalSelectionRun_promotedGraphHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CanonicalSelectionRun_promotedGraphHash_idx" ON public."CanonicalSelectionRun" USING btree ("promotedGraphHash");


--
-- Name: CaritsAccount_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CaritsAccount_organizationId_key" ON public."CaritsAccount" USING btree ("organizationId");


--
-- Name: CaritsAccount_ownerType_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CaritsAccount_ownerType_status_idx" ON public."CaritsAccount" USING btree ("ownerType", status);


--
-- Name: CaritsAccount_systemKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CaritsAccount_systemKey_key" ON public."CaritsAccount" USING btree ("systemKey");


--
-- Name: CaritsAccount_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CaritsAccount_userId_key" ON public."CaritsAccount" USING btree ("userId");


--
-- Name: CaritsLedgerEntry_accountId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CaritsLedgerEntry_accountId_createdAt_idx" ON public."CaritsLedgerEntry" USING btree ("accountId", "createdAt");


--
-- Name: CaritsLedgerEntry_transactionId_accountId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CaritsLedgerEntry_transactionId_accountId_key" ON public."CaritsLedgerEntry" USING btree ("transactionId", "accountId");


--
-- Name: CaritsLedgerEntry_transactionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CaritsLedgerEntry_transactionId_idx" ON public."CaritsLedgerEntry" USING btree ("transactionId");


--
-- Name: CaritsTransaction_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CaritsTransaction_idempotencyKey_key" ON public."CaritsTransaction" USING btree ("idempotencyKey");


--
-- Name: CaritsTransaction_organizationId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CaritsTransaction_organizationId_createdAt_idx" ON public."CaritsTransaction" USING btree ("organizationId", "createdAt");


--
-- Name: CaritsTransaction_referenceType_referenceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CaritsTransaction_referenceType_referenceId_idx" ON public."CaritsTransaction" USING btree ("referenceType", "referenceId");


--
-- Name: ChatReport_messageId_reporterUserId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatReport_messageId_reporterUserId_status_idx" ON public."ChatReport" USING btree ("messageId", "reporterUserId", status);


--
-- Name: ChatReport_pending_reporter_message_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ChatReport_pending_reporter_message_key" ON public."ChatReport" USING btree ("messageId", "reporterUserId") WHERE (status = 'pending'::text);


--
-- Name: ChatReport_reporterUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatReport_reporterUserId_createdAt_idx" ON public."ChatReport" USING btree ("reporterUserId", "createdAt");


--
-- Name: ChatReport_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatReport_status_createdAt_idx" ON public."ChatReport" USING btree (status, "createdAt");


--
-- Name: ChatReport_targetUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatReport_targetUserId_createdAt_idx" ON public."ChatReport" USING btree ("targetUserId", "createdAt");


--
-- Name: ChatStickerImport_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatStickerImport_expiresAt_idx" ON public."ChatStickerImport" USING btree ("expiresAt");


--
-- Name: ChatStickerImport_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatStickerImport_status_createdAt_idx" ON public."ChatStickerImport" USING btree (status, "createdAt");


--
-- Name: ChatStickerPack_key_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ChatStickerPack_key_version_key" ON public."ChatStickerPack" USING btree (key, version);


--
-- Name: ChatStickerPack_status_sortOrder_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatStickerPack_status_sortOrder_createdAt_idx" ON public."ChatStickerPack" USING btree (status, "sortOrder", "createdAt");


--
-- Name: ChatSticker_assetBlobId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatSticker_assetBlobId_idx" ON public."ChatSticker" USING btree ("assetBlobId");


--
-- Name: ChatSticker_packId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ChatSticker_packId_key_key" ON public."ChatSticker" USING btree ("packId", key);


--
-- Name: ChatSticker_packId_status_sortOrder_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatSticker_packId_status_sortOrder_idx" ON public."ChatSticker" USING btree ("packId", status, "sortOrder");


--
-- Name: ChatSticker_posterBlobId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatSticker_posterBlobId_idx" ON public."ChatSticker" USING btree ("posterBlobId");


--
-- Name: ChatUserEvent_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatUserEvent_expiresAt_idx" ON public."ChatUserEvent" USING btree ("expiresAt");


--
-- Name: ChatUserEvent_userId_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ChatUserEvent_userId_id_idx" ON public."ChatUserEvent" USING btree ("userId", id);


--
-- Name: ContestInvitation_contestId_inviteeUserId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestInvitation_contestId_inviteeUserId_key" ON public."ContestInvitation" USING btree ("contestId", "inviteeUserId");


--
-- Name: ContestInvitation_invitedBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestInvitation_invitedBy_createdAt_idx" ON public."ContestInvitation" USING btree ("invitedBy", "createdAt");


--
-- Name: ContestInvitation_inviteeUserId_status_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestInvitation_inviteeUserId_status_expiresAt_idx" ON public."ContestInvitation" USING btree ("inviteeUserId", status, "expiresAt");


--
-- Name: ContestParticipant_contestId_userId_accessStatus_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestParticipant_contestId_userId_accessStatus_idx" ON public."ContestParticipant" USING btree ("contestId", "userId", "accessStatus");


--
-- Name: ContestParticipant_contestId_userId_userType_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestParticipant_contestId_userId_userType_key" ON public."ContestParticipant" USING btree ("contestId", "userId", "userType");


--
-- Name: ContestParticipant_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestParticipant_userId_idx" ON public."ContestParticipant" USING btree ("userId");


--
-- Name: ContestProblemScore_contestId_problemId_studentProfileId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestProblemScore_contestId_problemId_studentProfileId_key" ON public."ContestProblemScore" USING btree ("contestId", "problemId", "studentProfileId");


--
-- Name: ContestProblemScore_studentProfileId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestProblemScore_studentProfileId_idx" ON public."ContestProblemScore" USING btree ("studentProfileId");


--
-- Name: ContestProblem_canonicalProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestProblem_canonicalProblemId_idx" ON public."ContestProblem" USING btree ("canonicalProblemId");


--
-- Name: ContestProblem_contestId_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestProblem_contestId_orderIndex_key" ON public."ContestProblem" USING btree ("contestId", "orderIndex");


--
-- Name: ContestProblem_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestProblem_testSetReaderId_key" ON public."ContestProblem" USING btree ("testSetReaderId");


--
-- Name: ContestRecord_canonicalContestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestRecord_canonicalContestId_idx" ON public."ContestRecord" USING btree ("canonicalContestId");


--
-- Name: ContestRecord_canonicalContestId_userId_userType_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestRecord_canonicalContestId_userId_userType_key" ON public."ContestRecord" USING btree ("canonicalContestId", "userId", "userType");


--
-- Name: ContestRecord_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestRecord_updatedAt_idx" ON public."ContestRecord" USING btree ("updatedAt");


--
-- Name: ContestRecord_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestRecord_userId_idx" ON public."ContestRecord" USING btree ("userId");


--
-- Name: ContestResult_contestId_studentProfileId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestResult_contestId_studentProfileId_key" ON public."ContestResult" USING btree ("contestId", "studentProfileId");


--
-- Name: ContestResult_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestResult_createdAt_idx" ON public."ContestResult" USING btree ("createdAt");


--
-- Name: ContestResult_studentProfileId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestResult_studentProfileId_idx" ON public."ContestResult" USING btree ("studentProfileId");


--
-- Name: ContestStandingEntry_organizationIdSnapshot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestStandingEntry_organizationIdSnapshot_idx" ON public."ContestStandingEntry" USING btree ("organizationIdSnapshot");


--
-- Name: ContestStandingEntry_snapshotId_rank_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestStandingEntry_snapshotId_rank_idx" ON public."ContestStandingEntry" USING btree ("snapshotId", rank);


--
-- Name: ContestStandingEntry_snapshotId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestStandingEntry_snapshotId_userId_key" ON public."ContestStandingEntry" USING btree ("snapshotId", "userId");


--
-- Name: ContestStandingEntry_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestStandingEntry_userId_createdAt_idx" ON public."ContestStandingEntry" USING btree ("userId", "createdAt");


--
-- Name: ContestStandingSnapshot_contestId_revision_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestStandingSnapshot_contestId_revision_key" ON public."ContestStandingSnapshot" USING btree ("contestId", revision);


--
-- Name: ContestStandingSnapshot_contestId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestStandingSnapshot_contestId_status_idx" ON public."ContestStandingSnapshot" USING btree ("contestId", status);


--
-- Name: ContestUserProblemStatus_contestId_userId_contestProblemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContestUserProblemStatus_contestId_userId_contestProblemId_key" ON public."ContestUserProblemStatus" USING btree ("contestId", "userId", "contestProblemId");


--
-- Name: ContestUserProblemStatus_contestId_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestUserProblemStatus_contestId_userId_idx" ON public."ContestUserProblemStatus" USING btree ("contestId", "userId");


--
-- Name: ContestUserProblemStatus_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContestUserProblemStatus_userId_idx" ON public."ContestUserProblemStatus" USING btree ("userId");


--
-- Name: Contest_contestDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_contestDate_idx" ON public."Contest" USING btree ("contestDate");


--
-- Name: Contest_createdBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_createdBy_idx" ON public."Contest" USING btree ("createdBy");


--
-- Name: Contest_finalizationStatus_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_finalizationStatus_idx" ON public."Contest" USING btree ("finalizationStatus");


--
-- Name: Contest_finalizedStandingId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Contest_finalizedStandingId_key" ON public."Contest" USING btree ("finalizedStandingId");


--
-- Name: Contest_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_organizationId_status_idx" ON public."Contest" USING btree ("organizationId", status);


--
-- Name: Contest_publicId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Contest_publicId_key" ON public."Contest" USING btree ("publicId");


--
-- Name: Contest_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_scope_idx" ON public."Contest" USING btree (scope);


--
-- Name: Contest_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_status_idx" ON public."Contest" USING btree (status);


--
-- Name: Contest_teamId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_teamId_idx" ON public."Contest" USING btree ("teamId");


--
-- Name: Contest_teamId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Contest_teamId_status_idx" ON public."Contest" USING btree ("teamId", status);


--
-- Name: ContributionEvent_actorUserId_status_acceptedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionEvent_actorUserId_status_acceptedAt_idx" ON public."ContributionEvent" USING btree ("actorUserId", status, "acceptedAt");


--
-- Name: ContributionEvent_dedupeKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContributionEvent_dedupeKey_key" ON public."ContributionEvent" USING btree ("dedupeKey");


--
-- Name: ContributionEvent_sourceType_sourceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionEvent_sourceType_sourceId_idx" ON public."ContributionEvent" USING btree ("sourceType", "sourceId");


--
-- Name: ContributionEvent_status_acceptedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionEvent_status_acceptedAt_idx" ON public."ContributionEvent" USING btree (status, "acceptedAt");


--
-- Name: ContributionProject_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionProject_organizationId_status_idx" ON public."ContributionProject" USING btree ("organizationId", status);


--
-- Name: ContributionRewardDelivery_contributionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContributionRewardDelivery_contributionId_key" ON public."ContributionRewardDelivery" USING btree ("contributionId");


--
-- Name: ContributionRewardDelivery_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContributionRewardDelivery_fencingToken_key" ON public."ContributionRewardDelivery" USING btree ("fencingToken");


--
-- Name: ContributionRewardDelivery_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionRewardDelivery_leaseExpiresAt_idx" ON public."ContributionRewardDelivery" USING btree ("leaseExpiresAt");


--
-- Name: ContributionRewardDelivery_reversalTransactionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContributionRewardDelivery_reversalTransactionId_key" ON public."ContributionRewardDelivery" USING btree ("reversalTransactionId");


--
-- Name: ContributionRewardDelivery_status_nextAttemptAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ContributionRewardDelivery_status_nextAttemptAt_idx" ON public."ContributionRewardDelivery" USING btree (status, "nextAttemptAt");


--
-- Name: ContributionRewardDelivery_transactionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ContributionRewardDelivery_transactionId_key" ON public."ContributionRewardDelivery" USING btree ("transactionId");


--
-- Name: DataEntitlement_buyerOrganizationId_revokedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataEntitlement_buyerOrganizationId_revokedAt_idx" ON public."DataEntitlement" USING btree ("buyerOrganizationId", "revokedAt");


--
-- Name: DataEntitlement_buyerUserId_revokedAt_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataEntitlement_buyerUserId_revokedAt_createdAt_idx" ON public."DataEntitlement" USING btree ("buyerUserId", "revokedAt", "createdAt");


--
-- Name: DataEntitlement_contestId_revokedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataEntitlement_contestId_revokedAt_idx" ON public."DataEntitlement" USING btree ("contestId", "revokedAt");


--
-- Name: DataEntitlement_problemId_revokedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataEntitlement_problemId_revokedAt_idx" ON public."DataEntitlement" USING btree ("problemId", "revokedAt");


--
-- Name: DataEntitlement_purchaseId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DataEntitlement_purchaseId_key" ON public."DataEntitlement" USING btree ("purchaseId");


--
-- Name: DataProductPrice_dataProductId_licenseType_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DataProductPrice_dataProductId_licenseType_key" ON public."DataProductPrice" USING btree ("dataProductId", "licenseType");


--
-- Name: DataProductPrice_licenseType_amountCarits_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProductPrice_licenseType_amountCarits_idx" ON public."DataProductPrice" USING btree ("licenseType", "amountCarits");


--
-- Name: DataProduct_problemId_slot_graphHash_qualitySnapshotId_upda_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DataProduct_problemId_slot_graphHash_qualitySnapshotId_upda_key" ON public."DataProduct" USING btree ("problemId", slot, "graphHash", "qualitySnapshotId", "updatePolicy");


--
-- Name: DataProduct_problemId_slot_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProduct_problemId_slot_status_idx" ON public."DataProduct" USING btree ("problemId", slot, status);


--
-- Name: DataProduct_problemId_status_grade_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProduct_problemId_status_grade_idx" ON public."DataProduct" USING btree ("problemId", status, grade);


--
-- Name: DataProduct_sellerOrganizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProduct_sellerOrganizationId_status_idx" ON public."DataProduct" USING btree ("sellerOrganizationId", status);


--
-- Name: DataProduct_sellerUserId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProduct_sellerUserId_status_idx" ON public."DataProduct" USING btree ("sellerUserId", status);


--
-- Name: DataProduct_suspensionIncidentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataProduct_suspensionIncidentId_idx" ON public."DataProduct" USING btree ("suspensionIncidentId");


--
-- Name: DataPurchase_buyerOrganizationId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataPurchase_buyerOrganizationId_createdAt_idx" ON public."DataPurchase" USING btree ("buyerOrganizationId", "createdAt");


--
-- Name: DataPurchase_buyerUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataPurchase_buyerUserId_createdAt_idx" ON public."DataPurchase" USING btree ("buyerUserId", "createdAt");


--
-- Name: DataPurchase_caritsTransactionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DataPurchase_caritsTransactionId_key" ON public."DataPurchase" USING btree ("caritsTransactionId");


--
-- Name: DataPurchase_contestId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataPurchase_contestId_createdAt_idx" ON public."DataPurchase" USING btree ("contestId", "createdAt");


--
-- Name: DataPurchase_dataProductId_licenseType_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataPurchase_dataProductId_licenseType_status_idx" ON public."DataPurchase" USING btree ("dataProductId", "licenseType", status);


--
-- Name: DataPurchase_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DataPurchase_idempotencyKey_key" ON public."DataPurchase" USING btree ("idempotencyKey");


--
-- Name: DataPurchase_purchasedGraphHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DataPurchase_purchasedGraphHash_idx" ON public."DataPurchase" USING btree ("purchasedGraphHash");


--
-- Name: DirectConversationMember_conversationId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DirectConversationMember_conversationId_userId_key" ON public."DirectConversationMember" USING btree ("conversationId", "userId");


--
-- Name: DirectConversationMember_userId_archivedAt_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DirectConversationMember_userId_archivedAt_updatedAt_idx" ON public."DirectConversationMember" USING btree ("userId", "archivedAt", "updatedAt");


--
-- Name: DirectConversation_lastActivityAt_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DirectConversation_lastActivityAt_id_idx" ON public."DirectConversation" USING btree ("lastActivityAt", id);


--
-- Name: DirectConversation_lastMessageAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DirectConversation_lastMessageAt_idx" ON public."DirectConversation" USING btree ("lastMessageAt");


--
-- Name: DirectConversation_userLowId_userHighId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DirectConversation_userLowId_userHighId_key" ON public."DirectConversation" USING btree ("userLowId", "userHighId");


--
-- Name: DirectMessage_conversationId_senderUserId_clientMessageId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DirectMessage_conversationId_senderUserId_clientMessageId_key" ON public."DirectMessage" USING btree ("conversationId", "senderUserId", "clientMessageId");


--
-- Name: DirectMessage_conversationId_seq_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DirectMessage_conversationId_seq_key" ON public."DirectMessage" USING btree ("conversationId", seq);


--
-- Name: DirectMessage_senderUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DirectMessage_senderUserId_createdAt_idx" ON public."DirectMessage" USING btree ("senderUserId", "createdAt");


--
-- Name: DirectMessage_stickerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DirectMessage_stickerId_idx" ON public."DirectMessage" USING btree ("stickerId");


--
-- Name: EvaluationCreditAccount_periodStart_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditAccount_periodStart_idx" ON public."EvaluationCreditAccount" USING btree ("periodStart");


--
-- Name: EvaluationCreditAccount_subjectType_subjectId_periodStart_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditAccount_subjectType_subjectId_periodStart_key" ON public."EvaluationCreditAccount" USING btree ("subjectType", "subjectId", "periodStart");


--
-- Name: EvaluationCreditLedgerEntry_accountId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditLedgerEntry_accountId_createdAt_idx" ON public."EvaluationCreditLedgerEntry" USING btree ("accountId", "createdAt");


--
-- Name: EvaluationCreditLedgerEntry_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditLedgerEntry_idempotencyKey_key" ON public."EvaluationCreditLedgerEntry" USING btree ("idempotencyKey");


--
-- Name: EvaluationCreditLedgerEntry_taskType_taskId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditLedgerEntry_taskType_taskId_idx" ON public."EvaluationCreditLedgerEntry" USING btree ("taskType", "taskId");


--
-- Name: EvaluationCreditReservation_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditReservation_idempotencyKey_key" ON public."EvaluationCreditReservation" USING btree ("idempotencyKey");


--
-- Name: EvaluationCreditReservation_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditReservation_status_createdAt_idx" ON public."EvaluationCreditReservation" USING btree (status, "createdAt");


--
-- Name: EvaluationCreditReservation_taskType_taskId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditReservation_taskType_taskId_key" ON public."EvaluationCreditReservation" USING btree ("taskType", "taskId");


--
-- Name: EvaluationCreditReservation_userId_periodStart_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditReservation_userId_periodStart_status_idx" ON public."EvaluationCreditReservation" USING btree ("userId", "periodStart", status);


--
-- Name: EvaluationCreditWalletEntry_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditWalletEntry_idempotencyKey_key" ON public."EvaluationCreditWalletEntry" USING btree ("idempotencyKey");


--
-- Name: EvaluationCreditWalletEntry_referenceType_referenceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditWalletEntry_referenceType_referenceId_idx" ON public."EvaluationCreditWalletEntry" USING btree ("referenceType", "referenceId");


--
-- Name: EvaluationCreditWalletEntry_walletId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditWalletEntry_walletId_createdAt_idx" ON public."EvaluationCreditWalletEntry" USING btree ("walletId", "createdAt");


--
-- Name: EvaluationCreditWallet_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EvaluationCreditWallet_updatedAt_idx" ON public."EvaluationCreditWallet" USING btree ("updatedAt");


--
-- Name: EvaluationCreditWallet_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "EvaluationCreditWallet_userId_key" ON public."EvaluationCreditWallet" USING btree ("userId");


--
-- Name: File_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "File_category_idx" ON public."File" USING btree (category);


--
-- Name: File_md5Hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "File_md5Hash_idx" ON public."File" USING btree ("md5Hash");


--
-- Name: File_ownerType_ownerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "File_ownerType_ownerId_idx" ON public."File" USING btree ("ownerType", "ownerId");


--
-- Name: File_status_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "File_status_deletedAt_idx" ON public."File" USING btree (status, "deletedAt");


--
-- Name: File_storageType_disk_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "File_storageType_disk_idx" ON public."File" USING btree ("storageType", disk);


--
-- Name: FriendRequest_addresseeId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FriendRequest_addresseeId_status_createdAt_idx" ON public."FriendRequest" USING btree ("addresseeId", status, "createdAt");


--
-- Name: FriendRequest_expiresAt_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FriendRequest_expiresAt_status_idx" ON public."FriendRequest" USING btree ("expiresAt", status);


--
-- Name: FriendRequest_pending_pair_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "FriendRequest_pending_pair_key" ON public."FriendRequest" USING btree (LEAST("requesterId", "addresseeId"), GREATEST("requesterId", "addresseeId")) WHERE (status = 'pending'::text);


--
-- Name: FriendRequest_requesterId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "FriendRequest_requesterId_status_createdAt_idx" ON public."FriendRequest" USING btree ("requesterId", status, "createdAt");


--
-- Name: Friendship_userHighId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Friendship_userHighId_status_idx" ON public."Friendship" USING btree ("userHighId", status);


--
-- Name: Friendship_userLowId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Friendship_userLowId_status_idx" ON public."Friendship" USING btree ("userLowId", status);


--
-- Name: Friendship_userLowId_userHighId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Friendship_userLowId_userHighId_key" ON public."Friendship" USING btree ("userLowId", "userHighId");


--
-- Name: JudgeAttempt_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeAttempt_fencingToken_key" ON public."JudgeAttempt" USING btree ("fencingToken");


--
-- Name: JudgeAttempt_judgeId_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeAttempt_judgeId_state_idx" ON public."JudgeAttempt" USING btree ("judgeId", state);


--
-- Name: JudgeAttempt_judgeRunId_attemptNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeAttempt_judgeRunId_attemptNumber_key" ON public."JudgeAttempt" USING btree ("judgeRunId", "attemptNumber");


--
-- Name: JudgeAttempt_retryOfAttemptId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeAttempt_retryOfAttemptId_idx" ON public."JudgeAttempt" USING btree ("retryOfAttemptId");


--
-- Name: JudgeAttempt_state_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeAttempt_state_createdAt_idx" ON public."JudgeAttempt" USING btree (state, "createdAt");


--
-- Name: JudgeNode_enabled_connected_lastSeenAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeNode_enabled_connected_lastSeenAt_idx" ON public."JudgeNode" USING btree (enabled, connected, "lastSeenAt");


--
-- Name: JudgeNode_expectedDataVolumeId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeNode_expectedDataVolumeId_key" ON public."JudgeNode" USING btree ("expectedDataVolumeId");


--
-- Name: JudgeNode_reportedDataVolumeId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeNode_reportedDataVolumeId_key" ON public."JudgeNode" USING btree ("reportedDataVolumeId");


--
-- Name: JudgeRun_currentAttemptId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeRun_currentAttemptId_key" ON public."JudgeRun" USING btree ("currentAttemptId");


--
-- Name: JudgeRun_rejudgeBatchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeRun_rejudgeBatchId_idx" ON public."JudgeRun" USING btree ("rejudgeBatchId");


--
-- Name: JudgeRun_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeRun_status_createdAt_idx" ON public."JudgeRun" USING btree (status, "createdAt");


--
-- Name: JudgeRun_submissionId_runNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeRun_submissionId_runNumber_key" ON public."JudgeRun" USING btree ("submissionId", "runNumber");


--
-- Name: JudgeRun_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "JudgeRun_testSetReaderId_key" ON public."JudgeRun" USING btree ("testSetReaderId");


--
-- Name: JudgeRun_testSetSlot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "JudgeRun_testSetSlot_idx" ON public."JudgeRun" USING btree ("testSetSlot");


--
-- Name: LoginLog_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "LoginLog_createdAt_idx" ON public."LoginLog" USING btree ("createdAt");


--
-- Name: LoginLog_result_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "LoginLog_result_idx" ON public."LoginLog" USING btree (result);


--
-- Name: LoginLog_username_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "LoginLog_username_idx" ON public."LoginLog" USING btree (username);


--
-- Name: Milestone_milestoneDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Milestone_milestoneDate_idx" ON public."Milestone" USING btree ("milestoneDate");


--
-- Name: Milestone_studentMembershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Milestone_studentMembershipId_idx" ON public."Milestone" USING btree ("studentMembershipId");


--
-- Name: Milestone_teacherMembershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Milestone_teacherMembershipId_idx" ON public."Milestone" USING btree ("teacherMembershipId");


--
-- Name: OjAccount_platform_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OjAccount_platform_idx" ON public."OjAccount" USING btree (platform);


--
-- Name: OjAccount_platform_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OjAccount_platform_username_key" ON public."OjAccount" USING btree (platform, username);


--
-- Name: OjAccount_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OjAccount_status_idx" ON public."OjAccount" USING btree (status);


--
-- Name: OjFetchJob_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OjFetchJob_createdAt_idx" ON public."OjFetchJob" USING btree ("createdAt");


--
-- Name: OjFetchJob_platform_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OjFetchJob_platform_problemId_key" ON public."OjFetchJob" USING btree (platform, "problemId");


--
-- Name: OjFetchJob_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OjFetchJob_status_idx" ON public."OjFetchJob" USING btree (status);


--
-- Name: OrganizationAuditLog_actorUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationAuditLog_actorUserId_createdAt_idx" ON public."OrganizationAuditLog" USING btree ("actorUserId", "createdAt");


--
-- Name: OrganizationAuditLog_organizationId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationAuditLog_organizationId_createdAt_idx" ON public."OrganizationAuditLog" USING btree ("organizationId", "createdAt");


--
-- Name: OrganizationAuditLog_targetUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationAuditLog_targetUserId_createdAt_idx" ON public."OrganizationAuditLog" USING btree ("targetUserId", "createdAt");


--
-- Name: OrganizationContributionAttribution_organizationId_createdA_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationContributionAttribution_organizationId_createdA_idx" ON public."OrganizationContributionAttribution" USING btree ("organizationId", "createdAt");


--
-- Name: OrganizationCreationApplication_applicantUserId_status_crea_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationCreationApplication_applicantUserId_status_crea_idx" ON public."OrganizationCreationApplication" USING btree ("applicantUserId", status, "createdAt");


--
-- Name: OrganizationCreationApplication_nameKey_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationCreationApplication_nameKey_status_idx" ON public."OrganizationCreationApplication" USING btree ("nameKey", status);


--
-- Name: OrganizationCreationApplication_pending_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationCreationApplication_pending_name_unique" ON public."OrganizationCreationApplication" USING btree ("nameKey") WHERE (status = 'pending'::text);


--
-- Name: OrganizationCreationApplication_pending_user_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationCreationApplication_pending_user_unique" ON public."OrganizationCreationApplication" USING btree ("applicantUserId") WHERE (status = 'pending'::text);


--
-- Name: OrganizationCreationApplication_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationCreationApplication_status_createdAt_idx" ON public."OrganizationCreationApplication" USING btree (status, "createdAt");


--
-- Name: OrganizationInvitation_expiresAt_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationInvitation_expiresAt_status_idx" ON public."OrganizationInvitation" USING btree ("expiresAt", status);


--
-- Name: OrganizationInvitation_organizationId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationInvitation_organizationId_status_createdAt_idx" ON public."OrganizationInvitation" USING btree ("organizationId", status, "createdAt");


--
-- Name: OrganizationInvitation_pending_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationInvitation_pending_unique" ON public."OrganizationInvitation" USING btree ("organizationId", "userId") WHERE (status = 'pending'::text);


--
-- Name: OrganizationInvitation_userId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationInvitation_userId_status_createdAt_idx" ON public."OrganizationInvitation" USING btree ("userId", status, "createdAt");


--
-- Name: OrganizationJoinApplication_organizationId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationJoinApplication_organizationId_status_createdAt_idx" ON public."OrganizationJoinApplication" USING btree ("organizationId", status, "createdAt");


--
-- Name: OrganizationJoinApplication_pending_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationJoinApplication_pending_unique" ON public."OrganizationJoinApplication" USING btree ("organizationId", "userId") WHERE (status = 'pending'::text);


--
-- Name: OrganizationJoinApplication_userId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationJoinApplication_userId_status_createdAt_idx" ON public."OrganizationJoinApplication" USING btree ("userId", status, "createdAt");


--
-- Name: OrganizationMembershipCapability_capabilityKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationMembershipCapability_capabilityKey_idx" ON public."OrganizationMembershipCapability" USING btree ("capabilityKey");


--
-- Name: OrganizationMembershipRole_roleKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationMembershipRole_roleKey_idx" ON public."OrganizationMembershipRole" USING btree ("roleKey");


--
-- Name: OrganizationMembership_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationMembership_organizationId_status_idx" ON public."OrganizationMembership" USING btree ("organizationId", status);


--
-- Name: OrganizationMembership_organizationId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationMembership_organizationId_userId_key" ON public."OrganizationMembership" USING btree ("organizationId", "userId");


--
-- Name: OrganizationMembership_userId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationMembership_userId_status_idx" ON public."OrganizationMembership" USING btree ("userId", status);


--
-- Name: OrganizationStudentProfile_headTeacherMembershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationStudentProfile_headTeacherMembershipId_idx" ON public."OrganizationStudentProfile" USING btree ("headTeacherMembershipId");


--
-- Name: OrganizationStudentProfile_membershipId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationStudentProfile_membershipId_key" ON public."OrganizationStudentProfile" USING btree ("membershipId");


--
-- Name: OrganizationStudentProfile_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationStudentProfile_status_idx" ON public."OrganizationStudentProfile" USING btree (status);


--
-- Name: OrganizationTeacherProfile_membershipId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OrganizationTeacherProfile_membershipId_key" ON public."OrganizationTeacherProfile" USING btree ("membershipId");


--
-- Name: OrganizationTeacherProfile_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OrganizationTeacherProfile_status_idx" ON public."OrganizationTeacherProfile" USING btree (status);


--
-- Name: Organization_type_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Organization_type_status_idx" ON public."Organization" USING btree (type, status);


--
-- Name: PersonalProfile_rating_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PersonalProfile_rating_idx" ON public."PersonalProfile" USING btree (rating);


--
-- Name: PlatformAuditLog_action_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PlatformAuditLog_action_createdAt_idx" ON public."PlatformAuditLog" USING btree (action, "createdAt");


--
-- Name: PlatformAuditLog_actorUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PlatformAuditLog_actorUserId_createdAt_idx" ON public."PlatformAuditLog" USING btree ("actorUserId", "createdAt");


--
-- Name: PlatformAuditLog_targetType_targetId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PlatformAuditLog_targetType_targetId_idx" ON public."PlatformAuditLog" USING btree ("targetType", "targetId");


--
-- Name: PrincipalTransferLog_newPrincipalMembershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PrincipalTransferLog_newPrincipalMembershipId_idx" ON public."PrincipalTransferLog" USING btree ("newPrincipalMembershipId");


--
-- Name: PrincipalTransferLog_oldPrincipalMembershipId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PrincipalTransferLog_oldPrincipalMembershipId_idx" ON public."PrincipalTransferLog" USING btree ("oldPrincipalMembershipId");


--
-- Name: PrincipalTransferLog_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PrincipalTransferLog_organizationId_idx" ON public."PrincipalTransferLog" USING btree ("organizationId");


--
-- Name: ProblemAttachment_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemAttachment_problemId_idx" ON public."ProblemAttachment" USING btree ("problemId");


--
-- Name: ProblemCandidatePolicy_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemCandidatePolicy_problemId_key" ON public."ProblemCandidatePolicy" USING btree ("problemId");


--
-- Name: ProblemChecker_problemId_fileName_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemChecker_problemId_fileName_key" ON public."ProblemChecker" USING btree ("problemId", "fileName");


--
-- Name: ProblemChecker_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemChecker_problemId_idx" ON public."ProblemChecker" USING btree ("problemId");


--
-- Name: ProblemDataGenerationCase_candidateId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationCase_candidateId_idx" ON public."ProblemDataGenerationCase" USING btree ("candidateId");


--
-- Name: ProblemDataGenerationCase_inputSha256_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationCase_inputSha256_idx" ON public."ProblemDataGenerationCase" USING btree ("inputSha256");


--
-- Name: ProblemDataGenerationCase_jobId_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemDataGenerationCase_jobId_orderIndex_key" ON public."ProblemDataGenerationCase" USING btree ("jobId", "orderIndex");


--
-- Name: ProblemDataGenerationCase_problemId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationCase_problemId_status_idx" ON public."ProblemDataGenerationCase" USING btree ("problemId", status);


--
-- Name: ProblemDataGenerationJob_contributionOrganizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationJob_contributionOrganizationId_idx" ON public."ProblemDataGenerationJob" USING btree ("contributionOrganizationId");


--
-- Name: ProblemDataGenerationJob_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemDataGenerationJob_fencingToken_key" ON public."ProblemDataGenerationJob" USING btree ("fencingToken");


--
-- Name: ProblemDataGenerationJob_judgeId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationJob_judgeId_status_idx" ON public."ProblemDataGenerationJob" USING btree ("judgeId", status);


--
-- Name: ProblemDataGenerationJob_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationJob_problemId_createdAt_idx" ON public."ProblemDataGenerationJob" USING btree ("problemId", "createdAt");


--
-- Name: ProblemDataGenerationJob_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemDataGenerationJob_status_createdAt_idx" ON public."ProblemDataGenerationJob" USING btree (status, "createdAt");


--
-- Name: ProblemDataGenerationJob_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemDataGenerationJob_testSetReaderId_key" ON public."ProblemDataGenerationJob" USING btree ("testSetReaderId");


--
-- Name: ProblemFeatureDefinition_problemId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemFeatureDefinition_problemId_key_key" ON public."ProblemFeatureDefinition" USING btree ("problemId", key);


--
-- Name: ProblemFeatureDefinition_problemId_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemFeatureDefinition_problemId_orderIndex_idx" ON public."ProblemFeatureDefinition" USING btree ("problemId", "orderIndex");


--
-- Name: ProblemHackAttempt_contributionOrganizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackAttempt_contributionOrganizationId_idx" ON public."ProblemHackAttempt" USING btree ("contributionOrganizationId");


--
-- Name: ProblemHackAttempt_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemHackAttempt_fencingToken_key" ON public."ProblemHackAttempt" USING btree ("fencingToken");


--
-- Name: ProblemHackAttempt_one_active_user_problem; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemHackAttempt_one_active_user_problem" ON public."ProblemHackAttempt" USING btree ("userId", "problemId") WHERE (status = ANY (ARRAY['queuing'::text, 'judging'::text, 'finalizing'::text]));


--
-- Name: ProblemHackAttempt_one_judging_per_problem; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemHackAttempt_one_judging_per_problem" ON public."ProblemHackAttempt" USING btree ("problemId") WHERE (status = ANY (ARRAY['judging'::text, 'finalizing'::text]));


--
-- Name: ProblemHackAttempt_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackAttempt_problemId_status_createdAt_idx" ON public."ProblemHackAttempt" USING btree ("problemId", status, "createdAt");


--
-- Name: ProblemHackAttempt_status_judgeId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackAttempt_status_judgeId_idx" ON public."ProblemHackAttempt" USING btree (status, "judgeId");


--
-- Name: ProblemHackAttempt_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemHackAttempt_testSetReaderId_key" ON public."ProblemHackAttempt" USING btree ("testSetReaderId");


--
-- Name: ProblemHackAttempt_userId_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackAttempt_userId_problemId_createdAt_idx" ON public."ProblemHackAttempt" USING btree ("userId", "problemId", "createdAt");


--
-- Name: ProblemHackConfig_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackConfig_enabled_idx" ON public."ProblemHackConfig" USING btree (enabled);


--
-- Name: ProblemHackConfig_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemHackConfig_problemId_key" ON public."ProblemHackConfig" USING btree ("problemId");


--
-- Name: ProblemHackConfig_updatedBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemHackConfig_updatedBy_idx" ON public."ProblemHackConfig" USING btree ("updatedBy");


--
-- Name: ProblemJudgeHome_judgeId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeHome_judgeId_idx" ON public."ProblemJudgeHome" USING btree ("judgeId");


--
-- Name: ProblemJudgeHome_problemId_judgeId_homeEpoch_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeHome_problemId_judgeId_homeEpoch_key" ON public."ProblemJudgeHome" USING btree ("problemId", "judgeId", "homeEpoch");


--
-- Name: ProblemJudgeProgramAuditLog_actorUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramAuditLog_actorUserId_createdAt_idx" ON public."ProblemJudgeProgramAuditLog" USING btree ("actorUserId", "createdAt");


--
-- Name: ProblemJudgeProgramAuditLog_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramAuditLog_problemId_createdAt_idx" ON public."ProblemJudgeProgramAuditLog" USING btree ("problemId", "createdAt");


--
-- Name: ProblemJudgeProgramAuditLog_programId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramAuditLog_programId_createdAt_idx" ON public."ProblemJudgeProgramAuditLog" USING btree ("programId", "createdAt");


--
-- Name: ProblemJudgeProgramAuditLog_versionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramAuditLog_versionId_idx" ON public."ProblemJudgeProgramAuditLog" USING btree ("versionId");


--
-- Name: ProblemJudgeProgramDraft_problemId_userId_kind_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeProgramDraft_problemId_userId_kind_key" ON public."ProblemJudgeProgramDraft" USING btree ("problemId", "userId", kind);


--
-- Name: ProblemJudgeProgramDraft_programId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramDraft_programId_idx" ON public."ProblemJudgeProgramDraft" USING btree ("programId");


--
-- Name: ProblemJudgeProgramDraft_userId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramDraft_userId_updatedAt_idx" ON public."ProblemJudgeProgramDraft" USING btree ("userId", "updatedAt");


--
-- Name: ProblemJudgeProgramFixtureSet_fixtureHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramFixtureSet_fixtureHash_idx" ON public."ProblemJudgeProgramFixtureSet" USING btree ("fixtureHash");


--
-- Name: ProblemJudgeProgramFixtureSet_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramFixtureSet_problemId_createdAt_idx" ON public."ProblemJudgeProgramFixtureSet" USING btree ("problemId", "createdAt");


--
-- Name: ProblemJudgeProgramFixtureSet_programId_revision_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeProgramFixtureSet_programId_revision_key" ON public."ProblemJudgeProgramFixtureSet" USING btree ("programId", revision);


--
-- Name: ProblemJudgeProgramVerificationJob_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeProgramVerificationJob_fencingToken_key" ON public."ProblemJudgeProgramVerificationJob" USING btree ("fencingToken");


--
-- Name: ProblemJudgeProgramVerificationJob_judgeId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVerificationJob_judgeId_status_idx" ON public."ProblemJudgeProgramVerificationJob" USING btree ("judgeId", status);


--
-- Name: ProblemJudgeProgramVerificationJob_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVerificationJob_problemId_createdAt_idx" ON public."ProblemJudgeProgramVerificationJob" USING btree ("problemId", "createdAt");


--
-- Name: ProblemJudgeProgramVerificationJob_programId_versionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVerificationJob_programId_versionId_idx" ON public."ProblemJudgeProgramVerificationJob" USING btree ("programId", "versionId");


--
-- Name: ProblemJudgeProgramVerificationJob_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVerificationJob_status_createdAt_idx" ON public."ProblemJudgeProgramVerificationJob" USING btree (status, "createdAt");


--
-- Name: ProblemJudgeProgramVersion_aiRequestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVersion_aiRequestId_idx" ON public."ProblemJudgeProgramVersion" USING btree ("aiRequestId");


--
-- Name: ProblemJudgeProgramVersion_fixtureSetId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVersion_fixtureSetId_idx" ON public."ProblemJudgeProgramVersion" USING btree ("fixtureSetId");


--
-- Name: ProblemJudgeProgramVersion_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVersion_problemId_createdAt_idx" ON public."ProblemJudgeProgramVersion" USING btree ("problemId", "createdAt");


--
-- Name: ProblemJudgeProgramVersion_problemId_lifecycleStatus_create_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgramVersion_problemId_lifecycleStatus_create_idx" ON public."ProblemJudgeProgramVersion" USING btree ("problemId", "lifecycleStatus", "createdAt");


--
-- Name: ProblemJudgeProgramVersion_programId_versionNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeProgramVersion_programId_versionNumber_key" ON public."ProblemJudgeProgramVersion" USING btree ("programId", "versionNumber");


--
-- Name: ProblemJudgeProgram_currentVersionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgram_currentVersionId_idx" ON public."ProblemJudgeProgram" USING btree ("currentVersionId");


--
-- Name: ProblemJudgeProgram_problemId_kind_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemJudgeProgram_problemId_kind_name_key" ON public."ProblemJudgeProgram" USING btree ("problemId", kind, name);


--
-- Name: ProblemJudgeProgram_problemId_kind_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemJudgeProgram_problemId_kind_status_idx" ON public."ProblemJudgeProgram" USING btree ("problemId", kind, status);


--
-- Name: ProblemListEntry_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemListEntry_problemId_idx" ON public."ProblemListEntry" USING btree ("problemId");


--
-- Name: ProblemListEntry_sectionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemListEntry_sectionId_idx" ON public."ProblemListEntry" USING btree ("sectionId");


--
-- Name: ProblemListEntry_sectionId_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemListEntry_sectionId_problemId_key" ON public."ProblemListEntry" USING btree ("sectionId", "problemId");


--
-- Name: ProblemListSection_problemListId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemListSection_problemListId_idx" ON public."ProblemListSection" USING btree ("problemListId");


--
-- Name: ProblemListShare_problemListId_targetType_targetId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemListShare_problemListId_targetType_targetId_key" ON public."ProblemListShare" USING btree ("problemListId", "targetType", "targetId");


--
-- Name: ProblemListShare_sharedBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemListShare_sharedBy_idx" ON public."ProblemListShare" USING btree ("sharedBy");


--
-- Name: ProblemListShare_targetType_targetId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemListShare_targetType_targetId_idx" ON public."ProblemListShare" USING btree ("targetType", "targetId");


--
-- Name: ProblemList_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_createdAt_idx" ON public."ProblemList" USING btree ("createdAt");


--
-- Name: ProblemList_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_organizationId_idx" ON public."ProblemList" USING btree ("organizationId");


--
-- Name: ProblemList_ownerId_ownerType_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_ownerId_ownerType_idx" ON public."ProblemList" USING btree ("ownerId", "ownerType");


--
-- Name: ProblemList_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_scope_idx" ON public."ProblemList" USING btree (scope);


--
-- Name: ProblemList_scope_ownerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_scope_ownerId_idx" ON public."ProblemList" USING btree (scope, "ownerId");


--
-- Name: ProblemList_visibility_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemList_visibility_idx" ON public."ProblemList" USING btree (visibility);


--
-- Name: ProblemNote_problemId_userId_userType_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemNote_problemId_userId_userType_key" ON public."ProblemNote" USING btree ("problemId", "userId", "userType");


--
-- Name: ProblemNote_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemNote_updatedAt_idx" ON public."ProblemNote" USING btree ("updatedAt");


--
-- Name: ProblemNote_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemNote_userId_idx" ON public."ProblemNote" USING btree ("userId");


--
-- Name: ProblemQualityAssessment_problemId_evaluatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemQualityAssessment_problemId_evaluatedAt_idx" ON public."ProblemQualityAssessment" USING btree ("problemId", "evaluatedAt");


--
-- Name: ProblemQualityAssessment_problemId_ruleVersion_subjectVersi_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemQualityAssessment_problemId_ruleVersion_subjectVersi_key" ON public."ProblemQualityAssessment" USING btree ("problemId", "ruleVersion", "subjectVersionHash");


--
-- Name: ProblemQualityAssessment_status_evaluatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemQualityAssessment_status_evaluatedAt_idx" ON public."ProblemQualityAssessment" USING btree (status, "evaluatedAt");


--
-- Name: ProblemSolutionProfile_createdBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolutionProfile_createdBy_createdAt_idx" ON public."ProblemSolutionProfile" USING btree ("createdBy", "createdAt");


--
-- Name: ProblemSolutionProfile_problemId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolutionProfile_problemId_key_key" ON public."ProblemSolutionProfile" USING btree ("problemId", key);


--
-- Name: ProblemSolutionProfile_problemId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolutionProfile_problemId_status_idx" ON public."ProblemSolutionProfile" USING btree ("problemId", status);


--
-- Name: ProblemSolutionProfile_problemId_submissionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolutionProfile_problemId_submissionId_key" ON public."ProblemSolutionProfile" USING btree ("problemId", "submissionId");


--
-- Name: ProblemSolutionProfile_submissionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolutionProfile_submissionId_idx" ON public."ProblemSolutionProfile" USING btree ("submissionId");


--
-- Name: ProblemSolutionVersion_solutionId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolutionVersion_solutionId_version_key" ON public."ProblemSolutionVersion" USING btree ("solutionId", version);


--
-- Name: ProblemSolutionVersion_sourceContributionRevisionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolutionVersion_sourceContributionRevisionId_key" ON public."ProblemSolutionVersion" USING btree ("sourceContributionRevisionId");


--
-- Name: ProblemSolutionVersion_status_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolutionVersion_status_publishedAt_idx" ON public."ProblemSolutionVersion" USING btree (status, "publishedAt");


--
-- Name: ProblemSolutionVersion_verificationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolutionVersion_verificationId_key" ON public."ProblemSolutionVersion" USING btree ("verificationId");


--
-- Name: ProblemSolution_authorUserId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolution_authorUserId_idx" ON public."ProblemSolution" USING btree ("authorUserId");


--
-- Name: ProblemSolution_currentVersionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSolution_currentVersionId_key" ON public."ProblemSolution" USING btree ("currentVersionId");


--
-- Name: ProblemSolution_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolution_organizationId_status_idx" ON public."ProblemSolution" USING btree ("organizationId", status);


--
-- Name: ProblemSolution_problemId_status_recommended_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSolution_problemId_status_recommended_idx" ON public."ProblemSolution" USING btree ("problemId", status, recommended);


--
-- Name: ProblemStatement_problemId_type_format_language_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemStatement_problemId_type_format_language_key" ON public."ProblemStatement" USING btree ("problemId", type, format, language);


--
-- Name: ProblemStatement_problemId_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemStatement_problemId_type_idx" ON public."ProblemStatement" USING btree ("problemId", type);


--
-- Name: ProblemSubtaskDependency_dependsOnId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSubtaskDependency_dependsOnId_idx" ON public."ProblemSubtaskDependency" USING btree ("dependsOnId");


--
-- Name: ProblemSubtaskDependency_subtaskId_dependsOnId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSubtaskDependency_subtaskId_dependsOnId_key" ON public."ProblemSubtaskDependency" USING btree ("subtaskId", "dependsOnId");


--
-- Name: ProblemSubtaskRule_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSubtaskRule_problemId_idx" ON public."ProblemSubtaskRule" USING btree ("problemId");


--
-- Name: ProblemSubtaskRule_problemId_subtaskId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSubtaskRule_problemId_subtaskId_key" ON public."ProblemSubtaskRule" USING btree ("problemId", "subtaskId");


--
-- Name: ProblemSubtask_problemId_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemSubtask_problemId_orderIndex_idx" ON public."ProblemSubtask" USING btree ("problemId", "orderIndex");


--
-- Name: ProblemSubtask_problemId_subtaskId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemSubtask_problemId_subtaskId_key" ON public."ProblemSubtask" USING btree ("problemId", "subtaskId");


--
-- Name: ProblemTestGroup_problemId_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestGroup_problemId_kind_idx" ON public."ProblemTestGroup" USING btree ("problemId", kind);


--
-- Name: ProblemTestGroup_subtaskId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestGroup_subtaskId_key_key" ON public."ProblemTestGroup" USING btree ("subtaskId", key);


--
-- Name: ProblemTestSetPromotionJob_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetPromotionJob_problemId_status_createdAt_idx" ON public."ProblemTestSetPromotionJob" USING btree ("problemId", status, "createdAt");


--
-- Name: ProblemTestSetReader_problemId_slot_ownerType_ownerId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetReader_problemId_slot_ownerType_ownerId_key" ON public."ProblemTestSetReader" USING btree ("problemId", slot, "ownerType", "ownerId");


--
-- Name: ProblemTestSetReader_problemId_slot_status_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetReader_problemId_slot_status_expiresAt_idx" ON public."ProblemTestSetReader" USING btree ("problemId", slot, status, "expiresAt");


--
-- Name: ProblemTestSetReplica_judgeId_problemId_slot_manifestHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetReplica_judgeId_problemId_slot_manifestHash_key" ON public."ProblemTestSetReplica" USING btree ("judgeId", "problemId", slot, "manifestHash");


--
-- Name: ProblemTestSetReplica_judgeId_reservationState_nextCheckAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetReplica_judgeId_reservationState_nextCheckAt_idx" ON public."ProblemTestSetReplica" USING btree ("judgeId", "reservationState", "nextCheckAt");


--
-- Name: ProblemTestSetReplica_judgeId_status_heartbeatAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetReplica_judgeId_status_heartbeatAt_idx" ON public."ProblemTestSetReplica" USING btree ("judgeId", status, "heartbeatAt");


--
-- Name: ProblemTestSetReplica_problemId_slot_manifestHash_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetReplica_problemId_slot_manifestHash_status_idx" ON public."ProblemTestSetReplica" USING btree ("problemId", slot, "manifestHash", status);


--
-- Name: ProblemTestSetReplica_reservationToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetReplica_reservationToken_key" ON public."ProblemTestSetReplica" USING btree ("reservationToken");


--
-- Name: ProblemTestSetReplica_writerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetReplica_writerId_idx" ON public."ProblemTestSetReplica" USING btree ("writerId");


--
-- Name: ProblemTestSetSlotCase_problemId_slot_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetSlotCase_problemId_slot_orderIndex_key" ON public."ProblemTestSetSlotCase" USING btree ("problemId", slot, "orderIndex");


--
-- Name: ProblemTestSetSlotCase_testcaseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlotCase_testcaseId_idx" ON public."ProblemTestSetSlotCase" USING btree ("testcaseId");


--
-- Name: ProblemTestSetSlotDependency_dependsOnId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlotDependency_dependsOnId_idx" ON public."ProblemTestSetSlotDependency" USING btree ("dependsOnId");


--
-- Name: ProblemTestSetSlotDependency_subtaskId_dependsOnId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetSlotDependency_subtaskId_dependsOnId_key" ON public."ProblemTestSetSlotDependency" USING btree ("subtaskId", "dependsOnId");


--
-- Name: ProblemTestSetSlotGroupCase_groupId_testcaseId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetSlotGroupCase_groupId_testcaseId_key" ON public."ProblemTestSetSlotGroupCase" USING btree ("groupId", "testcaseId");


--
-- Name: ProblemTestSetSlotGroupCase_problemId_slot_groupId_orderInd_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlotGroupCase_problemId_slot_groupId_orderInd_idx" ON public."ProblemTestSetSlotGroupCase" USING btree ("problemId", slot, "groupId", "orderIndex");


--
-- Name: ProblemTestSetSlotGroup_problemId_slot_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlotGroup_problemId_slot_kind_idx" ON public."ProblemTestSetSlotGroup" USING btree ("problemId", slot, kind);


--
-- Name: ProblemTestSetSlotGroup_subtaskId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetSlotGroup_subtaskId_key_key" ON public."ProblemTestSetSlotGroup" USING btree ("subtaskId", key);


--
-- Name: ProblemTestSetSlotSubtask_problemId_slot_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlotSubtask_problemId_slot_orderIndex_idx" ON public."ProblemTestSetSlotSubtask" USING btree ("problemId", slot, "orderIndex");


--
-- Name: ProblemTestSetSlotSubtask_problemId_slot_subtaskId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetSlotSubtask_problemId_slot_subtaskId_key" ON public."ProblemTestSetSlotSubtask" USING btree ("problemId", slot, "subtaskId");


--
-- Name: ProblemTestSetSlot_slot_writerGateClosed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetSlot_slot_writerGateClosed_idx" ON public."ProblemTestSetSlot" USING btree (slot, "writerGateClosed");


--
-- Name: ProblemTestSetWriter_applyOperationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetWriter_applyOperationId_key" ON public."ProblemTestSetWriter" USING btree ("applyOperationId");


--
-- Name: ProblemTestSetWriter_problemId_slot_requestHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestSetWriter_problemId_slot_requestHash_key" ON public."ProblemTestSetWriter" USING btree ("problemId", slot, "requestHash");


--
-- Name: ProblemTestSetWriter_problemId_slot_status_requestedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetWriter_problemId_slot_status_requestedAt_idx" ON public."ProblemTestSetWriter" USING btree ("problemId", slot, status, "requestedAt");


--
-- Name: ProblemTestSetWriter_status_nextCheckAt_requestedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestSetWriter_status_nextCheckAt_requestedAt_idx" ON public."ProblemTestSetWriter" USING btree (status, "nextCheckAt", "requestedAt");


--
-- Name: ProblemTestcaseGroup_groupId_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestcaseGroup_groupId_orderIndex_idx" ON public."ProblemTestcaseGroup" USING btree ("groupId", "orderIndex");


--
-- Name: ProblemTestcaseGroup_testcaseId_groupId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestcaseGroup_testcaseId_groupId_key" ON public."ProblemTestcaseGroup" USING btree ("testcaseId", "groupId");


--
-- Name: ProblemTestcase_hackAttemptId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestcase_hackAttemptId_idx" ON public."ProblemTestcase" USING btree ("hackAttemptId");


--
-- Name: ProblemTestcase_problemId_inputFileId_outputFileId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProblemTestcase_problemId_inputFileId_outputFileId_key" ON public."ProblemTestcase" USING btree ("problemId", "inputFileId", "outputFileId");


--
-- Name: ProblemTestcase_problemId_source_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProblemTestcase_problemId_source_enabled_idx" ON public."ProblemTestcase" USING btree ("problemId", source, enabled);


--
-- Name: Problem_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_createdAt_idx" ON public."Problem" USING btree ("createdAt");


--
-- Name: Problem_libraryKey_platform_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Problem_libraryKey_platform_problemId_key" ON public."Problem" USING btree ("libraryKey", platform, "problemId");


--
-- Name: Problem_libraryScope_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_libraryScope_status_idx" ON public."Problem" USING btree ("libraryScope", status);


--
-- Name: Problem_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_organizationId_status_idx" ON public."Problem" USING btree ("organizationId", status);


--
-- Name: Problem_ownerId_ownerType_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_ownerId_ownerType_idx" ON public."Problem" USING btree ("ownerId", "ownerType");


--
-- Name: Problem_sourceProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_sourceProblemId_idx" ON public."Problem" USING btree ("sourceProblemId");


--
-- Name: Problem_visibility_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_visibility_idx" ON public."Problem" USING btree (visibility);


--
-- Name: Problem_visibility_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Problem_visibility_status_idx" ON public."Problem" USING btree (visibility, status);


--
-- Name: QualityEvaluationJob_fencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "QualityEvaluationJob_fencingToken_key" ON public."QualityEvaluationJob" USING btree ("fencingToken");


--
-- Name: QualityEvaluationJob_inputHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "QualityEvaluationJob_inputHash_key" ON public."QualityEvaluationJob" USING btree ("inputHash");


--
-- Name: QualityEvaluationJob_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_leaseExpiresAt_idx" ON public."QualityEvaluationJob" USING btree ("leaseExpiresAt");


--
-- Name: QualityEvaluationJob_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_problemId_createdAt_idx" ON public."QualityEvaluationJob" USING btree ("problemId", "createdAt");


--
-- Name: QualityEvaluationJob_problemId_slot_qualityRuleVersion_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_problemId_slot_qualityRuleVersion_idx" ON public."QualityEvaluationJob" USING btree ("problemId", slot, "qualityRuleVersion");


--
-- Name: QualityEvaluationJob_status_queuedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_status_queuedAt_idx" ON public."QualityEvaluationJob" USING btree (status, "queuedAt");


--
-- Name: QualityEvaluationJob_testSetReaderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "QualityEvaluationJob_testSetReaderId_key" ON public."QualityEvaluationJob" USING btree ("testSetReaderId");


--
-- Name: QualityEvaluationJob_verificationFencingToken_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "QualityEvaluationJob_verificationFencingToken_key" ON public."QualityEvaluationJob" USING btree ("verificationFencingToken");


--
-- Name: QualityEvaluationJob_verificationLeaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_verificationLeaseExpiresAt_idx" ON public."QualityEvaluationJob" USING btree ("verificationLeaseExpiresAt");


--
-- Name: QualityEvaluationJob_verificationStatus_queuedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QualityEvaluationJob_verificationStatus_queuedAt_idx" ON public."QualityEvaluationJob" USING btree ("verificationStatus", "queuedAt");


--
-- Name: RatingAccount_poolId_rating_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingAccount_poolId_rating_idx" ON public."RatingAccount" USING btree ("poolId", rating DESC);


--
-- Name: RatingAccount_poolId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RatingAccount_poolId_userId_key" ON public."RatingAccount" USING btree ("poolId", "userId");


--
-- Name: RatingAccount_userId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingAccount_userId_updatedAt_idx" ON public."RatingAccount" USING btree ("userId", "updatedAt");


--
-- Name: RatingBatch_contestId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingBatch_contestId_status_idx" ON public."RatingBatch" USING btree ("contestId", status);


--
-- Name: RatingBatch_poolId_sequenceAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingBatch_poolId_sequenceAt_idx" ON public."RatingBatch" USING btree ("poolId", "sequenceAt");


--
-- Name: RatingBatch_poolId_standingSnapshotId_algorithmCode_algorit_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RatingBatch_poolId_standingSnapshotId_algorithmCode_algorit_key" ON public."RatingBatch" USING btree ("poolId", "standingSnapshotId", "algorithmCode", "algorithmVersion", "batchRevision");


--
-- Name: RatingChange_accountId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingChange_accountId_createdAt_idx" ON public."RatingChange" USING btree ("accountId", "createdAt");


--
-- Name: RatingChange_batchId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RatingChange_batchId_userId_key" ON public."RatingChange" USING btree ("batchId", "userId");


--
-- Name: RatingChange_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingChange_userId_createdAt_idx" ON public."RatingChange" USING btree ("userId", "createdAt");


--
-- Name: RatingPool_global_track_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RatingPool_global_track_key" ON public."RatingPool" USING btree (track) WHERE ("scopeType" = 'GLOBAL'::public."RatingScope");


--
-- Name: RatingPool_organizationId_track_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingPool_organizationId_track_idx" ON public."RatingPool" USING btree ("organizationId", track);


--
-- Name: RatingPool_scopeType_organizationId_track_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RatingPool_scopeType_organizationId_track_key" ON public."RatingPool" USING btree ("scopeType", "organizationId", track);


--
-- Name: RatingPool_scopeType_track_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingPool_scopeType_track_status_idx" ON public."RatingPool" USING btree ("scopeType", track, status);


--
-- Name: RatingRebuildJob_poolId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RatingRebuildJob_poolId_status_idx" ON public."RatingRebuildJob" USING btree ("poolId", status);


--
-- Name: RejudgeBatch_contestId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RejudgeBatch_contestId_createdAt_idx" ON public."RejudgeBatch" USING btree ("contestId", "createdAt");


--
-- Name: RejudgeBatch_requestedBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RejudgeBatch_requestedBy_createdAt_idx" ON public."RejudgeBatch" USING btree ("requestedBy", "createdAt");


--
-- Name: RejudgeBatch_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RejudgeBatch_status_createdAt_idx" ON public."RejudgeBatch" USING btree (status, "createdAt");


--
-- Name: ResourceIdMigrationMap_modelName_newId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ResourceIdMigrationMap_modelName_newId_key" ON public."ResourceIdMigrationMap" USING btree ("modelName", "newId");


--
-- Name: ResourcePurchase_caritsTransactionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ResourcePurchase_caritsTransactionId_key" ON public."ResourcePurchase" USING btree ("caritsTransactionId");


--
-- Name: ResourcePurchase_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ResourcePurchase_idempotencyKey_key" ON public."ResourcePurchase" USING btree ("idempotencyKey");


--
-- Name: ResourcePurchase_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ResourcePurchase_userId_createdAt_idx" ON public."ResourcePurchase" USING btree ("userId", "createdAt");


--
-- Name: ResourcePurchase_walletEntryId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ResourcePurchase_walletEntryId_key" ON public."ResourcePurchase" USING btree ("walletEntryId");


--
-- Name: SchoolProblemList_addedBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SchoolProblemList_addedBy_idx" ON public."SchoolProblemList" USING btree ("addedBy");


--
-- Name: SchoolProblemList_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SchoolProblemList_organizationId_idx" ON public."SchoolProblemList" USING btree ("organizationId");


--
-- Name: SchoolProblemList_organizationId_problemListId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SchoolProblemList_organizationId_problemListId_key" ON public."SchoolProblemList" USING btree ("organizationId", "problemListId");


--
-- Name: SchoolProblemList_problemListId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SchoolProblemList_problemListId_idx" ON public."SchoolProblemList" USING btree ("problemListId");


--
-- Name: School_currentPrincipalMembershipId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "School_currentPrincipalMembershipId_key" ON public."School" USING btree ("currentPrincipalMembershipId");


--
-- Name: School_directoryStatus_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "School_directoryStatus_status_idx" ON public."School" USING btree ("directoryStatus", status);


--
-- Name: School_nameKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "School_nameKey_key" ON public."School" USING btree ("nameKey");


--
-- Name: School_organizationId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "School_organizationId_key" ON public."School" USING btree ("organizationId");


--
-- Name: SolutionContentFingerprint_contentHash_algorithmVersion_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContentFingerprint_contentHash_algorithmVersion_idx" ON public."SolutionContentFingerprint" USING btree ("contentHash", "algorithmVersion");


--
-- Name: SolutionContentFingerprint_targetType_targetId_algorithmVer_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionContentFingerprint_targetType_targetId_algorithmVer_key" ON public."SolutionContentFingerprint" USING btree ("targetType", "targetId", "algorithmVersion");


--
-- Name: SolutionContributionRevision_contentHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContributionRevision_contentHash_idx" ON public."SolutionContributionRevision" USING btree ("contentHash");


--
-- Name: SolutionContributionRevision_contributionId_revision_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionContributionRevision_contributionId_revision_key" ON public."SolutionContributionRevision" USING btree ("contributionId", revision);


--
-- Name: SolutionContribution_authorUserId_status_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContribution_authorUserId_status_updatedAt_idx" ON public."SolutionContribution" USING btree ("authorUserId", status, "updatedAt");


--
-- Name: SolutionContribution_baseSolutionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContribution_baseSolutionId_idx" ON public."SolutionContribution" USING btree ("baseSolutionId");


--
-- Name: SolutionContribution_organizationId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContribution_organizationId_status_idx" ON public."SolutionContribution" USING btree ("organizationId", status);


--
-- Name: SolutionContribution_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionContribution_problemId_status_createdAt_idx" ON public."SolutionContribution" USING btree ("problemId", status, "createdAt");


--
-- Name: SolutionReview_contributionId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionReview_contributionId_createdAt_idx" ON public."SolutionReview" USING btree ("contributionId", "createdAt");


--
-- Name: SolutionReview_contributionRevisionId_decision_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionReview_contributionRevisionId_decision_idx" ON public."SolutionReview" USING btree ("contributionRevisionId", decision);


--
-- Name: SolutionReview_reviewerUserId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionReview_reviewerUserId_createdAt_idx" ON public."SolutionReview" USING btree ("reviewerUserId", "createdAt");


--
-- Name: SolutionSimilarityCheck_contributionRevisionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionSimilarityCheck_contributionRevisionId_key" ON public."SolutionSimilarityCheck" USING btree ("contributionRevisionId");


--
-- Name: SolutionSimilarityCheck_matchedContributionRevisionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionSimilarityCheck_matchedContributionRevisionId_idx" ON public."SolutionSimilarityCheck" USING btree ("matchedContributionRevisionId");


--
-- Name: SolutionSimilarityCheck_matchedSolutionVersionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionSimilarityCheck_matchedSolutionVersionId_idx" ON public."SolutionSimilarityCheck" USING btree ("matchedSolutionVersionId");


--
-- Name: SolutionSimilarityCheck_riskLevel_checkedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionSimilarityCheck_riskLevel_checkedAt_idx" ON public."SolutionSimilarityCheck" USING btree ("riskLevel", "checkedAt");


--
-- Name: SolutionSimilarityJob_contributionRevisionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionSimilarityJob_contributionRevisionId_key" ON public."SolutionSimilarityJob" USING btree ("contributionRevisionId");


--
-- Name: SolutionSimilarityJob_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionSimilarityJob_leaseExpiresAt_idx" ON public."SolutionSimilarityJob" USING btree ("leaseExpiresAt");


--
-- Name: SolutionSimilarityJob_status_nextAttemptAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionSimilarityJob_status_nextAttemptAt_idx" ON public."SolutionSimilarityJob" USING btree (status, "nextAttemptAt");


--
-- Name: SolutionVerification_contributionRevisionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionVerification_contributionRevisionId_key" ON public."SolutionVerification" USING btree ("contributionRevisionId");


--
-- Name: SolutionVerification_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SolutionVerification_status_createdAt_idx" ON public."SolutionVerification" USING btree (status, "createdAt");


--
-- Name: SolutionVerification_submissionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SolutionVerification_submissionId_key" ON public."SolutionVerification" USING btree ("submissionId");


--
-- Name: Submission_assignmentId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_assignmentId_createdAt_idx" ON public."Submission" USING btree ("assignmentId", "createdAt");


--
-- Name: Submission_assignmentProblemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_assignmentProblemId_createdAt_idx" ON public."Submission" USING btree ("assignmentProblemId", "createdAt");


--
-- Name: Submission_assignmentRecipientId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_assignmentRecipientId_createdAt_idx" ON public."Submission" USING btree ("assignmentRecipientId", "createdAt");


--
-- Name: Submission_canonicalContestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_canonicalContestId_idx" ON public."Submission" USING btree ("canonicalContestId");


--
-- Name: Submission_canonicalContestProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_canonicalContestProblemId_idx" ON public."Submission" USING btree ("canonicalContestProblemId");


--
-- Name: Submission_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_createdAt_idx" ON public."Submission" USING btree ("createdAt");


--
-- Name: Submission_currentJudgeRunId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Submission_currentJudgeRunId_key" ON public."Submission" USING btree ("currentJudgeRunId");


--
-- Name: Submission_isGlobalVisible_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_isGlobalVisible_idx" ON public."Submission" USING btree ("isGlobalVisible");


--
-- Name: Submission_language_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_language_idx" ON public."Submission" USING btree (language);


--
-- Name: Submission_oj_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_oj_idx" ON public."Submission" USING btree (oj);


--
-- Name: Submission_organizationId_workspaceScope_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_organizationId_workspaceScope_createdAt_idx" ON public."Submission" USING btree ("organizationId", "workspaceScope", "createdAt");


--
-- Name: Submission_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_problemId_idx" ON public."Submission" USING btree ("problemId");


--
-- Name: Submission_sourceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_sourceId_idx" ON public."Submission" USING btree ("sourceId");


--
-- Name: Submission_submitScope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_submitScope_idx" ON public."Submission" USING btree ("submitScope");


--
-- Name: Submission_submitSource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_submitSource_idx" ON public."Submission" USING btree ("submitSource");


--
-- Name: Submission_testSetSlot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_testSetSlot_idx" ON public."Submission" USING btree ("testSetSlot");


--
-- Name: Submission_trainingRoundId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_trainingRoundId_idx" ON public."Submission" USING btree ("trainingRoundId");


--
-- Name: Submission_trainingSessionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_trainingSessionId_idx" ON public."Submission" USING btree ("trainingSessionId");


--
-- Name: Submission_trainingSessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_trainingSessionProblemId_idx" ON public."Submission" USING btree ("trainingSessionProblemId");


--
-- Name: Submission_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_userId_idx" ON public."Submission" USING btree ("userId");


--
-- Name: Submission_userId_oj_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_userId_oj_problemId_idx" ON public."Submission" USING btree ("userId", oj, "problemId");


--
-- Name: Submission_workspaceScope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_workspaceScope_idx" ON public."Submission" USING btree ("workspaceScope");


--
-- Name: Submission_workspaceScope_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Submission_workspaceScope_userId_createdAt_idx" ON public."Submission" USING btree ("workspaceScope", "userId", "createdAt");


--
-- Name: TeamJoinRequest_teamId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TeamJoinRequest_teamId_userId_key" ON public."TeamJoinRequest" USING btree ("teamId", "userId");


--
-- Name: TeamMemberExternalAccount_platform_platformUsername_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberExternalAccount_platform_platformUsername_idx" ON public."TeamMemberExternalAccount" USING btree (platform, "platformUsername");


--
-- Name: TeamMemberExternalAccount_studentProfileId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberExternalAccount_studentProfileId_idx" ON public."TeamMemberExternalAccount" USING btree ("studentProfileId");


--
-- Name: TeamMemberExternalAccount_teamId_platform_platformUsername_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TeamMemberExternalAccount_teamId_platform_platformUsername_key" ON public."TeamMemberExternalAccount" USING btree ("teamId", platform, "platformUsername");


--
-- Name: TeamMemberImportBatch_operatorId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportBatch_operatorId_idx" ON public."TeamMemberImportBatch" USING btree ("operatorId");


--
-- Name: TeamMemberImportBatch_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportBatch_organizationId_idx" ON public."TeamMemberImportBatch" USING btree ("organizationId");


--
-- Name: TeamMemberImportBatch_teamId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportBatch_teamId_idx" ON public."TeamMemberImportBatch" USING btree ("teamId");


--
-- Name: TeamMemberImportItem_batchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportItem_batchId_idx" ON public."TeamMemberImportItem" USING btree ("batchId");


--
-- Name: TeamMemberImportItem_createdStudentProfileId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportItem_createdStudentProfileId_idx" ON public."TeamMemberImportItem" USING btree ("createdStudentProfileId");


--
-- Name: TeamMemberImportItem_matchType_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportItem_matchType_idx" ON public."TeamMemberImportItem" USING btree ("matchType");


--
-- Name: TeamMemberImportItem_matchedStudentProfileId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMemberImportItem_matchedStudentProfileId_idx" ON public."TeamMemberImportItem" USING btree ("matchedStudentProfileId");


--
-- Name: TeamMember_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMember_status_idx" ON public."TeamMember" USING btree (status);


--
-- Name: TeamMember_teamId_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMember_teamId_role_idx" ON public."TeamMember" USING btree ("teamId", role);


--
-- Name: TeamMember_teamId_status_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMember_teamId_status_role_idx" ON public."TeamMember" USING btree ("teamId", status, role);


--
-- Name: TeamMember_teamId_userId_userType_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TeamMember_teamId_userId_userType_key" ON public."TeamMember" USING btree ("teamId", "userId", "userType");


--
-- Name: TeamMember_userId_userType_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamMember_userId_userType_status_idx" ON public."TeamMember" USING btree ("userId", "userType", status);


--
-- Name: TeamOperationLog_action_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamOperationLog_action_idx" ON public."TeamOperationLog" USING btree (action);


--
-- Name: TeamOperationLog_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamOperationLog_createdAt_idx" ON public."TeamOperationLog" USING btree ("createdAt");


--
-- Name: TeamOperationLog_operatorId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamOperationLog_operatorId_idx" ON public."TeamOperationLog" USING btree ("operatorId");


--
-- Name: TeamOperationLog_teamId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamOperationLog_teamId_idx" ON public."TeamOperationLog" USING btree ("teamId");


--
-- Name: TeamProblemList_addedBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamProblemList_addedBy_idx" ON public."TeamProblemList" USING btree ("addedBy");


--
-- Name: TeamProblemList_problemListId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamProblemList_problemListId_idx" ON public."TeamProblemList" USING btree ("problemListId");


--
-- Name: TeamProblemList_teamId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TeamProblemList_teamId_idx" ON public."TeamProblemList" USING btree ("teamId");


--
-- Name: TeamProblemList_teamId_problemListId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TeamProblemList_teamId_problemListId_key" ON public."TeamProblemList" USING btree ("teamId", "problemListId");


--
-- Name: Team_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Team_createdAt_idx" ON public."Team" USING btree ("createdAt");


--
-- Name: Team_isPublic_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Team_isPublic_idx" ON public."Team" USING btree ("isPublic");


--
-- Name: Team_organizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Team_organizationId_idx" ON public."Team" USING btree ("organizationId");


--
-- Name: Team_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Team_scope_idx" ON public."Team" USING btree (scope);


--
-- Name: Team_scope_isPublic_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Team_scope_isPublic_idx" ON public."Team" USING btree (scope, "isPublic");


--
-- Name: TestSetQualityIncident_fixedByGraphHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestSetQualityIncident_fixedByGraphHash_idx" ON public."TestSetQualityIncident" USING btree ("fixedByGraphHash");


--
-- Name: TestSetQualityIncident_problemId_slot_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestSetQualityIncident_problemId_slot_status_idx" ON public."TestSetQualityIncident" USING btree ("problemId", slot, status);


--
-- Name: TestSetQualityIncident_problemId_status_severity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestSetQualityIncident_problemId_status_severity_idx" ON public."TestSetQualityIncident" USING btree ("problemId", status, severity);


--
-- Name: TestSetQualitySnapshot_evaluationJobId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TestSetQualitySnapshot_evaluationJobId_key" ON public."TestSetQualitySnapshot" USING btree ("evaluationJobId");


--
-- Name: TestSetQualitySnapshot_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestSetQualitySnapshot_problemId_createdAt_idx" ON public."TestSetQualitySnapshot" USING btree ("problemId", "createdAt");


--
-- Name: TestSetQualitySnapshot_problemId_slot_graphHash_qualityRule_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TestSetQualitySnapshot_problemId_slot_graphHash_qualityRule_key" ON public."TestSetQualitySnapshot" USING btree ("problemId", slot, "graphHash", "qualityRuleVersion", "corpusRevisionId", "inputHash");


--
-- Name: TestSetQualitySnapshot_qualityStatus_confidenceLevel_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestSetQualitySnapshot_qualityStatus_confidenceLevel_idx" ON public."TestSetQualitySnapshot" USING btree ("qualityStatus", "confidenceLevel");


--
-- Name: TestcaseCandidate_contributionOrganizationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_contributionOrganizationId_idx" ON public."TestcaseCandidate" USING btree ("contributionOrganizationId");


--
-- Name: TestcaseCandidate_createdBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_createdBy_createdAt_idx" ON public."TestcaseCandidate" USING btree ("createdBy", "createdAt");


--
-- Name: TestcaseCandidate_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_expiresAt_idx" ON public."TestcaseCandidate" USING btree ("expiresAt");


--
-- Name: TestcaseCandidate_hackAttemptId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TestcaseCandidate_hackAttemptId_key" ON public."TestcaseCandidate" USING btree ("hackAttemptId");


--
-- Name: TestcaseCandidate_inputObjectId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_inputObjectId_idx" ON public."TestcaseCandidate" USING btree ("inputObjectId");


--
-- Name: TestcaseCandidate_outputObjectId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_outputObjectId_idx" ON public."TestcaseCandidate" USING btree ("outputObjectId");


--
-- Name: TestcaseCandidate_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_problemId_status_createdAt_idx" ON public."TestcaseCandidate" USING btree ("problemId", status, "createdAt");


--
-- Name: TestcaseCandidate_problemId_targetRole_status_marginalValue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseCandidate_problemId_targetRole_status_marginalValue_idx" ON public."TestcaseCandidate" USING btree ("problemId", "targetRole", status, "marginalValue");


--
-- Name: TestcaseMembershipRetirement_fromGraphHash_toGraphHash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseMembershipRetirement_fromGraphHash_toGraphHash_idx" ON public."TestcaseMembershipRetirement" USING btree ("fromGraphHash", "toGraphHash");


--
-- Name: TestcaseMembershipRetirement_problemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseMembershipRetirement_problemId_createdAt_idx" ON public."TestcaseMembershipRetirement" USING btree ("problemId", "createdAt");


--
-- Name: TestcaseMembershipRetirement_replacementCandidateId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseMembershipRetirement_replacementCandidateId_idx" ON public."TestcaseMembershipRetirement" USING btree ("replacementCandidateId");


--
-- Name: TestcaseMembershipRetirement_testcaseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestcaseMembershipRetirement_testcaseId_idx" ON public."TestcaseMembershipRetirement" USING btree ("testcaseId");


--
-- Name: TestdataFile_problemId_filename_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TestdataFile_problemId_filename_key" ON public."TestdataFile" USING btree ("problemId", filename);


--
-- Name: TestdataFile_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestdataFile_problemId_idx" ON public."TestdataFile" USING btree ("problemId");


--
-- Name: TestdataObject_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TestdataObject_problemId_idx" ON public."TestdataObject" USING btree ("problemId");


--
-- Name: TestdataObject_problemId_sha256_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TestdataObject_problemId_sha256_key" ON public."TestdataObject" USING btree ("problemId", sha256);


--
-- Name: TrainingInvitation_invitedBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingInvitation_invitedBy_createdAt_idx" ON public."TrainingInvitation" USING btree ("invitedBy", "createdAt");


--
-- Name: TrainingInvitation_inviteeUserId_status_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingInvitation_inviteeUserId_status_expiresAt_idx" ON public."TrainingInvitation" USING btree ("inviteeUserId", status, "expiresAt");


--
-- Name: TrainingInvitation_sessionId_inviteeUserId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingInvitation_sessionId_inviteeUserId_key" ON public."TrainingInvitation" USING btree ("sessionId", "inviteeUserId");


--
-- Name: TrainingRatingConfig_lockedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRatingConfig_lockedAt_idx" ON public."TrainingRatingConfig" USING btree ("lockedAt");


--
-- Name: TrainingRatingConfig_scope_track_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRatingConfig_scope_track_idx" ON public."TrainingRatingConfig" USING btree (scope, track);


--
-- Name: TrainingRoundMember_groupId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundMember_groupId_status_idx" ON public."TrainingRoundMember" USING btree ("groupId", status);


--
-- Name: TrainingRoundMember_invitedUserId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundMember_invitedUserId_status_idx" ON public."TrainingRoundMember" USING btree ("invitedUserId", status);


--
-- Name: TrainingRoundMember_participantId_roundId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundMember_participantId_roundId_idx" ON public."TrainingRoundMember" USING btree ("participantId", "roundId");


--
-- Name: TrainingRoundMember_roundId_invitedUserId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingRoundMember_roundId_invitedUserId_key" ON public."TrainingRoundMember" USING btree ("roundId", "invitedUserId");


--
-- Name: TrainingRoundMember_roundId_participantId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingRoundMember_roundId_participantId_key" ON public."TrainingRoundMember" USING btree ("roundId", "participantId");


--
-- Name: TrainingRoundProblemAccess_groupId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAccess_groupId_idx" ON public."TrainingRoundProblemAccess" USING btree ("groupId");


--
-- Name: TrainingRoundProblemAccess_participantId_roundId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAccess_participantId_roundId_idx" ON public."TrainingRoundProblemAccess" USING btree ("participantId", "roundId");


--
-- Name: TrainingRoundProblemAccess_roundId_participantId_sessionPro_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingRoundProblemAccess_roundId_participantId_sessionPro_key" ON public."TrainingRoundProblemAccess" USING btree ("roundId", "participantId", "sessionProblemId");


--
-- Name: TrainingRoundProblemAccess_sessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAccess_sessionProblemId_idx" ON public."TrainingRoundProblemAccess" USING btree ("sessionProblemId");


--
-- Name: TrainingRoundProblemAssignment_active_order_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingRoundProblemAssignment_active_order_key" ON public."TrainingRoundProblemAssignment" USING btree ("roundId", "groupId", "orderIndex") WHERE (active = true);


--
-- Name: TrainingRoundProblemAssignment_groupId_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAssignment_groupId_active_idx" ON public."TrainingRoundProblemAssignment" USING btree ("groupId", active);


--
-- Name: TrainingRoundProblemAssignment_roundId_groupId_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAssignment_roundId_groupId_orderIndex_idx" ON public."TrainingRoundProblemAssignment" USING btree ("roundId", "groupId", "orderIndex");


--
-- Name: TrainingRoundProblemAssignment_roundId_groupId_sessionProbl_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingRoundProblemAssignment_roundId_groupId_sessionProbl_key" ON public."TrainingRoundProblemAssignment" USING btree ("roundId", "groupId", "sessionProblemId");


--
-- Name: TrainingRoundProblemAssignment_sessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingRoundProblemAssignment_sessionProblemId_idx" ON public."TrainingRoundProblemAssignment" USING btree ("sessionProblemId");


--
-- Name: TrainingSessionCommand_sessionId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionCommand_sessionId_createdAt_idx" ON public."TrainingSessionCommand" USING btree ("sessionId", "createdAt");


--
-- Name: TrainingSessionCommand_sessionId_seq_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionCommand_sessionId_seq_key" ON public."TrainingSessionCommand" USING btree ("sessionId", seq);


--
-- Name: TrainingSessionEvent_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionEvent_expiresAt_idx" ON public."TrainingSessionEvent" USING btree ("expiresAt");


--
-- Name: TrainingSessionEvent_sessionId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionEvent_sessionId_createdAt_idx" ON public."TrainingSessionEvent" USING btree ("sessionId", "createdAt");


--
-- Name: TrainingSessionEvent_sessionId_seq_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionEvent_sessionId_seq_key" ON public."TrainingSessionEvent" USING btree ("sessionId", seq);


--
-- Name: TrainingSessionGroupChange_participantId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroupChange_participantId_createdAt_idx" ON public."TrainingSessionGroupChange" USING btree ("participantId", "createdAt");


--
-- Name: TrainingSessionGroupChange_sessionId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroupChange_sessionId_createdAt_idx" ON public."TrainingSessionGroupChange" USING btree ("sessionId", "createdAt");


--
-- Name: TrainingSessionGroupChange_targetRoundId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroupChange_targetRoundId_idx" ON public."TrainingSessionGroupChange" USING btree ("targetRoundId");


--
-- Name: TrainingSessionGroup_active_round_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionGroup_active_round_name_key" ON public."TrainingSessionGroup" USING btree ("roundId", lower(name)) WHERE (status = 'active'::text);


--
-- Name: TrainingSessionGroup_active_round_order_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionGroup_active_round_order_key" ON public."TrainingSessionGroup" USING btree ("roundId", "orderIndex") WHERE (status = 'active'::text);


--
-- Name: TrainingSessionGroup_roundId_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroup_roundId_name_idx" ON public."TrainingSessionGroup" USING btree ("roundId", name);


--
-- Name: TrainingSessionGroup_roundId_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroup_roundId_orderIndex_idx" ON public."TrainingSessionGroup" USING btree ("roundId", "orderIndex");


--
-- Name: TrainingSessionGroup_roundId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionGroup_roundId_status_idx" ON public."TrainingSessionGroup" USING btree ("roundId", status);


--
-- Name: TrainingSessionOverlay_sessionId_status_startedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionOverlay_sessionId_status_startedAt_idx" ON public."TrainingSessionOverlay" USING btree ("sessionId", status, "startedAt");


--
-- Name: TrainingSessionOverlay_sessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionOverlay_sessionProblemId_idx" ON public."TrainingSessionOverlay" USING btree ("sessionProblemId");


--
-- Name: TrainingSessionParticipant_currentSessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionParticipant_currentSessionProblemId_idx" ON public."TrainingSessionParticipant" USING btree ("currentSessionProblemId");


--
-- Name: TrainingSessionParticipant_sessionId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionParticipant_sessionId_status_idx" ON public."TrainingSessionParticipant" USING btree ("sessionId", status);


--
-- Name: TrainingSessionParticipant_sessionId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionParticipant_sessionId_userId_key" ON public."TrainingSessionParticipant" USING btree ("sessionId", "userId");


--
-- Name: TrainingSessionParticipant_userId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionParticipant_userId_status_idx" ON public."TrainingSessionParticipant" USING btree ("userId", status);


--
-- Name: TrainingSessionProblemDraft_sessionId_userId_sessionProblem_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionProblemDraft_sessionId_userId_sessionProblem_key" ON public."TrainingSessionProblemDraft" USING btree ("sessionId", "userId", "sessionProblemId");


--
-- Name: TrainingSessionProblemDraft_sessionProblemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionProblemDraft_sessionProblemId_idx" ON public."TrainingSessionProblemDraft" USING btree ("sessionProblemId");


--
-- Name: TrainingSessionProblemDraft_userId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionProblemDraft_userId_updatedAt_idx" ON public."TrainingSessionProblemDraft" USING btree ("userId", "updatedAt");


--
-- Name: TrainingSessionProblemProgress_participantId_lastProgressAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionProblemProgress_participantId_lastProgressAt_idx" ON public."TrainingSessionProblemProgress" USING btree ("participantId", "lastProgressAt");


--
-- Name: TrainingSessionProblemProgress_participantId_sessionProblem_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionProblemProgress_participantId_sessionProblem_key" ON public."TrainingSessionProblemProgress" USING btree ("participantId", "sessionProblemId");


--
-- Name: TrainingSessionProblemProgress_sessionProblemId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionProblemProgress_sessionProblemId_status_idx" ON public."TrainingSessionProblemProgress" USING btree ("sessionProblemId", status);


--
-- Name: TrainingSessionProblem_problemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionProblem_problemId_idx" ON public."TrainingSessionProblem" USING btree ("problemId");


--
-- Name: TrainingSessionProblem_sessionId_problemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionProblem_sessionId_problemId_key" ON public."TrainingSessionProblem" USING btree ("sessionId", "problemId");


--
-- Name: TrainingSessionRound_requestKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionRound_requestKey_key" ON public."TrainingSessionRound" USING btree ("requestKey");


--
-- Name: TrainingSessionRound_sessionId_lifecycle_orderIndex_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionRound_sessionId_lifecycle_orderIndex_idx" ON public."TrainingSessionRound" USING btree ("sessionId", lifecycle, "orderIndex");


--
-- Name: TrainingSessionRound_sessionId_orderIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionRound_sessionId_orderIndex_key" ON public."TrainingSessionRound" USING btree ("sessionId", "orderIndex");


--
-- Name: TrainingSessionScoreEvent_sessionId_participantId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionScoreEvent_sessionId_participantId_createdAt_idx" ON public."TrainingSessionScoreEvent" USING btree ("sessionId", "participantId", "createdAt");


--
-- Name: TrainingSessionScoreEvent_sessionProblemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSessionScoreEvent_sessionProblemId_createdAt_idx" ON public."TrainingSessionScoreEvent" USING btree ("sessionProblemId", "createdAt");


--
-- Name: TrainingSessionScoreEvent_submissionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSessionScoreEvent_submissionId_key" ON public."TrainingSessionScoreEvent" USING btree ("submissionId");


--
-- Name: TrainingSession_createdBy_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSession_createdBy_createdAt_idx" ON public."TrainingSession" USING btree ("createdBy", "createdAt");


--
-- Name: TrainingSession_currentRoundId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSession_currentRoundId_key" ON public."TrainingSession" USING btree ("currentRoundId");


--
-- Name: TrainingSession_organizationId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSession_organizationId_createdAt_idx" ON public."TrainingSession" USING btree ("organizationId", "createdAt");


--
-- Name: TrainingSession_requestKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "TrainingSession_requestKey_key" ON public."TrainingSession" USING btree ("requestKey");


--
-- Name: TrainingSession_teamId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TrainingSession_teamId_createdAt_idx" ON public."TrainingSession" USING btree ("teamId", "createdAt");


--
-- Name: UserBlock_blockedId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserBlock_blockedId_idx" ON public."UserBlock" USING btree ("blockedId");


--
-- Name: UserBlock_blockerId_blockedId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserBlock_blockerId_blockedId_key" ON public."UserBlock" USING btree ("blockerId", "blockedId");


--
-- Name: UserNotification_userId_contextKey_readAt_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserNotification_userId_contextKey_readAt_createdAt_idx" ON public."UserNotification" USING btree ("userId", "contextKey", "readAt", "createdAt");


--
-- Name: UserNotification_userId_contextKey_type_sourceType_sourceId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserNotification_userId_contextKey_type_sourceType_sourceId_key" ON public."UserNotification" USING btree ("userId", "contextKey", type, "sourceType", "sourceId");


--
-- Name: UserNotification_userId_scope_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserNotification_userId_scope_createdAt_idx" ON public."UserNotification" USING btree ("userId", scope, "createdAt");


--
-- Name: UserNotification_userId_scope_readAt_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserNotification_userId_scope_readAt_createdAt_idx" ON public."UserNotification" USING btree ("userId", scope, "readAt", "createdAt");


--
-- Name: UserPlatformBinding_platform_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserPlatformBinding_platform_idx" ON public."UserPlatformBinding" USING btree (platform);


--
-- Name: UserPlatformBinding_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserPlatformBinding_userId_idx" ON public."UserPlatformBinding" USING btree ("userId");


--
-- Name: UserPlatformBinding_userId_platform_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserPlatformBinding_userId_platform_key" ON public."UserPlatformBinding" USING btree ("userId", platform);


--
-- Name: UserProblemContent_active_solution_owner_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserProblemContent_active_solution_owner_key" ON public."UserProblemContent" USING btree ("problemId", "userId", kind) WHERE ((kind = 'solution'::text) AND ("deletedAt" IS NULL));


--
-- Name: UserProblemContent_active_statement_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UserProblemContent_active_statement_name_key" ON public."UserProblemContent" USING btree ("problemId", "userId", kind, "nameKey") WHERE ((kind = 'statement'::text) AND ("deletedAt" IS NULL));


--
-- Name: UserProblemContent_problemId_kind_visibility_deletedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserProblemContent_problemId_kind_visibility_deletedAt_idx" ON public."UserProblemContent" USING btree ("problemId", kind, visibility, "deletedAt");


--
-- Name: UserProblemContent_problemId_userId_kind_nameKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserProblemContent_problemId_userId_kind_nameKey_idx" ON public."UserProblemContent" USING btree ("problemId", "userId", kind, "nameKey");


--
-- Name: UserProblemContent_userId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserProblemContent_userId_updatedAt_idx" ON public."UserProblemContent" USING btree ("userId", "updatedAt");


--
-- Name: User_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_createdAt_idx" ON public."User" USING btree ("createdAt");


--
-- Name: User_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_role_idx" ON public."User" USING btree (role);


--
-- Name: User_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_status_idx" ON public."User" USING btree (status);


--
-- Name: User_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "User_username_key" ON public."User" USING btree (username);


--
-- Name: ValidatorSpec_aiRequestId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ValidatorSpec_aiRequestId_idx" ON public."ValidatorSpec" USING btree ("aiRequestId");


--
-- Name: ValidatorSpec_problemId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ValidatorSpec_problemId_status_idx" ON public."ValidatorSpec" USING btree ("problemId", status);


--
-- Name: ValidatorSpec_problemId_versionNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ValidatorSpec_problemId_versionNumber_key" ON public."ValidatorSpec" USING btree ("problemId", "versionNumber");


--
-- Name: ValidatorSpec_programVersionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ValidatorSpec_programVersionId_idx" ON public."ValidatorSpec" USING btree ("programVersionId");


--
-- Name: WrongBehaviorCluster_corpusRevisionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongBehaviorCluster_corpusRevisionId_idx" ON public."WrongBehaviorCluster" USING btree ("corpusRevisionId");


--
-- Name: WrongBehaviorCluster_problemId_behaviorHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WrongBehaviorCluster_problemId_behaviorHash_key" ON public."WrongBehaviorCluster" USING btree ("problemId", "behaviorHash");


--
-- Name: WrongBehaviorCluster_problemId_status_partition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongBehaviorCluster_problemId_status_partition_idx" ON public."WrongBehaviorCluster" USING btree ("problemId", status, partition);


--
-- Name: WrongCorpusRevision_problemId_revisionNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WrongCorpusRevision_problemId_revisionNumber_key" ON public."WrongCorpusRevision" USING btree ("problemId", "revisionNumber");


--
-- Name: WrongCorpusRevision_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongCorpusRevision_problemId_status_createdAt_idx" ON public."WrongCorpusRevision" USING btree ("problemId", status, "createdAt");


--
-- Name: WrongSolutionSample_clusterId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongSolutionSample_clusterId_idx" ON public."WrongSolutionSample" USING btree ("clusterId");


--
-- Name: WrongSolutionSample_problemId_executionFingerprint_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WrongSolutionSample_problemId_executionFingerprint_key" ON public."WrongSolutionSample" USING btree ("problemId", "executionFingerprint");


--
-- Name: WrongSolutionSample_problemId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongSolutionSample_problemId_status_createdAt_idx" ON public."WrongSolutionSample" USING btree ("problemId", status, "createdAt");


--
-- Name: WrongSolutionSample_submissionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WrongSolutionSample_submissionId_idx" ON public."WrongSolutionSample" USING btree ("submissionId");


--
-- Name: BlogPostVersion BlogPostVersion_prevent_content_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "BlogPostVersion_prevent_content_mutation" BEFORE DELETE OR UPDATE ON public."BlogPostVersion" FOR EACH ROW EXECUTE FUNCTION public.blog_version_content_immutable();


--
-- Name: BlogReference BlogReference_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "BlogReference_prevent_mutation" BEFORE DELETE OR UPDATE ON public."BlogReference" FOR EACH ROW EXECUTE FUNCTION public.blog_reference_immutable();


--
-- Name: BlogSubmissionSnapshot BlogSubmissionSnapshot_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "BlogSubmissionSnapshot_no_delete" BEFORE DELETE ON public."BlogSubmissionSnapshot" FOR EACH ROW EXECUTE FUNCTION public.reject_blog_submission_snapshot_mutation();


--
-- Name: BlogSubmissionSnapshot BlogSubmissionSnapshot_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "BlogSubmissionSnapshot_no_update" BEFORE UPDATE ON public."BlogSubmissionSnapshot" FOR EACH ROW EXECUTE FUNCTION public.reject_blog_submission_snapshot_mutation();


--
-- Name: CaritsLedgerEntry CaritsLedgerEntry_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "CaritsLedgerEntry_prevent_mutation" BEFORE INSERT OR DELETE OR UPDATE ON public."CaritsLedgerEntry" FOR EACH ROW EXECUTE FUNCTION public.carits_prevent_ledger_mutation();


--
-- Name: CaritsTransaction CaritsTransaction_prevent_posted_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "CaritsTransaction_prevent_posted_update" BEFORE DELETE OR UPDATE ON public."CaritsTransaction" FOR EACH ROW EXECUTE FUNCTION public.carits_prevent_posted_transaction_mutation();


--
-- Name: CaritsTransaction CaritsTransaction_validate_posted; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "CaritsTransaction_validate_posted" BEFORE INSERT OR UPDATE OF status ON public."CaritsTransaction" FOR EACH ROW EXECUTE FUNCTION public.carits_validate_posted_transaction();


--
-- Name: DataEntitlement DataEntitlement_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DataEntitlement_identity_immutable" BEFORE UPDATE ON public."DataEntitlement" FOR EACH ROW EXECUTE FUNCTION public.enforce_data_entitlement_identity_immutable();


--
-- Name: DataProductPrice DataProductPrice_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DataProductPrice_immutable" BEFORE DELETE OR UPDATE ON public."DataProductPrice" FOR EACH ROW EXECUTE FUNCTION public.reject_data_market_immutable_update();


--
-- Name: DataProduct DataProduct_binding_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DataProduct_binding_immutable" BEFORE UPDATE ON public."DataProduct" FOR EACH ROW EXECUTE FUNCTION public.enforce_data_product_binding_immutable();


--
-- Name: DataPurchase DataPurchase_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DataPurchase_immutable" BEFORE DELETE OR UPDATE ON public."DataPurchase" FOR EACH ROW EXECUTE FUNCTION public.reject_data_market_immutable_update();


--
-- Name: EvaluationCreditLedgerEntry EvaluationCreditLedgerEntry_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "EvaluationCreditLedgerEntry_prevent_mutation" BEFORE DELETE OR UPDATE ON public."EvaluationCreditLedgerEntry" FOR EACH ROW EXECUTE FUNCTION public.evaluation_credit_ledger_entry_immutable();


--
-- Name: EvaluationCreditWalletEntry EvaluationCreditWalletEntry_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "EvaluationCreditWalletEntry_prevent_mutation" BEFORE DELETE OR UPDATE ON public."EvaluationCreditWalletEntry" FOR EACH ROW EXECUTE FUNCTION public.evaluation_credit_wallet_entry_immutable();


--
-- Name: ProblemJudgeHome ProblemJudgeHome_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ProblemJudgeHome_immutable" BEFORE DELETE OR UPDATE ON public."ProblemJudgeHome" FOR EACH ROW EXECUTE FUNCTION public.protect_problem_home_identity();


--
-- Name: ProblemJudgeHome ProblemJudgeHome_placements_match; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "ProblemJudgeHome_placements_match" AFTER INSERT OR UPDATE ON public."ProblemJudgeHome" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.enforce_problem_home_identity();


--
-- Name: ProblemQualityAssessment ProblemQualityAssessment_immutable_automatic_evidence; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ProblemQualityAssessment_immutable_automatic_evidence" BEFORE UPDATE ON public."ProblemQualityAssessment" FOR EACH ROW EXECUTE FUNCTION public.prevent_problem_quality_automatic_mutation();


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_prevent_content_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ProblemSolutionVersion_prevent_content_mutation" BEFORE DELETE OR UPDATE ON public."ProblemSolutionVersion" FOR EACH ROW EXECUTE FUNCTION public.solution_version_content_immutable();


--
-- Name: ProblemTestSetReplica ProblemTestSetReplica_home_match; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "ProblemTestSetReplica_home_match" AFTER INSERT OR UPDATE ON public."ProblemTestSetReplica" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.enforce_problem_home_identity();


--
-- Name: ProblemTestSetReplica ProblemTestSetReplica_reservation_held; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ProblemTestSetReplica_reservation_held" BEFORE DELETE OR UPDATE ON public."ProblemTestSetReplica" FOR EACH ROW EXECUTE FUNCTION public.protect_unsettled_capacity_reservation();


--
-- Name: QualityEvaluationJob QualityEvaluationJob_immutable_inputs; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "QualityEvaluationJob_immutable_inputs" BEFORE UPDATE ON public."QualityEvaluationJob" FOR EACH ROW EXECUTE FUNCTION public.prevent_quality_job_input_mutation();


--
-- Name: SolutionContributionRevision SolutionContributionRevision_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SolutionContributionRevision_prevent_mutation" BEFORE DELETE OR UPDATE ON public."SolutionContributionRevision" FOR EACH ROW EXECUTE FUNCTION public.solution_snapshot_immutable();


--
-- Name: SolutionReview SolutionReview_prevent_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SolutionReview_prevent_mutation" BEFORE DELETE OR UPDATE ON public."SolutionReview" FOR EACH ROW EXECUTE FUNCTION public.solution_snapshot_immutable();


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_immutable_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "TestSetQualitySnapshot_immutable_delete" BEFORE DELETE ON public."TestSetQualitySnapshot" FOR EACH ROW EXECUTE FUNCTION public.prevent_quality_snapshot_mutation();


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_immutable_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "TestSetQualitySnapshot_immutable_update" BEFORE UPDATE ON public."TestSetQualitySnapshot" FOR EACH ROW EXECUTE FUNCTION public.prevent_quality_snapshot_mutation();


--
-- Name: AssignmentCorrection AssignmentCorrection_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentCorrection"
    ADD CONSTRAINT "AssignmentCorrection_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentCorrection AssignmentCorrection_assignmentProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentCorrection"
    ADD CONSTRAINT "AssignmentCorrection_assignmentProblemId_fkey" FOREIGN KEY ("assignmentProblemId") REFERENCES public."AssignmentProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentCorrection AssignmentCorrection_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentCorrection"
    ADD CONSTRAINT "AssignmentCorrection_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentEvent AssignmentEvent_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentEvent"
    ADD CONSTRAINT "AssignmentEvent_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentFeedback AssignmentFeedback_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentFeedback"
    ADD CONSTRAINT "AssignmentFeedback_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentFeedback AssignmentFeedback_assignmentProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentFeedback"
    ADD CONSTRAINT "AssignmentFeedback_assignmentProblemId_fkey" FOREIGN KEY ("assignmentProblemId") REFERENCES public."AssignmentProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentFeedback AssignmentFeedback_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentFeedback"
    ADD CONSTRAINT "AssignmentFeedback_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentGradeSnapshot AssignmentGradeSnapshot_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentGradeSnapshot"
    ADD CONSTRAINT "AssignmentGradeSnapshot_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentGradeSnapshot AssignmentGradeSnapshot_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentGradeSnapshot"
    ADD CONSTRAINT "AssignmentGradeSnapshot_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentProblemProgress AssignmentProblemProgress_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblemProgress"
    ADD CONSTRAINT "AssignmentProblemProgress_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentProblemProgress AssignmentProblemProgress_assignmentProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblemProgress"
    ADD CONSTRAINT "AssignmentProblemProgress_assignmentProblemId_fkey" FOREIGN KEY ("assignmentProblemId") REFERENCES public."AssignmentProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentProblemProgress AssignmentProblemProgress_manualCompletedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblemProgress"
    ADD CONSTRAINT "AssignmentProblemProgress_manualCompletedByUserId_fkey" FOREIGN KEY ("manualCompletedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AssignmentProblemProgress AssignmentProblemProgress_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblemProgress"
    ADD CONSTRAINT "AssignmentProblemProgress_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentProblem AssignmentProblem_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblem"
    ADD CONSTRAINT "AssignmentProblem_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentProblem AssignmentProblem_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentProblem"
    ADD CONSTRAINT "AssignmentProblem_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AssignmentRecipientOverride AssignmentRecipientOverride_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipientOverride"
    ADD CONSTRAINT "AssignmentRecipientOverride_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentRecipientOverride AssignmentRecipientOverride_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipientOverride"
    ADD CONSTRAINT "AssignmentRecipientOverride_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentRecipient AssignmentRecipient_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipient"
    ADD CONSTRAINT "AssignmentRecipient_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentRecipient AssignmentRecipient_membershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipient"
    ADD CONSTRAINT "AssignmentRecipient_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AssignmentRecipient AssignmentRecipient_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentRecipient"
    ADD CONSTRAINT "AssignmentRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AssignmentScoreAdjustment AssignmentScoreAdjustment_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment"
    ADD CONSTRAINT "AssignmentScoreAdjustment_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentScoreAdjustment AssignmentScoreAdjustment_assignmentProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment"
    ADD CONSTRAINT "AssignmentScoreAdjustment_assignmentProblemId_fkey" FOREIGN KEY ("assignmentProblemId") REFERENCES public."AssignmentProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentScoreAdjustment AssignmentScoreAdjustment_recipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment"
    ADD CONSTRAINT "AssignmentScoreAdjustment_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: AssignmentScoreAdjustment AssignmentScoreAdjustment_reversedAdjustmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AssignmentScoreAdjustment"
    ADD CONSTRAINT "AssignmentScoreAdjustment_reversedAdjustmentId_fkey" FOREIGN KEY ("reversedAdjustmentId") REFERENCES public."AssignmentScoreAdjustment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Assignment Assignment_createdByMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Assignment"
    ADD CONSTRAINT "Assignment_createdByMembershipId_fkey" FOREIGN KEY ("createdByMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Assignment Assignment_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Assignment"
    ADD CONSTRAINT "Assignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Assignment Assignment_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Assignment"
    ADD CONSTRAINT "Assignment_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlobReference BlobReference_blobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlobReference"
    ADD CONSTRAINT "BlobReference_blobId_fkey" FOREIGN KEY ("blobId") REFERENCES public."BlobObject"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogBookmark BlogBookmark_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogBookmark"
    ADD CONSTRAINT "BlogBookmark_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogBookmark BlogBookmark_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogBookmark"
    ADD CONSTRAINT "BlogBookmark_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogComment BlogComment_authorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogComment"
    ADD CONSTRAINT "BlogComment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogComment BlogComment_parentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogComment"
    ADD CONSTRAINT "BlogComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES public."BlogComment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogComment BlogComment_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogComment"
    ADD CONSTRAINT "BlogComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogFeature BlogFeature_createdByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogFeature"
    ADD CONSTRAINT "BlogFeature_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogFeature BlogFeature_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogFeature"
    ADD CONSTRAINT "BlogFeature_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPostDraft BlogPostDraft_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostDraft"
    ADD CONSTRAINT "BlogPostDraft_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogPostTag BlogPostTag_addedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostTag"
    ADD CONSTRAINT "BlogPostTag_addedByUserId_fkey" FOREIGN KEY ("addedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPostTag BlogPostTag_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostTag"
    ADD CONSTRAINT "BlogPostTag_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogPostTag BlogPostTag_tagId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostTag"
    ADD CONSTRAINT "BlogPostTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES public."BlogTag"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPostVersion BlogPostVersion_createdByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostVersion"
    ADD CONSTRAINT "BlogPostVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPostVersion BlogPostVersion_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostVersion"
    ADD CONSTRAINT "BlogPostVersion_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPostVersion BlogPostVersion_sourceVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPostVersion"
    ADD CONSTRAINT "BlogPostVersion_sourceVersionId_fkey" FOREIGN KEY ("sourceVersionId") REFERENCES public."BlogPostVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPost BlogPost_authorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPost"
    ADD CONSTRAINT "BlogPost_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPost BlogPost_currentVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPost"
    ADD CONSTRAINT "BlogPost_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES public."BlogPostVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogPost BlogPost_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogPost"
    ADD CONSTRAINT "BlogPost_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReaction BlogReaction_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReaction"
    ADD CONSTRAINT "BlogReaction_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogReaction BlogReaction_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReaction"
    ADD CONSTRAINT "BlogReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogReference BlogReference_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_postVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_postVersionId_fkey" FOREIGN KEY ("postVersionId") REFERENCES public."BlogPostVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_ratingChangeId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_ratingChangeId_fkey" FOREIGN KEY ("ratingChangeId") REFERENCES public."RatingChange"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_solutionVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_solutionVersionId_fkey" FOREIGN KEY ("solutionVersionId") REFERENCES public."ProblemSolutionVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_standingSnapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_standingSnapshotId_fkey" FOREIGN KEY ("standingSnapshotId") REFERENCES public."ContestStandingSnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReference BlogReference_submissionSnapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReference"
    ADD CONSTRAINT "BlogReference_submissionSnapshotId_fkey" FOREIGN KEY ("submissionSnapshotId") REFERENCES public."BlogSubmissionSnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReport BlogReport_commentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport"
    ADD CONSTRAINT "BlogReport_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES public."BlogComment"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: BlogReport BlogReport_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport"
    ADD CONSTRAINT "BlogReport_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReport BlogReport_reporterUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport"
    ADD CONSTRAINT "BlogReport_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogReport BlogReport_reviewedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogReport"
    ADD CONSTRAINT "BlogReport_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: BlogSeriesEntry BlogSeriesEntry_postId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeriesEntry"
    ADD CONSTRAINT "BlogSeriesEntry_postId_fkey" FOREIGN KEY ("postId") REFERENCES public."BlogPost"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogSeriesEntry BlogSeriesEntry_seriesId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeriesEntry"
    ADD CONSTRAINT "BlogSeriesEntry_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES public."BlogSeries"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: BlogSeries BlogSeries_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeries"
    ADD CONSTRAINT "BlogSeries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogSeries BlogSeries_ownerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSeries"
    ADD CONSTRAINT "BlogSeries_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogSubmissionSnapshot BlogSubmissionSnapshot_ownerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSubmissionSnapshot"
    ADD CONSTRAINT "BlogSubmissionSnapshot_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogSubmissionSnapshot BlogSubmissionSnapshot_submissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogSubmissionSnapshot"
    ADD CONSTRAINT "BlogSubmissionSnapshot_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES public."Submission"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: BlogTag BlogTag_ownerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BlogTag"
    ADD CONSTRAINT "BlogTag_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: CandidateEvaluationRun CandidateEvaluationRun_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CandidateEvaluationRun"
    ADD CONSTRAINT "CandidateEvaluationRun_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: CaritsAccount CaritsAccount_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsAccount"
    ADD CONSTRAINT "CaritsAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CaritsAccount CaritsAccount_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsAccount"
    ADD CONSTRAINT "CaritsAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CaritsLedgerEntry CaritsLedgerEntry_accountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsLedgerEntry"
    ADD CONSTRAINT "CaritsLedgerEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."CaritsAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CaritsLedgerEntry CaritsLedgerEntry_transactionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsLedgerEntry"
    ADD CONSTRAINT "CaritsLedgerEntry_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES public."CaritsTransaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CaritsTransaction CaritsTransaction_operatorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsTransaction"
    ADD CONSTRAINT "CaritsTransaction_operatorUserId_fkey" FOREIGN KEY ("operatorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CaritsTransaction CaritsTransaction_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CaritsTransaction"
    ADD CONSTRAINT "CaritsTransaction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatPrivacySetting ChatPrivacySetting_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatPrivacySetting"
    ADD CONSTRAINT "ChatPrivacySetting_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ChatReport ChatReport_conversationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public."DirectConversation"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatReport ChatReport_messageId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES public."DirectMessage"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ChatReport ChatReport_reporterUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatReport ChatReport_reviewedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ChatReport ChatReport_targetUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatReport"
    ADD CONSTRAINT "ChatReport_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatStickerImport ChatStickerImport_publishedPackId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerImport"
    ADD CONSTRAINT "ChatStickerImport_publishedPackId_fkey" FOREIGN KEY ("publishedPackId") REFERENCES public."ChatStickerPack"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ChatStickerImport ChatStickerImport_uploadedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerImport"
    ADD CONSTRAINT "ChatStickerImport_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatStickerPack ChatStickerPack_createdByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatStickerPack"
    ADD CONSTRAINT "ChatStickerPack_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatSticker ChatSticker_assetBlobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatSticker"
    ADD CONSTRAINT "ChatSticker_assetBlobId_fkey" FOREIGN KEY ("assetBlobId") REFERENCES public."BlobObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatSticker ChatSticker_packId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatSticker"
    ADD CONSTRAINT "ChatSticker_packId_fkey" FOREIGN KEY ("packId") REFERENCES public."ChatStickerPack"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatSticker ChatSticker_posterBlobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatSticker"
    ADD CONSTRAINT "ChatSticker_posterBlobId_fkey" FOREIGN KEY ("posterBlobId") REFERENCES public."BlobObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ChatUserEvent ChatUserEvent_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ChatUserEvent"
    ADD CONSTRAINT "ChatUserEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestInvitation ContestInvitation_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestInvitation"
    ADD CONSTRAINT "ContestInvitation_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestInvitation ContestInvitation_invitedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestInvitation"
    ADD CONSTRAINT "ContestInvitation_invitedBy_fkey" FOREIGN KEY ("invitedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestInvitation ContestInvitation_inviteeUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestInvitation"
    ADD CONSTRAINT "ContestInvitation_inviteeUserId_fkey" FOREIGN KEY ("inviteeUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestParticipant ContestParticipant_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestParticipant"
    ADD CONSTRAINT "ContestParticipant_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestProblemScore ContestProblemScore_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblemScore"
    ADD CONSTRAINT "ContestProblemScore_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestProblemScore ContestProblemScore_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblemScore"
    ADD CONSTRAINT "ContestProblemScore_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."ContestProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestProblemScore ContestProblemScore_studentProfileId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblemScore"
    ADD CONSTRAINT "ContestProblemScore_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES public."OrganizationStudentProfile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestProblem ContestProblem_canonicalProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblem"
    ADD CONSTRAINT "ContestProblem_canonicalProblemId_fkey" FOREIGN KEY ("canonicalProblemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestProblem ContestProblem_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblem"
    ADD CONSTRAINT "ContestProblem_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestProblem ContestProblem_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestProblem"
    ADD CONSTRAINT "ContestProblem_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ContestRecord ContestRecord_canonicalContestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestRecord"
    ADD CONSTRAINT "ContestRecord_canonicalContestId_fkey" FOREIGN KEY ("canonicalContestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestResource ContestResource_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResource"
    ADD CONSTRAINT "ContestResource_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestResource ContestResource_contestProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResource"
    ADD CONSTRAINT "ContestResource_contestProblemId_fkey" FOREIGN KEY ("contestProblemId") REFERENCES public."ContestProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestResult ContestResult_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResult"
    ADD CONSTRAINT "ContestResult_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestResult ContestResult_studentProfileId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestResult"
    ADD CONSTRAINT "ContestResult_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES public."OrganizationStudentProfile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestStandingEntry ContestStandingEntry_snapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingEntry"
    ADD CONSTRAINT "ContestStandingEntry_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES public."ContestStandingSnapshot"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ContestStandingEntry ContestStandingEntry_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingEntry"
    ADD CONSTRAINT "ContestStandingEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestStandingSnapshot ContestStandingSnapshot_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestStandingSnapshot"
    ADD CONSTRAINT "ContestStandingSnapshot_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestUserProblemStatus ContestUserProblemStatus_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestUserProblemStatus"
    ADD CONSTRAINT "ContestUserProblemStatus_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestUserProblemStatus ContestUserProblemStatus_contestProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestUserProblemStatus"
    ADD CONSTRAINT "ContestUserProblemStatus_contestProblemId_fkey" FOREIGN KEY ("contestProblemId") REFERENCES public."ContestProblem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContestUserProblemStatus ContestUserProblemStatus_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContestUserProblemStatus"
    ADD CONSTRAINT "ContestUserProblemStatus_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Contest Contest_finalizedStandingId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest"
    ADD CONSTRAINT "Contest_finalizedStandingId_fkey" FOREIGN KEY ("finalizedStandingId") REFERENCES public."ContestStandingSnapshot"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Contest Contest_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest"
    ADD CONSTRAINT "Contest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Contest Contest_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Contest"
    ADD CONSTRAINT "Contest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ContributionEvent ContributionEvent_actorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionEvent"
    ADD CONSTRAINT "ContributionEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContributionProject ContributionProject_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionProject"
    ADD CONSTRAINT "ContributionProject_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContributionRewardDelivery ContributionRewardDelivery_contributionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionRewardDelivery"
    ADD CONSTRAINT "ContributionRewardDelivery_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES public."ContributionEvent"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContributionRewardDelivery ContributionRewardDelivery_reversalTransactionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionRewardDelivery"
    ADD CONSTRAINT "ContributionRewardDelivery_reversalTransactionId_fkey" FOREIGN KEY ("reversalTransactionId") REFERENCES public."CaritsTransaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ContributionRewardDelivery ContributionRewardDelivery_transactionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ContributionRewardDelivery"
    ADD CONSTRAINT "ContributionRewardDelivery_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES public."CaritsTransaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataEntitlement DataEntitlement_buyerOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataEntitlement DataEntitlement_buyerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataEntitlement DataEntitlement_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataEntitlement DataEntitlement_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataEntitlement DataEntitlement_purchaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataEntitlement"
    ADD CONSTRAINT "DataEntitlement_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES public."DataPurchase"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProductPrice DataProductPrice_dataProductId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProductPrice"
    ADD CONSTRAINT "DataProductPrice_dataProductId_fkey" FOREIGN KEY ("dataProductId") REFERENCES public."DataProduct"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProduct DataProduct_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProduct DataProduct_qualitySnapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_qualitySnapshotId_fkey" FOREIGN KEY ("qualitySnapshotId") REFERENCES public."TestSetQualitySnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProduct DataProduct_sellerOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_sellerOrganizationId_fkey" FOREIGN KEY ("sellerOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProduct DataProduct_sellerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_sellerUserId_fkey" FOREIGN KEY ("sellerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataProduct DataProduct_suspensionIncidentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataProduct"
    ADD CONSTRAINT "DataProduct_suspensionIncidentId_fkey" FOREIGN KEY ("suspensionIncidentId") REFERENCES public."TestSetQualityIncident"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_buyerOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_buyerOrganizationId_fkey" FOREIGN KEY ("buyerOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_buyerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_caritsTransactionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_caritsTransactionId_fkey" FOREIGN KEY ("caritsTransactionId") REFERENCES public."CaritsTransaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_dataProductId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_dataProductId_fkey" FOREIGN KEY ("dataProductId") REFERENCES public."DataProduct"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_priceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_priceId_fkey" FOREIGN KEY ("priceId") REFERENCES public."DataProductPrice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DataPurchase DataPurchase_qualitySnapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DataPurchase"
    ADD CONSTRAINT "DataPurchase_qualitySnapshotId_fkey" FOREIGN KEY ("qualitySnapshotId") REFERENCES public."TestSetQualitySnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DirectConversationMember DirectConversationMember_conversationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversationMember"
    ADD CONSTRAINT "DirectConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public."DirectConversation"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: DirectConversationMember DirectConversationMember_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversationMember"
    ADD CONSTRAINT "DirectConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DirectConversation DirectConversation_userHighId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversation"
    ADD CONSTRAINT "DirectConversation_userHighId_fkey" FOREIGN KEY ("userHighId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DirectConversation DirectConversation_userLowId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectConversation"
    ADD CONSTRAINT "DirectConversation_userLowId_fkey" FOREIGN KEY ("userLowId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DirectMessage DirectMessage_conversationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectMessage"
    ADD CONSTRAINT "DirectMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public."DirectConversation"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: DirectMessage DirectMessage_senderUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectMessage"
    ADD CONSTRAINT "DirectMessage_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: DirectMessage DirectMessage_stickerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DirectMessage"
    ADD CONSTRAINT "DirectMessage_stickerId_fkey" FOREIGN KEY ("stickerId") REFERENCES public."ChatSticker"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditLedgerEntry EvaluationCreditLedgerEntry_accountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditLedgerEntry"
    ADD CONSTRAINT "EvaluationCreditLedgerEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."EvaluationCreditAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditReservation EvaluationCreditReservation_freeAccountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditReservation"
    ADD CONSTRAINT "EvaluationCreditReservation_freeAccountId_fkey" FOREIGN KEY ("freeAccountId") REFERENCES public."EvaluationCreditAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditReservation EvaluationCreditReservation_platformAccountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditReservation"
    ADD CONSTRAINT "EvaluationCreditReservation_platformAccountId_fkey" FOREIGN KEY ("platformAccountId") REFERENCES public."EvaluationCreditAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditReservation EvaluationCreditReservation_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditReservation"
    ADD CONSTRAINT "EvaluationCreditReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditReservation EvaluationCreditReservation_walletId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditReservation"
    ADD CONSTRAINT "EvaluationCreditReservation_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES public."EvaluationCreditWallet"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditWalletEntry EvaluationCreditWalletEntry_walletId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWalletEntry"
    ADD CONSTRAINT "EvaluationCreditWalletEntry_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES public."EvaluationCreditWallet"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: EvaluationCreditWallet EvaluationCreditWallet_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."EvaluationCreditWallet"
    ADD CONSTRAINT "EvaluationCreditWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: FriendRequest FriendRequest_addresseeId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FriendRequest"
    ADD CONSTRAINT "FriendRequest_addresseeId_fkey" FOREIGN KEY ("addresseeId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: FriendRequest FriendRequest_requesterId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."FriendRequest"
    ADD CONSTRAINT "FriendRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Friendship Friendship_removedById_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Friendship"
    ADD CONSTRAINT "Friendship_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Friendship Friendship_userHighId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Friendship"
    ADD CONSTRAINT "Friendship_userHighId_fkey" FOREIGN KEY ("userHighId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Friendship Friendship_userLowId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Friendship"
    ADD CONSTRAINT "Friendship_userLowId_fkey" FOREIGN KEY ("userLowId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: JudgeAttempt JudgeAttempt_judgeRunId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeAttempt"
    ADD CONSTRAINT "JudgeAttempt_judgeRunId_fkey" FOREIGN KEY ("judgeRunId") REFERENCES public."JudgeRun"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: JudgeAttempt JudgeAttempt_retryOfAttemptId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeAttempt"
    ADD CONSTRAINT "JudgeAttempt_retryOfAttemptId_fkey" FOREIGN KEY ("retryOfAttemptId") REFERENCES public."JudgeAttempt"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: JudgeRun JudgeRun_currentAttemptId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeRun"
    ADD CONSTRAINT "JudgeRun_currentAttemptId_fkey" FOREIGN KEY ("currentAttemptId") REFERENCES public."JudgeAttempt"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: JudgeRun JudgeRun_rejudgeBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeRun"
    ADD CONSTRAINT "JudgeRun_rejudgeBatchId_fkey" FOREIGN KEY ("rejudgeBatchId") REFERENCES public."RejudgeBatch"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: JudgeRun JudgeRun_submissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeRun"
    ADD CONSTRAINT "JudgeRun_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES public."Submission"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: JudgeRun JudgeRun_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."JudgeRun"
    ADD CONSTRAINT "JudgeRun_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Milestone Milestone_studentMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Milestone"
    ADD CONSTRAINT "Milestone_studentMembershipId_fkey" FOREIGN KEY ("studentMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Milestone Milestone_teacherMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Milestone"
    ADD CONSTRAINT "Milestone_teacherMembershipId_fkey" FOREIGN KEY ("teacherMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationAuditLog OrganizationAuditLog_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationAuditLog"
    ADD CONSTRAINT "OrganizationAuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationContributionAttribution OrganizationContributionAttribution_contributionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationContributionAttribution"
    ADD CONSTRAINT "OrganizationContributionAttribution_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES public."ContributionEvent"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationContributionAttribution OrganizationContributionAttribution_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationContributionAttribution"
    ADD CONSTRAINT "OrganizationContributionAttribution_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationCreationApplication OrganizationCreationApplication_applicantUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationCreationApplication"
    ADD CONSTRAINT "OrganizationCreationApplication_applicantUserId_fkey" FOREIGN KEY ("applicantUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationCreationApplication OrganizationCreationApplication_createdOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationCreationApplication"
    ADD CONSTRAINT "OrganizationCreationApplication_createdOrganizationId_fkey" FOREIGN KEY ("createdOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OrganizationCreationApplication OrganizationCreationApplication_reviewedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationCreationApplication"
    ADD CONSTRAINT "OrganizationCreationApplication_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OrganizationInvitation OrganizationInvitation_headTeacherMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_headTeacherMembershipId_fkey" FOREIGN KEY ("headTeacherMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OrganizationInvitation OrganizationInvitation_invitedByMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_invitedByMembershipId_fkey" FOREIGN KEY ("invitedByMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationInvitation OrganizationInvitation_invitedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationInvitation OrganizationInvitation_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationInvitation OrganizationInvitation_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationInvitation"
    ADD CONSTRAINT "OrganizationInvitation_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationJoinApplication OrganizationJoinApplication_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication"
    ADD CONSTRAINT "OrganizationJoinApplication_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationJoinApplication OrganizationJoinApplication_reviewedByMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication"
    ADD CONSTRAINT "OrganizationJoinApplication_reviewedByMembershipId_fkey" FOREIGN KEY ("reviewedByMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OrganizationJoinApplication OrganizationJoinApplication_reviewedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication"
    ADD CONSTRAINT "OrganizationJoinApplication_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: OrganizationJoinApplication OrganizationJoinApplication_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationJoinApplication"
    ADD CONSTRAINT "OrganizationJoinApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationMembershipCapability OrganizationMembershipCapability_membershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembershipCapability"
    ADD CONSTRAINT "OrganizationMembershipCapability_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: OrganizationMembershipRole OrganizationMembershipRole_membershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembershipRole"
    ADD CONSTRAINT "OrganizationMembershipRole_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: OrganizationMembership OrganizationMembership_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembership"
    ADD CONSTRAINT "OrganizationMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationMembership OrganizationMembership_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationMembership"
    ADD CONSTRAINT "OrganizationMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationStudentProfile OrganizationStudentProfile_membershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationStudentProfile"
    ADD CONSTRAINT "OrganizationStudentProfile_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OrganizationTeacherProfile OrganizationTeacherProfile_membershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."OrganizationTeacherProfile"
    ADD CONSTRAINT "OrganizationTeacherProfile_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PersonalProfile PersonalProfile_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PersonalProfile"
    ADD CONSTRAINT "PersonalProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: PlatformAuditLog PlatformAuditLog_actorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PlatformAuditLog"
    ADD CONSTRAINT "PlatformAuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PrincipalTransferLog PrincipalTransferLog_newPrincipalMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PrincipalTransferLog"
    ADD CONSTRAINT "PrincipalTransferLog_newPrincipalMembershipId_fkey" FOREIGN KEY ("newPrincipalMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PrincipalTransferLog PrincipalTransferLog_oldPrincipalMembershipId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PrincipalTransferLog"
    ADD CONSTRAINT "PrincipalTransferLog_oldPrincipalMembershipId_fkey" FOREIGN KEY ("oldPrincipalMembershipId") REFERENCES public."OrganizationMembership"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PrincipalTransferLog PrincipalTransferLog_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PrincipalTransferLog"
    ADD CONSTRAINT "PrincipalTransferLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemAttachment ProblemAttachment_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemAttachment"
    ADD CONSTRAINT "ProblemAttachment_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemChecker ProblemChecker_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemChecker"
    ADD CONSTRAINT "ProblemChecker_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemDataGenerationCase ProblemDataGenerationCase_jobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationCase"
    ADD CONSTRAINT "ProblemDataGenerationCase_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES public."ProblemDataGenerationJob"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemDataGenerationJob ProblemDataGenerationJob_contributionOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationJob"
    ADD CONSTRAINT "ProblemDataGenerationJob_contributionOrganizationId_fkey" FOREIGN KEY ("contributionOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemDataGenerationJob ProblemDataGenerationJob_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationJob"
    ADD CONSTRAINT "ProblemDataGenerationJob_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemDataGenerationJob ProblemDataGenerationJob_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemDataGenerationJob"
    ADD CONSTRAINT "ProblemDataGenerationJob_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemHackAttempt ProblemHackAttempt_contributionOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt"
    ADD CONSTRAINT "ProblemHackAttempt_contributionOrganizationId_fkey" FOREIGN KEY ("contributionOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemHackAttempt ProblemHackAttempt_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt"
    ADD CONSTRAINT "ProblemHackAttempt_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemHackAttempt ProblemHackAttempt_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt"
    ADD CONSTRAINT "ProblemHackAttempt_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemHackAttempt ProblemHackAttempt_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackAttempt"
    ADD CONSTRAINT "ProblemHackAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemHackConfig ProblemHackConfig_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemHackConfig"
    ADD CONSTRAINT "ProblemHackConfig_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeHome ProblemJudgeHome_judgeId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeHome"
    ADD CONSTRAINT "ProblemJudgeHome_judgeId_fkey" FOREIGN KEY ("judgeId") REFERENCES public."JudgeNode"("judgeId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemJudgeHome ProblemJudgeHome_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeHome"
    ADD CONSTRAINT "ProblemJudgeHome_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemJudgeProgramAuditLog ProblemJudgeProgramAuditLog_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramAuditLog"
    ADD CONSTRAINT "ProblemJudgeProgramAuditLog_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramAuditLog ProblemJudgeProgramAuditLog_programId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramAuditLog"
    ADD CONSTRAINT "ProblemJudgeProgramAuditLog_programId_fkey" FOREIGN KEY ("programId") REFERENCES public."ProblemJudgeProgram"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramAuditLog ProblemJudgeProgramAuditLog_versionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramAuditLog"
    ADD CONSTRAINT "ProblemJudgeProgramAuditLog_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."ProblemJudgeProgramVersion"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemJudgeProgramDraft ProblemJudgeProgramDraft_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramDraft"
    ADD CONSTRAINT "ProblemJudgeProgramDraft_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramDraft ProblemJudgeProgramDraft_programId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramDraft"
    ADD CONSTRAINT "ProblemJudgeProgramDraft_programId_fkey" FOREIGN KEY ("programId") REFERENCES public."ProblemJudgeProgram"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramFixtureSet ProblemJudgeProgramFixtureSet_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramFixtureSet"
    ADD CONSTRAINT "ProblemJudgeProgramFixtureSet_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramFixtureSet ProblemJudgeProgramFixtureSet_programId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramFixtureSet"
    ADD CONSTRAINT "ProblemJudgeProgramFixtureSet_programId_fkey" FOREIGN KEY ("programId") REFERENCES public."ProblemJudgeProgram"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramVerificationJob ProblemJudgeProgramVerificationJob_fixtureSetId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob"
    ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_fixtureSetId_fkey" FOREIGN KEY ("fixtureSetId") REFERENCES public."ProblemJudgeProgramFixtureSet"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemJudgeProgramVerificationJob ProblemJudgeProgramVerificationJob_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob"
    ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramVerificationJob ProblemJudgeProgramVerificationJob_programId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob"
    ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_programId_fkey" FOREIGN KEY ("programId") REFERENCES public."ProblemJudgeProgram"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramVerificationJob ProblemJudgeProgramVerificationJob_versionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVerificationJob"
    ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."ProblemJudgeProgramVersion"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgramVersion ProblemJudgeProgramVersion_fixtureSetId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVersion"
    ADD CONSTRAINT "ProblemJudgeProgramVersion_fixtureSetId_fkey" FOREIGN KEY ("fixtureSetId") REFERENCES public."ProblemJudgeProgramFixtureSet"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemJudgeProgramVersion ProblemJudgeProgramVersion_programId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgramVersion"
    ADD CONSTRAINT "ProblemJudgeProgramVersion_programId_fkey" FOREIGN KEY ("programId") REFERENCES public."ProblemJudgeProgram"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemJudgeProgram ProblemJudgeProgram_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemJudgeProgram"
    ADD CONSTRAINT "ProblemJudgeProgram_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemListEntry ProblemListEntry_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListEntry"
    ADD CONSTRAINT "ProblemListEntry_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemListEntry ProblemListEntry_sectionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListEntry"
    ADD CONSTRAINT "ProblemListEntry_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES public."ProblemListSection"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemListSection ProblemListSection_problemListId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListSection"
    ADD CONSTRAINT "ProblemListSection_problemListId_fkey" FOREIGN KEY ("problemListId") REFERENCES public."ProblemList"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemListShare ProblemListShare_problemListId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemListShare"
    ADD CONSTRAINT "ProblemListShare_problemListId_fkey" FOREIGN KEY ("problemListId") REFERENCES public."ProblemList"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemList ProblemList_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemList"
    ADD CONSTRAINT "ProblemList_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemNote ProblemNote_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemNote"
    ADD CONSTRAINT "ProblemNote_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemQualityAssessment ProblemQualityAssessment_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemQualityAssessment"
    ADD CONSTRAINT "ProblemQualityAssessment_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemQualityAssessment ProblemQualityAssessment_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemQualityAssessment"
    ADD CONSTRAINT "ProblemQualityAssessment_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemQualityAssessment ProblemQualityAssessment_reviewedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemQualityAssessment"
    ADD CONSTRAINT "ProblemQualityAssessment_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionProfile ProblemSolutionProfile_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionProfile"
    ADD CONSTRAINT "ProblemSolutionProfile_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionProfile ProblemSolutionProfile_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionProfile"
    ADD CONSTRAINT "ProblemSolutionProfile_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionProfile ProblemSolutionProfile_submissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionProfile"
    ADD CONSTRAINT "ProblemSolutionProfile_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES public."Submission"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_publishedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion"
    ADD CONSTRAINT "ProblemSolutionVersion_publishedByUserId_fkey" FOREIGN KEY ("publishedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_solutionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion"
    ADD CONSTRAINT "ProblemSolutionVersion_solutionId_fkey" FOREIGN KEY ("solutionId") REFERENCES public."ProblemSolution"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_sourceContributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion"
    ADD CONSTRAINT "ProblemSolutionVersion_sourceContributionRevisionId_fkey" FOREIGN KEY ("sourceContributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolutionVersion ProblemSolutionVersion_verificationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolutionVersion"
    ADD CONSTRAINT "ProblemSolutionVersion_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES public."SolutionVerification"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolution ProblemSolution_authorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution"
    ADD CONSTRAINT "ProblemSolution_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemSolution ProblemSolution_currentVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution"
    ADD CONSTRAINT "ProblemSolution_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES public."ProblemSolutionVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemSolution ProblemSolution_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution"
    ADD CONSTRAINT "ProblemSolution_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemSolution ProblemSolution_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSolution"
    ADD CONSTRAINT "ProblemSolution_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemStatement ProblemStatement_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemStatement"
    ADD CONSTRAINT "ProblemStatement_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemSubtaskDependency ProblemSubtaskDependency_dependsOnId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtaskDependency"
    ADD CONSTRAINT "ProblemSubtaskDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES public."ProblemSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemSubtaskDependency ProblemSubtaskDependency_subtaskId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtaskDependency"
    ADD CONSTRAINT "ProblemSubtaskDependency_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES public."ProblemSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemSubtask ProblemSubtask_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemSubtask"
    ADD CONSTRAINT "ProblemSubtask_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestGroup ProblemTestGroup_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestGroup"
    ADD CONSTRAINT "ProblemTestGroup_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestGroup ProblemTestGroup_subtaskId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestGroup"
    ADD CONSTRAINT "ProblemTestGroup_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES public."ProblemSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetPromotionJob ProblemTestSetPromotionJob_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetPromotionJob"
    ADD CONSTRAINT "ProblemTestSetPromotionJob_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetReader ProblemTestSetReader_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReader"
    ADD CONSTRAINT "ProblemTestSetReader_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetReader ProblemTestSetReader_problemId_slot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReader"
    ADD CONSTRAINT "ProblemTestSetReader_problemId_slot_fkey" FOREIGN KEY ("problemId", slot) REFERENCES public."ProblemTestSetSlot"("problemId", slot) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetReplica ProblemTestSetReplica_judgeId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReplica"
    ADD CONSTRAINT "ProblemTestSetReplica_judgeId_fkey" FOREIGN KEY ("judgeId") REFERENCES public."JudgeNode"("judgeId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestSetReplica ProblemTestSetReplica_problemId_judgeId_homeEpoch_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetReplica"
    ADD CONSTRAINT "ProblemTestSetReplica_problemId_judgeId_homeEpoch_fkey" FOREIGN KEY ("problemId", "judgeId", "homeEpoch") REFERENCES public."ProblemJudgeHome"("problemId", "judgeId", "homeEpoch") ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: ProblemTestSetSlotCase ProblemTestSetSlotCase_inputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotCase"
    ADD CONSTRAINT "ProblemTestSetSlotCase_inputObjectId_fkey" FOREIGN KEY ("inputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestSetSlotCase ProblemTestSetSlotCase_outputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotCase"
    ADD CONSTRAINT "ProblemTestSetSlotCase_outputObjectId_fkey" FOREIGN KEY ("outputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestSetSlotCase ProblemTestSetSlotCase_problemId_slot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotCase"
    ADD CONSTRAINT "ProblemTestSetSlotCase_problemId_slot_fkey" FOREIGN KEY ("problemId", slot) REFERENCES public."ProblemTestSetSlot"("problemId", slot) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotCase ProblemTestSetSlotCase_testcaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotCase"
    ADD CONSTRAINT "ProblemTestSetSlotCase_testcaseId_fkey" FOREIGN KEY ("testcaseId") REFERENCES public."ProblemTestcase"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemTestSetSlotDependency ProblemTestSetSlotDependency_dependsOnId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotDependency"
    ADD CONSTRAINT "ProblemTestSetSlotDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES public."ProblemTestSetSlotSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotDependency ProblemTestSetSlotDependency_subtaskId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotDependency"
    ADD CONSTRAINT "ProblemTestSetSlotDependency_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES public."ProblemTestSetSlotSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."ProblemTestSetSlotGroup"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_inputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_inputObjectId_fkey" FOREIGN KEY ("inputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_outputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_outputObjectId_fkey" FOREIGN KEY ("outputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_problemId_slot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_problemId_slot_fkey" FOREIGN KEY ("problemId", slot) REFERENCES public."ProblemTestSetSlot"("problemId", slot) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotGroupCase ProblemTestSetSlotGroupCase_testcaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroupCase"
    ADD CONSTRAINT "ProblemTestSetSlotGroupCase_testcaseId_fkey" FOREIGN KEY ("testcaseId") REFERENCES public."ProblemTestcase"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProblemTestSetSlotGroup ProblemTestSetSlotGroup_problemId_slot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroup"
    ADD CONSTRAINT "ProblemTestSetSlotGroup_problemId_slot_fkey" FOREIGN KEY ("problemId", slot) REFERENCES public."ProblemTestSetSlot"("problemId", slot) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotGroup ProblemTestSetSlotGroup_subtaskId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotGroup"
    ADD CONSTRAINT "ProblemTestSetSlotGroup_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES public."ProblemTestSetSlotSubtask"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlotSubtask ProblemTestSetSlotSubtask_problemId_slot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlotSubtask"
    ADD CONSTRAINT "ProblemTestSetSlotSubtask_problemId_slot_fkey" FOREIGN KEY ("problemId", slot) REFERENCES public."ProblemTestSetSlot"("problemId", slot) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetSlot ProblemTestSetSlot_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetSlot"
    ADD CONSTRAINT "ProblemTestSetSlot_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestSetWriter ProblemTestSetWriter_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestSetWriter"
    ADD CONSTRAINT "ProblemTestSetWriter_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestcaseGroup ProblemTestcaseGroup_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcaseGroup"
    ADD CONSTRAINT "ProblemTestcaseGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."ProblemTestGroup"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestcaseGroup ProblemTestcaseGroup_testcaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcaseGroup"
    ADD CONSTRAINT "ProblemTestcaseGroup_testcaseId_fkey" FOREIGN KEY ("testcaseId") REFERENCES public."ProblemTestcase"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProblemTestcase ProblemTestcase_inputFileId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcase"
    ADD CONSTRAINT "ProblemTestcase_inputFileId_fkey" FOREIGN KEY ("inputFileId") REFERENCES public."TestdataFile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestcase ProblemTestcase_outputFileId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcase"
    ADD CONSTRAINT "ProblemTestcase_outputFileId_fkey" FOREIGN KEY ("outputFileId") REFERENCES public."TestdataFile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ProblemTestcase ProblemTestcase_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProblemTestcase"
    ADD CONSTRAINT "ProblemTestcase_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Problem Problem_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Problem"
    ADD CONSTRAINT "Problem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Problem Problem_ownerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Problem"
    ADD CONSTRAINT "Problem_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Problem Problem_sourceProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Problem"
    ADD CONSTRAINT "Problem_sourceProblemId_fkey" FOREIGN KEY ("sourceProblemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: QualityEvaluationJob QualityEvaluationJob_corpusRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob"
    ADD CONSTRAINT "QualityEvaluationJob_corpusRevisionId_fkey" FOREIGN KEY ("corpusRevisionId") REFERENCES public."WrongCorpusRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: QualityEvaluationJob QualityEvaluationJob_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob"
    ADD CONSTRAINT "QualityEvaluationJob_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: QualityEvaluationJob QualityEvaluationJob_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob"
    ADD CONSTRAINT "QualityEvaluationJob_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: QualityEvaluationJob QualityEvaluationJob_testSetReaderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QualityEvaluationJob"
    ADD CONSTRAINT "QualityEvaluationJob_testSetReaderId_fkey" FOREIGN KEY ("testSetReaderId") REFERENCES public."ProblemTestSetReader"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: RatingAccount RatingAccount_poolId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingAccount"
    ADD CONSTRAINT "RatingAccount_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES public."RatingPool"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingAccount RatingAccount_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingAccount"
    ADD CONSTRAINT "RatingAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingBatch RatingBatch_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch"
    ADD CONSTRAINT "RatingBatch_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingBatch RatingBatch_poolId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch"
    ADD CONSTRAINT "RatingBatch_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES public."RatingPool"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingBatch RatingBatch_standingSnapshotId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch"
    ADD CONSTRAINT "RatingBatch_standingSnapshotId_fkey" FOREIGN KEY ("standingSnapshotId") REFERENCES public."ContestStandingSnapshot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingBatch RatingBatch_supersedesBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingBatch"
    ADD CONSTRAINT "RatingBatch_supersedesBatchId_fkey" FOREIGN KEY ("supersedesBatchId") REFERENCES public."RatingBatch"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: RatingChange RatingChange_accountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingChange"
    ADD CONSTRAINT "RatingChange_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."RatingAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingChange RatingChange_batchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingChange"
    ADD CONSTRAINT "RatingChange_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES public."RatingBatch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingChange RatingChange_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingChange"
    ADD CONSTRAINT "RatingChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingPool RatingPool_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingPool"
    ADD CONSTRAINT "RatingPool_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RatingRebuildJob RatingRebuildJob_poolId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RatingRebuildJob"
    ADD CONSTRAINT "RatingRebuildJob_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES public."RatingPool"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RejudgeBatch RejudgeBatch_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RejudgeBatch"
    ADD CONSTRAINT "RejudgeBatch_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ResourcePurchase ResourcePurchase_caritsTransactionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourcePurchase"
    ADD CONSTRAINT "ResourcePurchase_caritsTransactionId_fkey" FOREIGN KEY ("caritsTransactionId") REFERENCES public."CaritsTransaction"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ResourcePurchase ResourcePurchase_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourcePurchase"
    ADD CONSTRAINT "ResourcePurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ResourcePurchase ResourcePurchase_walletEntryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ResourcePurchase"
    ADD CONSTRAINT "ResourcePurchase_walletEntryId_fkey" FOREIGN KEY ("walletEntryId") REFERENCES public."EvaluationCreditWalletEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SchoolProblemList SchoolProblemList_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SchoolProblemList"
    ADD CONSTRAINT "SchoolProblemList_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SchoolProblemList SchoolProblemList_problemListId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SchoolProblemList"
    ADD CONSTRAINT "SchoolProblemList_problemListId_fkey" FOREIGN KEY ("problemListId") REFERENCES public."ProblemList"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: School School_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."School"
    ADD CONSTRAINT "School_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: SolutionContributionRevision SolutionContributionRevision_contributionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContributionRevision"
    ADD CONSTRAINT "SolutionContributionRevision_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES public."SolutionContribution"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionContribution SolutionContribution_authorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionContribution SolutionContribution_baseSolutionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_baseSolutionId_fkey" FOREIGN KEY ("baseSolutionId") REFERENCES public."ProblemSolution"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionContribution SolutionContribution_baseVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_baseVersionId_fkey" FOREIGN KEY ("baseVersionId") REFERENCES public."ProblemSolutionVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionContribution SolutionContribution_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: SolutionContribution SolutionContribution_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionContribution"
    ADD CONSTRAINT "SolutionContribution_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionReview SolutionReview_contributionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionReview"
    ADD CONSTRAINT "SolutionReview_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES public."SolutionContribution"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionReview SolutionReview_contributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionReview"
    ADD CONSTRAINT "SolutionReview_contributionRevisionId_fkey" FOREIGN KEY ("contributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionReview SolutionReview_reviewerUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionReview"
    ADD CONSTRAINT "SolutionReview_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionSimilarityCheck SolutionSimilarityCheck_contributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityCheck"
    ADD CONSTRAINT "SolutionSimilarityCheck_contributionRevisionId_fkey" FOREIGN KEY ("contributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionSimilarityCheck SolutionSimilarityCheck_matchedContributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityCheck"
    ADD CONSTRAINT "SolutionSimilarityCheck_matchedContributionRevisionId_fkey" FOREIGN KEY ("matchedContributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: SolutionSimilarityCheck SolutionSimilarityCheck_matchedSolutionVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityCheck"
    ADD CONSTRAINT "SolutionSimilarityCheck_matchedSolutionVersionId_fkey" FOREIGN KEY ("matchedSolutionVersionId") REFERENCES public."ProblemSolutionVersion"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: SolutionSimilarityJob SolutionSimilarityJob_contributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionSimilarityJob"
    ADD CONSTRAINT "SolutionSimilarityJob_contributionRevisionId_fkey" FOREIGN KEY ("contributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionVerification SolutionVerification_contributionRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionVerification"
    ADD CONSTRAINT "SolutionVerification_contributionRevisionId_fkey" FOREIGN KEY ("contributionRevisionId") REFERENCES public."SolutionContributionRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SolutionVerification SolutionVerification_submissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SolutionVerification"
    ADD CONSTRAINT "SolutionVerification_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES public."Submission"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Submission Submission_assignmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES public."Assignment"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_assignmentProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_assignmentProblemId_fkey" FOREIGN KEY ("assignmentProblemId") REFERENCES public."AssignmentProblem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_assignmentRecipientId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_assignmentRecipientId_fkey" FOREIGN KEY ("assignmentRecipientId") REFERENCES public."AssignmentRecipient"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_canonicalContestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_canonicalContestId_fkey" FOREIGN KEY ("canonicalContestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Submission Submission_canonicalContestProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_canonicalContestProblemId_fkey" FOREIGN KEY ("canonicalContestProblemId") REFERENCES public."ContestProblem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Submission Submission_currentJudgeRunId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_currentJudgeRunId_fkey" FOREIGN KEY ("currentJudgeRunId") REFERENCES public."JudgeRun"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_ojAccountId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_ojAccountId_fkey" FOREIGN KEY ("ojAccountId") REFERENCES public."OjAccount"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_trainingRoundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_trainingRoundId_fkey" FOREIGN KEY ("trainingRoundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_trainingSessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_trainingSessionId_fkey" FOREIGN KEY ("trainingSessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_trainingSessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_trainingSessionProblemId_fkey" FOREIGN KEY ("trainingSessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Submission Submission_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Submission"
    ADD CONSTRAINT "Submission_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TeamJoinRequest TeamJoinRequest_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamJoinRequest"
    ADD CONSTRAINT "TeamJoinRequest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TeamJoinRequest TeamJoinRequest_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamJoinRequest"
    ADD CONSTRAINT "TeamJoinRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamMemberExternalAccount TeamMemberExternalAccount_studentProfileId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberExternalAccount"
    ADD CONSTRAINT "TeamMemberExternalAccount_studentProfileId_fkey" FOREIGN KEY ("studentProfileId") REFERENCES public."OrganizationStudentProfile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TeamMemberExternalAccount TeamMemberExternalAccount_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberExternalAccount"
    ADD CONSTRAINT "TeamMemberExternalAccount_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamMemberImportBatch TeamMemberImportBatch_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportBatch"
    ADD CONSTRAINT "TeamMemberImportBatch_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TeamMemberImportItem TeamMemberImportItem_batchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMemberImportItem"
    ADD CONSTRAINT "TeamMemberImportItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES public."TeamMemberImportBatch"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamMember TeamMember_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMember"
    ADD CONSTRAINT "TeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamMember TeamMember_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamMember"
    ADD CONSTRAINT "TeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamProblemList TeamProblemList_problemListId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamProblemList"
    ADD CONSTRAINT "TeamProblemList_problemListId_fkey" FOREIGN KEY ("problemListId") REFERENCES public."ProblemList"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TeamProblemList TeamProblemList_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TeamProblemList"
    ADD CONSTRAINT "TeamProblemList_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Team Team_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Team"
    ADD CONSTRAINT "Team_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TestSetQualityIncident TestSetQualityIncident_confirmedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident"
    ADD CONSTRAINT "TestSetQualityIncident_confirmedByUserId_fkey" FOREIGN KEY ("confirmedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualityIncident TestSetQualityIncident_discoveredByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident"
    ADD CONSTRAINT "TestSetQualityIncident_discoveredByUserId_fkey" FOREIGN KEY ("discoveredByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualityIncident TestSetQualityIncident_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident"
    ADD CONSTRAINT "TestSetQualityIncident_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualityIncident TestSetQualityIncident_resolvedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualityIncident"
    ADD CONSTRAINT "TestSetQualityIncident_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_corpusRevisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualitySnapshot"
    ADD CONSTRAINT "TestSetQualitySnapshot_corpusRevisionId_fkey" FOREIGN KEY ("corpusRevisionId") REFERENCES public."WrongCorpusRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_evaluationJobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualitySnapshot"
    ADD CONSTRAINT "TestSetQualitySnapshot_evaluationJobId_fkey" FOREIGN KEY ("evaluationJobId") REFERENCES public."QualityEvaluationJob"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestSetQualitySnapshot TestSetQualitySnapshot_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestSetQualitySnapshot"
    ADD CONSTRAINT "TestSetQualitySnapshot_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestcaseCandidate TestcaseCandidate_contributionOrganizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_contributionOrganizationId_fkey" FOREIGN KEY ("contributionOrganizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TestcaseCandidate TestcaseCandidate_hackAttemptId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_hackAttemptId_fkey" FOREIGN KEY ("hackAttemptId") REFERENCES public."ProblemHackAttempt"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TestcaseCandidate TestcaseCandidate_inputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_inputObjectId_fkey" FOREIGN KEY ("inputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestcaseCandidate TestcaseCandidate_outputObjectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_outputObjectId_fkey" FOREIGN KEY ("outputObjectId") REFERENCES public."TestdataObject"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TestcaseCandidate TestcaseCandidate_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestcaseCandidate"
    ADD CONSTRAINT "TestcaseCandidate_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TestdataFile TestdataFile_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataFile"
    ADD CONSTRAINT "TestdataFile_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TestdataObject TestdataObject_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TestdataObject"
    ADD CONSTRAINT "TestdataObject_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingInvitation TrainingInvitation_invitedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingInvitation"
    ADD CONSTRAINT "TrainingInvitation_invitedBy_fkey" FOREIGN KEY ("invitedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingInvitation TrainingInvitation_inviteeUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingInvitation"
    ADD CONSTRAINT "TrainingInvitation_inviteeUserId_fkey" FOREIGN KEY ("inviteeUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingInvitation TrainingInvitation_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingInvitation"
    ADD CONSTRAINT "TrainingInvitation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRatingConfig TrainingRatingConfig_contestId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRatingConfig"
    ADD CONSTRAINT "TrainingRatingConfig_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES public."Contest"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingRoundMember TrainingRoundMember_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundMember"
    ADD CONSTRAINT "TrainingRoundMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."TrainingSessionGroup"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundMember TrainingRoundMember_invitedUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundMember"
    ADD CONSTRAINT "TrainingRoundMember_invitedUserId_fkey" FOREIGN KEY ("invitedUserId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingRoundMember TrainingRoundMember_participantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundMember"
    ADD CONSTRAINT "TrainingRoundMember_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES public."TrainingSessionParticipant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundMember TrainingRoundMember_roundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundMember"
    ADD CONSTRAINT "TrainingRoundMember_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundProblemAccess TrainingRoundProblemAccess_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAccess"
    ADD CONSTRAINT "TrainingRoundProblemAccess_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."TrainingSessionGroup"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingRoundProblemAccess TrainingRoundProblemAccess_participantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAccess"
    ADD CONSTRAINT "TrainingRoundProblemAccess_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES public."TrainingSessionParticipant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundProblemAccess TrainingRoundProblemAccess_roundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAccess"
    ADD CONSTRAINT "TrainingRoundProblemAccess_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundProblemAccess TrainingRoundProblemAccess_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAccess"
    ADD CONSTRAINT "TrainingRoundProblemAccess_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingRoundProblemAssignment TrainingRoundProblemAssignment_groupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAssignment"
    ADD CONSTRAINT "TrainingRoundProblemAssignment_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES public."TrainingSessionGroup"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundProblemAssignment TrainingRoundProblemAssignment_roundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAssignment"
    ADD CONSTRAINT "TrainingRoundProblemAssignment_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingRoundProblemAssignment TrainingRoundProblemAssignment_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingRoundProblemAssignment"
    ADD CONSTRAINT "TrainingRoundProblemAssignment_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionCommand TrainingSessionCommand_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionCommand"
    ADD CONSTRAINT "TrainingSessionCommand_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionEvent TrainingSessionEvent_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionEvent"
    ADD CONSTRAINT "TrainingSessionEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_fromGroupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_fromGroupId_fkey" FOREIGN KEY ("fromGroupId") REFERENCES public."TrainingSessionGroup"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_participantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES public."TrainingSessionParticipant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_targetRoundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_targetRoundId_fkey" FOREIGN KEY ("targetRoundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSessionGroupChange TrainingSessionGroupChange_toGroupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroupChange"
    ADD CONSTRAINT "TrainingSessionGroupChange_toGroupId_fkey" FOREIGN KEY ("toGroupId") REFERENCES public."TrainingSessionGroup"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingSessionGroup TrainingSessionGroup_roundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionGroup"
    ADD CONSTRAINT "TrainingSessionGroup_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionOverlay TrainingSessionOverlay_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionOverlay"
    ADD CONSTRAINT "TrainingSessionOverlay_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionOverlay TrainingSessionOverlay_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionOverlay"
    ADD CONSTRAINT "TrainingSessionOverlay_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSessionParticipant TrainingSessionParticipant_currentSessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant"
    ADD CONSTRAINT "TrainingSessionParticipant_currentSessionProblemId_fkey" FOREIGN KEY ("currentSessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSessionParticipant TrainingSessionParticipant_returnSessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant"
    ADD CONSTRAINT "TrainingSessionParticipant_returnSessionProblemId_fkey" FOREIGN KEY ("returnSessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSessionParticipant TrainingSessionParticipant_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant"
    ADD CONSTRAINT "TrainingSessionParticipant_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionParticipant TrainingSessionParticipant_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionParticipant"
    ADD CONSTRAINT "TrainingSessionParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingSessionProblemDraft TrainingSessionProblemDraft_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemDraft"
    ADD CONSTRAINT "TrainingSessionProblemDraft_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionProblemDraft TrainingSessionProblemDraft_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemDraft"
    ADD CONSTRAINT "TrainingSessionProblemDraft_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionProblemProgress TrainingSessionProblemProgress_participantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemProgress"
    ADD CONSTRAINT "TrainingSessionProblemProgress_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES public."TrainingSessionParticipant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionProblemProgress TrainingSessionProblemProgress_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblemProgress"
    ADD CONSTRAINT "TrainingSessionProblemProgress_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionProblem TrainingSessionProblem_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblem"
    ADD CONSTRAINT "TrainingSessionProblem_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingSessionProblem TrainingSessionProblem_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionProblem"
    ADD CONSTRAINT "TrainingSessionProblem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionRound TrainingSessionRound_sessionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionRound"
    ADD CONSTRAINT "TrainingSessionRound_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."TrainingSession"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionScoreEvent TrainingSessionScoreEvent_participantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionScoreEvent"
    ADD CONSTRAINT "TrainingSessionScoreEvent_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES public."TrainingSessionParticipant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSessionScoreEvent TrainingSessionScoreEvent_sessionProblemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSessionScoreEvent"
    ADD CONSTRAINT "TrainingSessionScoreEvent_sessionProblemId_fkey" FOREIGN KEY ("sessionProblemId") REFERENCES public."TrainingSessionProblem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TrainingSession TrainingSession_currentRoundId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSession"
    ADD CONSTRAINT "TrainingSession_currentRoundId_fkey" FOREIGN KEY ("currentRoundId") REFERENCES public."TrainingSessionRound"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: TrainingSession TrainingSession_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSession"
    ADD CONSTRAINT "TrainingSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: TrainingSession TrainingSession_teamId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TrainingSession"
    ADD CONSTRAINT "TrainingSession_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES public."Team"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: UserBlock UserBlock_blockedId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserBlock"
    ADD CONSTRAINT "UserBlock_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: UserBlock UserBlock_blockerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserBlock"
    ADD CONSTRAINT "UserBlock_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: UserNotification UserNotification_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserNotification"
    ADD CONSTRAINT "UserNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: UserPlatformBinding UserPlatformBinding_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserPlatformBinding"
    ADD CONSTRAINT "UserPlatformBinding_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: UserProblemContent UserProblemContent_problemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserProblemContent"
    ADD CONSTRAINT "UserProblemContent_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES public."Problem"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: UserProblemContent UserProblemContent_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserProblemContent"
    ADD CONSTRAINT "UserProblemContent_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


