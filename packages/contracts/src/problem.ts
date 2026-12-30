import { z } from "zod";
import { DateTimeWireSchema, PaginationQuerySchema, defineApiEndpoint, paginatedDataSchema } from "./http";
import { ProblemDifficultyCodeSchema } from "./problem-difficulty";

export const ProblemContentVersionSchema = z.object({
  id: z.string().optional(),
  format: z.enum(["markdown", "pdf"]),
  language: z.enum(["zh", "en"]).nullable(),
  content: z.string().nullable().optional(),
  fileUrl: z.string().nullable().optional(),
  isVisible: z.boolean().optional(),
}).passthrough();

export const ProblemOjBindingSchema = z.object({
  platform: z.string(),
  problemId: z.string(),
  url: z.string().optional(),
});

const ProblemEditorMutationShape = {
  platform: z.string().trim().min(1).max(50).optional(),
  problemId: z.string().trim().min(1).max(128).optional(),
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  statementType: z.string().optional(),
  solutionType: z.string().optional(),
  solutionMarkdown: z.string().nullable().optional(),
  solutionVisible: z.boolean().optional(),
  difficulty: z.string().nullable().optional(),
  timeLimit: z.number().nonnegative().nullable().optional(),
  memoryLimit: z.number().nonnegative().nullable().optional(),
  visibility: z.string().optional(),
  status: z.enum(["draft", "active", "published", "archived"]).optional(),
  ojBindings: z.array(ProblemOjBindingSchema).max(3).optional(),
  statements: z.array(ProblemContentVersionSchema).optional(),
  solutions: z.array(ProblemContentVersionSchema).optional(),
};

export const ProblemLibraryScopeSchema = z.enum(["personal", "organization", "platform"]);
export const ProblemLibraryTargetSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("personal") }).strict(),
  z.object({ scope: z.literal("organization"), organizationId: z.number().int().positive() }).strict(),
  z.object({ scope: z.literal("platform") }).strict(),
]);
export const ProblemLibraryDirectorySchema = z.object({
  transfersEnabled: z.boolean(),
  personalUsage: z.object({
    count: z.number().int().nonnegative(), maxCount: z.number().int().positive(),
    usedBytes: z.number().int().nonnegative(), maxBytes: z.number().int().positive(),
  }).optional(),
  items: z.array(z.object({ scope: ProblemLibraryScopeSchema, organizationId: z.number().int().positive().nullable(), canCreate: z.boolean() })),
});

export const ProblemCreateInputSchema = z.object(ProblemEditorMutationShape).omit({ problemId: true }).extend({
  targetLibrary: ProblemLibraryTargetSchema.optional(),
  draftRequestId: z.string().uuid().optional(),
  title: z.string().min(1),
  platform: z.literal("carits").optional(),
}).strict();
export const ProblemEditorMutationSchema = z.object(ProblemEditorMutationShape).extend({
  expectedUpdatedAt: z.string().datetime(),
}).strict().refine(value => (value.platform === undefined) === (value.problemId === undefined), { message: "修改主身份时必须同时指定主 OJ 和主题号" });

export const ProblemEditorDetailSchema = z.object({
  updatedAt: DateTimeWireSchema,
  migration: z.object({ targetProblemId: z.number().int().positive().nullable() }).nullable().optional(),
  readiness: z.object({ stable: z.boolean(), published: z.boolean() }),
  id: z.coerce.number().int().positive(),
  problemId: z.string(),
  title: z.string(),
  platform: z.string(),
  description: z.string().nullable(),
  statementType: z.string(),
  statementPdfUrl: z.string().nullable(),
  difficulty: z.string().nullable(),
  timeLimit: z.number().nullable(),
  memoryLimit: z.number().nullable(),
  visibility: z.string(),
  status: z.enum(["draft", "active", "published", "archived"]),
  libraryScope: ProblemLibraryScopeSchema,
  ownerId: z.coerce.number().int().positive(),
  ownerType: z.string(),
  ownerName: z.string(),
  allowedLanguages: z.string().nullable(),
  ojBindings: z.string().nullable(),
  createdAt: DateTimeWireSchema,
  statements: z.array(ProblemContentVersionSchema.extend({
    id: z.string(), content: z.string().nullable(), fileUrl: z.string().nullable(), isVisible: z.boolean(),
  })),
  solutions: z.array(ProblemContentVersionSchema.extend({
    id: z.string(), content: z.string().nullable(), fileUrl: z.string().nullable(), isVisible: z.boolean(),
  })),
  permissions: z.object({
    canStartTransfer: z.boolean().optional(),
    canCopyWithinPersonalLibrary: z.boolean().optional(),
    canEditIdentity: z.boolean(),
    canEdit: z.boolean(),
    canPublish: z.boolean(),
    canArchive: z.boolean(),
    canChangeVisibility: z.boolean().optional(),
    canSubmit: z.boolean(),
    canContributePrograms: z.boolean(),
    canContributeData: z.boolean(),
  }).passthrough(),
  hack: z.object({
    enabled: z.boolean(),
    acceptedCount: z.number().int().nonnegative(),
    canHack: z.boolean(),
    mode: z.enum(["acm", "oi"]),
  }),
  legacyIoSuggestion: z.object({
    inputFilename: z.string().nullable(),
    outputFilename: z.string().nullable(),
  }).nullable(),
}).passthrough();

export const ProblemMutationResultSchema = z.object({
  id: z.number().int().positive(), updatedAt: DateTimeWireSchema, platform: z.string(), problemId: z.string(),
}).passthrough();
export const PlatformProblemQualificationSchema = z.object({
  id: z.string(), problemId: z.number().int().positive(), revision: z.number().int().positive(),
  status: z.enum(["pending", "checking", "qualified", "rejected", "stale", "suspended", "expired"]),
  snapshot: z.record(z.string(), z.unknown()),
  checks: z.array(z.object({ code: z.string(), passed: z.boolean(), message: z.string() })),
  reviewedById: z.number().int().positive().nullable(), reviewedAt: DateTimeWireSchema.nullable(), expiresAt: DateTimeWireSchema.nullable(),
  createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
});
export const PlatformProblemQualificationInputSchema = z.object({
  expectedRevision: z.number().int().nonnegative().optional(),
  hackProbe: z.object({ validInput: z.string().min(1).max(65536), invalidInput: z.string().min(1).max(65536),
    wrongSource: z.string().min(1).max(262144), wrongLanguage: z.enum(['cpp14', 'cpp17', 'python3']) }).optional(),
});
export const PlatformProblemAdmissionStatusSchema = z.enum(['NOT_APPLIED', 'SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING', 'APPROVED', 'REJECTED', 'WITHDRAWN']);
export const PlatformProblemAdmissionUserRefSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  realName: z.string().nullable(),
});
export const PlatformProblemAdmissionAuthorDeclarationSchema = z.object({
  authorName: z.string().nullable(),
  contributors: z.string().nullable(),
  organizationCredit: z.string().nullable(),
  authorizationConfirmed: z.boolean(),
  confirmedAt: DateTimeWireSchema.nullable(),
});
export const PlatformProblemAdmissionSourceSummarySchema = z.object({
  difficulty: z.string().nullable(),
  tags: z.array(z.string()),
  judgeMode: z.enum(['acm', 'oi']),
  formalCaseCount: z.number().int().nonnegative(),
  sampleCount: z.number().int().nonnegative(),
  programs: z.array(z.object({
    kind: z.string(),
    active: z.boolean(),
    name: z.string().nullable(),
  })),
  releaseQualityPassed: z.boolean(),
  sourceArchivedOrMissing: z.boolean(),
  statements: z.array(z.object({
    id: z.string(),
    type: z.string(),
    language: z.string(),
    format: z.string(),
    content: z.string().nullable(),
    fileUrl: z.string().nullable(),
  })).optional(),
});
export const PlatformProblemAdmissionHistoryItemSchema = z.object({
  id: z.string(),
  action: z.string(),
  actorName: z.string().nullable(),
  note: z.string().nullable(),
  status: z.string().nullable(),
  createdAt: DateTimeWireSchema,
});
export const PlatformProblemAdmissionSchema = z.object({
  id: z.string(), sourceProblemId: z.number().int().positive(), applicantUserId: z.number().int().positive(), organizationId: z.number().int().positive().nullable(),
  status: PlatformProblemAdmissionStatusSchema, revision: z.number().int().positive(), requestReason: z.string().nullable(), evidence: z.unknown().nullable(), snapshot: z.unknown().nullable(),
  candidate: z.object({ problemId: z.number().int().positive().nullable(), stage: z.string(), snapshotHash: z.string(), hasError: z.boolean() }).nullable(),
  reviewNote: z.string().nullable(), reviewedById: z.number().int().positive().nullable(), reviewedAt: DateTimeWireSchema.nullable(), approvedProblemId: z.number().int().positive().nullable(),
  createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
  sourceLibraryScope: z.enum(['personal', 'organization']).optional(),
  applicant: PlatformProblemAdmissionUserRefSchema.nullable().optional(),
  reviewer: PlatformProblemAdmissionUserRefSchema.nullable().optional(),
  organization: z.object({ id: z.number().int().positive(), name: z.string() }).nullable().optional(),
  authorDeclaration: PlatformProblemAdmissionAuthorDeclarationSchema.nullable().optional(),
  sourceSummary: PlatformProblemAdmissionSourceSummarySchema.nullable().optional(),
  history: z.array(PlatformProblemAdmissionHistoryItemSchema).optional(),
  approvedProblem: z.object({
    id: z.number().int().positive(),
    platform: z.string(),
    problemId: z.string(),
    title: z.string(),
    status: z.string(),
    visibility: z.enum(['public', 'private']),
  }).nullable().optional(),
  sourceProblem: z.object({ id: z.number().int().positive(), platform: z.string(), problemId: z.string(), title: z.string(), status: z.string(), updatedAt: DateTimeWireSchema }).optional(),
  copiedProblemId: z.number().int().positive().nullable().optional(), skippedFiles: z.array(z.string()).optional(), testdataOperationId: z.string().nullable().optional(),
});
export const PlatformProblemAdmissionPrecheckItemSchema = z.object({
  code: z.string(),
  label: z.string(),
  passed: z.boolean(),
  message: z.string(),
  actionHref: z.string().nullable(),
});
export const PlatformProblemAdmissionPrecheckSchema = z.object({
  sourceProblemId: z.number().int().positive(),
  sourceLibraryScope: z.enum(['personal', 'organization']),
  organizationId: z.number().int().positive().nullable(),
  organizationName: z.string().nullable(),
  canApply: z.boolean(),
  willAllocatePlatformId: z.boolean(),
  problem: z.object({
    id: z.number().int().positive(),
    platform: z.string(),
    problemId: z.string(),
    title: z.string(),
    status: z.string(),
    difficulty: z.string().nullable(),
    tags: z.array(z.object({ id: z.number().int().positive(), name: z.string(), slug: z.string() })),
    judgeMode: z.enum(['acm', 'oi']),
    formalCaseCount: z.number().int().nonnegative(),
    sampleCount: z.number().int().nonnegative(),
    statementCount: z.number().int().nonnegative(),
  }),
  defaultAuthor: z.object({
    applicantUserId: z.number().int().positive(),
    applicantName: z.string(),
    applicantUsername: z.string(),
    ownerName: z.string().nullable(),
    ownerUsername: z.string().nullable(),
    organizationName: z.string().nullable(),
  }),
  existingAdmission: PlatformProblemAdmissionSchema.nullable(),
  blockingChecks: z.array(PlatformProblemAdmissionPrecheckItemSchema),
  warningChecks: z.array(PlatformProblemAdmissionPrecheckItemSchema),
});
export const PlatformProblemProvenanceSchema = z.object({
  admissionId: z.string(),
  sourceProblemId: z.number().int().positive(),
  sourceLibraryScope: z.enum(['personal', 'organization']),
  organizationName: z.string().nullable(),
  applicantName: z.string().nullable(),
  authorName: z.string().nullable(),
  contributors: z.string().nullable(),
  organizationCredit: z.string().nullable(),
  approvedAt: DateTimeWireSchema.nullable(),
});

