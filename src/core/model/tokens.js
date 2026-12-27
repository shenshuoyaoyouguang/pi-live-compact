const HAS_NON_LATIN1 = /[^\u0000-\u00ff]/;
const CJK_SINGLE = /[\p{Script=Han}\p{Script=Hangul}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/u;

function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function safeSliceStart(text, maxChars) {
  const value = String(text ?? "");
  if (value.length <= maxChars) return value;
  if (maxChars <= 0) return "";
  const end = isHighSurrogate(value.charCodeAt(maxChars - 1)) && isLowSurrogate(value.charCodeAt(maxChars))
    ? maxChars - 1
    : maxChars;
  return value.slice(0, end);
}

export function safeSliceEnd(text, maxChars) {
  const value = String(text ?? "");
  if (value.length <= maxChars) return value;
  if (maxChars <= 0) return "";
  let start = value.length - maxChars;
  if (start > 0 && isLowSurrogate(value.charCodeAt(start)) && isHighSurrogate(value.charCodeAt(start - 1))) {
    start += 1;
  }
  return value.slice(start);
}

function isCommonBmpCjk(code) {
  return (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0x3041 && code <= 0x3096)
    || (code >= 0x3099 && code <= 0x30ff)
    || (code >= 0x1100 && code <= 0x11ff);
}

export function estimateTokens(text) {
  return Math.ceil(tokenQuarters(text) / 4);
}

// Preserve fractional costs when comparing parts of one rendered notice.
export function tokenQuarters(text) {
  if (!text) return 0;
  const value = String(text);
  const length = value.length;
  if (!HAS_NON_LATIN1.test(value)) return length;
  let quarters = length;
  for (let i = 0; i < length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x0300) continue;
    if (isCommonBmpCjk(code)) {
      quarters += 5;
      continue;
    }
    if (isHighSurrogate(code) && i + 1 < length) {
      const low = value.charCodeAt(i + 1);
      if (isLowSurrogate(low)) {
        const cp = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        if ((cp >= 0x20000 && cp <= 0x2a6df) || CJK_SINGLE.test(value.slice(i, i + 2))) quarters += 4;
        i++;
        continue;
      }
    }
    if (code >= 0x0305 && CJK_SINGLE.test(value[i])) quarters += 5;
  }
  return quarters;
}
