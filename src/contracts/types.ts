export type AutonomyProfile =
  | "read_only"
  | "workspace_tools"
  | "sandbox_with_approval";

export type StopReason =
  | "completed"
  | "max_rounds"
  | "doom_loop"
  | "error"
  | "approval_denied";

export type ToolErrorCode =
  | "UNKNOWN_TOOL"
  | "VALIDATION_ERROR"
  | "AUTONOMY_DENIED"
  | "APPROVAL_DENIED"
  | "PATH_DENIED"
  | "NOT_FOUND"
  | "EXECUTION_ERROR";

export type JsonSchemaType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "array"
  | "object";

export interface JsonSchemaProperty {
  readonly type: JsonSchemaType;
  readonly description: string;
  readonly enum?: readonly (string | number | boolean)[];
  readonly items?: JsonSchemaProperty;
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
}

export interface JsonSchemaObject {
  readonly type: "object";
  readonly description?: string;
  readonly properties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required: readonly string[];
  readonly additionalProperties: boolean;
}

export interface ToolManifestEntry {
  readonly name: string;
  readonly description: string;
  readonly isReadOnly: boolean;
  readonly isMutating: boolean;
  readonly riskLevel: "low" | "medium" | "high";
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
}

export interface WebsiteFileEntry {
  readonly path: string;
  readonly content: string;
  readonly bytes: number;
  readonly updatedAt: string;
}

export type ThemeMode = "light" | "dark" | "system";

export interface DesignBrief {
  readonly siteName: string;
  readonly themeMode: ThemeMode;
  readonly primaryColor: string;
  readonly sections: readonly string[];
  readonly goal: string;
  readonly updatedAt: string;
}

export type BuildCheckType =
  | "lint"
  | "typecheck"
  | "build"
  | "preview_check";

export interface BuildCheckRecord {
  readonly checkType: BuildCheckType;
  readonly passed: boolean;
  readonly diagnostics: readonly string[];
  readonly checkedAt: string;
}

export interface WorkspaceStoreSnapshot {
  readonly filePaths: readonly string[];
  readonly designBrief: DesignBrief | null;
  readonly buildHistory: readonly BuildCheckRecord[];
  readonly revision: number;
}

export interface WorkspaceStoreContract {
  listFiles(dir?: string): string[];
  readFile(path: string): WebsiteFileEntry | null;
  hasFile(path: string): boolean;
  writeFile(path: string, content: string): { entry: WebsiteFileEntry; action: "created" | "updated" };
  deleteFile(path: string): boolean;
  saveDesignBrief(brief: Omit<DesignBrief, "updatedAt">): DesignBrief;
  getDesignBrief(): DesignBrief | null;
  recordBuildCheck(checkType: BuildCheckType, passed: boolean, diagnostics: readonly string[]): BuildCheckRecord;
  getBuildHistory(): readonly BuildCheckRecord[];
  snapshot(): WorkspaceStoreSnapshot;
}

export interface ToolExecutionContext {
  readonly runId: string;
  readonly autonomyProfile: AutonomyProfile;
  readonly store: WorkspaceStoreContract;
}

export type ToolExecutionSuccess<TOutput = unknown> = {
  readonly ok: true;
  readonly data: TOutput;
  readonly summary: string;
};

export type ToolExecutionFailure = {
  readonly ok: false;
  readonly error: string;
  readonly code: ToolErrorCode;
};

export type ToolExecutionResult<TOutput = unknown> =
  | ToolExecutionSuccess<TOutput>
  | ToolExecutionFailure;

export interface ToolDefinition<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> {
  readonly name: string;
  readonly description: string;
  readonly isReadOnly: boolean;
  readonly isMutating: boolean;
  readonly riskLevel: "low" | "medium" | "high";
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly summarizeApproval?: (input: TInput) => string;
  readonly handler: (
    input: TInput,
    context: ToolExecutionContext,
  ) => Promise<ToolExecutionResult<TOutput>> | ToolExecutionResult<TOutput>;
}

export interface ToolCallRequest {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

export interface ToolResultMessageContent {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly ok: boolean;
  readonly content: string;
}

export type AgentMessage =
  | { readonly role: "system"; readonly content: string }
  | { readonly role: "user"; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string;
      readonly toolCalls?: readonly ToolCallRequest[];
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly ok: boolean;
      readonly content: string;
    };

export interface ModelTurnRequest {
  readonly runId: string;
  readonly round: number;
  readonly messages: readonly AgentMessage[];
  readonly tools: readonly ToolManifestEntry[];
}

export interface ModelTurnResponse {
  readonly content: string;
  readonly toolCalls: readonly ToolCallRequest[];
  readonly isDryRunStub: boolean;
}

export interface ModelTransport {
  readonly providerName: string;
  readonly isDryRunStub: boolean;
  nextTurn(request: ModelTurnRequest): Promise<ModelTurnResponse>;
}

export interface ApprovalRequest {
  readonly runId: string;
  readonly round: number;
  readonly toolName: string;
  readonly riskLevel: "low" | "medium" | "high";
  readonly summary: string;
  readonly arguments: Record<string, unknown>;
}

export interface ApprovalDecision {
  readonly approved: boolean;
  readonly reason?: string;
}

export type ApprovalHandler = (
  request: ApprovalRequest,
) => Promise<ApprovalDecision> | ApprovalDecision;

export interface ToolTraceEntry {
  readonly round: number;
  readonly callId: string;
  readonly toolName: string;
  readonly isReadOnly: boolean;
  readonly isMutating: boolean;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly error: string | null;
  readonly errorCode: ToolErrorCode | null;
  readonly approved: boolean | null;
  readonly isDryRunStub: boolean;
  readonly timestamp: string;
}

export interface BatchExecutionItem {
  readonly call: ToolCallRequest;
  readonly result: ToolExecutionResult;
  readonly trace: ToolTraceEntry;
}

export interface AgentLoopConfig {
  readonly runId?: string;
  readonly goal: string;
  readonly systemPrompt?: string;
  readonly autonomyProfile: AutonomyProfile;
  readonly maxRounds: number;
  readonly doomLoopThreshold: number;
  readonly maxToolOutputChars?: number;
  readonly maxContextMessages?: number;
  readonly maxTransportRetries?: number;
  readonly transport: ModelTransport;
  readonly store: WorkspaceStoreContract;
  readonly tools?: readonly ToolDefinition<any, any>[];
  readonly approvalHandler?: ApprovalHandler;
}

export interface AgentRunResult {
  readonly runId: string;
  readonly stopReason: StopReason;
  readonly roundsExecuted: number;
  readonly finalMessage: string;
  readonly isDryRunStub: boolean;
  readonly autonomyProfile: AutonomyProfile;
  readonly trace: readonly ToolTraceEntry[];
  readonly error: string | null;
  readonly snapshot: WorkspaceStoreSnapshot;
}