export const ReleaseStatusSchema = z.enum(['passed', 'failed', 'pending', 'checking', 'not_applicable', 'evidence_expired']);
export const ReleaseActionSchema = z.object({ label: z.string(), href: z.string().nullable(), operation: z.string().nullable() });
export const ReleaseAssetSchema = z.object({
  kind: z.string(), id: z.string().nullable(), version: z.string().nullable(), revision: z.string().nullable(),
  sha256: z.string().nullable(), fingerprint: z.string().nullable(),
});
export const ReleaseExecutionSchema = z.object({ result: z.string().nullable(), jobId: z.string().nullable(), reportId: z.string().nullable(), summary: z.string().nullable() });
export const ReleaseEvidenceSchema = z.object({
  id: z.string().nullable(), version: z.string().nullable(), summary: z.string().nullable(),
  createdAt: DateTimeWireSchema.nullable(), expiresAt: DateTimeWireSchema.nullable(), staleReasons: z.array(z.string()),
});
export const ReleaseCheckSchema = z.object({
  code: z.string(), name: z.string(), status: ReleaseStatusSchema, purpose: z.string(),
  asset: ReleaseAssetSchema, execution: ReleaseExecutionSchema, evidence: ReleaseEvidenceSchema,
  checkedAt: DateTimeWireSchema.nullable(), failureReason: z.string().nullable(), action: ReleaseActionSchema.nullable(),
});
export const ReleaseSectionSchema = z.object({ status: ReleaseStatusSchema, checks: z.array(ReleaseCheckSchema) });
export const ReleaseProgramSchema = z.object({
  kind: z.enum(['standard', 'validator', 'classifier', 'checker']),
  orderIndex: z.number().int().nullable(), name: z.string(), applicable: z.boolean(),
  asset: ReleaseAssetSchema, compile: ReleaseCheckSchema, preflight: ReleaseCheckSchema, formalDataValidation: ReleaseCheckSchema,
});
export const ReleaseEvaluatorSectionSchema = z.object({ status: ReleaseStatusSchema, programs: z.array(ReleaseProgramSchema) });
export const ReleaseDataQualityHackSectionSchema = z.object({
  status: ReleaseStatusSchema, checks: z.array(ReleaseCheckSchema),
  notes: z.array(z.string()),
});
export const ReleaseAdmissionSectionSchema = z.object({
  status: ReleaseStatusSchema, applicable: z.boolean(), admission: PlatformProblemAdmissionSchema.nullable(), qualification: PlatformProblemQualificationSchema.nullable(),
  checks: z.array(ReleaseCheckSchema),
});
export const ReleasePublicationPreviewSchema = z.object({
  status: ReleaseStatusSchema, applicable: z.boolean(), canPublish: z.boolean(), reasons: z.array(z.string()),
  assetFingerprint: z.string(), stableData: z.object({ graphHash: z.string(), fencingToken: z.number().int(), version: z.string() }).nullable(),
  assets: z.array(ReleaseAssetSchema), checks: z.array(ReleaseCheckSchema), checkedAt: DateTimeWireSchema,
});
export const ReleaseHistoryItemSchema = z.object({ id: z.string(), type: z.string(), status: z.string(), assetFingerprint: z.string().nullable(), evidenceId: z.string().nullable(), jobId: z.string().nullable(), actor: z.string().nullable(), createdAt: DateTimeWireSchema, summary: z.string() });
export const ProblemCapabilitiesSchema = z.object({
  basicReady: z.boolean(),
  basicPending: z.boolean(),
  judgeNodeOnline: z.boolean().nullable(),
  hackReady: z.boolean(),
  hackEnabled: z.boolean(),
  hackSupported: z.boolean(),
  canEnableHack: z.boolean(),
  hackConfigRevision: z.number().int().nonnegative(),
  platformPublishReady: z.boolean(),
  platformApplicable: z.boolean(),
});
export const ReleaseBasicLayerSchema = z.object({
  status: ReleaseStatusSchema,
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  checks: z.array(ReleaseCheckSchema),
  runtimeStatus: z.object({
    judgeNodeOnline: z.boolean().nullable(),
    pending: z.boolean(),
    message: z.string().nullable(),
  }),
});
export const ReleaseAdvancedLayerSchema = z.object({
  status: ReleaseStatusSchema,
  passedCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  applicable: z.boolean(),
  checks: z.array(ReleaseCheckSchema),
  hackEnabled: z.boolean(),
  canEnableHack: z.boolean(),
  hackSupported: z.boolean(),
  hackConfigRevision: z.number().int().nonnegative(),
  programs: z.object({
    standardVersionId: z.string().nullable(),
    validatorVersionId: z.string().nullable(),
    classifierVersionId: z.string().nullable(),
  }),
});
export const ReleasePlatformPublishLayerSchema = z.object({
  status: ReleaseStatusSchema,
  applicable: z.boolean(),
  canPublish: z.boolean(),
  qualificationStatus: z.string().nullable(),
  qualificationRevision: z.number().int().nonnegative(),
  reasons: z.array(z.string()),
  admissionId: z.string().nullable(),
  admissionStatus: z.string().nullable(),
  checks: z.array(ReleaseCheckSchema),
});
export const ReleaseQualityModeSchema = z.enum(['basic', 'advanced']);
export const ReleaseQualityStageStatusSchema = z.enum(['pending', 'running', 'passed', 'failed', 'skipped', 'stale']);
export const ReleaseQualityStageSchema = z.object({
  step: z.number().int().min(1).max(6),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  status: ReleaseQualityStageStatusSchema,
  summary: z.string(),
});
export const ReleaseQualityFailureSchema = z.object({
  stageCode: z.string(),
  stageName: z.string(),
  caseIndex: z.number().int().positive().nullable(),
  inputName: z.string().nullable(),
  outputName: z.string().nullable(),
  verdict: z.string().nullable(),
  timeMs: z.number().nullable(),
  memoryKb: z.number().nullable(),
  title: z.string(),
  detail: z.string(),
  actionLabel: z.string(),
  actionHref: z.string(),
});
export const ReleaseQualityReportSummarySchema = z.object({
  executedStages: z.number().int().nonnegative(),
  passedStages: z.number().int().nonnegative(),
  failedStages: z.number().int().nonnegative(),
  skippedStages: z.number().int().nonnegative(),
  allowPublish: z.boolean(),
  stdConsistencyNote: z.string(),
  hasReferenceEvidence: z.boolean(),
  summary: z.string(),
});
export const ReleaseQualityPipelineSchema = z.object({
  status: z.enum(['not_started', 'running', 'passed', 'failed', 'stale']),
  mode: ReleaseQualityModeSchema,
  recommendedMode: ReleaseQualityModeSchema,
  judgeMode: z.enum(['acm', 'oi']),
  caseCount: z.number().int().nonnegative(),
  stale: z.boolean(),
  running: z.boolean(),
  canTriggerBasic: z.boolean(),
  canTriggerAdvanced: z.boolean(),
  canPublishBasic: z.boolean(),
  canPublishAdvanced: z.boolean(),
  jobId: z.string().nullable(),
  judgeId: z.string().nullable(),
  assetFingerprint: z.string(),
  checkedAt: DateTimeWireSchema.nullable(),
  stages: z.array(ReleaseQualityStageSchema),
  failures: z.array(ReleaseQualityFailureSchema),
  report: ReleaseQualityReportSummarySchema.nullable(),
});
export const ReleaseQualityCheckInputSchema = z.object({
  mode: z.enum(['basic', 'advanced', 'auto']).optional(),
});
export const ReleaseQualityCheckResultSchema = z.object({
  jobId: z.string(),
  status: z.string(),
  mode: ReleaseQualityModeSchema,
  assetFingerprint: z.string(),
});
export const ProblemVisibilitySchema = z.enum(['public', 'private']);
export const ProblemVisibilityUpdateInputSchema = z.object({
  visibility: ProblemVisibilitySchema,
  expectedUpdatedAt: DateTimeWireSchema,
});
export const ProblemVisibilityUpdateResultSchema = z.object({
  id: z.number().int().positive(),
  libraryScope: ProblemLibraryScopeSchema,
  status: z.string(),
  visibility: ProblemVisibilitySchema,
  updatedAt: DateTimeWireSchema,
});
export const ProblemAccessGrantItemSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  organizationId: z.number().int().positive(),
  organizationName: z.string(),
  grantedById: z.number().int().positive().nullable(),
  grantedByUsername: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: DateTimeWireSchema,
});
export const ProblemAccessGrantListSchema = z.object({
  grants: z.array(ProblemAccessGrantItemSchema),
  availableOrganizations: z.array(z.object({
    id: z.number().int().positive(),
    name: z.string(),
  })),
});
export const ProblemAccessGrantCreateInputSchema = z.object({
  organizationId: z.coerce.number().int().positive(),
  note: z.string().trim().max(500).optional(),
});
export const ReleaseWorkbenchSchema = z.object({
  problem: z.object({ id: z.number().int().positive(), libraryScope: ProblemLibraryScopeSchema, status: z.string(), visibility: ProblemVisibilitySchema, judgeMode: z.enum(['acm', 'oi']), updatedAt: DateTimeWireSchema }),
  overview: z.object({ status: ReleaseStatusSchema, blockingCount: z.number().int().nonnegative(), nextAction: ReleaseActionSchema.nullable(), checkedAt: DateTimeWireSchema, assetFingerprint: z.string() }),
  capabilities: ProblemCapabilitiesSchema,
  layers: z.object({
    basic: ReleaseBasicLayerSchema,
    advanced: ReleaseAdvancedLayerSchema,
    platformPublish: ReleasePlatformPublishLayerSchema,
  }),
  releaseQuality: ReleaseQualityPipelineSchema,
  provenance: PlatformProblemProvenanceSchema.nullable().optional(),
  sections: z.object({
    localReadiness: ReleaseSectionSchema,
    evaluatorVerification: ReleaseEvaluatorSectionSchema,
    dataQualityHack: ReleaseDataQualityHackSectionSchema,
    admission: ReleaseAdmissionSectionSchema,
    publication: ReleasePublicationPreviewSchema,
    history: z.array(ReleaseHistoryItemSchema),
  }),
});
export const PlatformProblemAdmissionPrecheckQuerySchema = z.object({
  sourceProblemId: z.coerce.number().int().positive(),
});
export const PlatformProblemAdmissionCreateInputSchema = z.object({
  sourceProblemId: z.number().int().positive(),
  authorizationConfirmed: z.literal(true),
  requestReason: z.string().trim().max(2000).optional(),
});
export const PlatformProblemAdmissionRevisionInputSchema = z.object({ expectedRevision: z.number().int().positive() });
export const PlatformProblemAdmissionSupplementInputSchema = PlatformProblemAdmissionRevisionInputSchema.extend({
  authorizationConfirmed: z.literal(true),
  requestReason: z.string().trim().max(2000).optional(),
});
export const PlatformProblemAdmissionReviewInputSchema = z.object({ decision: z.enum(['advance', 'request_changes', 'reject']), note: z.string().trim().max(2000).optional(), expectedRevision: z.number().int().positive() });
export const PlatformProblemAdmissionListQuerySchema = PaginationQuerySchema.extend({
  status: PlatformProblemAdmissionStatusSchema.optional(),
  q: z.string().trim().max(100).optional(),
  mine: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
  sourceProblemId: z.coerce.number().int().positive().optional(),
});
export const ProblemSchoolCopyResultSchema = z.object({
  problem: z.object({ id: z.number().int().positive() }).passthrough(),
  skippedFiles: z.array(z.string()),
});

export const ProblemAttachmentSchema = z.object({
  id: z.coerce.number().int().positive(),
  problemId: z.coerce.number().int().positive(),
  fileName: z.string(),
  fileSize: z.number().int().nonnegative(),
  fileUrl: z.string(),
  description: z.string().nullable(),
  uploadedAt: DateTimeWireSchema,
});

export const ProblemSubmissionListItemSchema = z.object({
  id: z.number().int().positive(),
  userId: z.number().int().positive().optional(),
  username: z.string(),
  result: z.string(),
  timeUsed: z.number().nullable().optional(),
  memoryUsed: z.number().nullable().optional(),
  codeLength: z.number().int().nonnegative().nullable().optional(),
  language: z.string(),
  submittedAt: DateTimeWireSchema.nullable().optional(),
}).passthrough();

export const ProblemSubmissionListQuerySchema = PaginationQuerySchema;

export const ProblemSubmissionListSchema = z.object({
  submissions: z.array(ProblemSubmissionListItemSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});

export const ProblemContributionAssetStatusSchema = z.enum([
  "none", "draft", "verifying", "failed", "ready", "active",
]);

export const ProblemContributionAssetSchema = z.object({
  status: ProblemContributionAssetStatusSchema,
  versionId: z.string().optional(),
  source: z.enum(["dsl", "custom"]).optional(),
});

export const ProblemContributionReadinessSchema = z.object({
  canContribute: z.boolean(),
  canHack: z.boolean(),
  canManage: z.boolean(),
  mode: z.enum(["acm", "oi"]),
  standard: ProblemContributionAssetSchema,
  validator: ProblemContributionAssetSchema,
  classifier: ProblemContributionAssetSchema.extend({
    requiredForHack: z.boolean(),
    requiredForPromotion: z.boolean(),
  }),
  wrongCorpus: z.object({
    status: z.enum(["none", "bootstrap", "ready"]),
    mode: z.enum(["closed", "limited", "open"]),
  }),
  subtasks: z.array(z.object({
    subtaskId: z.number().int().positive(),
    caseCount: z.number().int().nonnegative(),
    caseLimit: z.number().int().positive(),
    wrongProgramCount: z.number().int().nonnegative(),
    wrongClusterCount: z.number().int().nonnegative(),
    contributionMode: z.enum(["closed", "limited", "open"]),
    autoSelection: z.boolean(),
    bootstrapAvailable: z.boolean(),
  })).optional(),
  blockers: z.array(z.object({ code: z.string(), message: z.string() })),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});

export const ProblemContributionCaseSchema = z.object({
  caseId: z.string(),
  name: z.string(),
  status: z.string(),
  stage: z.string(),
  candidateId: z.string().optional(),
  candidateStatus: z.string().optional(),
  promotedGraphHash: z.string().optional(),
  message: z.string().nullable().optional(),
});

export const ProblemContributionTaskSchema = z.object({
  jobId: z.string(),
  status: z.string(),
  sourceMode: z.string(),
  contributionOrganizationId: z.string().nullable(),
  contributionOrganizationName: z.string().nullable(),
  stage: z.string(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
  finishedAt: DateTimeWireSchema.nullable().optional(),
  errorCode: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  cases: z.array(ProblemContributionCaseSchema),
});

export const ProblemCandidateDataInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80).default("用户贡献"),
  inputData: z.string().min(1),
  contributionOrganizationId: z.string().min(1).optional(),
});

const ProblemGeneratorProfileSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
});

export const ProblemCandidateGeneratorInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  language: z.enum(["cpp14", "cpp17", "python3"]),
  source: z.string().min(1),
  contributionOrganizationId: z.string().min(1).optional(),
  manifest: z.object({
    apiVersion: z.string(),
    protocol: z.string(),
    language: z.string().optional(),
    entry: z.string().optional(),
    parameterSchema: z.record(z.string(), z.unknown()).default({}),
    profiles: z.array(ProblemGeneratorProfileSchema),
  }),
});

export const ProblemContributionJobResultSchema = z.object({
  jobId: z.string(),
  status: z.string(),
});

export const ProblemHackAttemptSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.string(),
  userId: z.number().int().positive(),
  username: z.string().optional(),
  contributionOrganizationId: z.number().int().positive().nullable(),
  contributionOrganizationName: z.string().nullable(),
  status: z.string(),
  inputMode: z.string(),
  generatorLanguage: z.string().nullable().optional(),
  hackLanguage: z.string(),
  baselineResult: z.string().nullable().optional(),
  baselineScore: z.number().nullable().optional(),
  candidateResult: z.string().nullable().optional(),
  candidateScore: z.number().nullable().optional(),
  scoreDelta: z.number().nullable().optional(),
  affectedSubtaskIds: z.array(z.number().int().positive()),
  acceptedTestcaseId: z.string().nullable().optional(),
  testGraphRevision: z.number().int().nullable().optional(),
  baseSlot: z.enum(["STABLE", "EVOLVING"]).nullable().optional(),
  baseGraphHash: z.string().nullable().optional(),
  baseFencingToken: z.number().int().nonnegative().nullable().optional(),
  candidateTestcaseId: z.string().nullable().optional(),
  promotedGraphHash: z.string().nullable().optional(),
  canonicalStatus: z.string().nullable().optional(),
  testcaseCandidateId: z.string().nullable().optional(),
  testcaseCandidateStatus: z.string().nullable().optional(),
  promotionRetries: z.number().int().nonnegative().optional(),
  failureStage: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  acceptedInputFile: z.string().nullable().optional(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
  finishedAt: DateTimeWireSchema.nullable().optional(),
  inputData: z.string().nullable().optional(),
  generatorSource: z.string().nullable().optional(),
  hackSource: z.string().nullable().optional(),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
}).passthrough();

export const ProblemHackAttemptListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const ProblemHackAttemptListSchema = z.object({
  attempts: z.array(ProblemHackAttemptSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  acceptedCount: z.number().int().nonnegative(),
  canManage: z.boolean(),
});

export const ProblemHackAttemptInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  inputMode: z.enum(["data", "generator"]),
  inputData: z.string().optional(),
  generatorSource: z.string().optional(),
  generatorLanguage: z.enum(["cpp14", "cpp17", "python3"]).optional(),
  hackSource: z.string().min(1),
  hackLanguage: z.string().min(1),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
  contributionOrganizationId: z.string().nullable().optional(),
}).superRefine((value, context) => {
  if (value.inputMode === "data" && !value.inputData?.trim()) {
    context.addIssue({ code: "custom", path: ["inputData"], message: "候选输入不能为空" });
  }
  if (value.inputMode === "generator" && (!value.generatorSource?.trim() || !value.generatorLanguage)) {
    context.addIssue({ code: "custom", path: ["generatorSource"], message: "请提供生成器源码和语言" });
  }
});

export const ProblemHackConfigSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(["acm", "oi"]),
  standardSource: z.string(),
  standardLanguage: z.string().optional(),
  validatorSource: z.string(),
  validatorLanguage: z.string().optional(),
  classifierSource: z.string(),
  classifierLanguage: z.string().optional(),
  standardProgramVersionId: z.string().nullable().optional(),
  validatorProgramVersionId: z.string().nullable().optional(),
  classifierProgramVersionId: z.string().nullable().optional(),
  revision: z.number().int().nonnegative(),
});

export const ProblemHackConfigInputSchema = z.object({
  enabled: z.boolean(),
  standardSource: z.string(),
  validatorSource: z.string(),
  classifierSource: z.string(),
  standardProgramVersionId: z.string().nullable().optional(),
  validatorProgramVersionId: z.string().nullable().optional(),
  classifierProgramVersionId: z.string().nullable().optional(),
  expectedRevision: z.number().int().nonnegative(),
});

export const ProblemAiUsageSchema = z.object({
  isAdmin: z.boolean(),
  translations: z.object({ zh: z.boolean(), en: z.boolean() }),
  formattedStatementIds: z.array(z.string()),
  markdownStatements: z.array(z.object({
    id: z.string(),
    language: z.string().nullable(),
    createdAt: DateTimeWireSchema,
    maxReservedTokens: z.number().int().nonnegative(),
  })),
});

export const ProblemAiTranslateInputSchema = z.object({
  targetLang: z.enum(["zh", "en"]),
  statementId: z.string().nullable().optional(),
});

export const ProblemAiTranslateResultSchema = z.object({
  statementId: z.string(),
  content: z.string(),
  sourceLang: z.string(),
  targetLang: z.enum(["zh", "en"]),
  diagnostics: z.unknown().optional(),
});

export const ProblemAiFormatInputSchema = z.object({
  statementId: z.string().nullable().optional(),
});

export const ProblemAiFormatResultSchema = z.object({
  content: z.string(),
  diagnostics: z.unknown().optional(),
});

export const ProblemNoteSchema = z.object({
  content: z.string().nullable().optional(),
  updatedAt: DateTimeWireSchema.optional(),
});

export const ProblemNoteInputSchema = z.object({
  content: z.string().max(200_000),
});

export const ProblemPersonalContentKindSchema = z.enum(["statement", "solution"]);
export const ProblemPersonalContentFormatSchema = z.enum(["markdown", "pdf"]);
export const ProblemPersonalContentSchema = z.object({
  id: z.string(),
  kind: ProblemPersonalContentKindSchema,
  title: z.string().nullable(),
  format: ProblemPersonalContentFormatSchema,
  language: z.string().nullable(),
  content: z.string().nullable(),
  fileUrl: z.string().nullable(),
  revision: z.number().int().positive(),
  updatedAt: DateTimeWireSchema,
  shareKeys: z.array(z.string()),
});
export const ProblemMyContentSchema = z.object({
  contents: z.array(ProblemPersonalContentSchema),
  shareTargets: z.array(z.object({ key: z.string(), label: z.string() })),
});
export const ProblemPersonalContentInputSchema = z.object({
  title: z.string().max(300).nullable().optional(),
  language: z.string().max(20).nullable().optional(),
  content: z.string().min(1).max(1_048_576),
});
export const ProblemPersonalContentResultSchema = z.object({
  id: z.string(),
  revision: z.number().int().positive(),
});
export const ProblemPersonalContentSharesInputSchema = z.object({
  shareKeys: z.array(z.string()).max(100),
});

export const ProblemStatementVersionSchema = z.object({
  id: z.string(),
  key: z.string().optional(),
  name: z.string(),
  title: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  format: z.enum(["markdown", "pdf"]),
  visibility: z.enum(["private", "public"]),
  sourceType: z.string().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  sourceNameSnapshot: z.string().nullable().optional(),
  sourceAuthorSnapshot: z.string().nullable().optional(),
  authorUserId: z.string().optional(),
  authorUsername: z.string().nullable().optional(),
  isOfficial: z.boolean().optional(),
  isMine: z.boolean().optional(),
  content: z.string().nullable().optional(),
  fileUrl: z.string().nullable().optional(),
  createdAt: DateTimeWireSchema.optional(),
  updatedAt: DateTimeWireSchema.optional(),
});
export const ProblemStatementVersionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export const ProblemStatementVersionListSchema = z.object({
  official: z.array(ProblemStatementVersionSchema),
  mine: z.array(ProblemStatementVersionSchema),
  public: z.array(ProblemStatementVersionSchema),
  publicPagination: z.object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(50),
    total: z.number().int().min(0),
  }),
});
export const ProblemStatementVersionCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  language: z.string().max(20).nullable().optional(),
  visibility: z.enum(["private", "public"]),
  format: z.enum(["markdown", "pdf"]).optional(),
  source: z.discriminatedUnion("type", [
    z.object({ type: z.literal("canonical"), id: z.string().min(1) }),
    z.object({ type: z.literal("user"), id: z.string().min(1) }),
    z.object({ type: z.literal("blank") }),
  ]),
});
export const ProblemStatementVersionContentInputSchema = z.object({
  content: z.string().max(1_048_576)
    .refine(value => value.trim().length > 0, "题面内容不能为空"),
  title: z.string().max(300).nullable().optional(),
});
export const ProblemStatementVersionMetadataInputSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  language: z.string().max(20).nullable().optional(),
  visibility: z.enum(["private", "public"]).optional(),
}).refine(value => Object.keys(value).length > 0, "至少提供一个修改字段");

export const ProblemAdminListItemSchema = z.object({
  algorithmTags: z.array(z.string()).optional(),
  solveStatus: z.enum(['accepted', 'failed']).optional(),
  judgeConfigurationPresent: z.boolean().optional(),
  judgeReadiness: z.enum(['ready', 'not_ready', 'pending']).optional(),
  /**
   * Problem-level local evaluation data state for the default STABLE slot.
   * Counts are maintainer-only details and are omitted for ordinary readers.
   */
  localEvaluation: z.object({
    state: z.enum(['ready', 'unconfigured', 'incomplete', 'checking', 'unavailable', 'error', 'unknown']),
    formalCaseCount: z.number().int().nonnegative().optional(),
    sampleCaseCount: z.number().int().nonnegative().optional(),
  }).optional(),
  id: z.number().int().positive(),
  problemId: z.string(),
  platform: z.string(),
  title: z.string(),
  difficulty: z.string().nullable(),
  status: z.string(),
  visibility: ProblemVisibilitySchema.optional(),
  libraryScope: ProblemLibraryScopeSchema.optional(),
  ojBindings: z.string().nullable(),
  ownerId: z.coerce.number().int().positive().optional(),
  ownerName: z.string().optional(),
  ownerAvatar: z.string().nullable().optional(),
  createdAt: DateTimeWireSchema,
}).passthrough();

export const ProblemAdminListQuerySchema = PaginationQuerySchema.extend({
  difficulty: ProblemDifficultyCodeSchema.optional(),
  difficultyMin: ProblemDifficultyCodeSchema.optional(),
  difficultyMax: ProblemDifficultyCodeSchema.optional(),
  difficultyPending: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  tagProblemListId: z.coerce.number().int().positive().optional(),
  tagTrainingRoundId: z.coerce.number().int().positive().optional(),
  tagK: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  tagS: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  tagT: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  tagP: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  tagQ: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  tagL: z.string().regex(/^\d+(,\d+)*$/).max(600).optional(),
  includeDescendants: z.enum(['true', 'false']).optional(),
  judgeReadiness: z.enum(['ready', 'not_ready', 'pending']).optional(),
  library: z.enum(["platform", "organization", "personal", "personal_public", "school", "discover"]).optional(),
  ownership: z.enum(['platform', 'organization', 'personal', 'mine']).optional(),
  managed: z.literal('true').optional(),
  algorithmTags: z.literal('true').optional(),
  random: z.literal('true').optional(),
  visibility: z.enum(["public", "private"]).optional(),
  platform: z.string().optional(),
  keyword: z.string().optional(),
  ownerId: z.string().optional(),
  status: z.enum(["draft", "active", "published", "archived"]).optional(),
});

