# Website Builder Agent Harness

Selamat datang! Repositori ini adalah **agent harness pertama yang ramah pemula** untuk kasus **Website Builder**, lengkap dengan aturan keamanan **`sandbox_with_approval`** (agent boleh membaca proyek sendiri, tapi **wajib meminta izin dulu** sebelum membuat, mengubah, menghapus file, atau menjalankan check).

## Analogi Sederhana (Buat yang Baru Mulai)
Bayangkan AI (seperti GPT, Gemini, atau Claude) itu **otak yang pintar**, tapi belum punya tangan dan aturan kerja.
Proyek ini membungkus otak AI tersebut dengan 4 lapis pengaman:
1. **Alat (`src/tools/`)** → "Tangan" AI untuk membaca file, mengecek HTML, menyimpan design brief, menulis/menghapus file, dan menjalankan build check.
2. **Aturan & Rem (`src/guards/`)** → Validasi input, blokir file rahasia (`.env`), blokir path aneh (`../`), pemotong konteks kepanjangan, dan rem anti muter-muter (*Doom Loop Guard*).
3. **Putaran Kerja (`src/loop/`)** → Otak yang mengatur alur: *Minta langkah → Cek rem → Minta izin (jika mengubah sesuatu) → Jalankan alat → Catat hasil*.
4. **Buku Catatan (`src/observability/`)** → Rekaman rapi setiap langkah yang dilakukan AI agar mudah dicek ulang.

---

## Struktur Folder

```text
website-builder-agent-harness/
├── src/
│   ├── contracts/
│   │   └── types.ts                # Definisi tipe data, StopReason, ToolTraceEntry
│   ├── guards/
│   │   ├── schemaValidator.ts      # Validasi input & definisi tool (fail-closed)
│   │   ├── doomLoopGuard.ts        # Deteksi panggilan tool identik berulang
│   │   ├── pathAndCommandGuard.ts  # Blokir '../', '.env', ekstensi berbahaya
│   │   └── contextHygiene.ts       # Pemotong output panjang & riwayat konteks
│   ├── memory/
│   │   └── workspaceStore.ts       # Sandbox file & brief ter-isolasi per-run
│   ├── observability/
│   │   └── traceLogger.ts          # Collector & formatter laporan langkah CLI
│   ├── tools/
│   │   ├── registry.ts             # Paralel read-only, sekuensial mutating, approval
│   │   └── websiteBuilderTools.ts  # 8 tool khusus Website Builder
│   ├── transport/
│   │   ├── dryRunStub.ts           # Simulasi deterministik tanpa API key
│   │   └── liveTransport.ts        # Koneksi LLM live via env var (OpenAI-compatible)
│   ├── loop/
│   │   └── agentLoop.ts            # Orkestrator putaran agent dengan batas maxRounds
│   ├── cli/
│   │   └── dryRun.ts               # Demo interaktif 6 skenario di terminal
│   └── index.ts                    # Entrypoint export modul
├── tests/
│   └── harness.test.ts             # 11 unit test otomatis (node:test)
├── tools.manifest.json             # Daftar kontrak tool JSON Schema (1:1 dengan kode)
├── AGENT_HARNESS.md                # Spesifikasi portabel lintas model AI + diagram ASCII
├── .env.example                    # Contoh konfigurasi API key (aman di-commit)
├── .gitignore                      # Melindungi .env, node_modules, dist
├── tsconfig.json
├── tsconfig.test.json
└── package.json
```

---

## Cara Menjalankan (Pemula Friendly)

Pastikan sudah menginstal **Node.js 20+**.

```bash
# 1. Install TypeScript & tipe Node
npm install

# 2. Jalankan pemeriksaan tipe, 11 unit test, dan 6 skenario dry-run sekaligus
npm run verify
```

Atau jalankan satu per satu:
- `npm run typecheck` → mengecek kesalahan tipe TypeScript.
- `npm test` → menjalankan 11 unit test otomatis.
- `npm run dry-run` → melihat simulasi langkah demi langkah 6 skenario di terminal.
- `npm run build` → mengompilasi ke folder `dist/`.

