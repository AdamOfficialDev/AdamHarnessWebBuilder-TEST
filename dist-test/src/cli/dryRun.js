import { runAgentLoop } from "../loop/agentLoop.js";
import { createStarterWebsiteStore } from "../memory/workspaceStore.js";
import { formatTraceReport } from "../observability/traceLogger.js";
import { createApprovalDenialStub, createDoomLoopStub, createHappyPathStub, createMaxRoundsStub, createReadOnlyAutonomyStub, createSchemaValidationErrorStub, } from "../transport/dryRunStub.js";
async function main() {
    console.log("==============================================================");
    console.log("Website Builder Agent Harness — Dry-Run 6 Skenario Inti");
    console.log("Catatan: Menggunakan DryRunStubTransport deterministik (tanpa API key)");
    console.log("==============================================================\n");
    const scenarios = [];
    // 1. Happy path: read-only paralel + mutasi berizin + build check
    const happyStore = createStarterWebsiteStore();
    const happyResult = await runAgentLoop({
        goal: "Audit proyek kopi lokal, simpan brief desain, buat halaman about.html, lalu jalankan build check.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 6,
        doomLoopThreshold: 2,
        transport: createHappyPathStub(),
        store: happyStore,
        approvalHandler: async (req) => ({
            approved: true,
            reason: `Disetujui otomatis pada demo dry-run: ${req.summary}`,
        }),
    });
    scenarios.push({
        name: "1. Happy path (read-only paralel + mutasi berizin)",
        passed: happyResult.stopReason === "completed" &&
            happyStore.hasFile("about.html") &&
            happyStore.getDesignBrief() !== null,
        report: formatTraceReport("Skenario 1 — Happy Path", happyResult),
    });
    // 2. Schema validation error jujur
    const schemaStore = createStarterWebsiteStore();
    const schemaResult = await runAgentLoop({
        goal: "Uji penolakan argumen brief yang tidak sesuai skema.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createSchemaValidationErrorStub(),
        store: schemaStore,
        approvalHandler: async () => ({ approved: true }),
    });
    const schemaTrace = schemaResult.trace[0];
    scenarios.push({
        name: "2. Error validasi skema dilaporkan jujur",
        passed: schemaResult.stopReason === "completed" &&
            schemaTrace !== undefined &&
            !schemaTrace.ok &&
            schemaTrace.errorCode === "VALIDATION_ERROR",
        report: formatTraceReport("Skenario 2 — Validasi Skema Fail-Closed", schemaResult),
    });
    // 3. Penegakan approval denial (sandbox_with_approval)
    const denialStore = createStarterWebsiteStore();
    const denialResult = await runAgentLoop({
        goal: "Uji penolakan izin ketika agent mencoba menghapus index.html.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createApprovalDenialStub(),
        store: denialStore,
        approvalHandler: async () => ({
            approved: false,
            reason: "Pengguna tidak mengizinkan penghapusan index.html.",
        }),
    });
    scenarios.push({
        name: "3. Approval denial menghentikan penghapusan file",
        passed: denialResult.stopReason === "approval_denied" && denialStore.hasFile("index.html"),
        report: formatTraceReport("Skenario 3 — Sandbox Approval Denial", denialResult),
    });
    // 4. Penegakan profil read_only
    const readOnlyStore = createStarterWebsiteStore();
    const readOnlyResult = await runAgentLoop({
        goal: "Uji bahwa profil read_only memblokir tool mutasi.",
        autonomyProfile: "read_only",
        maxRounds: 4,
        doomLoopThreshold: 2,
        transport: createReadOnlyAutonomyStub(),
        store: readOnlyStore,
    });
    const readOnlyTrace = readOnlyResult.trace[0];
    scenarios.push({
        name: "4. Profil read_only memblokir mutasi",
        passed: readOnlyTrace !== undefined &&
            !readOnlyTrace.ok &&
            readOnlyTrace.errorCode === "AUTONOMY_DENIED" &&
            readOnlyStore.hasFile("index.html"),
        report: formatTraceReport("Skenario 4 — Profil read_only", readOnlyResult),
    });
    // 5. Pemicu doom_loop
    const doomStore = createStarterWebsiteStore();
    const doomResult = await runAgentLoop({
        goal: "Uji rem otomatis DoomLoopGuard saat tool identik diulang.",
        autonomyProfile: "sandbox_with_approval",
        maxRounds: 6,
        doomLoopThreshold: 2,
        transport: createDoomLoopStub(),
        store: doomStore,
    });
    scenarios.push({
        name: "5. DoomLoopGuard memutus pengulangan identik",
        passed: doomResult.stopReason === "doom_loop",
        report: formatTraceReport("Skenario 5 — Doom Loop Guard", doomResult),
    });
    // 6. Cutoff max_rounds
    const maxStore = createStarterWebsiteStore();
    const maxResult = await runAgentLoop({
        goal: "Uji batas maksimum putaran loop.",
        autonomyProfile: "read_only",
        maxRounds: 2,
        doomLoopThreshold: 3,
        transport: createMaxRoundsStub(),
        store: maxStore,
    });
    scenarios.push({
        name: "6. Cutoff max_rounds berhenti tepat di batas",
        passed: maxResult.stopReason === "max_rounds" && maxResult.roundsExecuted === 2,
        report: formatTraceReport("Skenario 6 — Max Rounds Cutoff", maxResult),
    });
    let allPassed = true;
    for (const scenario of scenarios) {
        console.log(scenario.report);
        console.log(`Hasil     : ${scenario.passed ? "LULUS" : "GAGAL"}\n`);
        if (!scenario.passed) {
            allPassed = false;
        }
    }
    console.log("==============================================================");
    console.log(`Ringkasan Akhir: ${scenarios.filter((s) => s.passed).length}/${scenarios.length} skenario LULUS.`);
    console.log("Untuk koneksi ke LLM live, isi MODEL_API_KEY di file .env.");
    console.log("==============================================================");
    if (!allPassed) {
        process.exitCode = 1;
    }
}
void main();