export const ProblemAdminListSchema = z.object({
  data: z.array(ProblemAdminListItemSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});

export const TestdataContributorSchema = z.object({
  id: z.string(),
  username: z.string(),
});

export const ProblemTestCasePairSchema = z.object({
  input: z.string().min(1),
  output: z.string().min(1),
  /** Samples are executed for feedback but are excluded from contest/assignment scoring. */
  source: z.enum(['official', 'sample', 'hack']).optional(),
  contributor: TestdataContributorSchema.nullable().optional(),
  score: z.number().optional(),
  time: z.string().optional(),
  memory: z.string().optional(),
});

const ProblemJudgeGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  kind: z.enum(['official', 'hack_gate']).optional(),
  score: z.number(),
  type: z.enum(['min', 'max', 'sum']),
  cases: z.array(ProblemTestCasePairSchema),
});

export const ProblemJudgeSubtaskSchema = z.object({
  id: z.number().int(),
  score: z.number(),
  type: z.enum(["min", "max", "sum"]).optional(),
  groups: z.array(ProblemJudgeGroupSchema).optional(),
  if: z.array(z.number().int()).optional(),
  time: z.string().optional(),
  memory: z.string().optional(),
  cases: z.array(ProblemTestCasePairSchema).optional(),
});

const ProgramFileSchema = z.union([
  z.string(),
  z.object({ file: z.string(), lang: z.string().optional() }),
]);

export const ProblemJudgeConfigSchema = z.object({
  mode: z.enum(["acm", "oi"]).optional(),
  type: z.string().optional(),
  checker_type: z.string().optional(),
  ignore_trailing_space: z.boolean().optional(),
  filename: z.string().optional(),
  time: z.string().optional(),
  memory: z.string().optional(),
  checker: ProgramFileSchema.nullable().optional(),
  interactor: ProgramFileSchema.nullable().optional(),
  manager: ProgramFileSchema.nullable().optional(),
  num_processes: z.number().int().optional(),
  subType: z.string().optional(),
  user_extra_files: z.array(z.string()).optional(),
  judge_extra_files: z.array(z.string()).optional(),
  langs: z.array(z.string()).optional(),
  subtasks: z.array(ProblemJudgeSubtaskSchema).optional(),
  cases: z.array(ProblemTestCasePairSchema).optional(),
});

export const ProblemJudgeSettingsSchema = z.object({
  updatedAt: DateTimeWireSchema,
  expectedFencingToken: z.number().int().nonnegative().nullable(),
  problemType: z.string(),
  timeLimit: z.number().nullable(),
  memoryLimit: z.number().nullable(),
  config: ProblemJudgeConfigSchema.nullish(),
});

export const ProblemJudgeSettingsInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  expectedFencingToken: z.number().int().nonnegative().nullable().optional(),
  expectedUpdatedAt: DateTimeWireSchema.optional(),
  problemType: z.string().min(1).optional(),
  timeLimit: z.number().optional(),
  memoryLimit: z.number().optional(),
  config: ProblemJudgeConfigSchema.nullable().optional(),
});

export const ProblemSummaryAfterJudgeSaveSchema = z.object({
  mutation: z.object({
    status: z.enum(['applied', 'queued', 'rejected']),
    operationId: z.string().nullable(),
    message: z.string(),
    expectedFencingToken: z.number().int().nonnegative().nullable(),
  }),
  updatedAt: DateTimeWireSchema,
  id: z.number().int().positive(),
  problemType: z.string(),
  timeLimit: z.number().nullable(),
  memoryLimit: z.number().nullable(),
});

export const ProblemCheckerFileSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  fileSize: z.number().int().nonnegative(),
  fileUrl: z.string(),
  uploadedAt: DateTimeWireSchema,
});

export const ProblemTestdataFileSchema = z.object({
  usedIn: z.array(z.enum(['STABLE', 'EVOLVING'])).default([]),
  isProtected: z.boolean().default(false),
  source: z.string().default('official'),
  contributor: TestdataContributorSchema.nullable().optional(),
  id: z.string(),
  filename: z.string(),
  size: z.number().int().nonnegative(),
  md5: z.string().nullable(),
  sha256: z.string().nullable().optional(),
  uploadedAt: DateTimeWireSchema,
});

export const ProblemTestdataSchema = z.object({
  files: z.array(ProblemTestdataFileSchema),
  pairs: z.array(ProblemTestCasePairSchema),
  /** Explicit sample pairs are returned separately so the management UI cannot hide them among judge data. */
  samples: z.array(ProblemTestCasePairSchema).default([]),
});

/**
 * User-facing local evaluation status.  The storage implementation has more
 * states (Home, slot, Writer and inventory), but those are deliberately kept
 * out of the normal activity/problem UI.  A status response may also contain
 * an independent update progress object: a healthy current dataset must not
 * become unavailable merely because a newer import is being prepared.
 */
export const ProblemDataUsageSchema = z.enum(['practice', 'assignment', 'training', 'contest']);
export const JudgeLanguageOptionsSchema = z.object({
  languages: z.array(z.string()),
  defaultLanguage: z.string().nullable(),
  reason: z.enum(['configuration_invalid', 'no_common_language', 'judge_unavailable']).nullable(),
})
export type JudgeLanguageOptions = z.infer<typeof JudgeLanguageOptionsSchema>

export const ProblemDataStatusSchema = z.object({
  problemId: z.number().int().positive(),
  usage: ProblemDataUsageSchema,
  activityId: z.number().int().positive().nullable(),
  local: z.object({
    state: z.enum(['ready', 'unconfigured', 'incomplete', 'checking', 'unavailable', 'error', 'unknown']),
    canSubmit: z.boolean(),
    submissionLanguages: JudgeLanguageOptionsSchema.optional(),
    reasonCodes: z.array(z.string()),
    message: z.string(),
    primaryAction: z.object({
      type: z.enum(['import', 'configure', 'review', 'retry', 'contact_admin']),
      label: z.string(),
    }).nullable(),
    activeSummary: z.object({ formalCaseCount: z.number().int().nonnegative(), sampleCount: z.number().int().nonnegative() }).optional(),
    checkedAt: DateTimeWireSchema,
    verifiedAt: DateTimeWireSchema.nullable(),
    statusRevision: z.string(),
  }),
  update: z.object({
    operationId: z.string(),
    phase: z.enum(['uploading', 'checking', 'waiting', 'applying', 'finished']),
    outcome: z.enum(['pending', 'succeeded', 'failed', 'unknown']),
    message: z.string(),
    currentDataUnaffected: z.boolean(),
  }).nullable().optional(),
});

export const ProblemDataImportCreateInputSchema = z.object({
  requestKey: z.string().uuid().optional(),
  mode: z.enum(['append', 'replace']).default('append'),
  source: z.enum(['official', 'sample']).default('official'),
});
export const ProblemDataImportCommitInputSchema = z.object({
  expectedRevision: z.string().optional(),
  confirm: z.literal(true),
  confirmReplace: z.literal(true).optional(),
});
export const ProblemDataOperationRetryInputSchema = z.object({
  confirm: z.literal(true).default(true),
});
export const ProblemDataOperationSchema = z.object({
  operationId: z.string().uuid(),
  problemId: z.number().int().positive(),
  state: z.enum(['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING', 'SUCCEEDED', 'FAILED', 'UNCERTAIN', 'RECONCILE_REQUIRED']),
  phase: z.enum(['uploading', 'checking', 'waiting', 'applying', 'finished']),
  outcome: z.enum(['pending', 'succeeded', 'failed', 'unknown']),
  uploadedFiles: z.number().int().nonnegative(),
  totalFiles: z.number().int().nonnegative(),
  errorCode: z.string().nullable(),
  message: z.string(),
  currentDataUnaffected: z.boolean(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
});
export const ProblemDataExportCreateInputSchema = z.object({
  requestKey: z.string().uuid().optional(),
  expectedRevision: z.string().optional(),
});

export const ProblemTestSetSlotSchema = z.object({
  caseCount: z.number().int().nonnegative().optional(), subtaskCount: z.number().int().nonnegative().optional(),
  problemId: z.number().int().positive(),
  slot: z.enum(["STABLE", "EVOLVING"]),
  mode: z.enum(["acm", "oi"]),
  source: z.string(),
  judgeConfigHash: z.string(),
  graphHash: z.string(),
  fencingToken: z.number().int().nonnegative(),
  writerGateClosed: z.boolean(),
  activeReaderCount: z.number().int().nonnegative(),
  updatedAt: DateTimeWireSchema,
});

export const ProblemTestSetSlotListSchema = z.object({
  slots: z.array(ProblemTestSetSlotSchema),
});

export const ProblemTestSetWriterSchema = z.object({
  id: z.string(),
  problemId: z.number().int().positive(),
  slot: z.enum(["STABLE", "EVOLVING"]),
  sourceType: z.string(),
  status: z.enum(["QUEUED", "REPLICATING", "DRAINING", "APPLYING", "SUCCEEDED", "FAILED", "CANCELLED"]),
  requestedAt: DateTimeWireSchema,
  startedAt: DateTimeWireSchema.nullable(),
  finishedAt: DateTimeWireSchema.nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
});

export const ProblemTestSetPromotionJobSchema = z.object({
  capturedMode: z.enum(['acm', 'oi']).nullable().optional(), capturedCaseCount: z.number().int().nonnegative().nullable().optional(),
  qualityJobId: z.string().nullable().optional(), qualitySnapshotId: z.string().nullable().optional(),
  writerId: z.string().nullable().optional(), writerStatus: z.string().nullable().optional(),
  id: z.string(),
  problemId: z.number().int().positive(),
  status: z.string(),
  evolvingGraphHash: z.string(),
  evolvingFencingToken: z.number().int().nonnegative(),
  validatorPassed: z.boolean().nullable(),
  standardPassed: z.boolean().nullable(),
  acceptedReplayPassed: z.boolean().nullable(),
  failureReason: z.string().nullable(),
  createdAt: DateTimeWireSchema,
  startedAt: DateTimeWireSchema.nullable(),
  finishedAt: DateTimeWireSchema.nullable(),
});

export const ProblemTestSetPromotionCaptureSchema = z.object({
  jobId: z.string(),
  graphHash: z.string(),
  fencingToken: z.number().int().nonnegative(),
});

export const ProblemTestSetPromotionCompleteInputSchema = z.object({
  qualitySnapshotId: z.string().min(1),
});

export const ProblemTestGraphCaseSchema = z.object({
  testcaseId: z.string(),
  input: z.string(),
  output: z.string(),
  source: z.string(),
  contributor: TestdataContributorSchema.nullable().optional(),
  score: z.number().nullable().optional(),
  time: z.string().nullable().optional(),
  memory: z.string().nullable().optional(),
});

export const ProblemTestGraphGroupSchema = z.object({
  id: z.string().optional(),
  key: z.string().min(1),
  name: z.string(),
  kind: z.enum(["official", "hack_gate"]),
  score: z.number(),
  type: z.enum(["min", "max", "sum"]),
  cases: z.array(ProblemTestGraphCaseSchema),
});

export const ProblemTestGraphSubtaskSchema = z.object({
  dbId: z.string().optional(),
  id: z.number().int().positive(),
  score: z.number(),
  if: z.array(z.number().int().positive()),
  groups: z.array(ProblemTestGraphGroupSchema),
});

export const ProblemTestGraphFileSchema = z.object({
  id: z.string(),
  filename: z.string(),
  size: z.number().int().nonnegative(),
  sha256: z.string().nullable().optional(),
  contributor: TestdataContributorSchema.nullable().optional(),
  uploadedAt: DateTimeWireSchema.optional(),
});

export const ProblemTestGraphPairSchema = z.object({
  inputFileId: z.string(),
  outputFileId: z.string(),
  input: z.string(),
  output: z.string(),
  testcaseId: z.string().nullable(),
  contributor: TestdataContributorSchema.nullable().optional(),
});

export const ProblemTestGraphTestcaseSchema = z.object({
  id: z.string(),
  inputFileId: z.string(),
  outputFileId: z.string(),
  input: z.string(),
  output: z.string(),
  source: z.string(),
  contributor: TestdataContributorSchema.nullable().optional(),
  enabled: z.boolean(),
  isProtected: z.boolean(),
  protectionReason: z.string().nullable().optional(),
  protectedUntil: DateTimeWireSchema.nullable().optional(),
  assignments: z.array(z.object({
    subtaskId: z.number().int().positive(),
    groupId: z.string(),
    groupKey: z.string(),
    groupName: z.string(),
    groupKind: z.string(),
  })),
});

export const ProblemTestGraphWorkspaceSchema = z.object({
  slot: z.enum(["STABLE", "EVOLVING"]),
  graphHash: z.string(),
  fencingToken: z.number().int().nonnegative(),
  source: z.string().optional(),
  updatedAt: DateTimeWireSchema.optional(),
  migrated: z.boolean(),
  initialSetup: z.boolean().optional(),
  canMigrate: z.boolean().optional(),
  migrationIssues: z.array(z.string()).optional(),
  subtasks: z.array(ProblemTestGraphSubtaskSchema),
  files: z.array(ProblemTestGraphFileSchema),
  pairs: z.array(ProblemTestGraphPairSchema),
  pairIssues: z.array(z.object({ key: z.string(), kind: z.enum(['missing_input', 'missing_output', 'ambiguous']), filenames: z.array(z.string()) })).default([]),
  unmatchedFiles: z.array(ProblemTestGraphFileSchema.pick({ id: true, filename: true, size: true })),
  testcases: z.array(ProblemTestGraphTestcaseSchema),
  mutation: z.object({ status: z.enum(['applied', 'queued', 'rejected']), operationId: z.string(), message: z.string() }).optional(),
});

export const ProblemTestGraphSaveInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  slot: z.enum(["STABLE", "EVOLVING"]).optional(),
  expectedFencingToken: z.number().int().nonnegative(),
  subtasks: z.array(ProblemTestGraphSubtaskSchema),
  overrideReason: z.string().optional(),
});