> **Catatan Jujur:** `npm run dry-run` dan `npm test` menggunakan `DryRunStubTransport` (`isDryRunStub: true`) agar kamu bisa belajar & menguji semuanya secara gratis tanpa API key.

---

## 8 Tool yang Tersedia

| Tool | Sifat | Fungsi Singkat |
| --- | --- | --- |
| `list_project_files` | Baca | Menampilkan daftar file di dalam proyek sandbox |
| `read_project_file` | Baca | Membaca isi satu file proyek |
| `inspect_design_tokens` | Baca | Melihat palet warna, font, dan status dark mode |
| `audit_html_structure` | Baca | Memberi skor kesehatan HTML (meta, heading, alt gambar, tautan) |
| `save_design_brief` | Ubah (perlu izin) | Menyimpan rencana desain (nama situs, tema, warna, section) |
| `write_project_file` | Ubah (perlu izin) | Membuat atau memperbarui file website |
| `delete_project_file` | Ubah (perlu izin) | Menghapus satu file dari sandbox |
| `run_build_check` | Ubah (perlu izin) | Menjalankan check `lint`, `typecheck`, `build`, atau `preview_check` |

Detail lengkap skema & prompt siap copy-paste tersedia di **[AGENT_HARNESS.md](./AGENT_HARNESS.md)** dan **`tools.manifest.json`**.

---

## Menghubungkan ke LLM Sungguhan (Opsional)

1. Salin `.env.example` menjadi `.env`:
   ```bash
   cp .env.example .env
   ```
2. Isi variabel berikut di `.env` (file ini otomatis diabaikan Git berkat `.gitignore`):
   ```env
   MODEL_API_KEY=isi_api_key_kamu
   MODEL_BASE_URL=https://api.openai.com/v1
   MODEL_NAME=gpt-4.1-mini
   MODEL_TIMEOUT_MS=30000
   ```
3. Gunakan `LiveOpenAICompatibleTransport` saat memanggil `runAgentLoop`:
   ```ts
   import {
     createStarterWebsiteStore,
     LiveOpenAICompatibleTransport,
     runAgentLoop,
   } from "./dist/index.js";

   const result = await runAgentLoop({
     goal: "Periksa index.html dan berikan saran perbaikan aksesibilitas.",
     autonomyProfile: "sandbox_with_approval",
     maxRounds: 6,
     doomLoopThreshold: 2,
     store: createStarterWebsiteStore(),
     transport: new LiveOpenAICompatibleTransport(),
     approvalHandler: async (req) => {
       console.log("Izin diminta:", req.summary);
       return { approved: false, reason: "Ganti dengan input readline/UI Anda." };
     },
   });
   console.log(result.stopReason, result.finalMessage);
   ```

---

## Cara Menambah Tool Baru

1. Tambahkan objek `ToolDefinition` baru di `src/tools/websiteBuilderTools.ts`:
   - Gunakan nama `snake_case`.
   - Pilih tepat satu: `isReadOnly: true, isMutating: false` **atau** `isReadOnly: false, isMutating: true`.
   - Lengkapi `inputSchema` dan `outputSchema` dengan `additionalProperties: false`.
   - Tambahkan validasi input menggunakan helper di `src/guards/pathAndCommandGuard.ts` bila menyentuh path file atau warna.
2. Masukkan tool tersebut ke array `createWebsiteBuilderTools()` dan export dari `src/index.ts`.
3. Tambahkan entri yang sama ke `tools.manifest.json`, tabel di `AGENT_HARNESS.md`, dan `README.md`.
4. Tambahkan minimal 1 test di `tests/harness.test.ts` lalu jalankan `npm run verify`.

---

## Siap Push ke GitHub

File `.gitignore`, `.env.example`, `README.md`, `AGENT_HARNESS.md`, `tools.manifest.json`, dan test otomatis sudah disiapkan. Pastikan tidak ada file `.env` yang ikut ter-commit sebelum `git push`.
