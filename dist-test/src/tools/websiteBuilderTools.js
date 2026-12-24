import { validateAllowedBuildCheck, validateFileContentSize, validateHexColor, validateSafeDirectoryPrefix, validateSafeProjectPath, } from "../guards/pathAndCommandGuard.js";
function extractLocalReferences(html) {
    const refs = [];
    const pattern = /(?:href|src)\s*=\s*["']([^"']+)["']/gi;
    let match = pattern.exec(html);
    while (match !== null) {
        const raw = (match[1] ?? "").trim();
        if (raw.length > 0 &&
            !raw.startsWith("http://") &&
            !raw.startsWith("https://") &&
            !raw.startsWith("//") &&
            !raw.startsWith("#") &&
            !raw.startsWith("mailto:") &&
            !raw.startsWith("data:")) {
            refs.push(raw.replace(/^\.\//, ""));
        }
        match = pattern.exec(html);
    }
    return refs;
}
function hasBalancedBraces(css) {
    let depth = 0;
    for (const ch of css) {
        if (ch === "{") {
            depth += 1;
        }
        else if (ch === "}") {
            depth -= 1;
            if (depth < 0) {
                return false;
            }
        }
    }
    return depth === 0;
}
function runDeterministicHtmlAudit(path, content, ctx) {
    const issues = [];
    const checksPassed = [];
    const lower = content.toLowerCase();
    const check = (condition, passLabel, failLabel) => {
        if (condition) {
            checksPassed.push(passLabel);
        }
        else {
            issues.push(failLabel);
        }
    };
    check(lower.includes("<!doctype html>"), "DOCTYPE HTML5 tersedia", "Missing <!doctype html>");
    check(/<html[^>]*\blang\s*=/.test(lower), "Atribut lang pada <html> tersedia", "Atribut lang pada <html> belum ada");
    check(/<meta[^>]*name=["']viewport["']/.test(lower), "Meta viewport responsif tersedia", "Meta viewport responsif belum ada");
    check(/<title>[^<]+<\/title>/i.test(content), "Elemen <title> terisi", "Elemen <title> kosong atau tidak ditemukan");
    check(/<h1[\s>]/i.test(content), "Heading utama <h1> tersedia", "Heading utama <h1> belum ditemukan");
    check(/<main[\s>]/i.test(content), "Landmark semantik <main> tersedia", "Landmark semantik <main> belum ada");
    const imgTags = content.match(/<img\b[^>]*>/gi) ?? [];
    const missingAlt = imgTags.filter((tag) => !/\balt\s*=/i.test(tag)).length;
    check(missingAlt === 0, "Semua tag <img> memiliki atribut alt", `${missingAlt} tag <img> belum memiliki atribut alt`);
    const refs = extractLocalReferences(content);
    const brokenRefs = refs.filter((ref) => !ctx.store.hasFile(ref));
    check(brokenRefs.length === 0, "Semua referensi file lokal valid", `Referensi file lokal tidak ditemukan: ${brokenRefs.join(", ")}`);
    const totalChecks = checksPassed.length + issues.length;
    const score = totalChecks === 0 ? 100 : Math.round((checksPassed.length / totalChecks) * 100);
    return { path, score, issues, checksPassed };
}
function executeBuildCheck(checkType, ctx) {
    const diagnostics = [];
    const files = ctx.store.listFiles();
    if (checkType === "lint") {
        for (const filePath of files) {
            const entry = ctx.store.readFile(filePath);
            if (!entry) {
                continue;
            }
            if (filePath.endsWith(".html") || filePath.endsWith(".htm")) {
                const audit = runDeterministicHtmlAudit(filePath, entry.content, ctx);
                for (const issue of audit.issues) {
                    diagnostics.push(`[${filePath}] ${issue}`);
                }
            }
            if (filePath.endsWith(".css") && !hasBalancedBraces(entry.content)) {
                diagnostics.push(`[${filePath}] Kurung kurawal CSS '{' dan '}' tidak seimbang.`);
            }
        }
    }
    else if (checkType === "typecheck") {
        for (const filePath of files) {
            const entry = ctx.store.readFile(filePath);
            if (!entry) {
                continue;
            }
            if (filePath.endsWith(".json")) {
                try {
                    JSON.parse(entry.content);
                }
                catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    diagnostics.push(`[${filePath}] JSON tidak valid: ${msg}`);
                }
            }
            if (filePath.endsWith(".html") || filePath.endsWith(".htm")) {
                const refs = extractLocalReferences(entry.content);
                for (const ref of refs) {
                    if (!ctx.store.hasFile(ref)) {
                        diagnostics.push(`[${filePath}] Referensi aset "${ref}" tidak ada di proyek.`);
                    }
                }
            }
        }
    }
    else if (checkType === "build") {
        const indexEntry = ctx.store.readFile("index.html");
        if (!indexEntry) {
            diagnostics.push("Entrypoint utama index.html tidak ditemukan.");
        }
        else {
            const refs = extractLocalReferences(indexEntry.content);
            for (const ref of refs) {
                if (!ctx.store.hasFile(ref)) {
                    diagnostics.push(`Build gagal: aset "${ref}" dirujuk dari index.html tetapi belum tersedia.`);
                }
            }
        }
        let totalBytes = 0;
        for (const filePath of files) {
            const entry = ctx.store.readFile(filePath);
            if (entry) {
                totalBytes += entry.bytes;
            }
        }
        if (totalBytes > 2 * 1024 * 1024) {
            diagnostics.push(`Total ukuran proyek (${totalBytes} byte) melebihi anggaran awal 2 MB.`);
        }
    }
    else if (checkType === "preview_check") {
        const indexEntry = ctx.store.readFile("index.html");
        if (!indexEntry) {
            diagnostics.push("Preview check gagal: index.html tidak ditemukan.");
        }
        else {
            const audit = runDeterministicHtmlAudit("index.html", indexEntry.content, ctx);
            for (const issue of audit.issues) {
                diagnostics.push(`[preview] ${issue}`);
            }
            if (!/<header[\s>]/i.test(indexEntry.content) || !/<footer[\s>]/i.test(indexEntry.content)) {
                diagnostics.push("[preview] Disarankan menyertakan elemen <header> dan <footer>.");
            }
        }
    }
    const passed = diagnostics.length === 0;
    ctx.store.recordBuildCheck(checkType, passed, diagnostics);
    return { checkType, passed, diagnostics };
}
export const listProjectFilesTool = {
    name: "list_project_files",
    description: "Menampilkan daftar file website di dalam workspace sandbox secara read-only.",
    isReadOnly: true,
    isMutating: false,
    riskLevel: "low",
    inputSchema: {
        type: "object",
        properties: {
            dir: {
                type: "string",
                description: "Opsional: subfolder relatif untuk memfilter daftar file (contoh: styles).",
            },
        },
        required: [],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            files: {
                type: "array",
                description: "Daftar path file relatif yang ditemukan.",
                items: { type: "string", description: "Path file relatif." },
            },
            total: {
                type: "integer",
                description: "Jumlah file yang ditemukan.",
            },
        },
        required: ["files", "total"],
        additionalProperties: false,
    },
    handler(input, context) {
        const dirCheck = validateSafeDirectoryPrefix(input.dir);
        if (!dirCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: dirCheck.error };
        }
        const files = context.store.listFiles(dirCheck.value);
        return {
            ok: true,
            data: { files, total: files.length },
            summary: `Ditemukan ${files.length} file proyek.`,
        };
    },
};
export const readProjectFileTool = {
    name: "read_project_file",
    description: "Membaca isi satu file website relatif di dalam workspace sandbox.",
    isReadOnly: true,
    isMutating: false,
    riskLevel: "low",
    inputSchema: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Path relatif file proyek (contoh: index.html atau styles/main.css).",
                minLength: 1,
            },
        },
        required: ["path"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Path file yang dibaca." },
            content: { type: "string", description: "Isi teks file." },
            lineCount: { type: "integer", description: "Jumlah baris file." },
        },
        required: ["path", "content", "lineCount"],
        additionalProperties: false,
    },
    handler(input, context) {
        const pathCheck = validateSafeProjectPath(input.path);
        if (!pathCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: pathCheck.error };
        }
        const entry = context.store.readFile(pathCheck.value);
        if (!entry) {
            return {
                ok: false,
                code: "NOT_FOUND",
                error: `File "${pathCheck.value}" tidak ditemukan di proyek.`,
            };
        }
        const lineCount = entry.content.split("\n").length;
        return {
            ok: true,
            data: {
                path: entry.path,
                content: entry.content,
                lineCount,
            },
            summary: `Membaca ${entry.path} (${lineCount} baris).`,
        };
    },
};
export const inspectDesignTokensTool = {
    name: "inspect_design_tokens",
    description: "Memeriksa palet warna, tipografi, dukungan dark mode, dan status design brief website.",
    isReadOnly: true,
    isMutating: false,
    riskLevel: "low",
    inputSchema: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Opsional: path file JSON token desain (default: design-tokens.json).",
            },
        },
        required: [],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            palette: { type: "object", description: "Pasangan nama warna dan nilai hex." },
            fonts: {
                type: "array",
                description: "Daftar font yang digunakan.",
                items: { type: "string", description: "Nama font." },
            },
            hasDarkMode: { type: "boolean", description: "Apakah token menyediakan dark mode." },
            briefPresent: { type: "boolean", description: "Apakah design brief sudah tersimpan." },
        },
        required: ["palette", "fonts", "hasDarkMode", "briefPresent"],
        additionalProperties: false,
    },
    handler(input, context) {
        const targetPath = input.path ?? "design-tokens.json";
        const pathCheck = validateSafeProjectPath(targetPath);
        if (!pathCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: pathCheck.error };
        }
        const entry = context.store.readFile(pathCheck.value);
        if (!entry) {
            return {
                ok: false,
                code: "NOT_FOUND",
                error: `File token desain "${pathCheck.value}" belum tersedia.`,
            };
        }
        let parsed;
        try {
            parsed = JSON.parse(entry.content);
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                ok: false,
                code: "VALIDATION_ERROR",
                error: `Isi "${pathCheck.value}" bukan JSON valid: ${msg}`,
            };
        }
        const record = typeof parsed === "object" && parsed !== null ? parsed : {};
        const paletteRaw = typeof record.palette === "object" && record.palette !== null
            ? record.palette
            : {};
        const palette = {};
        for (const [k, v] of Object.entries(paletteRaw)) {
            if (typeof v === "string") {
                palette[k] = v;
            }
        }
        const fonts = Array.isArray(record.fonts)
            ? record.fonts.filter((f) => typeof f === "string")
            : [];
        const hasDarkMode = record.hasDarkMode === true;
        const briefPresent = context.store.getDesignBrief() !== null;
        return {
            ok: true,
            data: { palette, fonts, hasDarkMode, briefPresent },
            summary: `Token desain terbaca (${Object.keys(palette).length} warna, ${fonts.length} font).`,
        };
    },
};
export const auditHtmlStructureTool = {
    name: "audit_html_structure",
    description: "Mengaudit kelengkapan semantik, aksesibilitas dasar, meta viewport, dan tautan lokal file HTML.",
    isReadOnly: true,
    isMutating: false,
    riskLevel: "low",
    inputSchema: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Path relatif file HTML yang akan diaudit (contoh: index.html).",
                minLength: 1,
            },
        },
        required: ["path"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Path HTML yang diaudit." },
            score: { type: "integer", description: "Skor kesehatan HTML 0-100." },
            issues: {
                type: "array",
                description: "Daftar temuan masalah.",
                items: { type: "string", description: "Deskripsi masalah." },
            },
            checksPassed: {
                type: "array",
                description: "Daftar pemeriksaan yang lulus.",
                items: { type: "string", description: "Deskripsi check lulus." },
            },
        },
        required: ["path", "score", "issues", "checksPassed"],
        additionalProperties: false,
    },
    handler(input, context) {
        const pathCheck = validateSafeProjectPath(input.path);
        if (!pathCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: pathCheck.error };
        }
        if (!pathCheck.value.endsWith(".html") && !pathCheck.value.endsWith(".htm")) {
            return {
                ok: false,
                code: "VALIDATION_ERROR",
                error: "audit_html_structure hanya menerima file berekstensi .html atau .htm.",
            };
        }
        const entry = context.store.readFile(pathCheck.value);
        if (!entry) {
            return {
                ok: false,
                code: "NOT_FOUND",
                error: `File HTML "${pathCheck.value}" tidak ditemukan.`,
            };
        }
        const report = runDeterministicHtmlAudit(entry.path, entry.content, context);
        return {
            ok: true,
            data: report,
            summary: `Audit ${entry.path}: skor ${report.score}/100 (${report.issues.length} temuan).`,
        };
    },
};
export const saveDesignBriefTool = {
    name: "save_design_brief",
    description: "Menyimpan atau memperbarui rencana desain (design brief) website di state sandbox.",
    isReadOnly: false,
    isMutating: true,
    riskLevel: "medium",
    inputSchema: {
        type: "object",
        properties: {
            siteName: {
                type: "string",
                description: "Nama website atau brand.",
                minLength: 2,
            },
            themeMode: {
                type: "string",
                description: "Mode tema utama website.",
                enum: ["light", "dark", "system"],
            },
            primaryColor: {
                type: "string",
                description: "Warna utama dalam format hex (contoh: #8B4513).",
            },
            sections: {
                type: "array",
                description: "Daftar bagian/section halaman website.",
                items: { type: "string", description: "Nama section." },
            },
            goal: {
                type: "string",
                description: "Opsional: tujuan utama website.",
            },
        },
        required: ["siteName", "themeMode", "primaryColor", "sections"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            saved: { type: "boolean", description: "Status penyimpanan brief." },
            siteName: { type: "string", description: "Nama situs tersimpan." },
            sectionCount: { type: "integer", description: "Jumlah section." },
        },
        required: ["saved", "siteName", "sectionCount"],
        additionalProperties: false,
    },
    summarizeApproval(input) {
        return `Menyimpan design brief untuk "${input.siteName}" (${input.themeMode}, warna ${input.primaryColor}, ${input.sections.length} section).`;
    },
    handler(input, context) {
        const colorCheck = validateHexColor(input.primaryColor);
        if (!colorCheck.ok) {
            return { ok: false, code: "VALIDATION_ERROR", error: colorCheck.error };
        }
        const cleanSections = input.sections.map((s) => s.trim()).filter((s) => s.length > 0);
        if (cleanSections.length === 0) {
            return {
                ok: false,
                code: "VALIDATION_ERROR",
                error: "sections harus memiliki minimal satu nama bagian halaman.",
            };
        }
        const saved = context.store.saveDesignBrief({
            siteName: input.siteName.trim(),
            themeMode: input.themeMode,
            primaryColor: colorCheck.value,
            sections: cleanSections,
            goal: (input.goal ?? "").trim(),
        });
        return {
            ok: true,
            data: {
                saved: true,
                siteName: saved.siteName,
                sectionCount: saved.sections.length,
            },
            summary: `Design brief "${saved.siteName}" tersimpan.`,
        };
    },
};
export const writeProjectFileTool = {
    name: "write_project_file",
    description: "Membuat atau memperbarui file website di dalam workspace sandbox setelah melewati izin.",
    isReadOnly: false,
    isMutating: true,
    riskLevel: "high",
    inputSchema: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Path relatif file proyek yang akan ditulis (contoh: index.html).",
                minLength: 1,
            },
            content: {
                type: "string",
                description: "Isi teks lengkap file.",
            },
        },
        required: ["path", "content"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Path file yang ditulis." },
            bytesWritten: { type: "integer", description: "Jumlah byte yang ditulis." },
            action: {
                type: "string",
                description: "Apakah file baru dibuat atau diperbarui.",
                enum: ["created", "updated"],
            },
        },
        required: ["path", "bytesWritten", "action"],
        additionalProperties: false,
    },
    summarizeApproval(input) {
        const bytes = Buffer.byteLength(input.content, "utf8");
        return `Menulis file "${input.path}" (${bytes} byte) ke sandbox.`;
    },
    handler(input, context) {
        const pathCheck = validateSafeProjectPath(input.path);
        if (!pathCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: pathCheck.error };
        }
        const sizeCheck = validateFileContentSize(input.content);
        if (!sizeCheck.ok) {
            return { ok: false, code: "VALIDATION_ERROR", error: sizeCheck.error };
        }
        const { entry, action } = context.store.writeFile(pathCheck.value, input.content);
        return {
            ok: true,
            data: {
                path: entry.path,
                bytesWritten: entry.bytes,
                action,
            },
            summary: `File ${entry.path} berhasil di-${action === "created" ? "buat" : "perbarui"} (${entry.bytes} byte).`,
        };
    },
};
export const deleteProjectFileTool = {
    name: "delete_project_file",
    description: "Menghapus satu file website dari workspace sandbox setelah mendapat persetujuan.",
    isReadOnly: false,
    isMutating: true,
    riskLevel: "high",
    inputSchema: {
        type: "object",
        properties: {
            path: {
                type: "string",
                description: "Path relatif file proyek yang akan dihapus.",
                minLength: 1,
            },
        },
        required: ["path"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            path: { type: "string", description: "Path file yang dihapus." },
            deleted: { type: "boolean", description: "Apakah file berhasil dihapus." },
        },
        required: ["path", "deleted"],
        additionalProperties: false,
    },
    summarizeApproval(input) {
        return `Menghapus file "${input.path}" dari sandbox.`;
    },
    handler(input, context) {
        const pathCheck = validateSafeProjectPath(input.path);
        if (!pathCheck.ok) {
            return { ok: false, code: "PATH_DENIED", error: pathCheck.error };
        }
        const deleted = context.store.deleteFile(pathCheck.value);
        if (!deleted) {
            return {
                ok: false,
                code: "NOT_FOUND",
                error: `Tidak bisa menghapus: file "${pathCheck.value}" tidak ditemukan.`,
            };
        }
        return {
            ok: true,
            data: { path: pathCheck.value, deleted: true },
            summary: `File ${pathCheck.value} dihapus dari sandbox.`,
        };
    },
};
export const runBuildCheckTool = {
    name: "run_build_check",
    description: "Menjalankan pemeriksaan lint, typecheck, build, atau preview_check secara deterministik pada sandbox.",
    isReadOnly: false,
    isMutating: true,
    riskLevel: "medium",
    inputSchema: {
        type: "object",
        properties: {
            checkType: {
                type: "string",
                description: "Jenis pemeriksaan allowlist yang diizinkan.",
                enum: ["lint", "typecheck", "build", "preview_check"],
            },
        },
        required: ["checkType"],
        additionalProperties: false,
    },
    outputSchema: {
        type: "object",
        properties: {
            checkType: { type: "string", description: "Jenis pemeriksaan yang dijalankan." },
            passed: { type: "boolean", description: "True jika nol diagnostik error." },
            diagnostics: {
                type: "array",
                description: "Daftar temuan pemeriksaan.",
                items: { type: "string", description: "Satu baris temuan." },
            },
        },
        required: ["checkType", "passed", "diagnostics"],
        additionalProperties: false,
    },
    summarizeApproval(input) {
        return `Menjalankan pemeriksaan sandbox "${input.checkType}" dan menyimpan riwayatnya.`;
    },
    handler(input, context) {
        const check = validateAllowedBuildCheck(input.checkType);
        if (!check.ok) {
            return { ok: false, code: "VALIDATION_ERROR", error: check.error };
        }
        const result = executeBuildCheck(check.value, context);
        return {
            ok: true,
            data: result,
            summary: result.passed
                ? `Build check "${result.checkType}" LULUS tanpa temuan.`
                : `Build check "${result.checkType}" menemukan ${result.diagnostics.length} catatan.`,
        };
    },
};
export function createWebsiteBuilderTools() {
    return [
        listProjectFilesTool,
        readProjectFileTool,
        inspectDesignTokensTool,
        auditHtmlStructureTool,
        saveDesignBriefTool,
        writeProjectFileTool,
        deleteProjectFileTool,
        runBuildCheckTool,
    ];
}
