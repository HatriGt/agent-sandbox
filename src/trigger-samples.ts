/**
 * Sample payloads for the automation editor's live preview.
 *
 * A new automation has received nothing, so its template used to preview as hollow prose
 * ("Review PR # "" in () by ."). The editor now previews against a realistic sample of the event
 * the draft listens for, until the first real payload replaces it. PURE — no I/O — and only ever
 * used by the preview route: a sample never starts a run.
 */
import { ALERT_PRESETS, PRESET_LABEL, type AlertPreset } from "./alert-presets.js";
import type { GithubEvent, TriggerKind, WatchEvent } from "./triggers.js";

export interface SampleResult {
  /** The payload to render the template against (what a webhook / poll would have delivered). */
  payload: unknown;
  /** Extra template roots (a chain's `parent`). */
  extra: Record<string, unknown>;
  /** "PR opened", "Sentry alert", … — the editor's caption. */
  label: string;
}

export interface SampleSpec {
  event?: GithubEvent;
  label?: string;
  command?: string;
  watch?: WatchEvent[];
  branch?: string;
  preset?: AlertPreset;
}

const REPO = "octocat/hello-world";
const user = (login: string) => ({ login, html_url: `https://github.com/${login}`, type: "User" });
const repository = {
  full_name: REPO,
  name: "hello-world",
  html_url: `https://github.com/${REPO}`,
  default_branch: "main",
  private: false,
  owner: user("octocat"),
};
const sender = user("monalisa");

