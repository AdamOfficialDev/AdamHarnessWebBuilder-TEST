import type { AgentRunResult, ToolTraceEntry } from "../contracts/types";

export interface TraceMetrics {
  readonly totalSteps: number;
  readonly readOnlySteps: number;
  readonly mutatingSteps: number;
  readonly succeededSteps: number;
  readonly failedSteps: number;
  readonly deniedApprovals: number;
  readonly totalDurationMs: number;
}

export class TraceCollector {
  private readonly entries: ToolTraceEntry[] = [];

  record(entry: ToolTraceEntry): void {
    this.entries.push({ ...entry });
  }

  getEntries(): readonly ToolTraceEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  getMetrics(): TraceMetrics {
    let readOnlySteps = 0;
    let mutatingSteps = 0;
    let succeededSteps = 0;
    let failedSteps = 0;
    let deniedApprovals = 0;
    let totalDurationMs = 0;

    for (const entry of this.entries) {
      if (entry.isReadOnly) {
        readOnlySteps += 1;
      }
      if (entry.isMutating) {
        mutatingSteps += 1;
      }
      if (entry.ok) {
        succeededSteps += 1;
      } else {
        failedSteps += 1;
      }
      if (entry.approved === false) {
        deniedApprovals += 1;
      }
      totalDurationMs += entry.durationMs;
    }

    return {
      totalSteps: this.entries.length,
      readOnlySteps,
      mutatingSteps,
      succeededSteps,
      failedSteps,
      deniedApprovals,
      totalDurationMs,
    };
  }
}

export function summarizeTrace(trace: readonly ToolTraceEntry[]): TraceMetrics {
  const collector = new TraceCollector();
  for (const entry of trace) {
    collector.record(entry);
  }
  return collector.getMetrics();
}

export function formatTraceReport(label: string, result: AgentRunResult): string {
  const metrics = summarizeTrace(result.trace);
  const modeBadge = result.isDryRunStub ? "DRY-RUN STUB (non-live)" : "LIVE LLM";
  const lines: string[] = [
    `--- ${label} ---`,
    `Mode      : ${modeBadge}`,
    `Otonomi   : ${result.autonomyProfile}`,
    `StopReason: ${result.stopReason} (${result.roundsExecuted} putaran)`,
    `Langkah   : ${metrics.totalSteps} total (${metrics.readOnlySteps} baca, ${metrics.mutatingSteps} ubah, ${metrics.failedSteps} gagal, ${metrics.deniedApprovals} ditolak izin)`,
    `Durasi    : ${metrics.totalDurationMs} ms`,
  ];

  for (const entry of result.trace) {
    const kind = entry.isReadOnly ? "READ " : "WRITE";
    const status = entry.ok ? "OK  " : "FAIL";
    const approvalText =
      entry.approved === null
        ? ""
        : entry.approved
          ? " [izin:ya]"
          : " [izin:tidak]";
    const errSuffix = entry.error ? ` -> ${entry.error}` : "";
    lines.push(
      `  [R${entry.round}] ${kind} ${status} ${entry.toolName} (${entry.durationMs}ms)${approvalText}${errSuffix}`,
    );
  }

  lines.push(`Pesan     : ${result.finalMessage}`);
  if (result.error) {
    lines.push(`Error     : ${result.error}`);
  }
  return lines.join("\n");
}
