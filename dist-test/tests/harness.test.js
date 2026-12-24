import assert from "node:assert/strict";
import test from "node:test";
import { canonicalStringify, createApprovalDenialStub, createDoomLoopStub, createHappyPathStub, createMaxRoundsStub, createReadOnlyAutonomyStub, createSchemaValidationErrorStub, createStarterWebsiteStore, createWebsiteBuilderTools, DoomLoopGuard, DryRunStubTransport, LiveOpenAICompatibleTransport, pruneMessagesForBudget, runAgentLoop, ToolRegistry, TransportError, truncateToolOutput, validateSafeProjectPath, validateToolDefinition, WebsiteWorkspaceStore, } from "../src/index.js";
test("1. Happy path: read-only paralel + mutasi berizin + build check lulus", async () => {
    const store = createStarterWebsiteStore();
    const approvalLog = [];
    const result = await runAgentLoop({
        goal: "Audit situs Kopi Nusantara, simpan design brief, buat about.html, lalu jalankan build check.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 6,
        doomLoopThreshold: 2,
        transport: createHappyPathStub(),
        store,
        approvalHandler: async (req) => {
            approvalLog.push(req.toolName);
            return { approved: true, reason: "Disetujui untuk test." };
        },
    });
    assert.equal(result.stopReason, "completed");
    assert.equal(result.isDryRunStub, true);
    assert.equal(result.error, null);
    assert.equal(store.hasFile("about.html"), true);
    assert.equal(store.getDesignBrief()?.siteName, "Kopi Nusantara");
    assert.deepEqual(approvalLog, ["save_design_brief", "write_project_file", "run_build_check"]);
    assert.equal(store.getBuildHistory().length, 1);
    assert.equal(store.getBuildHistory()[0]?.passed, true);
    assert.equal(result.trace.every((entry) => entry.ok && typeof entry.durationMs === "number"), true);
});
test("2. Validasi skema fail-closed melaporkan error jujur tanpa mutasi state", async () => {
    const store = createStarterWebsiteStore();
    const result = await runAgentLoop({
        goal: "Coba kirim argumen invalid ke save_design_brief.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createSchemaValidationErrorStub(),
        store,
        approvalHandler: async () => ({ approved: true }),
    });
    assert.equal(result.stopReason, "completed");
    assert.equal(result.trace.length, 1);
    assert.equal(result.trace[0]?.ok, false);
    assert.equal(result.trace[0]?.errorCode, "VALIDATION_ERROR");
    assert.equal(store.getDesignBrief(), null);
});
test("3. Penegakan otonomi: sandbox_with_approval menolak mutasi saat ditolak atau tanpa handler", async () => {
    const deniedStore = createStarterWebsiteStore();
    const deniedResult = await runAgentLoop({
        goal: "Coba hapus index.html tanpa izin.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createApprovalDenialStub(),
        store: deniedStore,
        approvalHandler: async () => ({ approved: false, reason: "Tidak boleh hapus halaman utama." }),
    });
    assert.equal(deniedResult.stopReason, "approval_denied");
    assert.equal(deniedStore.hasFile("index.html"), true);
    assert.equal(deniedResult.trace[0]?.errorCode, "APPROVAL_DENIED");
    assert.equal(deniedResult.trace[0]?.approved, false);
    const missingHandlerStore = createStarterWebsiteStore();
    const missingHandlerResult = await runAgentLoop({
        goal: "Coba hapus index.html tanpa menyediakan approvalHandler.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createApprovalDenialStub(),
        store: missingHandlerStore,
    });
    assert.equal(missingHandlerResult.stopReason, "approval_denied");
    assert.equal(missingHandlerStore.hasFile("index.html"), true);
});
test("4. Penegakan otonomi: profil read_only memblokir tool mutasi", async () => {
    const store = createStarterWebsiteStore();
    const result = await runAgentLoop({
        goal: "Coba hapus index.html dalam mode read_only.",
        autonomyProfile: "read_only",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createReadOnlyAutonomyStub(),
        store,
    });
    assert.equal(store.hasFile("index.html"), true);
    assert.equal(result.trace[0]?.ok, false);
    assert.equal(result.trace[0]?.errorCode, "AUTONOMY_DENIED");
});
test("5. DoomLoopGuard memutus pengulangan identik dan aman terhadap key order & circular ref", async () => {
    const store = createStarterWebsiteStore();
    const result = await runAgentLoop({
        goal: "Uji rem doom loop.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 6,
        doomLoopThreshold: 2,
        transport: createDoomLoopStub(),
        store,
    });
    assert.equal(result.stopReason, "doom_loop");
    assert.equal(result.roundsExecuted, 2);
    assert.equal(result.trace.at(-1)?.ok, false);
    const circular = { b: 2, a: 1 };
    circular.self = circular;
    const serialized = canonicalStringify(circular);
    assert.equal(serialized, '{"a":1,"b":2,"self":"__circular__"}');
    const guard = new DoomLoopGuard(2);
    assert.equal(guard.checkAndRecord("read_project_file", { a: 1, b: 2 }).triggered, false);
    assert.equal(guard.checkAndRecord("read_project_file", { b: 2, a: 1 }).triggered, true);
});
test("6. Cutoff max_rounds berhenti tepat di batas iterasi", async () => {
    const store = createStarterWebsiteStore();
    const result = await runAgentLoop({
        goal: "Uji batas maxRounds.",
        autonomyProfile: "read_only",
        maxRounds: 2,
        doomLoopThreshold: 3,
        transport: createMaxRoundsStub(),
        store,
    });
    assert.equal(result.stopReason, "max_rounds");
    assert.equal(result.roundsExecuted, 2);
});
test("7. ToolRegistry menolak definisi ambigu dan memisahkan read-only paralel vs mutating sekuensial", async () => {
    const store = createStarterWebsiteStore();
    const ambiguousTool = {
        name: "bad_tool",
        description: "Tool ambigu yang mengklaim baca dan tulis sekaligus.",
        isReadOnly: true,
        isMutating: true,
        riskLevel: "high",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        outputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        handler: () => ({ ok: true, data: {}, summary: "tidak boleh berjalan" }),
    };
    assert.equal(validateToolDefinition(ambiguousTool).valid, false);
    const registry = new ToolRegistry({ store });
    assert.throws(() => registry.register(ambiguousTool));
    const timeline = [];
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const r1 = {
        name: "slow_read_one",
        description: "Read-only lambat pertama untuk menguji paralel.",
        isReadOnly: true,
        isMutating: false,
        riskLevel: "low",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        outputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        handler: async () => {
            timeline.push("r1:start");
            await delay(30);
            timeline.push("r1:end");
            return { ok: true, data: {}, summary: "r1 selesai" };
        },
    };
    const r2 = {
        name: "slow_read_two",
        description: "Read-only lambat kedua untuk menguji paralel.",
        isReadOnly: true,
        isMutating: false,
        riskLevel: "low",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        outputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        handler: async () => {
            timeline.push("r2:start");
            await delay(30);
            timeline.push("r2:end");
            return { ok: true, data: {}, summary: "r2 selesai" };
        },
    };
    const w1 = {
        name: "seq_write_one",
        description: "Mutating pertama untuk menguji urutan sekuensial.",
        isReadOnly: false,
        isMutating: true,
        riskLevel: "medium",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        outputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        handler: async () => {
            timeline.push("w1:start");
            await delay(20);
            timeline.push("w1:end");
            return { ok: true, data: {}, summary: "w1 selesai" };
        },
    };
    const w2 = {
        name: "seq_write_two",
        description: "Mutating kedua untuk menguji urutan sekuensial.",
        isReadOnly: false,
        isMutating: true,
        riskLevel: "medium",
        inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        outputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
        handler: async () => {
            timeline.push("w2:start");
            await delay(10);
            timeline.push("w2:end");
            return { ok: true, data: {}, summary: "w2 selesai" };
        },
    };
    registry.register(r1);
    registry.register(r2);
    registry.register(w1);
    registry.register(w2);
    await registry.executeBatch({
        round: 1,
        runId: "batch-test",
        autonomyProfile: "workspace_tools",
        isDryRunStub: true,
        calls: [
            { id: "1", name: "slow_read_one", arguments: {} },
            { id: "2", name: "seq_write_one", arguments: {} },
            { id: "3", name: "slow_read_two", arguments: {} },
            { id: "4", name: "seq_write_two", arguments: {} },
        ],
    });
    // Kedua read-only mulai sebelum salah satunya selesai (paralel), lalu mutasi jalan berurutan.
    assert.equal(timeline.indexOf("r2:start") < timeline.indexOf("r1:end"), true);
    assert.equal(timeline.indexOf("w1:end") < timeline.indexOf("w2:start"), true);
});
test("8. Path guard memblokir traversal, file rahasia .env, dan ekstensi tidak aman", () => {
    assert.equal(validateSafeProjectPath("../secret.txt").ok, false);
    assert.equal(validateSafeProjectPath(".env").ok, false);
    assert.equal(validateSafeProjectPath(".env.production").ok, false);
    assert.equal(validateSafeProjectPath("/etc/passwd").ok, false);
    assert.equal(validateSafeProjectPath("scripts/deploy.sh").ok, false);
    assert.equal(validateSafeProjectPath("styles\\main.css").ok, false);
    assert.equal(validateSafeProjectPath("styles/main.css").ok, true);
});
test("9. Isolasi state antar-run: dua WebsiteWorkspaceStore tidak saling bocor", async () => {
    const storeA = new WebsiteWorkspaceStore({ "index.html": "<h1>A</h1>" });
    const storeB = new WebsiteWorkspaceStore({ "index.html": "<h1>B</h1>" });
    await runAgentLoop({
        goal: "Tulis file khusus run A.",
        autonomyProfile: "workspace_tools",
        maxRounds: 3,
        doomLoopThreshold: 2,
        store: storeA,
        transport: new DryRunStubTransport([
            {
                content: "Menulis only-a.html di store A.",
                toolCalls: [
                    {
                        id: "a1",
                        name: "write_project_file",
                        arguments: { path: "only-a.html", content: "<h1>Only A</h1>" },
                    },
                ],
            },
            { content: "Selesai A.", toolCalls: [] },
        ]),
    });
    assert.equal(storeA.hasFile("only-a.html"), true);
    assert.equal(storeB.hasFile("only-a.html"), false);
    assert.equal(storeB.readFile("index.html")?.content, "<h1>B</h1>");
});
test("10. Context hygiene & retry transient transport berfungsi jujur", async () => {
    const truncated = truncateToolOutput("x".repeat(500), 200);
    assert.equal(truncated.includes("dipotong"), true);
    const history = [
        { role: "system", content: "sys" },
        { role: "user", content: "goal" },
        { role: "assistant", content: "step1" },
        { role: "assistant", content: "step2" },
        { role: "assistant", content: "step3" },
        { role: "assistant", content: "step4" },
    ];
    const pruned = pruneMessagesForBudget(history, 4);
    assert.equal(pruned[0]?.role, "system");
    assert.equal(pruned[1]?.role, "user");
    assert.equal(pruned.length <= 5, true);
    // Live transport tanpa MODEL_API_KEY wajib gagal jujur tanpa retry.
    const live = new LiveOpenAICompatibleTransport({ apiKey: "" });
    const store = createStarterWebsiteStore();
    const missingKeyResult = await runAgentLoop({
        goal: "Coba panggil live transport tanpa API key.",
        autonomyProfile: "read_only",
        maxRounds: 2,
        doomLoopThreshold: 2,
        transport: live,
        store,
    });
    assert.equal(missingKeyResult.stopReason, "error");
    assert.equal(missingKeyResult.isDryRunStub, false);
    assert.equal(missingKeyResult.error?.includes("MODEL_API_KEY"), true);
    // Transient error di-retry lalu berhasil.
    let attempts = 0;
    const flakyTransport = {
        providerName: "flaky-test",
        isDryRunStub: true,
        async nextTurn() {
            attempts += 1;
            if (attempts === 1) {
                throw new TransportError("HTTP 503 sementara", { isTransient: true, statusCode: 503 });
            }
            return { content: "Pulih setelah retry.", toolCalls: [], isDryRunStub: true };
        },
    };
    const retryResult = await runAgentLoop({
        goal: "Uji retry transient error.",
        autonomyProfile: "read_only",
        maxRounds: 2,
        doomLoopThreshold: 2,
        maxTransportRetries: 2,
        transport: flakyTransport,
        store,
    });
    assert.equal(retryResult.stopReason, "completed");
    assert.equal(attempts, 2);
});
test("11. Semua 8 tool website builder memiliki definisi schema yang valid", () => {
    const tools = createWebsiteBuilderTools();
    assert.equal(tools.length, 8);
    for (const tool of tools) {
        assert.equal(validateToolDefinition(tool).valid, true, `Tool invalid: ${tool.name}`);
    }
});