const pull_request = (over: Record<string, unknown> = {}) => ({
  number: 42,
  title: "Add a retry to the nightly sync job",
  html_url: `https://github.com/${REPO}/pull/42`,
  state: "open",
  draft: false,
  merged: false,
  body: "The sync job gives up on the first network error. This retries three times with backoff and logs each attempt.",
  user: sender,
  head: { ref: "fix/sync-retry", sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678" },
  base: { ref: "main" },
  labels: [{ name: "bug" }],
  additions: 48,
  deletions: 6,
  changed_files: 3,
  ...over,
});

const issue = (over: Record<string, unknown> = {}) => ({
  number: 17,
  title: "Nightly sync job fails on a transient network error",
  html_url: `https://github.com/${REPO}/issues/17`,
  state: "open",
  body: "Since Tuesday the 02:00 sync fails about once a week with ECONNRESET and never retries.",
  user: sender,
  labels: [{ name: "bug" }],
  ...over,
});

const comment = (body: string, over: Record<string, unknown> = {}) => ({
  body,
  html_url: `https://github.com/${REPO}/issues/17#issuecomment-1`,
  user: sender,
  created_at: "2026-01-14T09:30:00Z",
  ...over,
});

const EVENT_LABEL: Record<GithubEvent, string> = { issue_labeled: "Issue labelled event", issue_comment: "Comment command event", pr_opened: "PR opened event" };
const WATCH_LABEL: Record<WatchEvent, string> = {
  pr_opened: "PR opened event",
  pr_pushed: "PR pushed event",
  pr_ready: "PR ready for review event",
  pr_merged: "PR merged event",
  pr_closed: "PR closed event",
  pr_reopened: "PR reopened event",
  issue_opened: "Issue opened event",
  issue_closed: "Issue closed event",
  issue_reopened: "Issue reopened event",
  issue_labeled: "Issue labelled event",
  comment_created: "New comment event",
  review_comment_created: "New review comment event",
  push: "Push event",
  run_failed: "Workflow run failed event",
  run_succeeded: "Workflow run succeeded event",
  release_published: "Release published event",
};

function githubSample(spec: SampleSpec): SampleResult {
  const event: GithubEvent = spec.event ?? "pr_opened";
  const label = EVENT_LABEL[event];
  switch (event) {
    case "issue_labeled": {
      const name = spec.label || "agent";
      return { label, extra: {}, payload: { action: "labeled", issue: issue({ labels: [{ name: "bug" }, { name }] }), label: { name }, repository, sender } };
    }
    case "issue_comment": {
      const cmd = spec.command || "/agent";
      return { label, extra: {}, payload: { action: "created", comment: comment(`${cmd} add a retry with backoff and a test for it`), issue: issue(), repository, sender } };
    }
    default:
      return { label, extra: {}, payload: { action: "opened", pull_request: pull_request(), repository, sender } };
  }
}

function watchSample(spec: SampleSpec): SampleResult {
  const event: WatchEvent = spec.watch?.[0] ?? "pr_opened";
  const label = WATCH_LABEL[event];
  const branch = spec.branch || "main";
  const done = (payload: Record<string, unknown>): SampleResult => ({ label, extra: {}, payload: { ...payload, repository, asb_event: event } });
  switch (event) {
    case "pr_pushed":
      return done({ action: "synchronize", pull_request: pull_request(), sender });
    case "pr_ready":
      return done({ action: "ready_for_review", pull_request: pull_request(), sender });
    case "pr_merged":
      return done({ action: "closed", pull_request: pull_request({ state: "closed", merged: true, merged_at: "2026-01-14T10:02:00Z" }), sender });
    case "pr_closed":
      return done({ action: "closed", pull_request: pull_request({ state: "closed" }), sender });
    case "pr_reopened":
      return done({ action: "reopened", pull_request: pull_request(), sender });
    case "issue_opened":
      return done({ action: "opened", issue: issue(), sender });
    case "issue_closed":
      return done({ action: "closed", issue: issue({ state: "closed" }), sender });
    case "issue_reopened":
      return done({ action: "reopened", issue: issue(), sender });
    case "issue_labeled": {
      const name = spec.label || "agent";
      return done({ action: "labeled", issue: issue({ labels: [{ name: "bug" }, { name }] }), label: { name }, sender });
    }
    case "comment_created":
      return done({ action: "created", comment: comment("Still happening on main as of this morning. The retry in #42 should cover it."), issue: issue(), sender });
    case "review_comment_created": {
      const pr = pull_request();
      return done({
        action: "created",
        comment: comment("Three retries with a fixed 1 s wait will still fail on a slow link. Make the wait grow.", {
          html_url: `https://github.com/${REPO}/pull/42#discussion_r1`,
          path: "src/sync.ts",
          line: 58,
        }),
        pull_request: pr,
        issue: { ...pr, pull_request: pr },
        sender,
      });
    }
    case "push":
      return done({
        ref: `refs/heads/${branch}`,
        before: "9f8e7d6c5b4a30211f0e9d8c7b6a59483726150f",
        after: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
        head_commit: { id: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", message: "sync: retry transient network errors (#42)", author: { name: "Mona Lisa", username: "monalisa" } },
        sender,
      });
    case "run_failed":
    case "run_succeeded": {
      const ok = event === "run_succeeded";
      return done({
        action: "completed",
        workflow_run: {
          name: "CI",
          run_number: 318,
          conclusion: ok ? "success" : "failure",
          status: "completed",
          head_branch: spec.branch || "fix/sync-retry",
          head_sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
          html_url: `https://github.com/${REPO}/actions/runs/318`,
          event: "pull_request",
          actor: sender,
        },
        sender,
      });
    }
    case "release_published":
      return done({
        action: "published",
        release: { tag_name: "v1.4.0", name: "v1.4.0", html_url: `https://github.com/${REPO}/releases/tag/v1.4.0`, body: "- Retry transient network errors in the nightly sync (#42)", draft: false, prerelease: false, author: sender },
        sender,
      });
    default:
      return done({ action: "opened", pull_request: pull_request(), sender });
  }
}

function webhookSample(spec: SampleSpec): SampleResult {
  const preset = spec.preset && ALERT_PRESETS.includes(spec.preset) ? spec.preset : undefined;
  if (!preset) {
    return {
      label: "webhook payload",
      extra: {},
      payload: { event: "deploy.finished", service: "api", environment: "production", status: "failed", version: "1.4.0", url: "https://example.com/deploys/1234" },
    };
  }
  const source = PRESET_LABEL[preset];
  const url = preset === "sentry" ? "https://sentry.io/organizations/acme/issues/4321/" : preset === "datadog" ? "https://app.datadoghq.com/monitors/98765" : "https://acme.pagerduty.com/incidents/P1234";
  return {
    label: `${source} alert`,
    extra: {},
    payload: {
      asb_alert: {
        source,
        title: preset === "pagerduty" ? "High error rate on api" : "TypeError: Cannot read properties of undefined (reading 'retry')",
        severity: preset === "datadog" ? "critical" : preset === "pagerduty" ? "high" : "error",
        service: "api",
        url,
        status: "triggered",
        message: preset === "sentry" ? "src/sync.ts in runSync at line 58 — 14 events in the last hour, 3 users affected" : "Error rate above 5 % for 10 minutes (currently 8.2 %)",
        fingerprint: "sample-4321",
      },
    },
  };
}

function chainSample(): SampleResult {
  return {
    label: "finished parent run",
    extra: {
      parent: {
        box: "run-7f3a2c",
        headline: "Opened PR #42: add a retry to the nightly sync job",
        state: "done",
        task: "Find why the nightly sync job gives up on a transient network error and fix it on a branch.",
      },
    },
    payload: {},
  };
}

/** The sample for a draft of this kind, or undefined when the kind has no event payload (a schedule). */
export function samplePayload(kind: TriggerKind, spec: SampleSpec = {}): SampleResult | undefined {
  switch (kind) {
    case "github":
      return githubSample(spec);
    case "watch":
      return watchSample(spec);
    case "webhook":
      return webhookSample(spec);
    case "chain":
      return chainSample();
    default:
      return undefined;
  }
}

/** Read the sample-relevant part of an untrusted spec (the editor's draft, unsaved). */
export function sampleSpecOf(raw: unknown): SampleSpec {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (k: string, max = 120) => (typeof s[k] === "string" ? (s[k] as string).slice(0, max) : undefined);
  const watch = Array.isArray(s.watch) ? (s.watch.filter((w) => typeof w === "string") as WatchEvent[]) : undefined;
  return {
    event: str("event") as GithubEvent | undefined,
    label: str("label"),
    command: str("command"),
    watch: watch && watch.length ? watch : undefined,
    branch: str("branch"),
    preset: str("preset") as AlertPreset | undefined,
  };
}
