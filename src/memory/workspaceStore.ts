import type {
  BuildCheckRecord,
  BuildCheckType,
  DesignBrief,
  WebsiteFileEntry,
  WorkspaceStoreContract,
  WorkspaceStoreSnapshot,
} from "../contracts/types";

function computeBytes(content: string): number {
  return Buffer.byteLength(content, "utf8");
}

function nowIso(): string {
  return new Date().toISOString();
}

export class WebsiteWorkspaceStore implements WorkspaceStoreContract {
  private readonly files = new Map<string, WebsiteFileEntry>();
  private designBrief: DesignBrief | null = null;
  private readonly buildHistory: BuildCheckRecord[] = [];
  private revision = 0;

  constructor(initialFiles?: Readonly<Record<string, string>>, initialBrief?: DesignBrief | null) {
    if (initialFiles) {
      for (const [path, content] of Object.entries(initialFiles)) {
        this.files.set(path, {
          path,
          content,
          bytes: computeBytes(content),
          updatedAt: nowIso(),
        });
      }
    }
    if (initialBrief) {
      this.designBrief = {
        ...initialBrief,
        sections: [...initialBrief.sections],
      };
    }
  }

  listFiles(dir?: string): string[] {
    const normalizedDir = (dir ?? "").trim().replace(/^\/+|\/+$/g, "");
    const allPaths = Array.from(this.files.keys()).sort();
    if (normalizedDir === "") {
      return allPaths;
    }
    const prefix = `${normalizedDir}/`;
    return allPaths.filter((filePath) => filePath.startsWith(prefix));
  }

  readFile(path: string): WebsiteFileEntry | null {
    const entry = this.files.get(path);
    if (!entry) {
      return null;
    }
    return { ...entry };
  }

  hasFile(path: string): boolean {
    return this.files.has(path);
  }

  writeFile(
    path: string,
    content: string,
  ): { entry: WebsiteFileEntry; action: "created" | "updated" } {
    const action = this.files.has(path) ? "updated" : "created";
    const entry: WebsiteFileEntry = {
      path,
      content,
      bytes: computeBytes(content),
      updatedAt: nowIso(),
    };
    this.files.set(path, entry);
    this.revision += 1;
    return { entry: { ...entry }, action };
  }

  deleteFile(path: string): boolean {
    const removed = this.files.delete(path);
    if (removed) {
      this.revision += 1;
    }
    return removed;
  }

  saveDesignBrief(brief: Omit<DesignBrief, "updatedAt">): DesignBrief {
    const saved: DesignBrief = {
      siteName: brief.siteName,
      themeMode: brief.themeMode,
      primaryColor: brief.primaryColor,
      sections: [...brief.sections],
      goal: brief.goal,
      updatedAt: nowIso(),
    };
    this.designBrief = saved;
    this.revision += 1;
    return {
      ...saved,
      sections: [...saved.sections],
    };
  }

  getDesignBrief(): DesignBrief | null {
    if (!this.designBrief) {
      return null;
    }
    return {
      ...this.designBrief,
      sections: [...this.designBrief.sections],
    };
  }

  recordBuildCheck(
    checkType: BuildCheckType,
    passed: boolean,
    diagnostics: readonly string[],
  ): BuildCheckRecord {
    const record: BuildCheckRecord = {
      checkType,
      passed,
      diagnostics: [...diagnostics],
      checkedAt: nowIso(),
    };
    this.buildHistory.push(record);
    this.revision += 1;
    return {
      ...record,
      diagnostics: [...record.diagnostics],
    };
  }

  getBuildHistory(): readonly BuildCheckRecord[] {
    return this.buildHistory.map((item) => ({
      ...item,
      diagnostics: [...item.diagnostics],
    }));
  }

  snapshot(): WorkspaceStoreSnapshot {
    return {
      filePaths: Array.from(this.files.keys()).sort(),
      designBrief: this.getDesignBrief(),
      buildHistory: this.getBuildHistory(),
      revision: this.revision,
    };
  }
}

export function createStarterWebsiteStore(): WebsiteWorkspaceStore {
  return new WebsiteWorkspaceStore({
    "index.html": `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Kopi Nusantara — Kedai Kopi Lokal</title>
    <link rel="stylesheet" href="styles/main.css" />
  </head>
  <body>
    <header class="site-header">
      <nav aria-label="Navigasi utama">
        <strong>Kopi Nusantara</strong>
      </nav>
    </header>
    <main>
      <section class="hero">
        <h1>Seduhan Hangat dari Petani Lokal</h1>
        <p>Nikmati biji kopi pilihan dari Gayo, Toraja, dan Flores.</p>
      </section>
    </main>
    <footer>
      <p>Kopi Nusantara &copy; 2025</p>
    </footer>
    <script src="scripts/app.js" defer></script>
  </body>
</html>
`,
    "styles/main.css": `:root {
  --bg: #FAF9F6;
  --surface: #FFFFFF;
  --ink: #1F2421;
  --accent: #8B4513;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #151412;
    --surface: #211E1A;
    --ink: #F5F2EC;
    --accent: #D98A4E;
  }
}

body {
  margin: 0;
  font-family: "Plus Jakarta Sans", system-ui, sans-serif;
  background: var(--bg);
  color: var(--ink);
}
`,
    "scripts/app.js": `document.addEventListener("DOMContentLoaded", () => {
  const title = document.querySelector("h1");
  if (title) {
    title.dataset.ready = "true";
  }
});
`,
    "design-tokens.json": JSON.stringify(
      {
        palette: {
          background: "#FAF9F6",
          surface: "#FFFFFF",
          ink: "#1F2421",
          primary: "#8B4513",
          darkBackground: "#151412",
        },
        fonts: ["Plus Jakarta Sans", "Fraunces"],
        hasDarkMode: true,
      },
      null,
      2,
    ),
  });
}
