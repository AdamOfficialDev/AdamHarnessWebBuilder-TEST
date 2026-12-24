/**
 * Transport deterministik untuk pengujian dry-run tanpa memanggil API LLM eksternal.
 * Selalu memberi label jujur `isDryRunStub: true`.
 */
export class DryRunStubTransport {
    providerName = "dry-run-stub";
    isDryRunStub = true;
    script;
    cursor = 0;
    constructor(script) {
        this.script = [...script];
    }
    async nextTurn(request) {
        const step = this.script[this.cursor];
        this.cursor += 1;
        if (!step) {
            return {
                content: "Dry-run stub selesai karena tidak ada langkah tambahan.",
                toolCalls: [],
                isDryRunStub: true,
            };
        }
        const resolved = typeof step === "function" ? step(request) : step;
        return {
            content: resolved.content,
            toolCalls: resolved.toolCalls,
            isDryRunStub: true,
        };
    }
}
export function createHappyPathStub() {
    return new DryRunStubTransport([
        {
            content: "Memeriksa daftar file, token desain, dan struktur HTML secara paralel.",
            toolCalls: [
                { id: "c1", name: "list_project_files", arguments: {} },
                { id: "c2", name: "inspect_design_tokens", arguments: {} },
                { id: "c3", name: "audit_html_structure", arguments: { path: "index.html" } },
            ],
        },
        {
            content: "Menyimpan design brief dan membuat halaman tentang kami setelah izin diberikan.",
            toolCalls: [
                {
                    id: "c4",
                    name: "save_design_brief",
                    arguments: {
                        siteName: "Kopi Nusantara",
                        themeMode: "system",
                        primaryColor: "#8B4513",
                        sections: ["Hero", "Menu Andalan", "Tentang Petani", "Kontak"],
                        goal: "Memperkenalkan kopi lokal Nusantara dan meningkatkan kunjungan kedai.",
                    },
                },
                {
                    id: "c5",
                    name: "write_project_file",
                    arguments: {
                        path: "about.html",
                        content: `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tentang — Kopi Nusantara</title>
    <link rel="stylesheet" href="styles/main.css" />
  </head>
  <body>
    <header><a href="index.html">Kembali ke Beranda</a></header>
    <main>
      <h1>Cerita Petani Kami</h1>
      <p>Kopi ditanam langsung oleh mitra koperasi lokal.</p>
    </main>
    <footer><p>Kopi Nusantara &copy; 2025</p></footer>
  </body>
</html>
`,
                    },
                },
            ],
        },
        {
            content: "Menjalankan pemeriksaan build dan preview.",
            toolCalls: [
                { id: "c6", name: "run_build_check", arguments: { checkType: "build" } },
            ],
        },
        {
            content: "Selesai! Brief tersimpan, halaman about.html dibuat, dan build check lulus.",
            toolCalls: [],
        },
    ]);
}
export function createSchemaValidationErrorStub() {
    return new DryRunStubTransport([
        {
            content: "Mencoba menyimpan brief dengan argumen yang sengaja tidak valid.",
            toolCalls: [
                {
                    id: "bad1",
                    name: "save_design_brief",
                    arguments: {
                        siteName: "A",
                        themeMode: "rainbow",
                        primaryColor: "bukan-hex",
                    },
                },
            ],
        },
        (request) => {
            const lastTool = [...request.messages].reverse().find((m) => m.role === "tool");
            return {
                content: lastTool && lastTool.role === "tool" && !lastTool.ok
                    ? "Error validasi skema berhasil terdeteksi dan dilaporkan secara jujur tanpa dieksekusi."
                    : "Peringatan: tool seharusnya ditolak oleh schema validator.",
                toolCalls: [],
            };
        },
    ]);
}
export function createApprovalDenialStub() {
    return new DryRunStubTransport([
        {
            content: "Meminta izin untuk menghapus index.html.",
            toolCalls: [
                {
                    id: "del1",
                    name: "delete_project_file",
                    arguments: { path: "index.html" },
                },
            ],
        },
        {
            content: "Seharusnya langkah ini tidak tercapai karena izin ditolak.",
            toolCalls: [],
        },
    ]);
}
export function createReadOnlyAutonomyStub() {
    return new DryRunStubTransport([
        {
            content: "Mencoba menghapus index.html untuk menguji profil read_only.",
            toolCalls: [
                {
                    id: "ro1",
                    name: "delete_project_file",
                    arguments: { path: "index.html" },
                },
            ],
        },
        (request) => {
            const lastTool = [...request.messages].reverse().find((m) => m.role === "tool");
            return {
                content: lastTool && lastTool.role === "tool" && !lastTool.ok
                    ? "Aksi mutasi delete_project_file berhasil diblokir oleh profil read_only."
                    : "Peringatan: tool mutasi seharusnya diblokir oleh profil read_only.",
                toolCalls: [],
            };
        },
    ]);
}
export function createDoomLoopStub() {
    return new DryRunStubTransport([
        {
            content: "Memanggil read_project_file pertama kali.",
            toolCalls: [
                { id: "d1", name: "read_project_file", arguments: { path: "index.html" } },
            ],
        },
        {
            content: "Mengulangi panggilan identik tanpa kemajuan.",
            toolCalls: [
                { id: "d2", name: "read_project_file", arguments: { path: "index.html" } },
            ],
        },
        {
            content: "Mengulangi lagi (seharusnya sudah dihentikan oleh DoomLoopGuard).",
            toolCalls: [
                { id: "d3", name: "read_project_file", arguments: { path: "index.html" } },
            ],
        },
    ]);
}
export function createMaxRoundsStub() {
    let step = 0;
    return new DryRunStubTransport([
        () => ({
            content: `Langkah unik ${++step}`,
            toolCalls: [{ id: `m${step}`, name: "list_project_files", arguments: {} }],
        }),
        () => ({
            content: `Langkah unik ${++step}`,
            toolCalls: [{ id: `m${step}`, name: "inspect_design_tokens", arguments: {} }],
        }),
        () => ({
            content: `Langkah unik ${++step}`,
            toolCalls: [{ id: `m${step}`, name: "audit_html_structure", arguments: { path: "index.html" } }],
        }),
        () => ({
            content: `Langkah unik ${++step}`,
            toolCalls: [{ id: `m${step}`, name: "read_project_file", arguments: { path: "index.html" } }],
        }),
    ]);
}
