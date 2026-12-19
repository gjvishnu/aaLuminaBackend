// A small client for a local Ollama server.
//
// Settings (optional, in .env):
//   OLLAMA_URL         default http://127.0.0.1:11434. Use 127.0.0.1 rather than
//                      localhost: Ollama listens on IPv4 only, and "localhost" can
//                      resolve to the IPv6 address first.
//   OLLAMA_MODEL       default qwen2.5:3b (MODEL is also read, for older setups)
//   OLLAMA_TIMEOUT_MS  default 180000 (a 3B model on a laptop CPU can take a minute or more)

export const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL || process.env.MODEL || 'qwen2.5:3b';
const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS) || 180000;

// code: UNREACHABLE (no answer), TIMEOUT, HTTP (Ollama answered with an error, such as a
// missing model) or BAD_REPLY (the model answered, but not with JSON). The first three mean
// the AI is out of service; BAD_REPLY is a problem with one answer only.
export class OllamaError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }

  get offline() {
    return this.code !== 'BAD_REPLY';
  }
}

// Sends one chat request and returns the reply parsed as JSON. Throws OllamaError when
// Ollama cannot be reached, times out, answers with an error, or the reply is not JSON.
// maxTokens stops a reply that never ends; it is then not valid JSON (BAD_REPLY).
export const chatJson = async ({ system, user, temperature = 0.2, maxTokens }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        format: 'json',
        options: { temperature, ...(maxTokens && { num_predict: maxTokens }) },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
  } catch (error) {
    throw new OllamaError(
      error.name === 'AbortError'
        ? `Ollama did not answer within ${OLLAMA_TIMEOUT_MS / 1000} seconds`
        : `Could not reach Ollama at ${OLLAMA_URL}`,
      error.name === "AbortError" ? 'TIMEOUT' : 'UNREACHABLE',
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new OllamaError(`Ollama answered ${response.status}: ${text.slice(0, 200)}`, 'HTTP');
  }

  const body = await response.json();
  try {
    return JSON.parse(body.message?.content ?? '');
  } catch {
    throw new OllamaError('The model did not return valid JSON', 'BAD_REPLY');
  }
};
