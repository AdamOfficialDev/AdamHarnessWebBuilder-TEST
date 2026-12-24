import { randomUUID } from "node:crypto";
import { DEFAULT_MAX_CONTEXT_MESSAGES, DEFAULT_MAX_TOOL_OUTPUT_CHARS, pruneMessagesForBudget, truncateToolOutput, } from "../guards/contextHygiene.js";
import { DoomLoopGuard } from "../guards/doomLoopGuard.js";
import { TraceCollector } from "../observability/traceLogger.js";
import { ToolRegistry } from "../tools/registry.js";
import { createWebsiteBuilderTools } from "../tools/websiteBuilderTools.js";
import { TransportError } from "../transport/liveTransport.js";
const DEFAULT_SYSTEM_PROMPT = [
    "Kamu adalah Website Builder Agent yang bekerja di dalam sandbox aman.",
    "Selalu periksa struktur file dan token desain sebelum mengusulkan perubahan.",
    "Hormati penolakan izin pengguna dan batas skema tool tanpa mengakalinya.",
].join(" ");
function validateLoopConfig(config) {
    if (!Number.isInteger(config.maxRounds) || config.maxRounds < 1) {
        throw new Error("maxRounds harus berupa integer minimal 1.");
    }
    if (!Number.isInteger(config.doomLoopThreshold) || config.doomLoopThreshold < 2) {
        throw new Error("doomLoopThreshold harus berupa integer minimal 2.");
    }
    if (config.goal.trim().length === 0) {
        throw new Error("goal tidak boleh kosong.");
    }
}
async function callTransportWithTransientRetry(config, params) {
    const maxRetries = Math.max(0, Math.min(3, config.maxTransportRetries ?? 1));
    let attempt = 0;
    while (true) {
        try {
            return await config.transport.nextTurn({
                runId: params.runId,
                round: params.round,
                messages: params.messages,
                tools: params.tools,
            });
        }
        catch (err) {
            const isTransient = err instanceof TransportError && err.isTransient;
            if (!isTransient || attempt >= maxRetries) {
                throw err;
            }
            attempt += 1;
            const delayMs = 20 * attempt;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
}
export async function runAgentLoop(config) {
    validateLoopConfig(config);
    const runId = config.runId ?? `run-${randomUUID().slice(0, 8)}`;
    const maxToolOutputChars = config.maxToolOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS;
    const maxContextMessages = config.maxContextMessages ?? DEFAULT_MAX_CONTEXT_MESSAGES;
    // State guard & observabilitas selalu baru per run (nol mutable global state).
    const registry = new ToolRegistry({
        store: config.store,
        tools: config.tools ?? createWebsiteBuilderTools(),
    });
    const doomLoopGuard = new DoomLoopGuard(config.doomLoopThreshold);
    const traceCollector = new TraceCollector();
    const manifest = registry.getManifest();
    const messages = [
        { role: "system", content: config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT },
        { role: "user", content: config.goal.trim() },
    ];
    let roundsExecuted = 0;
    let lastMessage = "";
    for (let round = 1; round <= config.maxRounds; round += 1) {
        roundsExecuted = round;
        const prunedMessages = pruneMessagesForBudget(messages, maxContextMessages);
        let turn;
        try {
            turn = await callTransportWithTransientRetry(config, {
                runId,
                round,
                messages: prunedMessages,
                tools: manifest,
            });
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return {
                runId,
                stopReason: "error",
                roundsExecuted,
                finalMessage: "Agent berhenti karena error transport model.",
                isDryRunStub: config.transport.isDryRunStub,
                autonomyProfile: config.autonomyProfile,
                trace: traceCollector.getEntries(),
                error: message,
                snapshot: config.store.snapshot(),
            };
        }
        lastMessage = turn.content;
        messages.push({
            role: "assistant",
            content: turn.content,
            toolCalls: turn.toolCalls.length > 0 ? turn.toolCalls : undefined,
        });
        if (turn.toolCalls.length === 0) {
            return {
                runId,
                stopReason: "completed",
                roundsExecuted,
                finalMessage: turn.content || "Tugas selesai tanpa tool tambahan.",
                isDryRunStub: turn.isDryRunStub,
                autonomyProfile: config.autonomyProfile,
                trace: traceCollector.getEntries(),
                error: null,
                snapshot: config.store.snapshot(),
            };
        }
        // Periksa DoomLoopGuard sebelum mengeksekusi batch.
        for (const call of turn.toolCalls) {
            const loopCheck = doomLoopGuard.checkAndRecord(call.name, call.arguments);
            if (loopCheck.triggered) {
                traceCollector.record({
                    round,
                    callId: call.id,
                    toolName: call.name,
                    isReadOnly: registry.getTool(call.name)?.isReadOnly ?? false,
                    isMutating: registry.getTool(call.name)?.isMutating ?? false,
                    durationMs: 0,
                    ok: false,
                    error: loopCheck.reason,
                    errorCode: "EXECUTION_ERROR",
                    approved: null,
                    isDryRunStub: turn.isDryRunStub,
                    timestamp: new Date().toISOString(),
                });
                return {
                    runId,
                    stopReason: "doom_loop",
                    roundsExecuted,
                    finalMessage: loopCheck.reason ?? "Loop berulang dihentikan otomatis.",
                    isDryRunStub: turn.isDryRunStub,
                    autonomyProfile: config.autonomyProfile,
                    trace: traceCollector.getEntries(),
                    error: loopCheck.reason,
                    snapshot: config.store.snapshot(),
                };
            }
        }
        const batchItems = await registry.executeBatch({
            round,
            calls: turn.toolCalls,
            runId,
            autonomyProfile: config.autonomyProfile,
            isDryRunStub: turn.isDryRunStub,
            approvalHandler: config.approvalHandler,
        });
        let approvalDeniedError = null;
        for (const item of batchItems) {
            traceCollector.record(item.trace);
            const serialized = item.result.ok
                ? JSON.stringify({ ok: true, summary: item.result.summary, data: item.result.data })
                : JSON.stringify({ ok: false, code: item.result.code, error: item.result.error });
            messages.push({
                role: "tool",
                toolCallId: item.call.id,
                toolName: item.call.name,
                ok: item.result.ok,
                content: truncateToolOutput(serialized, maxToolOutputChars),
            });
            if (!item.result.ok && item.result.code === "APPROVAL_DENIED" && !approvalDeniedError) {
                approvalDeniedError = item.result.error;
            }
        }
        if (approvalDeniedError) {
            return {
                runId,
                stopReason: "approval_denied",
                roundsExecuted,
                finalMessage: "Agent berhenti karena aksi perubahan tidak mendapat izin pengguna.",
                isDryRunStub: turn.isDryRunStub,
                autonomyProfile: config.autonomyProfile,
                trace: traceCollector.getEntries(),
                error: approvalDeniedError,
                snapshot: config.store.snapshot(),
            };
        }
    }
    return {
        runId,
        stopReason: "max_rounds",
        roundsExecuted,
        finalMessage: lastMessage || `Batas maksimum ${config.maxRounds} putaran tercapai.`,
        isDryRunStub: config.transport.isDryRunStub,
        autonomyProfile: config.autonomyProfile,
        trace: traceCollector.getEntries(),
        error: `Eksekusi dihentikan karena mencapai batas maxRounds (${config.maxRounds}).`,
        snapshot: config.store.snapshot(),
    };
}