export const ProblemTestGraphPairInputSchema = z.object({
  inputFileId: z.string().min(1),
  outputFileId: z.string().min(1),
});

export const ProblemTestGraphRegisterInputSchema = z.object({
  pairs: z.array(ProblemTestGraphPairInputSchema).min(1),
  source: z.enum(['official', 'sample']).default('official'),
});

export const ProblemTestcaseProtectionInputSchema = z.object({
  isProtected: z.boolean(),
  reason: z.string().optional(),
});

export const ProblemTestcaseProtectionResultSchema = z.object({
  id: z.string(),
  isProtected: z.boolean(),
  protectionReason: z.string().nullable().optional(),
  protectedUntil: DateTimeWireSchema.nullable().optional(),
}).passthrough();

const ProblemSlotCaseSpecSchema = z.object({
  testcaseId: z.string().nullable().optional(),
  inputName: z.string(),
  outputName: z.string(),
  inputObjectId: z.string(),
  outputObjectId: z.string(),
  source: z.string(),
  score: z.number().nullable().optional(),
  time: z.string().nullable().optional(),
  memory: z.string().nullable().optional(),
});

export const ProblemTestSetSlotSpecSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("acm"), cases: z.array(ProblemSlotCaseSpecSchema) }),
  z.object({
    mode: z.literal("oi"),
    subtasks: z.array(z.object({
      id: z.number().int().positive(),
      score: z.number(),
      if: z.array(z.number().int().positive()),
      groups: z.array(z.object({
        key: z.string(),
        name: z.string(),
        kind: z.enum(["official", "hack_gate"]),
        score: z.number(),
        type: z.enum(["min", "max", "sum"]),
        cases: z.array(ProblemSlotCaseSpecSchema),
      })),
    })),
  }),
]);

export const JudgeProgramKindSchema = z.enum(["standard", "validator", "classifier", "generator"]);
export const JudgeProgramFixtureSchema = z.object({
  name: z.string(),
  stdin: z.string(),
  expectedExitCode: z.number().int().optional(),
  expectedStdout: z.string().optional(),
  expectedSubtasks: z.array(z.number().int().positive()).optional(),
});
export const JudgeProgramParameterRuleSchema = z.object({
  type: z.enum(["integer", "number", "string", "boolean"]),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
});
const StandardProgramFileNameSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/).refine(value => !value.includes('..') && !new Set(['.', '..', 'main', 'main.c', 'main.cpp', 'main.py', 'stdin', 'stdout', 'stderr', 'checker', 'answer', 'user_out']).has(value.toLowerCase()), '文件名不能是路径或评测沙箱保留名');
export const StandardProgramFileIoSchema = z.object({
  inputFile: StandardProgramFileNameSchema.nullable(),
  outputFile: StandardProgramFileNameSchema.nullable(),
}).refine(value => !(value.inputFile && value.outputFile && value.inputFile === value.outputFile), '输入文件和输出文件不能同名');
export const JudgeProgramProtocolConfigSchema = z.object({
  profiles: z.array(z.object({
    id: z.string(),
    label: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  })).default([{ id: 'default', label: '默认', params: {} }]),
  parameterSchema: z.record(z.string(), JudgeProgramParameterRuleSchema).default({}),
  io: StandardProgramFileIoSchema.optional(),
});
export const JudgeProgramTemplateSummarySchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  kind: JudgeProgramKindSchema,
  language: z.string(),
  protocol: z.string(),
  title: z.string(),
  description: z.string(),
  recommended: z.boolean(),
  protocolHelp: z.array(z.string()),
  fixtureCount: z.number().int().nonnegative(),
  profileCount: z.number().int().nonnegative(),
  hasProtocolConfig: z.boolean(),
  learningNoteCount: z.number().int().nonnegative(),
  requiredChangeCount: z.number().int().nonnegative(),
});
export const JudgeProgramTemplateSchema = JudgeProgramTemplateSummarySchema.omit({
  fixtureCount: true,
  profileCount: true,
  hasProtocolConfig: true,
  learningNoteCount: true,
  requiredChangeCount: true,
}).extend({
  source: z.string(),
  examples: z.array(JudgeProgramFixtureSchema),
  protocolConfig: JudgeProgramProtocolConfigSchema.optional(),
  learningNotes: z.array(z.string()),
  requiredChanges: z.array(z.string()),
});
export const JudgeProgramCatalogSchema = z.object({
  capabilities: z.record(JudgeProgramKindSchema, z.object({
    title: z.string(),
    description: z.string(),
    defaultLanguage: z.string(),
    languages: z.record(z.string(), z.array(z.string())),
    quickProtocol: z.array(z.string()),
  })),
  templates: z.array(JudgeProgramTemplateSummarySchema),
}).passthrough();

export const JudgeProgramDraftSchema = z.object({
  id: z.string(),
  problemId: z.number().int().positive(),
  programId: z.number().int().positive().nullable(),
  userId: z.string(),
  kind: JudgeProgramKindSchema,
  name: z.string(),
  language: z.string(),
  protocol: z.string(),
  templateId: z.string().nullable(),
  templateVersion: z.number().int().positive().nullable(),
  source: z.string(),
  protocolConfig: JudgeProgramProtocolConfigSchema.nullable(),
  fixtures: z.array(JudgeProgramFixtureSchema),
  revision: z.number().int().positive(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
});

export const JudgeProgramVersionSchema = z.object({
  id: z.number().int().positive(),
  programId: z.number().int().positive(),
  problemId: z.string(),
  versionNumber: z.number().int().positive(),
  language: z.string(),
  source: z.string(),
  sourceSha256: z.string(),
  origin: z.string(),
  aiRequestId: z.string().nullable(),
  compileStatus: z.string(),
  compileMessage: z.string().nullable(),
  protocol: z.string(),
  protocolVersion: z.number().int().positive(),
  templateId: z.string().nullable(),
  templateVersion: z.number().int().positive().nullable(),
  lifecycleStatus: z.string(),
  runtimeMetadata: z.unknown().nullable(),
  protocolConfig: z.unknown().nullable(),
  preflightReport: z.unknown().nullable(),
  fixtureSetId: z.number().int().positive().nullable(),
  verifiedAt: DateTimeWireSchema.nullable(),
  activatedAt: DateTimeWireSchema.nullable(),
  createdBy: z.string(),
  createdAt: DateTimeWireSchema,
});

export const JudgeProgramSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  kind: JudgeProgramKindSchema,
  name: z.string(),
  language: z.string(),
  currentVersionId: z.string().nullable(),
  status: z.string(),
  createdBy: z.string(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
  versions: z.array(JudgeProgramVersionSchema).optional(),
});

export const JudgeProgramFixtureSetSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  programId: z.number().int().positive(),
  revision: z.number().int().positive(),
  fixtures: z.array(JudgeProgramFixtureSchema),
  fixtureHash: z.string(),
  createdBy: z.string(),
  createdAt: DateTimeWireSchema,
});

export const JudgeProgramVerificationReportSchema = z.object({
  fixtures: z.array(z.object({
    name: z.string(),
    passed: z.boolean(),
    message: z.string(),
    timeMs: z.number(),
    memoryKb: z.number(),
    stdoutPreview: z.string().optional(),
    stderrPreview: z.string().optional(),
  })).optional(),
  warnings: z.array(z.string()).optional(),
}).passthrough();

export const JudgeProgramVerificationSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  programId: z.number().int().positive(),
  versionId: z.number().int().positive(),
  fixtureSetId: z.number().int().positive(),
  mode: z.enum(["compile", "preflight"]),
  status: z.string(),
  judgeId: z.string().nullable(),
  fencingToken: z.string().nullable(),
  leaseExpiresAt: DateTimeWireSchema.nullable(),
  attemptCount: z.number().int().nonnegative(),
  report: JudgeProgramVerificationReportSchema.nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdBy: z.string(),
  startedAt: DateTimeWireSchema.nullable(),
  finishedAt: DateTimeWireSchema.nullable(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
});

export const JudgeProgramAuditLogSchema = z.object({
  id: z.number().int().positive(),
  programId: z.number().int().positive(),
  versionId: z.number().int().positive().nullable(),
  actorUserId: z.string(),
  action: z.string(),
  metadata: z.unknown().nullable(),
  createdAt: DateTimeWireSchema,
});

export const ProblemPrimaryStandardSwitchInputSchema = z.object({
  programId: z.coerce.number().int().positive(),
  versionId: z.coerce.number().int().positive(),
  expectedRevision: z.number().int().nonnegative(),
});

export const ValidatorSpecSchema = z.object({
  id: z.string(),
  problemId: z.string(),
  versionNumber: z.number().int().positive(),
  spec: z.unknown(),
  specHash: z.string(),
  generatedSource: z.string(),
  templateVersion: z.string(),
  compileStatus: z.string(),
  compileMessage: z.string().nullable(),
  verification: z.unknown().nullable(),
  origin: z.string(),
  aiRequestId: z.string().nullable(),
  programVersionId: z.string().nullable(),
  status: z.string(),
  createdBy: z.string(),
  createdAt: DateTimeWireSchema,
  activatedAt: DateTimeWireSchema.nullable(),
});

const JudgeProgramFixtureInputSchema = JudgeProgramFixtureSchema.extend({
  name: z.string().max(80).optional(),
});
const JudgeProgramSourceInputShape = {
  language: z.string().min(1),
  protocol: z.string().min(1),
  templateId: z.string().optional(),
  templateVersion: z.number().int().positive().optional(),
  source: z.string().min(1).max(262144),
  protocolConfig: JudgeProgramProtocolConfigSchema.optional(),
  fixtures: z.array(JudgeProgramFixtureInputSchema).max(50).optional(),
};
export const JudgeProgramDraftInputSchema = z.object({
  kind: JudgeProgramKindSchema,
  name: z.string().min(1).max(80).optional(),
  programId: z.string().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  ...JudgeProgramSourceInputShape,
});
export const JudgeProgramCreateInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  kind: JudgeProgramKindSchema,
  name: z.string().min(1).max(80).optional(),
  ...JudgeProgramSourceInputShape,
});
export const JudgeProgramVersionCreateInputSchema = z.object({ ...JudgeProgramSourceInputShape, requestId: z.string().uuid().optional() });
export const JudgeProgramFixtureSetInputSchema = z.object({
  fixtures: z.array(JudgeProgramFixtureInputSchema).min(1).max(50),
});
export const JudgeProgramPreflightInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  fixtureSetId: z.string().optional(),
  fixtures: z.array(JudgeProgramFixtureInputSchema).min(1).max(50).optional(),
});
export const JudgeProgramUpdateInputSchema = z.object({
  currentVersionId: z.string().optional(),
  name: z.string().min(1).max(80).optional(),
  status: z.literal("archived").optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
}).refine(value => Object.keys(value).length > 0, { message: "至少提供一项更新" });
export const ValidatorSpecCreateInputSchema = z.object({ spec: z.unknown(), requestId: z.string().uuid().optional() }).refine(
  value => Object.prototype.hasOwnProperty.call(value, "spec"),
  { message: "spec 不能为空" },
);
export const JudgeProgramCreatedSchema = z.object({
  program: JudgeProgramSchema,
  version: JudgeProgramVersionSchema,
});
export const ValidatorSpecMaterializedSchema = JudgeProgramCreatedSchema.extend({
  spec: ValidatorSpecSchema,
  requiresVerification: z.boolean(),
});


export const DataGenerationCaseInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  args: z.array(z.string().max(4096)).max(64).default([]),
  seed: z.string().nullable().optional(),
  inputData: z.string().max(16 * 1024 * 1024).optional(),
  profile: z.string().min(1).max(80).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
