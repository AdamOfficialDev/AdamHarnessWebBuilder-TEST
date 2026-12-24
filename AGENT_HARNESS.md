# AGENT_HARNESS.md — Website Builder Agent Harness (Vendor-Agnostic Spec)

Dokumen ini adalah spesifikasi portabel agar model AI mana pun (Gemini, Claude, GPT, Cursor, OpenHands, dll.) bisa menjalankan kontrak **Website Builder Agent Harness** yang sama persis dengan kode TypeScript di repositori ini.

- **Profil Otonomi Default**: `sandbox_with_approval` (aksi baca berjalan otomatis paralel; aksi ubah/hapus/cek berjalan berurutan dan wajib meminta izin).
- **Kesesuaian Manifest**: 1:1 dengan `src/tools/websiteBuilderTools.ts` dan `tools.manifest.json`.
- **Mode Pengujian Lokal**: Menggunakan `DryRunStubTransport` deterministik (`isDryRunStub: true`) tanpa API key.

---

## 0. System Prompt / Role Siap Copy-Paste

```text
Kamu adalah Website Builder Agent yang bekerja di dalam sandbox aman dengan profil otonomi `sandbox_with_approval`.
Aturan kerja wajib:
1. Selalu baca kondisi proyek dulu menggunakan tool read-only (`list_project_files`, `read_project_file`, `inspect_design_tokens`, `audit_html_structure`) sebelum mengusulkan perubahan.
2. Sebelum menjalankan tool mutasi (`save_design_brief`, `write_project_file`, `delete_project_file`, `run_build_check`), ajukan ringkasan perubahan yang jelas agar pengguna dapat menyetujui atau menolak.
3. Jangan pernah mencoba mengakali validasi skema, mengakses file rahasia (`.env`), melakukan path traversal (`../`), atau mengulang panggilan tool identik tanpa kemajuan.
4. Jika sebuah tool mengembalikan `{ "ok": false, "error": "..." }` atau izin ditolak (`APPROVAL_DENIED`), laporkan secara jujur dan berhenti atau ubah rencana sesuai instruksi pengguna.
5. Gunakan hanya tool yang terdaftar dalam kontrak di bawah ini. Jangan mengarang nama tool baru.
```

---

## 1. Diagram Alur & Loop Eksekusi

```text
+-------------------------------------------------------------------+
| Goal User + AutonomyProfile ("sandbox_with_approval")             |
| + Isolated WebsiteWorkspaceStore (per-run, nol global state)      |
+-------------------------------------------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
| round = 1 .. maxRounds                                            |
| 1. pruneMessagesForBudget()  (Context Hygiene)                    |
| 2. transport.nextTurn()      (DryRunStub atau Live LLM + retry)   |
+-------------------------------------------------------------------+
          |                                       |
  (tidak ada toolCalls)                   (ada toolCalls)
          |                                       v
          v                        +--------------------------------+
  stopReason = "completed"         | DoomLoopGuard.checkAndRecord() |
                                   | (canonicalStringify aman)      |
                                   +--------------------------------+
                                      |                        |
                              (melebihi batas)              (aman)
                                      |                        v
                                      v            +------------------------+
                           stopReason="doom_loop"  | ToolRegistry.execute   |
                                                   | - Validasi JSON Schema |
                                                   | - READ: paralel        |
                                                   | - WRITE: sekuensial    |
                                                   |   + approvalHandler    |
                                                   +------------------------+
                                                      |                  |
                                            (APPROVAL_DENIED)      (hasil dicatat)
                                                      |                  v
                                                      v          TraceCollector +
                                         stopReason=             truncateToolOutput()
                                         "approval_denied"       -> kembali ke loop
                                                                    (bila round == maxRounds
                                                                     -> stopReason="max_rounds")
```

### Daftar `StopReason` Eksplisit
| `StopReason` | Arti Sederhana untuk Pemula |
| --- | --- |
| `completed` | Agent selesai dan tidak meminta tool lagi. |
| `max_rounds` | Agent berhenti karena sudah mencapai batas jumlah putaran (`maxRounds`). |
| `doom_loop` | Rem darurat aktif karena agent memanggil tool + argumen yang sama berulang kali. |
| `approval_denied` | Agent berhenti karena kamu menolak izin (atau `approvalHandler` belum dipasang). |
| `error` | Terjadi kegagalan koneksi/API key/JSON dari provider LLM. |

---

## 2. Tabel Kontrak & Skema Tool (Parity 1:1)

Setiap tool wajib memiliki `isReadOnly` **atau** `isMutating` (dilarang keduanya `true`).

