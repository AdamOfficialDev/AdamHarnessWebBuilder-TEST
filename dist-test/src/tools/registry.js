import { validateInputAgainstSchema, validateToolDefinition, } from "../guards/schemaValidator.js";
function buildTraceEntry(params) {
    return {
        round: params.round,
        callId: params.callId,
        toolName: params.toolName,
        isReadOnly: params.isReadOnly,
        isMutating: params.isMutating,
        durationMs: Math.max(0, Math.round(params.durationMs)),
        ok: params.result.ok,
        error: params.result.ok ? null : params.result.error,
        errorCode: params.result.ok ? null : params.result.code,
        approved: params.approved,
        isDryRunStub: params.isDryRunStub,
        timestamp: new Date().toISOString(),
    };
}
export class ToolRegistry {
    store;
    tools = new Map();
    constructor(options) {
        this.store = options.store;
        if (options.tools) {
            for (const tool of options.tools) {
                this.register(tool);
            }
        }
    }
    register(tool) {
        const validation = validateToolDefinition(tool);
        if (!validation.valid) {
            throw new Error(`Definisi tool tidak valid (${tool.name}): ${validation.errors.join("; ")}`);
        }
        if (this.tools.has(tool.name)) {
            throw new Error(`Tool "${tool.name}" sudah terdaftar di registry ini.`);
        }
        this.tools.set(tool.name, tool);
    }
    has(name) {
        return this.tools.has(name);
    }
    getTool(name) {
        return this.tools.get(name);
    }
    getManifest() {
        return Array.from(this.tools.values()).map((tool) => ({
            name: tool.name,
            description: tool.description,
            isReadOnly: tool.isReadOnly,
            isMutating: tool.isMutating,
            riskLevel: tool.riskLevel,
            inputSchema: tool.inputSchema,
            outputSchema: tool.outputSchema,
        }));
    }
    async executeSingle(options) {
        const startedAt = performance.now();
        const { call, round, runId, autonomyProfile, isDryRunStub, approvalHandler } = options;
        const tool = this.tools.get(call.name);
        if (!tool) {
            const result = {
                ok: false,
                code: "UNKNOWN_TOOL",
                error: `Tool "${call.name}" tidak ditemukan di registry.`,
            };
            return {
                call,
                result,
                trace: buildTraceEntry({
                    round,
                    callId: call.id,
                    toolName: call.name,
                    isReadOnly: false,
                    isMutating: false,
                    durationMs: performance.now() - startedAt,
                    result,
                    approved: null,
                    isDryRunStub,
                }),
            };
        }
        const schemaCheck = validateInputAgainstSchema(call.arguments, tool.inputSchema);
        if (!schemaCheck.valid) {
            const result = {
                ok: false,
                code: "VALIDATION_ERROR",
                error: `Validasi argumen gagal: ${schemaCheck.errors.join("; ")}`,
            };
            return {
                call,
                result,
                trace: buildTraceEntry({
                    round,
                    callId: call.id,
                    toolName: tool.name,
                    isReadOnly: tool.isReadOnly,
                    isMutating: tool.isMutating,
                    durationMs: performance.now() - startedAt,
                    result,
                    approved: null,
                    isDryRunStub,
                }),
            };
        }
        let approved = null;
        if (tool.isMutating) {
            if (autonomyProfile === "read_only") {
                const result = {
                    ok: false,
                    code: "AUTONOMY_DENIED",
                    error: `Profil otonomi "read_only" memblokir aksi perubahan "${tool.name}".`,
                };
                return {
                    call,
                    result,
                    trace: buildTraceEntry({
                        round,
                        callId: call.id,
                        toolName: tool.name,
                        isReadOnly: tool.isReadOnly,
                        isMutating: tool.isMutating,
                        durationMs: performance.now() - startedAt,
                        result,
                        approved: false,
                        isDryRunStub,
                    }),
                };
            }
            if (autonomyProfile === "sandbox_with_approval") {
                if (!approvalHandler) {
                    const result = {
                        ok: false,
                        code: "APPROVAL_DENIED",
                        error: `Aksi "${tool.name}" ditolak (fail-closed): approvalHandler tidak tersedia pada mode sandbox_with_approval.`,
                    };
                    return {
                        call,
                        result,
                        trace: buildTraceEntry({
                            round,
                            callId: call.id,
                            toolName: tool.name,
                            isReadOnly: tool.isReadOnly,
                            isMutating: tool.isMutating,
                            durationMs: performance.now() - startedAt,
                            result,
                            approved: false,
                            isDryRunStub,
                        }),
                    };
                }
                const summary = tool.summarizeApproval
                    ? tool.summarizeApproval(call.arguments)
                    : `Menjalankan tool mutasi "${tool.name}"`;
                let decision;
                try {
                    decision = await approvalHandler({
                        runId,
                        round,
                        toolName: tool.name,
                        riskLevel: tool.riskLevel,
                        summary,
                        arguments: call.arguments,
                    });
                }
                catch (err) {
                    const message = err instanceof Error ? err.message : String(err);
                    const result = {
                        ok: false,
                        code: "APPROVAL_DENIED",
                        error: `Proses pemeriksaan izin gagal (fail-closed): ${message}`,
                    };
                    return {
                        call,
                        result,
                        trace: buildTraceEntry({
                            round,
                            callId: call.id,
                            toolName: tool.name,
                            isReadOnly: tool.isReadOnly,
                            isMutating: tool.isMutating,
                            durationMs: performance.now() - startedAt,
                            result,
                            approved: false,
                            isDryRunStub,
                        }),
                    };
                }
                if (!decision.approved) {
                    const reason = decision.reason?.trim() || "Ditolak oleh pengguna.";
                    const result = {
                        ok: false,
                        code: "APPROVAL_DENIED",
                        error: `Aksi "${tool.name}" tidak diizinkan: ${reason}`,
                    };
                    return {
                        call,
                        result,
                        trace: buildTraceEntry({
                            round,
                            callId: call.id,
                            toolName: tool.name,
                            isReadOnly: tool.isReadOnly,
                            isMutating: tool.isMutating,
                            durationMs: performance.now() - startedAt,
                            result,
                            approved: false,
                            isDryRunStub,
                        }),
                    };
                }
                approved = true;
            }
        }
        const context = {
            runId,
            autonomyProfile,
            store: this.store,
        };
        try {
            const result = await tool.handler(call.arguments, context);
            return {
                call,
                result,
                trace: buildTraceEntry({
                    round,
                    callId: call.id,
                    toolName: tool.name,
                    isReadOnly: tool.isReadOnly,
                    isMutating: tool.isMutating,
                    durationMs: performance.now() - startedAt,
                    result,
                    approved,
                    isDryRunStub,
                }),
            };
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const result = {
                ok: false,
                code: "EXECUTION_ERROR",
                error: `Tool "${tool.name}" mengalami error runtime: ${message}`,
            };
            return {
                call,
                result,
                trace: buildTraceEntry({
                    round,
                    callId: call.id,
                    toolName: tool.name,
                    isReadOnly: tool.isReadOnly,
                    isMutating: tool.isMutating,
                    durationMs: performance.now() - startedAt,
                    result,
                    approved,
                    isDryRunStub,
                }),
            };
        }
    }
    async executeBatch(options) {
        const readOnlyCalls = [];
        const sequentialCalls = [];
        for (const call of options.calls) {
            const tool = this.tools.get(call.name);
            if (tool?.isReadOnly) {
                readOnlyCalls.push(call);
            }
            else {
                sequentialCalls.push(call);
            }
        }
        // Tool read-only dijalankan paralel demi efisiensi dan keamanan (tidak mengubah state).
        const readOnlyResults = await Promise.all(readOnlyCalls.map((call) => this.executeSingle({
            round: options.round,
            call,
            runId: options.runId,
            autonomyProfile: options.autonomyProfile,
            isDryRunStub: options.isDryRunStub,
            approvalHandler: options.approvalHandler,
        })));
        // Tool mutating (atau unknown) dijalankan sekuensial satu per satu.
        const sequentialResults = [];
        for (const call of sequentialCalls) {
            const item = await this.executeSingle({
                round: options.round,
                call,
                runId: options.runId,
                autonomyProfile: options.autonomyProfile,
                isDryRunStub: options.isDryRunStub,
                approvalHandler: options.approvalHandler,
            });
            sequentialResults.push(item);
            // Fail-closed: hentikan mutasi berikutnya bila pengguna menolak izin.
            if (!item.result.ok && item.result.code === "APPROVAL_DENIED") {
                break;
            }
        }
        return [...readOnlyResults, ...sequentialResults];
    }
}
