/**
 * Built-in privacy-preserving feedback and bug-report URL generator.
 *
 * Redacts local filesystem paths and common token/secret shapes before
 * constructing prefilled GitHub issue URLs matching \`.github/ISSUE_TEMPLATE/*.yml\`.
 *
 * @packageDocumentation
 */

const REPO_ISSUES_BASE = "https://github.com/ShatteredSovereign/sovereign-rag/issues/new";

/** Feedback template kind matching \`.github/ISSUE_TEMPLATE/*.yml\`. */
export type FeedbackKind = "bug" | "feature";

/** Input options for generating a redacted feedback URL. */
export interface FeedbackInput {
  /** Issue template kind. Default: \`bug\`. */
  kind?: FeedbackKind;
  /** Short issue title. */
  title?: string;
  /** Summary or description text (redacted automatically). */
  summary?: string;
  /** Optional reproduction steps (redacted automatically). */
  repro?: string;
  /** Package version string. */
  version: string;
}

/** Redact local home/user paths and common API key/token shapes from text. */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, "<USER_HOME>")
    .replace(/\/(?:Users|home)\/[^/\s"']+/g, "<USER_HOME>")
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, "<REDACTED_TOKEN>")
    .replace(/\b(?:sk|pk|xai|AIza)[-_A-Za-z0-9]{12,}\b/g, "<REDACTED_TOKEN>")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi, "Bearer <REDACTED_TOKEN>");
}

/** Build a prefilled GitHub issue URL matching \`.github/ISSUE_TEMPLATE/*.yml\`. */
export function buildFeedbackUrl(input: FeedbackInput): string {
  const kind = input.kind ?? "bug";
  const template = kind === "feature" ? "feature_request.yml" : "bug_report.yml";
  const params = new URLSearchParams();
  params.set("template", template);
  if (input.title) params.set("title", redactSensitiveText(input.title));
  if (input.summary) params.set("summary", redactSensitiveText(input.summary));
  if (kind === "bug" && input.repro) params.set("repro", redactSensitiveText(input.repro));
  if (kind === "bug") {
    params.set("environment", "sovereign-rag " + input.version + " | node " + process.version + " | " + process.platform);
  }
  return REPO_ISSUES_BASE + "?" + params.toString();
}