export const DataGenerationJobCreateInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  sourceMode: z.enum(["generator", "input"]).default("generator"),
  generatorVersionId: z.string().min(1).optional(),
  standardVersionId: z.string().min(1).optional(),
  validatorVersionId: z.string().min(1).optional(),
  targetRole: z.enum(["official", "hack_gate"]).optional(),
  cases: z.array(DataGenerationCaseInputSchema).min(1).max(50).optional(),
});
export const DataGenerationCaseSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  failureStage: z.string().nullable(),
  message: z.string().nullable(),
  inputPreview: z.string().nullable(),
  outputPreview: z.string().nullable(),
});
export const DataGenerationJobSchema = z.object({
  id: z.string(),
  status: z.string(),
  expectedEvolvingFencingToken: z.number().int().nonnegative().nullable(),
  promotedGraphHash: z.string().nullable(),
  createdAt: DateTimeWireSchema,
});
export const DataGenerationJobDetailSchema = DataGenerationJobSchema.extend({
  cases: z.array(DataGenerationCaseSchema),
  adoption: z.object({ operationId: z.string(), status: z.enum(['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING', 'SUCCEEDED', 'FAILED', 'CANCELLED']), selectedCaseIds: z.array(z.string()) }).nullable().optional(),
  retry: DataGenerationJobCreateInputSchema.nullable().optional(),
});
export const DataGenerationJobPromoteInputSchema = z.object({
  expectedEvolvingFencingToken: z.number().int().nonnegative(),
  caseIds: z.array(z.string().min(1)).max(512).optional(),
  assignments: z.array(z.object({
    caseId: z.string().min(1),
    subtaskId: z.number().int().positive(),
    groupKey: z.string().min(1),
  })).max(2048).optional(),
  overrideReason: z.string().max(1000).optional(),
});

export const CandidatePolicySchema = z.object({
  revision: z.number().int().positive(),
  selectorMode: z.enum(["observe", "auto"]),
  maxHotCandidates: z.number().int().positive(),
  topK: z.number().int().positive(),
});
export const CandidatePolicyUpdateInputSchema = z.object({
  expectedRevision: z.number().int().positive(),
  selectorMode: z.enum(["observe", "auto"]),
  maxHotCandidates: z.number().int().positive(),
  topK: z.number().int().positive(),
});
export const CandidateSubtaskReadinessSchema = z.object({
  subtaskId: z.number().int().positive(),
  caseCount: z.number().int().nonnegative(),
  caseLimit: z.number().int().positive(),
  wrongProgramCount: z.number().int().nonnegative(),
  wrongClusterCount: z.number().int().nonnegative(),
  contributionMode: z.enum(["closed", "limited", "open"]),
  autoSelection: z.boolean(),
  bootstrapAvailable: z.boolean(),
});
export const CandidatePoolItemSchema = z.object({
  id: z.string(),
  source: z.string(),
  targetRole: z.string(),
  status: z.string(),
  evaluationStage: z.string(),
  marginalValue: z.number(),
  affectedSubtaskIds: z.array(z.number().int().positive()),
  contributor: TestdataContributorSchema.nullable().optional(),
  createdAt: DateTimeWireSchema,
});
export const CandidateRetirementSchema = z.object({
  id: z.string(),
  subtaskId: z.number().int().positive(),
  testcaseId: z.string(),
  replacementTestcaseId: z.string().nullable(),
  fromGraphHash: z.string(),
  toGraphHash: z.string(),
  reason: z.string(),
  createdAt: DateTimeWireSchema,
});
export const ProblemCandidatePoolSchema = z.object({
  policy: CandidatePolicySchema,
  activeCount: z.number().int().nonnegative(),
  hotBytes: z.number().nonnegative(),
  subtasks: z.array(CandidateSubtaskReadinessSchema),
  candidates: z.array(CandidatePoolItemSchema),
  retirements: z.array(CandidateRetirementSchema),
});
export const CandidateSelectorDecisionSchema = z.object({
  subtaskId: z.number().int().nonnegative(),
  selected: z.boolean(),
  reason: z.string(),
  retiredTestcaseId: z.string().optional(),
  baselineQuality: z.number(),
  candidateQuality: z.number(),
  qualityGain: z.number(),
  requiredGain: z.number(),
});
export const CandidateSelectorResultSchema = z.object({
  writerId: z.string().optional(),
  promoted: z.boolean(),
  reason: z.string().optional(),
  graphHash: z.string().optional(),
  decisions: z.array(CandidateSelectorDecisionSchema).optional(),
  publishRateLimited: z.boolean().optional(),
});
export const CandidateSelectorPreviewSchema = z.object({
  mode: z.literal("preview"),
  policyRevision: z.number().int().positive(),
  candidates: z.array(z.object({
    id: z.string(),
    source: z.string(),
    status: z.string(),
    marginalValue: z.number(),
    reason: z.string(),
    publishRateLimited: z.boolean().optional(),
    decisions: z.array(CandidateSelectorDecisionSchema).optional(),
  })),
  publishable: z.boolean(),
  note: z.string(),
});
export const CandidateEmergencyPublishInputSchema = z.object({
  candidateId: z.string().min(1),
  reason: z.string().trim().min(10).max(1000),
});
export const WrongCorpusRevisionSchema = z.object({
  revisionNumber: z.number().int().positive(),
  clusterCount: z.number().int().nonnegative(),
  evaluationCount: z.number().int().nonnegative(),
  holdoutCount: z.number().int().nonnegative(),
});
export const WrongCorpusClusterSchema = z.object({
  id: z.string(),
  weight: z.number().int(),
  frequency: z.number().int().nonnegative(),
  partition: z.string(),
});
export const WrongCorpusCategorySchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  weight: z.number().int(),
});
export const ProblemWrongCorpusSchema = z.object({
  revision: WrongCorpusRevisionSchema.nullable(),
  clusters: z.array(WrongCorpusClusterSchema),
  categories: z.array(WrongCorpusCategorySchema),
});
export const WrongCorpusRebuildResultSchema = z.object({
  revisionNumber: z.number().int().positive(),
  samples: z.number().int().nonnegative(),
  clusters: z.number().int().nonnegative(),
  qualityEvaluationJobId: z.string().nullable(),
});

export const AiValidatorResponseSchema = z.object({
  validatorSource: z.string().optional(),
  spec: z.unknown().optional(),
  constraints: z.array(z.string()).optional(),
  eofRules: z.array(z.string()).optional(),
  assumptions: z.array(z.string()).optional(),
  validTests: z.array(z.string()).optional(),
  invalidTests: z.array(z.string()).optional(),
  features: z.array(z.unknown()).optional(),
  subtaskRules: z.array(z.unknown()).optional(),
}).passthrough();

export const AiValidatorRequestSchema = z.object({
  id: z.string(),
  userId: z.string(),
  problemId: z.string(),
  statementId: z.string().nullable(),
  action: z.enum(["validator", "validator_spec"]),
  model: z.string(),
  status: z.string(),
  parentRequestId: z.string().nullable(),
  repairDepth: z.number().int().nonnegative(),
  reservedTokens: z.number().int().nonnegative(),
  promptTokens: z.number().int().nonnegative().nullable(),
  completionTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  response: AiValidatorResponseSchema.nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  compileStatus: z.string().nullable(),
  compileMessage: z.string().nullable(),
  programVersionId: z.string().nullable(),
  createdAt: DateTimeWireSchema,
  startedAt: DateTimeWireSchema.nullable(),
  finishedAt: DateTimeWireSchema.nullable(),
});

export const AiValidatorGenerateInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  statementId: z.string().min(1).optional(),
});
export const AiValidatorSaveInputSchema = z.object({
  programId: z.string().min(1).optional(),
  name: z.string().min(1).max(80).optional(),
});

export const ProblemJudgeModeTransitionInputSchema = z.object({
  requestId: z.string().uuid().optional(),
  targetMode: z.enum(["acm", "oi"]),
  slot: z.enum(["STABLE", "EVOLVING"]),
  expectedFencingToken: z.number().int().nonnegative(),
});

