import {
  ProblemContracts,
  type ProblemJudgeSettingsInput,
  type EndpointBody,
} from "@oi-manager/contracts";
import { apiClient } from "@/lib/apiClient";

const problemPath = (problemId: string) =>
  `/api/problems/${encodeURIComponent(problemId)}`;

export const getProblemJudgeSettings = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.getJudgeSettings,
    `${problemPath(problemId)}/judge-config`,
  );

export const saveProblemJudgeSettings = (
  problemId: string,
  body: ProblemJudgeSettingsInput,
) =>
  apiClient.mutateContract(
    ProblemContracts.saveJudgeSettings,
    `${problemPath(problemId)}/judge-config`,
    body,
  );

export const listProblemCheckers = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listCheckers,
    `${problemPath(problemId)}/checker`,
  );

export const uploadProblemChecker = (problemId: string, file: File) => {
  const form = new FormData(); form.append("file", file);
  return apiClient.postFile(`${problemPath(problemId)}/checker`, form, { timeout: 120_000 });
};

export const deleteProblemChecker = (problemId: string, checkerId: string) =>
  apiClient.mutateContract(
    ProblemContracts.deleteChecker,
    `${problemPath(problemId)}/checker/${encodeURIComponent(checkerId)}`,
    {},
  );

export const listProblemTestdata = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listTestdata,
    `${problemPath(problemId)}/testdata`,
  );

export const listProblemTestSetSlots = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listTestSetSlots,
    `${problemPath(problemId)}/test-set-slots`,
  );

export const getProblemLocalJudgeReadiness = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.localJudgeReadiness, `${problemPath(problemId)}/local-judge-readiness`);

export const getProblemReleaseWorkbench = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.getReleaseWorkbench, `${problemPath(problemId)}/release-workbench`);

export const runProblemReleaseQualityCheck = (problemId: string, mode: 'basic' | 'advanced' | 'auto' = 'auto') =>
  apiClient.mutateContract(
    ProblemContracts.runReleaseQualityCheck,
    `${problemPath(problemId)}/release-quality-check`,
    { mode },
  );

export const getPlatformProblemQualification = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.getPlatformQualification, `${problemPath(problemId)}/platform-qualification`);

export const verifyPlatformProblemQualification = (problemId: string, expectedRevision?: number, hackProbe?: { validInput: string; invalidInput: string; wrongSource: string; wrongLanguage: 'cpp14' | 'cpp17' | 'python3' }) =>
  apiClient.mutateContract(ProblemContracts.verifyPlatformQualification, `${problemPath(problemId)}/platform-qualification/verify`, { ...(expectedRevision === undefined ? {} : { expectedRevision }), ...(hackProbe ? { hackProbe } : {}) });

export const getProblemTestSetWriterByRequest = (problemId: string, requestId: string) =>
  apiClient.queryContract(ProblemContracts.getTestSetWriterByRequest, `${problemPath(problemId)}/test-set-writers?requestId=${encodeURIComponent(requestId)}`);

export const getProblemTestSetWriter = (problemId: string, writerId: string) =>
  apiClient.queryContract(ProblemContracts.getTestSetWriter, `${problemPath(problemId)}/test-set-writers/${encodeURIComponent(writerId)}`);

export const transitionProblemJudgeMode = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.transitionJudgeMode>,
) =>
  apiClient.mutateContract(
    ProblemContracts.transitionJudgeMode,
    `${problemPath(problemId)}/judge-mode-transition`,
    body,
  );
