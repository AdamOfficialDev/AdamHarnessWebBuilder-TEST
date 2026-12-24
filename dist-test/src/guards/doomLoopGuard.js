export function canonicalStringify(value, seen = new WeakSet()) {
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
            const record = value;
            const sortedKeys = Object.keys(record).sort();
            const entries = sortedKeys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(record[key], seen)}`);
            return `{${entries.join(",")}}`;
        }
        finally {
            seen.delete(value);
        }
    }
    return JSON.stringify(String(value));
}
export class DoomLoopGuard {
    threshold;
    signatureCounts = new Map();
    constructor(threshold) {
        if (!Number.isInteger(threshold) || threshold < 2) {
            throw new Error("doomLoopThreshold harus berupa integer minimal 2.");
        }
        this.threshold = threshold;
    }
    buildSignature(toolName, args) {
        return `${toolName}::${canonicalStringify(args)}`;
    }
    checkAndRecord(toolName, args) {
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
    getCount(toolName, args) {
        return this.signatureCounts.get(this.buildSignature(toolName, args)) ?? 0;
    }
}