export const ProblemContracts = {
  libraries: defineApiEndpoint({ key: 'problem.libraries.get', method: 'GET', scope: 'context', data: ProblemLibraryDirectorySchema }),
  listPlatformAdmissions: defineApiEndpoint({ key: 'problem.platform-admission.list', method: 'GET', scope: 'platform', query: PlatformProblemAdmissionListQuerySchema, data: paginatedDataSchema(PlatformProblemAdmissionSchema) }),
  listAdmin: defineApiEndpoint({
    key: "problem.admin-list.get",
    method: "GET",
    scope: "platform",
    query: ProblemAdminListQuerySchema,
    data: ProblemAdminListSchema,
  }),
  create: defineApiEndpoint({
    key: "problem.create",
    method: "POST",
    scope: "context",
    body: ProblemCreateInputSchema,
    data: ProblemMutationResultSchema,
  }),
  copyToSchool: defineApiEndpoint({
    key: "problem.copy-to-school",
    method: "POST",
    scope: "context",
    data: ProblemSchoolCopyResultSchema,
  }),
  getEditorDetail: defineApiEndpoint({
    key: "problem.editor-detail.get",
    method: "GET",
    scope: "context",
    data: ProblemEditorDetailSchema,
  }),
  listSubmissions: defineApiEndpoint({
    key: "problem.submissions.list",
    method: "GET",
    scope: "context",
    query: ProblemSubmissionListQuerySchema,
    data: ProblemSubmissionListSchema,
  }),
  getAiUsage: defineApiEndpoint({
    key: "problem.ai-usage.get",
    method: "GET",
    scope: "context",
    data: ProblemAiUsageSchema,
  }),
  translateStatement: defineApiEndpoint({
    key: "problem.statement.translate",
    method: "POST",
    scope: "context",
    body: ProblemAiTranslateInputSchema,
    data: ProblemAiTranslateResultSchema,
  }),
  formatStatement: defineApiEndpoint({
    key: "problem.statement.format",
    method: "POST",
    scope: "context",
    body: ProblemAiFormatInputSchema,
    data: ProblemAiFormatResultSchema,
  }),
  update: defineApiEndpoint({
    key: "problem.update",
    method: "PUT",
    scope: "context",
    body: ProblemEditorMutationSchema,
    data: ProblemMutationResultSchema,
  }),
  getPlatformQualification: defineApiEndpoint({
    key: "problem.platform-qualification.get", method: "GET", scope: "platform",
    data: PlatformProblemQualificationSchema.nullable(),
  }),
  getReleaseWorkbench: defineApiEndpoint({
    key: 'problem.release-workbench.get', method: 'GET', scope: 'context', data: ReleaseWorkbenchSchema,
  }),
  runReleaseQualityCheck: defineApiEndpoint({
    key: 'problem.release-quality-check.run', method: 'POST', scope: 'context',
    body: ReleaseQualityCheckInputSchema, data: ReleaseQualityCheckResultSchema,
  }),
  verifyPlatformQualification: defineApiEndpoint({
    key: "problem.platform-qualification.verify", method: "POST", scope: "platform",
    body: PlatformProblemQualificationInputSchema, data: PlatformProblemQualificationSchema,
  }),
  precheckPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.precheck', method: 'GET', scope: 'context', query: PlatformProblemAdmissionPrecheckQuerySchema, data: PlatformProblemAdmissionPrecheckSchema }),
  createPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.create', method: 'POST', scope: 'context', body: PlatformProblemAdmissionCreateInputSchema, data: PlatformProblemAdmissionSchema }),
  getPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.get', method: 'GET', scope: 'context', data: PlatformProblemAdmissionSchema }),
  submitPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.submit', method: 'POST', scope: 'context', body: PlatformProblemAdmissionSupplementInputSchema, data: PlatformProblemAdmissionSchema }),
  withdrawPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.withdraw', method: 'POST', scope: 'context', body: PlatformProblemAdmissionRevisionInputSchema, data: PlatformProblemAdmissionSchema }),
  reviewPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.review', method: 'POST', scope: 'platform', body: PlatformProblemAdmissionReviewInputSchema, data: PlatformProblemAdmissionSchema }),
  qualifyPlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.qualify', method: 'POST', scope: 'platform', body: PlatformProblemAdmissionRevisionInputSchema, data: PlatformProblemAdmissionSchema }),
  approvePlatformAdmission: defineApiEndpoint({ key: 'problem.platform-admission.approve', method: 'POST', scope: 'platform', body: PlatformProblemAdmissionRevisionInputSchema, data: PlatformProblemAdmissionSchema }),
  archive: defineApiEndpoint({
    key: "problem.archive",
    method: "DELETE",
    scope: "platform",
    body: z.object({}),
    data: z.object({}),
  }),
  listAttachments: defineApiEndpoint({
    key: "problem.attachments.list", method: "GET", scope: "context",
    data: z.array(ProblemAttachmentSchema),
  }),
  deleteAttachment: defineApiEndpoint({
    key: "problem.attachment.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  deleteStatement: defineApiEndpoint({
    key: "problem.statement.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  getHackConfig: defineApiEndpoint({
    key: "problem.hack-config.get", method: "GET", scope: "context",
    data: ProblemHackConfigSchema,
  }),
  saveHackConfig: defineApiEndpoint({
    key: "problem.hack-config.save", method: "PUT", scope: "context",
    body: ProblemHackConfigInputSchema, data: ProblemHackConfigSchema,
  }),
  getContributionReadiness: defineApiEndpoint({
    key: "problem.contribution-readiness.get", method: "GET", scope: "context",
    data: ProblemContributionReadinessSchema,
  }),
  listContributions: defineApiEndpoint({
    key: "problem.contributions.list", method: "GET", scope: "context",
    data: z.array(ProblemContributionTaskSchema),
  }),
  contributeCandidateData: defineApiEndpoint({
    key: "problem.candidate-data.create", method: "POST", scope: "context",
    body: ProblemCandidateDataInputSchema, data: ProblemContributionJobResultSchema,
  }),
  contributeCandidateGenerator: defineApiEndpoint({
    key: "problem.candidate-generator.create", method: "POST", scope: "context",
    body: ProblemCandidateGeneratorInputSchema, data: ProblemContributionJobResultSchema,
  }),
  getContributionTask: defineApiEndpoint({ key: 'problem.contribution.get', method: 'GET', scope: 'context', data: ProblemContributionTaskSchema }),
  listHackAttempts: defineApiEndpoint({
    key: "problem.hack-attempts.list", method: "GET", scope: "context",
    query: ProblemHackAttemptListQuerySchema, data: ProblemHackAttemptListSchema,
  }),
  createHackAttempt: defineApiEndpoint({
    key: "problem.hack-attempt.create", method: "POST", scope: "context",
    body: ProblemHackAttemptInputSchema, data: ProblemHackAttemptSchema,
  }),
  getHackAttempt: defineApiEndpoint({
    key: "problem.hack-attempt.get", method: "GET", scope: "context",
    data: ProblemHackAttemptSchema,
  }),
  retryHackAttempt: defineApiEndpoint({
    key: "problem.hack-attempt.retry", method: "POST", scope: "context",
    body: z.object({}), data: ProblemHackAttemptSchema,
  }),
  getNote: defineApiEndpoint({
    key: "problem.note.get", method: "GET", scope: "context",
    data: ProblemNoteSchema,
  }),
  saveNote: defineApiEndpoint({
    key: "problem.note.save", method: "PUT", scope: "context",
    body: ProblemNoteInputSchema, data: ProblemNoteSchema,
  }),
  getMyContent: defineApiEndpoint({
    key: "problem.my-content.get", method: "GET", scope: "context",
    data: ProblemMyContentSchema,
  }),
  saveMyContent: defineApiEndpoint({
    key: "problem.my-content.save", method: "PUT", scope: "context",
    body: ProblemPersonalContentInputSchema, data: ProblemPersonalContentResultSchema,
  }),
  updateMyContentShares: defineApiEndpoint({
    key: "problem.my-content.shares.update", method: "PUT", scope: "context",
    body: ProblemPersonalContentSharesInputSchema, data: z.object({}),
  }),
  deleteMyContent: defineApiEndpoint({
    key: "problem.my-content.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  listStatementVersions: defineApiEndpoint({
    key: "problem.statement-versions.list", method: "GET", scope: "context",
    query: ProblemStatementVersionListQuerySchema, data: ProblemStatementVersionListSchema,
  }),
  getStatementVersion: defineApiEndpoint({
    key: "problem.statement-version.get", method: "GET", scope: "context",
    data: ProblemStatementVersionSchema,
  }),
  createStatementVersion: defineApiEndpoint({
    key: "problem.statement-version.create", method: "POST", scope: "context",
    body: ProblemStatementVersionCreateInputSchema, data: ProblemStatementVersionSchema,
  }),
  updateStatementVersionContent: defineApiEndpoint({
    key: "problem.statement-version.content.update", method: "PUT", scope: "context",
    body: ProblemStatementVersionContentInputSchema, data: ProblemStatementVersionSchema,
  }),
  updateStatementVersionMetadata: defineApiEndpoint({
    key: "problem.statement-version.metadata.update", method: "PATCH", scope: "context",
    body: ProblemStatementVersionMetadataInputSchema, data: ProblemStatementVersionSchema,
  }),
  deleteStatementVersion: defineApiEndpoint({
    key: "problem.statement-version.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  getJudgeSettings: defineApiEndpoint({
    key: "problem.judge-settings.get",
    method: "GET",
    scope: "context",
    data: ProblemJudgeSettingsSchema,
  }),
  saveJudgeSettings: defineApiEndpoint({
    key: "problem.judge-settings.save",
    method: "PUT",
    scope: "context",
    body: ProblemJudgeSettingsInputSchema,
    data: ProblemSummaryAfterJudgeSaveSchema,
  }),
  listCheckers: defineApiEndpoint({
    key: "problem.checkers.list",
    method: "GET",
    scope: "context",
    data: z.array(ProblemCheckerFileSchema),
  }),
  deleteChecker: defineApiEndpoint({
    key: "problem.checker.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  listTestdata: defineApiEndpoint({
    key: "problem.testdata.list",
    method: "GET",
    scope: "context",
    data: ProblemTestdataSchema,
  }),
  getDataStatus: defineApiEndpoint({
    key: 'problem.data-status.get',
    method: 'GET',
    scope: 'context',
    query: z.object({
      usage: ProblemDataUsageSchema.default('practice'),
      includeLanguages: z.literal('1').optional(),
      activityId: z.coerce.number().int().positive().optional(),
    }).superRefine((value, context) => {
      if (value.usage !== 'practice' && value.activityId === undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['activityId'], message: '活动评测状态必须携带 activityId' })
      }
    }),
    data: ProblemDataStatusSchema,
  }),
  createDataImport: defineApiEndpoint({
    key: 'problem.data-import.create', method: 'POST', scope: 'context',
    body: ProblemDataImportCreateInputSchema, data: ProblemDataOperationSchema,
  }),
  commitDataImport: defineApiEndpoint({
    key: 'problem.data-import.commit', method: 'POST', scope: 'context',
    body: ProblemDataImportCommitInputSchema, data: ProblemDataOperationSchema,
  }),
  getDataOperation: defineApiEndpoint({
    key: 'problem.data-operation.get', method: 'GET', scope: 'context',
    data: ProblemDataOperationSchema,
  }),
  retryDataOperation: defineApiEndpoint({
    key: 'problem.data-operation.retry', method: 'POST', scope: 'context',
    body: ProblemDataOperationRetryInputSchema, data: ProblemDataOperationSchema,
  }),
  createDataExport: defineApiEndpoint({
    key: 'problem.data-export.create', method: 'POST', scope: 'context',
    body: ProblemDataExportCreateInputSchema, data: ProblemDataOperationSchema,
  }),
  deleteTestdata: defineApiEndpoint({
    key: "problem.testdata.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({}),
  }),
  listTestSetSlots: defineApiEndpoint({
    key: "problem.test-set-slots.list",
    method: "GET",
    scope: "context",
    data: ProblemTestSetSlotListSchema,
  }),
  getTestSetWriter: defineApiEndpoint({
    key: 'problem.test-set-writer.get', method: 'GET', scope: 'context',
    data: ProblemTestSetWriterSchema,
  }),
  applyTestdataSelection: defineApiEndpoint({
    key: 'problem.testdata.apply-selection', method: 'PUT', scope: 'context',
    body: z.object({ requestId: z.string().uuid().optional(), slot: z.enum(['STABLE', 'EVOLVING']), expectedFencingToken: z.number().int().nonnegative(), pairs: z.array(ProblemTestGraphPairInputSchema) }),
    data: ProblemTestSetWriterSchema,
  }),
  localJudgeReadiness: defineApiEndpoint({
    key: 'problem.local-judge-readiness', method: 'GET', scope: 'context',
    data: z.object({ ready: z.boolean(), pending: z.boolean(), checks: z.array(z.object({ code: z.string(), passed: z.boolean(), section: z.enum(['judge', 'testdata']), focus: z.string().optional() })) }),
  }),
  getTestSetWriterByRequest: defineApiEndpoint({
    key: 'problem.test-set-writers.request', method: 'GET', scope: 'context',
    query: z.object({ requestId: z.string().uuid() }), data: ProblemTestSetWriterSchema.nullable(),
  }),
  getTestSetPromotionJob: defineApiEndpoint({
    key: 'problem.test-set-promotion-jobs.get', method: 'GET', scope: 'context', data: ProblemTestSetPromotionJobSchema,
  }),
  listTestSetPromotionJobs: defineApiEndpoint({
    key: "problem.test-set-promotion-jobs.list", method: "GET", scope: "context",
    data: z.object({ jobs: z.array(ProblemTestSetPromotionJobSchema) }),
  }),
  captureTestSetPromotion: defineApiEndpoint({
    key: "problem.test-set-promotion-jobs.capture", method: "POST", scope: "context",
    body: z.object({ requestId: z.string().uuid() }), data: ProblemTestSetPromotionCaptureSchema,
  }),
  completeTestSetPromotion: defineApiEndpoint({
    key: "problem.test-set-promotion-jobs.complete", method: "POST", scope: "context",
    body: ProblemTestSetPromotionCompleteInputSchema, data: ProblemTestSetWriterSchema,
  }),
  getTestGraph: defineApiEndpoint({
    key: "problem.test-graph.get",
    method: "GET",
    scope: "context",
    query: z.object({ slot: z.enum(['STABLE', 'EVOLVING']).optional() }),
    data: ProblemTestGraphWorkspaceSchema,
  }),
  saveTestGraph: defineApiEndpoint({
    key: "problem.test-graph.save",
    method: "PUT",
    scope: "context",
    body: ProblemTestGraphSaveInputSchema,
    data: ProblemTestGraphWorkspaceSchema,
  }),
  registerTestGraphTestcases: defineApiEndpoint({
    key: "problem.test-graph.testcases.register",
    method: "POST",
    scope: "context",
    body: ProblemTestGraphRegisterInputSchema,
    data: ProblemTestGraphWorkspaceSchema,
  }),
  setTestcaseProtection: defineApiEndpoint({
    key: "problem.test-graph.testcase.protection",
    method: "PATCH",
    scope: "context",
    body: ProblemTestcaseProtectionInputSchema,
    data: ProblemTestcaseProtectionResultSchema,
  }),
  listJudgeProgramTemplates: defineApiEndpoint({
    key: "judge-program.templates.list",
    method: "GET",
    scope: "account",
    data: JudgeProgramCatalogSchema,
  }),
  getJudgeProgramTemplate: defineApiEndpoint({
    key: "judge-program.template.get",
    method: "GET",
    scope: "account",
    data: JudgeProgramTemplateSchema,
  }),
  listJudgeProgramDrafts: defineApiEndpoint({
    key: "judge-program.drafts.list", method: "GET", scope: "context",
    data: z.array(JudgeProgramDraftSchema),
  }),
  saveJudgeProgramDraft: defineApiEndpoint({
    key: "judge-program.draft.save", method: "POST", scope: "context",
    body: JudgeProgramDraftInputSchema, data: JudgeProgramDraftSchema,
  }),
  updateJudgeProgramDraft: defineApiEndpoint({
    key: "judge-program.draft.update", method: "PATCH", scope: "context",
    body: JudgeProgramDraftInputSchema, data: JudgeProgramDraftSchema,
  }),
  deleteJudgeProgramDraft: defineApiEndpoint({
    key: "judge-program.draft.delete", method: "DELETE", scope: "context",
    body: z.object({}), data: z.object({ deleted: z.literal(true) }),
  }),
  listJudgePrograms: defineApiEndpoint({
    key: "judge-program.list", method: "GET", scope: "context",
    query: z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20), programId: z.coerce.number().int().positive().optional() }),
    data: z.array(JudgeProgramSchema.extend({ versions: z.array(JudgeProgramVersionSchema), versionPage: z.number(), versionPageSize: z.number(), versionTotal: z.number() })),
  }),
  listJudgeProgramAuditLogs: defineApiEndpoint({
    key: "judge-program.audit-logs.list", method: "GET", scope: "context",
    data: z.array(JudgeProgramAuditLogSchema),
  }),
  createJudgeProgram: defineApiEndpoint({
    key: "judge-program.create", method: "POST", scope: "context",
    body: JudgeProgramCreateInputSchema, data: JudgeProgramCreatedSchema,
  }),
  createJudgeProgramVersion: defineApiEndpoint({
    key: "judge-program.version.create", method: "POST", scope: "context",
    body: JudgeProgramVersionCreateInputSchema, data: JudgeProgramVersionSchema,
  }),
  cloneJudgeProgramVersion: defineApiEndpoint({
    key: "judge-program.version.clone", method: "POST", scope: "context",
    body: z.object({ requestId: z.string().uuid().optional() }), data: JudgeProgramCreatedSchema,
  }),
  createJudgeProgramFixtureSet: defineApiEndpoint({
    key: "judge-program.fixture-set.create", method: "POST", scope: "context",
    body: JudgeProgramFixtureSetInputSchema, data: JudgeProgramFixtureSetSchema,
  }),
  listJudgeProgramFixtureSets: defineApiEndpoint({
    key: "judge-program.fixture-sets.list", method: "GET", scope: "context",
    data: z.array(JudgeProgramFixtureSetSchema),
  }),
  compileJudgeProgramVersion: defineApiEndpoint({
    key: "judge-program.version.compile", method: "POST", scope: "context",
    body: z.object({ requestId: z.string().uuid().optional() }), data: JudgeProgramVerificationSchema,
  }),
  preflightJudgeProgramVersion: defineApiEndpoint({
    key: "judge-program.version.preflight", method: "POST", scope: "context",
    body: JudgeProgramPreflightInputSchema, data: JudgeProgramVerificationSchema,
  }),
  getJudgeProgramVerification: defineApiEndpoint({
    key: "judge-program.version.verification", method: "GET", scope: "context",
    query: z.object({ requestId: z.string().uuid().optional() }),
    data: z.array(JudgeProgramVerificationSchema),
  }),
  updateJudgeProgram: defineApiEndpoint({
    key: "judge-program.update", method: "PATCH", scope: "context",
    body: JudgeProgramUpdateInputSchema, data: JudgeProgramSchema,
  }),
  switchPrimaryStandard: defineApiEndpoint({
    key: "judge-program.primary-standard.switch", method: "POST", scope: "context",
    body: ProblemPrimaryStandardSwitchInputSchema, data: JudgeProgramSchema,
  }),
  createValidatorSpec: defineApiEndpoint({
    key: "validator-spec.create", method: "POST", scope: "context",
    body: ValidatorSpecCreateInputSchema, data: ValidatorSpecSchema,
  }),
  listValidatorSpecs: defineApiEndpoint({
    key: "validator-spec.list", method: "GET", scope: "context",
    data: z.array(ValidatorSpecSchema),
  }),
  activateValidatorSpec: defineApiEndpoint({
    key: "validator-spec.activate", method: "POST", scope: "context",
    body: z.object({}), data: ValidatorSpecMaterializedSchema,
  }),
  materializeValidatorSpec: defineApiEndpoint({
    key: "validator-spec.materialize", method: "POST", scope: "context",
    body: z.object({}), data: ValidatorSpecMaterializedSchema,
  }),


  getCandidatePool: defineApiEndpoint({
    key: "problem.candidate-pool.get", method: "GET", scope: "context",
    data: ProblemCandidatePoolSchema,
  }),
  updateCandidatePolicy: defineApiEndpoint({
    key: "problem.candidate-policy.update", method: "PUT", scope: "context",
    body: CandidatePolicyUpdateInputSchema, data: CandidatePolicySchema,
  }),
  previewCandidateSelector: defineApiEndpoint({
    key: "problem.candidate-selector.preview", method: "POST", scope: "context",
    body: z.object({}), data: CandidateSelectorPreviewSchema,
  }),
  emergencyPublishCandidate: defineApiEndpoint({
    key: "problem.candidate-selector.emergency-publish", method: "POST", scope: "context",
    body: CandidateEmergencyPublishInputSchema, data: CandidateSelectorResultSchema,
  }),
  getWrongCorpus: defineApiEndpoint({
    key: "problem.wrong-corpus.get", method: "GET", scope: "context",
    data: ProblemWrongCorpusSchema,
  }),
  rebuildWrongCorpus: defineApiEndpoint({
    key: "problem.wrong-corpus.rebuild", method: "POST", scope: "context",
    body: z.object({}), data: WrongCorpusRebuildResultSchema,
  }),

  listDataGenerationJobs: defineApiEndpoint({
    key: "problem.data-generation.list", method: "GET", scope: "context",
    data: z.array(DataGenerationJobSchema),
  }),
  createDataGenerationJob: defineApiEndpoint({
    key: "problem.data-generation.create", method: "POST", scope: "context",
    body: DataGenerationJobCreateInputSchema, data: DataGenerationJobSchema,
  }),
  getDataGenerationJob: defineApiEndpoint({
    key: "problem.data-generation.get", method: "GET", scope: "context",
    data: DataGenerationJobDetailSchema,
  }),
  cancelDataGenerationJob: defineApiEndpoint({
    key: "problem.data-generation.cancel", method: "POST", scope: "context",
    body: z.object({}), data: z.object({ cancelled: z.literal(true) }),
  }),
  promoteDataGenerationJob: defineApiEndpoint({
    key: "problem.data-generation.promote", method: "POST", scope: "context",
    body: DataGenerationJobPromoteInputSchema, data: ProblemTestSetWriterSchema,
  }),

  generateAiValidator: defineApiEndpoint({
    key: "problem.ai-validator.generate", method: "POST", scope: "context",
    body: AiValidatorGenerateInputSchema, data: AiValidatorRequestSchema,
  }),
  repairAiValidator: defineApiEndpoint({
    key: "problem.ai-validator.repair", method: "POST", scope: "context",
    body: z.object({ requestId: z.string().uuid().optional() }), data: AiValidatorRequestSchema,
  }),
  getAiValidatorRequest: defineApiEndpoint({
    key: "problem.ai-validator.get", method: "GET", scope: "context",
    data: AiValidatorRequestSchema,
  }),
  saveAiValidator: defineApiEndpoint({
    key: "problem.ai-validator.save", method: "POST", scope: "context",
    body: AiValidatorSaveInputSchema, data: JudgeProgramVersionSchema,
  }),
  generateAiValidatorSpec: defineApiEndpoint({
    key: "problem.ai-validator-spec.generate", method: "POST", scope: "context",
    body: AiValidatorGenerateInputSchema, data: AiValidatorRequestSchema,
  }),
  saveAiValidatorSpec: defineApiEndpoint({
    key: "problem.ai-validator-spec.save", method: "POST", scope: "context",
    body: z.object({}), data: ValidatorSpecSchema,
  }),

  transitionJudgeMode: defineApiEndpoint({
    key: "problem.judge-mode.transition",
    method: "POST",
    scope: "context",
    body: ProblemJudgeModeTransitionInputSchema,
    data: ProblemTestSetWriterSchema,
  }),
  updateVisibility: defineApiEndpoint({
    key: "problem.visibility.update",
    method: "PATCH",
    scope: "context",
    body: ProblemVisibilityUpdateInputSchema,
    data: ProblemVisibilityUpdateResultSchema,
  }),
  listAccessGrants: defineApiEndpoint({
    key: "problem.access-grants.list",
    method: "GET",
    scope: "context",
    data: ProblemAccessGrantListSchema,
  }),
  grantAccess: defineApiEndpoint({
    key: "problem.access-grants.grant",
    method: "POST",
    scope: "context",
    body: ProblemAccessGrantCreateInputSchema,
    data: ProblemAccessGrantItemSchema,
  }),
  revokeAccess: defineApiEndpoint({
    key: "problem.access-grants.revoke",
    method: "DELETE",
    scope: "context",
    data: z.object({ revoked: z.literal(true) }),
  }),
} as const;

