# Project Memory (ADAM.md)

File ini menyimpan konvensi arsitektur, command terverifikasi, dan catatan bug proyek untuk Adam Studio Agent.

<!-- ADAM:MEMORY_START -->
## Verified Commands
- `npm run typecheck && npm run build && npm test && npm run dry-run`

## Architecture Decisions
- Website Builder Agent Harness (TypeScript/Node.js, ESM NodeNext) dengan profil otonomi default sandbox_with_approval. Arsitektur modular: src/contracts/types.ts, src/guards/* (schemaValidator, doomLoopGuard circular-safe, pathAndCommandGuard, contextHygiene), src/memory/workspaceStore.ts (state ter-isolasi per-run), src/observability/traceLogger.ts, src/tools/* (ToolRegistry paralel untuk read-onl

## Conventions
- (belum ada)

## Known Gotchas & Fixes
- (belum ada)
<!-- ADAM:MEMORY_END -->
