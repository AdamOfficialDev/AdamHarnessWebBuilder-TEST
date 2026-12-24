export function canonicalStringify(value: unknown, seen = new WeakSet<object>()): string {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return '"__undefined__"';
  }
  const valueType = typeof value;
  if (valueType === "string" || valueType === "boolean") {
    return JSON.stringify(value);
  }
  if (valueType === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : JSON.stringify(String(value));
  }
  if (valueType === "bigint") {
    return JSON.stringify(`${value.toString()}n`);
  }
  if (valueType === "function" || valueType === "symbol") {
    return JSON.stringify(String(value));
  }

  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }

  if (value instanceof Error) {
    return canonicalStringify({ name: value.name, message: value.message }, seen);
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return '"__circular__"';
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        const items = value.map((item) => canonicalStringify(item, seen));
        return `[${items.join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const sortedKeys = Object.keys(record).sort();
      const entries = sortedKeys.map(
        (key) => `${JSON.stringify(key)}:${canonicalStringify(record[key], seen)}`,
      );
      return `{${entries.join(",")}}`;
    } finally {
      seen.delete(value);
    }
  }

  return JSON.stringify(String(value));
}

export interface DoomLoopCheckResult {
  readonly triggered: boolean;
  readonly signature: string;
  readonly count: number;
  readonly reason: string | null;
}

export class DoomLoopGuard {
  private readonly threshold: number;
  private readonly signatureCounts = new Map<string, number>();

  constructor(threshold: number) {
    if (!Number.isInteger(threshold) || threshold < 2) {
      throw new Error("doomLoopThreshold harus berupa integer minimal 2.");
    }
    this.threshold = threshold;
  }

  buildSignature(toolName: string, args: Record<string, unknown>): string {
    return `${toolName}::${canonicalStringify(args)}`;
  }

  checkAndRecord(toolName: string, args: Record<string, unknown>): DoomLoopCheckResult {
    const signature = this.buildSignature(toolName, args);
    const nextCount = (this.signatureCounts.get(signature) ?? 0) + 1;
    this.signatureCounts.set(signature, nextCount);

    if (nextCount >= this.threshold) {
      return {
        triggered: true,
        signature,
        count: nextCount,
        reason: `Doom loop terdeteksi: tool "${toolName}" dipanggil ${nextCount} kali dengan argumen identik (batas: ${this.threshold}).`,
      };
    }

    return {
      triggered: false,
      signature,
      count: nextCount,
      reason: null,
    };
  }

  getCount(toolName: string, args: Record<string, unknown>): number {
    return this.signatureCounts.get(this.buildSignature(toolName, args)) ?? 0;
  }
}