export type ProblemJudgeConfig = z.infer<typeof ProblemJudgeConfigSchema>;
export type ProblemJudgeSubtask = z.infer<typeof ProblemJudgeSubtaskSchema>;
export type ProblemJudgeSettingsInput = z.infer<
  typeof ProblemJudgeSettingsInputSchema
>;
export type ProblemCheckerFile = z.infer<typeof ProblemCheckerFileSchema>;
export type ProblemTestdataFile = z.infer<typeof ProblemTestdataFileSchema>;
export type ProblemTestCasePair = z.infer<typeof ProblemTestCasePairSchema>;
export type ProblemEditorMutation = z.infer<typeof ProblemEditorMutationSchema>;
export type ProblemCreateInput = z.infer<typeof ProblemCreateInputSchema>;
export type ProblemEditorDetail = z.infer<typeof ProblemEditorDetailSchema>;
export type ProblemAdminListItem = z.infer<typeof ProblemAdminListItemSchema>;
export type ProblemAttachment = z.infer<typeof ProblemAttachmentSchema>;
export type ProblemSubmissionListItem = z.infer<typeof ProblemSubmissionListItemSchema>;
export type ProblemSubmissionList = z.infer<typeof ProblemSubmissionListSchema>;
export type ProblemAiUsage = z.infer<typeof ProblemAiUsageSchema>;
export type ProblemAiTranslateInput = z.infer<typeof ProblemAiTranslateInputSchema>;
export type ProblemAiFormatInput = z.infer<typeof ProblemAiFormatInputSchema>;
export type ProblemContributionReadiness = z.infer<typeof ProblemContributionReadinessSchema>;
export type ProblemContributionTask = z.infer<typeof ProblemContributionTaskSchema>;
export type ProblemCandidateDataInput = z.infer<typeof ProblemCandidateDataInputSchema>;
export type ProblemCandidateGeneratorInput = z.infer<typeof ProblemCandidateGeneratorInputSchema>;
export type ProblemHackAttempt = z.infer<typeof ProblemHackAttemptSchema>;
export type ProblemHackAttemptInput = z.infer<typeof ProblemHackAttemptInputSchema>;
export type ProblemHackConfig = z.infer<typeof ProblemHackConfigSchema>;
export type ProblemHackConfigInput = z.infer<typeof ProblemHackConfigInputSchema>;
export type ProblemPersonalContent = z.infer<typeof ProblemPersonalContentSchema>;
export type ProblemPersonalContentKind = z.infer<typeof ProblemPersonalContentKindSchema>;
export type ProblemPersonalContentInput = z.infer<typeof ProblemPersonalContentInputSchema>;
export type ProblemMyContent = z.infer<typeof ProblemMyContentSchema>;
export type ProblemStatementVersion = z.infer<typeof ProblemStatementVersionSchema>;
export type ProblemStatementVersionList = z.infer<typeof ProblemStatementVersionListSchema>;
export type ProblemStatementVersionCreateInput = z.infer<typeof ProblemStatementVersionCreateInputSchema>;
export type ProblemStatementVersionContentInput = z.infer<typeof ProblemStatementVersionContentInputSchema>;
export type ProblemStatementVersionMetadataInput = z.infer<typeof ProblemStatementVersionMetadataInputSchema>;
export type ProblemTestGraphWorkspace = z.infer<typeof ProblemTestGraphWorkspaceSchema>;
export type ProblemTestGraphSubtask = z.infer<typeof ProblemTestGraphSubtaskSchema>;
export type ProblemTestGraphSaveInput = z.infer<typeof ProblemTestGraphSaveInputSchema>;
export type ProblemTestGraphPairInput = z.infer<typeof ProblemTestGraphPairInputSchema>;
export type ProblemTestSetSlot = z.infer<typeof ProblemTestSetSlotSchema>;
export type ProblemTestSetWriter = z.infer<typeof ProblemTestSetWriterSchema>;
export type JudgeProgramKind = z.infer<typeof JudgeProgramKindSchema>;
export type JudgeProgramFixture = z.infer<typeof JudgeProgramFixtureSchema>;
export type JudgeProgramParameterRule = z.infer<typeof JudgeProgramParameterRuleSchema>;
export type JudgeProgramProtocolConfig = z.infer<typeof JudgeProgramProtocolConfigSchema>;
export type JudgeProgramTemplateSummary = z.infer<typeof JudgeProgramTemplateSummarySchema>;
export type JudgeProgramTemplate = z.infer<typeof JudgeProgramTemplateSchema>;
export type JudgeProgramCatalog = z.infer<typeof JudgeProgramCatalogSchema>;
export type JudgeProgramDraft = z.infer<typeof JudgeProgramDraftSchema>;
export type JudgeProgramVersion = z.infer<typeof JudgeProgramVersionSchema>;
export type JudgeProgram = z.infer<typeof JudgeProgramSchema>;
export type JudgeProgramFixtureSet = z.infer<typeof JudgeProgramFixtureSetSchema>;
export type JudgeProgramVerification = z.infer<typeof JudgeProgramVerificationSchema>;
export type JudgeProgramAuditLog = z.infer<typeof JudgeProgramAuditLogSchema>;
export type ValidatorSpec = z.infer<typeof ValidatorSpecSchema>;
export type AiValidatorRequest = z.infer<typeof AiValidatorRequestSchema>;
export type DataGenerationJob = z.infer<typeof DataGenerationJobSchema>;
export type DataGenerationJobDetail = z.infer<typeof DataGenerationJobDetailSchema>;
export type ProblemCandidatePool = z.infer<typeof ProblemCandidatePoolSchema>;
export type CandidateSelectorPreview = z.infer<typeof CandidateSelectorPreviewSchema>;
export type ProblemWrongCorpus = z.infer<typeof ProblemWrongCorpusSchema>;
export type ProblemVisibility = z.infer<typeof ProblemVisibilitySchema>;
export type ProblemVisibilityUpdateResult = z.infer<typeof ProblemVisibilityUpdateResultSchema>;
export type ProblemAccessGrantItem = z.infer<typeof ProblemAccessGrantItemSchema>;
export type ProblemAccessGrantList = z.infer<typeof ProblemAccessGrantListSchema>;
