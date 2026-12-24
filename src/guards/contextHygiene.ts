import type { AgentMessage } from "../contracts/types";

export const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 4000;
export const DEFAULT_MAX_CONTEXT_MESSAGES = 24;

export function truncateToolOutput(
  output: string,
  maxChars: number = DEFAULT_MAX_TOOL_OUTPUT_CHARS,
): string {
  const safeMax = Math.max(200, maxChars);
  if (output.length <= safeMax) {
    return output;
  }
  const omittedCount = output.length - safeMax;
  return `${output.slice(0, safeMax)}\n...[dipotong ${omittedCount} karakter demi context hygiene]`;
}

export function pruneMessagesForBudget(
  messages: readonly AgentMessage[],
  maxMessages: number = DEFAULT_MAX_CONTEXT_MESSAGES,
): AgentMessage[] {
  const safeLimit = Math.max(4, maxMessages);
  if (messages.length <= safeLimit) {
    return [...messages];
  }

  const head: AgentMessage[] = [];
  let bodyStart = 0;

  // Pertahankan pesan system & pesan user pertama agar tujuan asli tidak hilang.
  while (bodyStart < messages.length && messages[bodyStart]?.role === "system") {
    const sysMsg = messages[bodyStart];
    if (sysMsg) {
      head.push(sysMsg);
    }
    bodyStart += 1;
  }
  if (bodyStart < messages.length && messages[bodyStart]?.role === "user") {
    const goalMsg = messages[bodyStart];
    if (goalMsg) {
      head.push(goalMsg);
    }
    bodyStart += 1;
  }

  const remainingSlots = Math.max(2, safeLimit - head.length);
  const candidateStart = Math.max(bodyStart, messages.length - remainingSlots);
  let sliceStart = candidateStart;

  // Hindari memotong tepat di tengah pesan tool tanpa assistant toolCalls induknya.
  while (sliceStart < messages.length && messages[sliceStart]?.role === "tool") {
    sliceStart += 1;
  }

  const tail = messages.slice(sliceStart);
  const omittedCount = sliceStart - bodyStart;

  if (omittedCount <= 0) {
    return [...head, ...tail];
  }

  const notice: AgentMessage = {
    role: "system",
    content: `[Context Hygiene] ${omittedCount} pesan langkah lama diringkas agar konteks tetap rapi dan hemat token.`,
  };

  return [...head, notice, ...tail];
}