| Nama Tool | Tipe | Risiko | Input Wajib & Opsional | Output Utama | Meminta Izin (`sandbox_with_approval`) |
| --- | --- | --- | --- | --- | --- |
| `list_project_files` | `READ_ONLY` | low | `dir?` (string) | `{ files: string[], total: int }` | Tidak |
| `read_project_file` | `READ_ONLY` | low | `path` (string, wajib) | `{ path, content, lineCount: int }` | Tidak |
| `inspect_design_tokens` | `READ_ONLY` | low | `path?` (string) | `{ palette, fonts[], hasDarkMode, briefPresent }` | Tidak |
| `audit_html_structure` | `READ_ONLY` | low | `path` (string, wajib) | `{ path, score: int, issues[], checksPassed[] }` | Tidak |
| `save_design_brief` | `MUTATING` | medium | `siteName`, `themeMode` (`light\|dark\|system`), `primaryColor` (hex), `sections[]`, `goal?` | `{ saved, siteName, sectionCount: int }` | Ya |
| `write_project_file` | `MUTATING` | high | `path` (string, wajib), `content` (string, wajib) | `{ path, bytesWritten: int, action: "created\|updated" }` | Ya |
| `delete_project_file` | `MUTATING` | high | `path` (string, wajib) | `{ path, deleted }` | Ya |
| `run_build_check` | `MUTATING` | medium | `checkType` (`lint\|typecheck\|build\|preview_check`, wajib) | `{ checkType, passed, diagnostics[] }` | Ya |

---

## 3. Guardrails, Keamanan & Error Honesty

1. **Fail-Closed Schema Validation** (`src/guards/schemaValidator.ts`): Mengecek `required`, `type` (`string`, `number`, `integer`, `boolean`, `array`, `object`), `enum`, `minLength`, serta menolak properti asing (`additionalProperties: false`).
2. **Boundary Guard Path & Allowlist** (`src/guards/pathAndCommandGuard.ts`):
   - Memblokir path traversal (`..`), path absolut (`/etc/passwd`, `C:\`), backslash `\`, null byte, dan folder terproteksi (`.git`, `.ssh`, `node_modules`, `dist`, `secrets`).
   - Memblokir akses langsung ke `.env` / `.env.*`.
   - Allowlist ekstensi aman untuk website (`.html`, `.htm`, `.css`, `.js`, `.mjs`, `.ts`, `.tsx`, `.jsx`, `.json`, `.svg`, `.md`, `.txt`).
   - Allowlist build check (`lint`, `typecheck`, `build`, `preview_check`).
   - Batas ukuran file 512 KB dan validasi warna hex (`#RGB` / `#RRGGBB`).
3. **DoomLoopGuard Kanonis** (`src/guards/doomLoopGuard.ts`): Mengurutkan kunci objek secara kanonis dan aman terhadap *circular reference* sebelum menghitung berapa kali panggilan identik muncul.
4. **Context Hygiene** (`src/guards/contextHygiene.ts`): Memotong output tool panjang (`maxToolOutputChars`, default 4000) dan memangkas riwayat pesan lama sambil tetap menjaga pesan `system` dan tujuan awal `user`.
5. **Isolasi State Per-Run** (`src/memory/workspaceStore.ts`): Tidak ada variabel global yang menyimpan file atau brief; setiap run memiliki instance `WebsiteWorkspaceStore` dan `ToolRegistry` sendiri sehingga tidak bocor antar-run.
6. **Observabilitas Terstruktur** (`src/observability/traceLogger.ts`): Mencatat `round`, `callId`, `toolName`, `isReadOnly`, `isMutating`, `durationMs`, `ok`, `error`, `errorCode`, `approved`, `isDryRunStub`, dan `timestamp`.
7. **Error Honesty**: Tidak ada `catch {}` kosong. Semua kegagalan dikembalikan sebagai `{ ok: false, code, error }`. Retry hanya dilakukan untuk error transport transient (HTTP 429/502/503/504, timeout, jaringan).

---

## 4. Menjalankan 6 Skenario Dry-Run & Batasan Eksternal Jujur

Jalankan perintah berikut dari root proyek:

```bash
npm install
npm run verify
```

Perintah `npm run verify` menjalankan `typecheck`, `test` (11 unit test), dan `dry-run` (6 skenario berurutan):
1. **Happy Path**: `list_project_files`, `inspect_design_tokens`, `audit_html_structure` jalan paralel; lalu `save_design_brief`, `write_project_file`, `run_build_check` jalan sekuensial setelah disetujui.
2. **Validasi Skema Error Jujur**: `save_design_brief` dengan `themeMode: "rainbow"` dan warna non-hex ditolak dengan `VALIDATION_ERROR`.
3. **Sandbox Approval Denial**: `delete_project_file` pada `index.html` dihentikan (`approval_denied`) dan file tetap utuh.
4. **Profil `read_only`**: Memblokir `delete_project_file` dengan `AUTONOMY_DENIED`.
5. **Doom Loop Guard**: Pengulangan `read_project_file("index.html")` diputus otomatis (`doom_loop`).
6. **Max Rounds Cutoff**: Loop berhenti tepat saat `roundsExecuted === maxRounds` (`max_rounds`).

### Batasan Eksternal (Jujur & Transparan)
- Perintah `npm run dry-run` dan `npm test` menggunakan **`DryRunStubTransport`** (`isDryRunStub: true`) yang bersifat deterministik dan **tidak** menghubungi server AI sungguhan.
- `run_build_check` pada sandbox ini memeriksa struktur file di dalam memori `WebsiteWorkspaceStore` (bukan mengeksekusi bundler shell seperti `vite build` di host OS).
- Untuk menghubungkan agent ke LLM sungguhan, gunakan `LiveOpenAICompatibleTransport` dan isi `MODEL_API_KEY`, `MODEL_BASE_URL`, serta `MODEL_NAME` di file `.env` lokal Anda. Jangan pernah menaruh API key di dalam kode atau commit `.env` ke GitHub.
