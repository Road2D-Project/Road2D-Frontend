const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const HTML_ENTITY_REGEX = /&(#[0-9]+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/gi;

/**
 * Chuyển đổi các HTML entities (ví dụ: &amp;, &#39;, &#34;, &quot;, &lt;, &gt;)
 * được Backend escape khi sanitize dữ liệu về lại ký tự gốc để hiển thị đúng trên UI.
 */
export function decodeHtmlEntities(value?: string | null): string {
  if (!value) {
    return value ?? '';
  }

  if (!value.includes('&')) {
    return value;
  }

  return value.replace(HTML_ENTITY_REGEX, (fullMatch, token: string) => {
    if (token.startsWith('#x') || token.startsWith('#X')) {
      const codePoint = Number.parseInt(token.slice(2), 16);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return fullMatch;
    }

    if (token.startsWith('#')) {
      const codePoint = Number.parseInt(token.slice(1), 10);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return fullMatch;
    }

    return NAMED_HTML_ENTITIES[token.toLowerCase()] ?? fullMatch;
  });
}

/**
 * Phiên bản giữ nguyên undefined/null cho các trường tùy chọn.
 */
export function decodeOptionalHtmlEntities(value?: string | null): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return decodeHtmlEntities(value);
}

const SKIP_DECODE_KEYS = new Set([
  'polyline',
  'geometry',
  'accessToken',
  'refreshToken',
  'token',
  'inviteToken',
  'password',
  'uploadUrl',
  'signature',
]);

/**
 * Đệ quy decode toàn bộ chuỗi hiển thị trong payload JSON từ Backend,
 * giữ nguyên các trường kỹ thuật (polyline, token, URL upload...).
 */
export function decodeHtmlEntitiesInPayload<T>(payload: T, seen = new WeakSet<object>()): T {
  if (typeof payload === 'string') {
    return decodeHtmlEntities(payload) as unknown as T;
  }
  if (!payload || typeof payload !== 'object') {
    return payload;
  }
  if (seen.has(payload as object)) {
    return payload;
  }

  if (Array.isArray(payload)) {
    seen.add(payload);
    return payload.map((item) => decodeHtmlEntitiesInPayload(item, seen)) as unknown as T;
  }

  const proto = Object.getPrototypeOf(payload);
  if (proto !== Object.prototype && proto !== null) {
    return payload;
  }

  seen.add(payload as object);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (SKIP_DECODE_KEYS.has(key)) {
      result[key] = value;
    } else {
      result[key] = decodeHtmlEntitiesInPayload(value, seen);
    }
  }
  return result as T;
}
