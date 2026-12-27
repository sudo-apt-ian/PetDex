import type { AnalyzeResponse, ServerInfo } from './types';

export class ApiError extends Error {
  details: string[];
  code?: string;

  constructor(message: string, details: string[] = [], code?: string) {
    super(message);
    this.name = 'ApiError';
    this.details = details;
    this.code = code;
  }
}

async function readJson(res: Response): Promise<any> {
  return res.json().catch(() => ({}));
}

function toApiError(payload: any, status: number): ApiError {
  const code = String(payload?.error ?? '');
  const errors: string[] = Array.isArray(payload?.errors) ? payload.errors.map(String) : [];
  const detail = payload?.detail ? String(payload.detail) : '';
  const clean = (arr: string[]) => arr.filter((b) => b && b.length > 0);

  if (code === 'TIMEOUT') {
    return new ApiError('The vision engine took too long on that photo.', clean([detail, ...errors]), code);
  }
  if (code === 'VISION_ENGINE_UNAVAILABLE') {
    const missing = errors.find((e) => /model ["']([^"']+)["'] not found/.test(e));
    if (missing) {
      const match = missing.match(/model ["']([^"']+)["'] not found/);
      return new ApiError(
        `The vision model "${match?.[1]}" isn't installed on this machine.`,
        clean([`Run: ollama pull ${match?.[1]}`, ...errors]),
        code
      );
    }
    return new ApiError(
      'The local vision engine is not reachable. Start Ollama (port 11434) and try again.',
      clean([detail, ...errors]),
      code
    );
  }
  if (code === 'INVALID_OUTPUT') {
    return new ApiError(
      'The vision model returned JSON that did not pass the PetDex schema check.',
      errors.length ? errors : ['No additional details.'],
      code
    );
  }
  if (code === 'ANALYZE_IN_PROGRESS' || status === 429) {
    return new ApiError('Too many analyses — wait a moment and try again.', clean([detail, ...errors]), code);
  }
  if (status === 413) {
    return new ApiError('That image is too large (max 12 MB).', clean([detail, ...errors]), code);
  }
  if (code === 'IMAGE_REQUIRED') {
    return new ApiError('No image was sent.', clean([detail, ...errors]), code);
  }
  if (code === 'UNSUPPORTED_IMAGE') {
    return new ApiError('Unsupported image type. Use JPG, PNG, WEBP or GIF.', clean([detail, ...errors]), code);
  }
  if (code === 'INVALID_JSON') {
    return new ApiError('The server received a malformed request.', clean([detail, ...errors]), code);
  }
  return new ApiError(detail || code || 'Analysis failed', errors, code);
}

export async function analyze(serverUrl: string, imageDataUrl: string): Promise<AnalyzeResponse> {
  let res: Response;
  try {
    res = await fetch(`${serverUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: imageDataUrl }),
    });
  } catch (err) {
    throw new ApiError(
      "Can't reach the PetDex server. Check the URL and that the server is running on your PC.",
      [String(err)],
      'NETWORK'
    );
  }

  const payload = await readJson(res);
  if (!res.ok || !payload?.ok) throw toApiError(payload, res.status);
  return payload as AnalyzeResponse;
}

export async function getHealth(serverUrl: string): Promise<ServerInfo | null> {
  try {
    const res = await fetch(`${serverUrl}/api/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ServerInfo;
  } catch {
    return null;
  }
}