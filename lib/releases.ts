import { measure } from "./azure-monitor";
import { REPOSITORY } from "./constants";

/** What GitHub says about the last releases. The repository is public, so no sign-in is needed. */

export const RELEASES_URL = `https://github.com/${REPOSITORY}/actions/workflows/deploy.yml`;

export type Outcome = "success" | "failure" | "running" | "skipped";

export interface Release {
  title: string;
  commit: string;
  at: string;
  seconds: number;
  outcome: Outcome;
  url: string;
}

interface Run {
  id: number;
  display_title: string;
  head_sha: string;
  created_at: string;
  updated_at: string;
  event: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}

interface Job {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string;
  completed_at: string | null;
}

const outcomeOf = ({ status, conclusion }: Pick<Run, "status" | "conclusion">): Outcome =>
  status !== "completed" ? "running" : conclusion === "success" ? "success" : conclusion === "skipped" ? "skipped" : "failure";

const secondsBetween = (from: string, to: string | null) =>
  Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000));

async function github<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${REPOSITORY}${path}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": REPOSITORY },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 403 || res.status === 429) throw new Error("GitHub asked to wait. Try again in an hour.");
  if (!res.ok) throw new Error(`GitHub answered with an error (${res.status}).`);
  return res.json();
}

export const getReleases = () =>
  measure("releases", 5, async () => {
    const { workflow_runs } = await github<{ workflow_runs: Run[] }>("/actions/workflows/deploy.yml/runs?event=push&per_page=10");
    const { jobs } = workflow_runs[0]
      ? await github<{ jobs: Job[] }>(`/actions/runs/${workflow_runs[0].id}/jobs`)
      : { jobs: [] };
    return {
      steps: jobs.map((job) => ({
        name: job.name,
        outcome: outcomeOf(job),
        seconds: secondsBetween(job.started_at, job.completed_at),
      })),
      releases: workflow_runs.map(
        (run): Release => ({
          title: run.display_title,
          commit: run.head_sha.slice(0, 7),
          at: run.created_at,
          seconds: secondsBetween(run.created_at, run.status === "completed" ? run.updated_at : null),
          outcome: outcomeOf(run),
          url: run.html_url,
        })
      ),
    };
  });
