export class TransportError extends Error {
    isTransient;
    statusCode;
    constructor(message, options) {
        super(message);
        this.name = "TransportError";
        this.isTransient = options.isTransient;
        this.statusCode = options.statusCode ?? null;
    }
}
const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504]);
function toOpenAIMessages(messages) {
    return messages.map((msg) => {
        if (msg.role === "tool") {
            return {
                role: "tool",
                tool_call_id: msg.toolCallId,
                content: msg.content,
            };
        }
        if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
            return {
                role: "assistant",
                content: msg.content,
                tool_calls: msg.toolCalls.map((call) => ({
                    id: call.id,
                    type: "function",
                    function: {
                        name: call.name,
                        arguments: JSON.stringify(call.arguments),
                    },
                })),
            };
        }
        return {
            role: msg.role,
            content: msg.content,
        };
    });
}
function parseToolCalls(rawCalls) {
    if (!rawCalls || rawCalls.length === 0) {
        return [];
    }
    const parsed = [];
    rawCalls.forEach((raw, index) => {
        const name = raw.function?.name?.trim();
        if (!name) {
            return;
        }
        let args = {};
        if (typeof raw.function?.arguments === "string" && raw.function.arguments.trim().length > 0) {
            let decoded;
            try {
                decoded = JSON.parse(raw.function.arguments);
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                throw new TransportError(`Argumen JSON dari model untuk tool "${name}" tidak valid: ${msg}`, { isTransient: false });
            }
            if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
                throw new TransportError(`Argumen tool "${name}" dari model harus berupa objek JSON.`, { isTransient: false });
            }
            args = decoded;
        }
        parsed.push({
            id: raw.id?.trim() || `call_${index + 1}`,
            name,
            arguments: args,
        });
    });
    return parsed;
}
/**
 * Transport live kompatibel OpenAI Chat Completions berbasis environment variable.
 * Tidak menyimpan API key di kode sumber.
 */
export class LiveOpenAICompatibleTransport {
    providerName = "openai-compatible-live";
    isDryRunStub = false;
    apiKey;
    baseUrl;
    model;
    timeoutMs;
    fetchImpl;
    constructor(options = {}) {
        this.apiKey = (options.apiKey ?? process.env.MODEL_API_KEY ?? "").trim();
        this.baseUrl = (options.baseUrl ?? process.env.MODEL_BASE_URL ?? "https://api.openai.com/v1")
            .trim()
            .replace(/\/+$/, "");
        this.model = (options.model ?? process.env.MODEL_NAME ?? "gpt-4.1-mini").trim();
        const envTimeout = Number(process.env.MODEL_TIMEOUT_MS ?? 30000);
        this.timeoutMs = options.timeoutMs ?? (Number.isFinite(envTimeout) && envTimeout >= 1000 ? envTimeout : 30000);
        this.fetchImpl = options.fetchImpl ?? fetch;
    }
    async nextTurn(request) {
        if (!this.apiKey) {
            throw new TransportError("MODEL_API_KEY belum diisi. Salin .env.example menjadi .env atau gunakan DryRunStubTransport untuk pengujian lokal.", { isTransient: false, statusCode: 401 });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: `Bearer ${this.apiKey}`,
                },
                body: JSON.stringify({
                    model: this.model,
                    messages: toOpenAIMessages(request.messages),
                    tools: request.tools.map((tool) => ({
                        type: "function",
                        function: {
                            name: tool.name,
                            description: tool.description,
                            parameters: tool.inputSchema,
                        },
                    })),
                }),
                signal: controller.signal,
            });
            let json;
            try {
                json = (await response.json());
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                throw new TransportError(`Respons model bukan JSON valid: ${msg}`, {
                    isTransient: TRANSIENT_STATUS_CODES.has(response.status),
                    statusCode: response.status,
                });
            }
            if (!response.ok) {
                const serverMessage = json.error?.message ?? `HTTP ${response.status}`;
                throw new TransportError(`Provider LLM gagal: ${serverMessage}`, {
                    isTransient: TRANSIENT_STATUS_CODES.has(response.status),
                    statusCode: response.status,
                });
            }
            const firstChoice = json.choices?.[0]?.message;
            if (!firstChoice) {
                throw new TransportError("Respons model tidak menyertakan choices[0].message.", {
                    isTransient: false,
                    statusCode: response.status,
                });
            }
            return {
                content: firstChoice.content ?? "",
                toolCalls: parseToolCalls(firstChoice.tool_calls),
                isDryRunStub: false,
            };
        }
        catch (err) {
            if (err instanceof TransportError) {
                throw err;
            }
            if (err instanceof Error && err.name === "AbortError") {
                throw new TransportError(`Permintaan LLM timeout setelah ${this.timeoutMs} ms.`, {
                    isTransient: true,
                });
            }
            const message = err instanceof Error ? err.message : String(err);
            throw new TransportError(`Koneksi jaringan ke provider LLM gagal: ${message}`, {
                isTransient: true,
            });
        }
        finally {
            clearTimeout(timer);
        }
    }
}
