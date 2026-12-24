import type { BuildCheckType } from "../contracts/types";

const ALLOWED_EXTENSIONS = new Set<string>([
  ".html",
  ".htm",
  ".css",
  ".js",
  ".mjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".json",
  ".svg",
  ".md",
  ".txt",
]);

const FORBIDDEN_SEGMENTS = new Set<string>([
  ".git",
  ".ssh",
  "node_modules",
  "dist",
  "dist-test",
  "secrets",
]);

const ALLOWED_BUILD_CHECKS = new Set<BuildCheckType>([
  "lint",
  "typecheck",
  "build",
  "preview_check",
]);

const MAX_PROJECT_FILE_BYTES = 512 * 1024;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export type GuardResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export function validateSafeProjectPath(rawPath: string): GuardResult<string> {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return { ok: false, error: "Path file tidak boleh kosong." };
  }

  if (rawPath.includes("\0")) {
    return { ok: false, error: "Path file mengandung karakter null yang tidak diizinkan." };
  }

  if (rawPath.includes("\\")) {
    return { ok: false, error: "Gunakan garis miring '/' (POSIX), bukan backslash '\\'." };
  }

  if (rawPath.startsWith("/") || /^[a-zA-Z]:/.test(rawPath)) {
    return { ok: false, error: "Path absolut tidak diizinkan. Gunakan path relatif di dalam proyek." };
  }

  const normalized = rawPath
    .trim()
    .replace(/^\.\//, "")
    .replace(/\/{2,}/g, "/");

  if (normalized.length === 0 || normalized.endsWith("/")) {
    return { ok: false, error: "Path harus menunjuk ke file spesifik, bukan folder." };
  }

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      return { ok: false, error: "Path traversal ('..' atau segmen tidak valid) diblokir." };
    }
    const lower = segment.toLowerCase();
    if (FORBIDDEN_SEGMENTS.has(lower)) {
      return { ok: false, error: `Akses ke folder terproteksi "${segment}" diblokir.` };
    }
    if (lower === ".env" || lower.startsWith(".env.")) {
      return { ok: false, error: "Akses langsung ke file rahasia .env diblokir." };
    }
  }

  const fileName = segments[segments.length - 1] ?? "";
  const dotIndex = fileName.lastIndexOf(".");
  const ext = dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : "";

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Ekstensi file "${ext || "(tanpa ekstensi)"}" tidak diizinkan untuk website builder.`,
    };
  }

  return { ok: true, value: normalized };
}

export function validateSafeDirectoryPrefix(rawDir?: string): GuardResult<string> {
  if (rawDir === undefined || rawDir.trim() === "" || rawDir.trim() === ".") {
    return { ok: true, value: "" };
  }
  if (rawDir.includes("\0") || rawDir.includes("\\") || rawDir.startsWith("/") || /^[a-zA-Z]:/.test(rawDir)) {
    return { ok: false, error: "Prefix direktori harus berupa path relatif POSIX tanpa backslash." };
  }
  const normalized = rawDir
    .trim()
    .replace(/^\.\//, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      return { ok: false, error: "Path traversal pada filter direktori diblokir." };
    }
    if (FORBIDDEN_SEGMENTS.has(segment.toLowerCase())) {
      return { ok: false, error: `Direktori terproteksi "${segment}" tidak boleh diindeks.` };
    }
  }

  return { ok: true, value: normalized };
}

export function validateFileContentSize(content: string): GuardResult<number> {
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_PROJECT_FILE_BYTES) {
    return {
      ok: false,
      error: `Ukuran file (${bytes} byte) melebihi batas aman ${MAX_PROJECT_FILE_BYTES} byte.`,
    };
  }
  return { ok: true, value: bytes };
}

export function validateHexColor(color: string): GuardResult<string> {
  const trimmed = color.trim();
  if (!HEX_COLOR_PATTERN.test(trimmed)) {
    return { ok: false, error: `Warna "${color}" harus berformat hex valid (contoh: #2563EB).` };
  }
  return { ok: true, value: trimmed.toUpperCase() };
}

export function validateAllowedBuildCheck(checkType: string): GuardResult<BuildCheckType> {
  if (!ALLOWED_BUILD_CHECKS.has(checkType as BuildCheckType)) {
    return {
      ok: false,
      error: `Jenis build check "${checkType}" tidak terdaftar dalam allowlist.`,
    };
  }
  return { ok: true, value: checkType as BuildCheckType };
}
