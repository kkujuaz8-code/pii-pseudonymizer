(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PiiEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CATEGORIES = ['EMAIL', 'PHONE', 'RRN', 'IP', 'CARD', 'KEY', 'CUSTOM'];

  const CATEGORY_LABELS = {
    EMAIL: '이메일',
    PHONE: '휴대전화',
    RRN: '주민등록번호 형태',
    IP: 'IPv4 주소',
    CARD: '카드번호 후보',
    KEY: 'API 키·토큰·JWT',
    CUSTOM: '사용자 지정 금지어'
  };

  // Higher number wins when two candidates have identical span length.
  const CATEGORY_PRIORITY = {
    KEY: 7,
    EMAIL: 6,
    CARD: 5,
    RRN: 4,
    PHONE: 3,
    IP: 2,
    CUSTOM: 1
  };

  const TOKEN_REGEX = /\[(?:EMAIL|PHONE|RRN|IP|CARD|KEY|CUSTOM)_\d+\]/g;

  function createSession() {
    return {
      valueToToken: new Map(),
      tokenToValue: new Map(),
      tokenCategory: new Map(),
      counters: {
        EMAIL: 0,
        PHONE: 0,
        RRN: 0,
        IP: 0,
        CARD: 0,
        KEY: 0,
        CUSTOM: 0
      }
    };
  }

  function passesLuhn(digits) {
    let sum = 0;
    let shouldDouble = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let d = digits.charCodeAt(i) - 48;
      if (d < 0 || d > 9) {
        return false;
      }
      if (shouldDouble) {
        d *= 2;
        if (d > 9) {
          d -= 9;
        }
      }
      sum += d;
      shouldDouble = !shouldDouble;
    }
    return sum % 10 === 0;
  }

  function isPlausibleRrnDate(yyStr, mmStr, ddStr) {
    const mm = Number(mmStr);
    const dd = Number(ddStr);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) {
      return false;
    }
    if (mm === 2) {
      return dd <= 29;
    }
    if (mm === 4 || mm === 6 || mm === 9 || mm === 11) {
      return dd <= 30;
    }
    return Boolean(yyStr);
  }

  function collectRegexMatches(text, regex, category, onMatch) {
    const matches = [];
    const cloned = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
    let m;
    while ((m = cloned.exec(text)) !== null) {
      if (m[0].length === 0) {
        cloned.lastIndex += 1;
        continue;
      }
      const resolved = onMatch ? onMatch(m) : { start: m.index, end: m.index + m[0].length, value: m[0] };
      if (resolved && resolved.end > resolved.start) {
        matches.push({
          start: resolved.start,
          end: resolved.end,
          category,
          value: resolved.value,
          priority: CATEGORY_PRIORITY[category]
        });
      }
    }
    return matches;
  }

  function detectBuiltInPatterns(text) {
    const candidates = [];

    // 1. JWT tokens (three base64url segments beginning with eyJ)
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?![A-Za-z0-9_-])/g,
        'KEY'
      )
    );

    // 2. Well-known prefixed API keys & access tokens
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![A-Za-z0-9_-])(?:sk-ant-[A-Za-z0-9_-]{16,}|(?:sk|pk|rk)_(?:live|test|demo|proj|svcacct|admin)_[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})(?![A-Za-z0-9_-])/g,
        'KEY'
      )
    );

    // 3. Bearer / Basic auth tokens
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<=\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{16,}(?![A-Za-z0-9._~+/=-])/g,
        'KEY',
        (m) => {
          if (/^\[(?:EMAIL|PHONE|RRN|IP|CARD|KEY|CUSTOM)_\d+\]$/.test(m[0])) {
            return null;
          }
          return { start: m.index, end: m.index + m[0].length, value: m[0] };
        }
      )
    );

    // 4. Key-value secret assignments (api_key=..., secret_key: ..., token=...)
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![A-Za-z0-9_])(?:api[_-]?key|access[_-]?token|secret[_-]?key|client[_-]?secret|auth[_-]?token|db[_-]?password)\s*[:=]\s*(["']?)([A-Za-z0-9._~+/=-]{12,})\1/gi,
        'KEY',
        (m) => {
          const val = m[2];
          if (!/(?:\d|[_+/=-]|^[A-Z0-9]+$)/.test(val)) {
            return null;
          }
          const valueOffset = m[0].lastIndexOf(val);
          const start = m.index + valueOffset;
          return { start, end: start + val.length, value: val };
        }
      )
    );

    // 5. Email addresses
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![A-Za-z0-9._%+-])[A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![A-Za-z0-9.-])/g,
        'EMAIL'
      )
    );

    // 6. Credit card candidates (Luhn check required)
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![\d-])(?:\d{13,19}|\d{4}(?:[ -]\d{4}){2,3}(?:[ -]\d{1,4})?|\d{4}[ -]\d{6}[ -]\d{4,5})(?![\d-])/g,
        'CARD',
        (m) => {
          const digits = m[0].replace(/[ -]/g, '');
          if (digits.length < 13 || digits.length > 19) {
            return null;
          }
          if (/^(\d)\1+$/.test(digits)) {
            return null;
          }
          if (!passesLuhn(digits)) {
            return null;
          }
          return { start: m.index, end: m.index + m[0].length, value: m[0] };
        }
      )
    );

    // 7. Korean RRN-like strings (YYMMDD-[1-8]XXXXXX)
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<!\d)(?<!\d-)(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-([1-8]\d{6})(?!\d)(?!-\d)/g,
        'RRN',
        (m) => {
          if (!isPlausibleRrnDate(m[1], m[2], m[3])) {
            return null;
          }
          return { start: m.index, end: m.index + m[0].length, value: m[0] };
        }
      )
    );

    // 8. Korean mobile phone numbers
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<!\d)(?<!\d-)(?:(?:\+82|82)[-.\s]?0?1[016789]|01[016789])(?:[-.\s]?\d{3,4}[-.\s]?\d{4})(?!\d)(?!-\d)/g,
        'PHONE'
      )
    );

    // 9. Valid IPv4 addresses
    candidates.push(
      ...collectRegexMatches(
        text,
        /(?<![A-Za-z0-9.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![A-Za-z0-9.])/g,
        'IP'
      )
    );

    return candidates;
  }

  function detectCustomTerms(text, customTerms) {
    const candidates = [];
    if (!Array.isArray(customTerms) || customTerms.length === 0) {
      return candidates;
    }

    const seen = new Set();
    for (const rawTerm of customTerms) {
      if (typeof rawTerm !== 'string') {
        continue;
      }
      const term = rawTerm;
      if (term.length === 0 || seen.has(term)) {
        continue;
      }
      seen.add(term);

      let pos = 0;
      while (pos <= text.length - term.length) {
        const idx = text.indexOf(term, pos);
        if (idx === -1) {
          break;
        }
        candidates.push({
          start: idx,
          end: idx + term.length,
          category: 'CUSTOM',
          value: term,
          priority: CATEGORY_PRIORITY.CUSTOM
        });
        pos = idx + term.length;
      }
    }
    return candidates;
  }

  function findExistingTokenSpans(text) {
    const spans = [];
    const cloned = new RegExp(TOKEN_REGEX.source, 'g');
    let m;
    while ((m = cloned.exec(text)) !== null) {
      spans.push({ start: m.index, end: m.index + m[0].length, token: m[0] });
    }
    return spans;
  }

  function overlapsAny(candidate, ranges) {
    for (const r of ranges) {
      if (candidate.start < r.end && r.start < candidate.end) {
        return true;
      }
    }
    return false;
  }

  function resolveNonOverlappingMatches(candidates, protectedTokenSpans) {
    const sorted = [...candidates].sort((a, b) => {
      const lenDiff = (b.end - b.start) - (a.end - a.start);
      if (lenDiff !== 0) return lenDiff;
      const prioDiff = b.priority - a.priority;
      if (prioDiff !== 0) return prioDiff;
      return a.start - b.start;
    });

    const accepted = [];
    for (const c of sorted) {
      if (overlapsAny(c, protectedTokenSpans)) {
        continue;
      }
      if (overlapsAny(c, accepted)) {
        continue;
      }
      accepted.push(c);
    }

    accepted.sort((a, b) => a.start - b.start);
    return accepted;
  }

  function allocateToken(session, category, value, reservedTokens) {
    if (session.valueToToken.has(value)) {
      const existing = session.valueToToken.get(value);
      if (!reservedTokens.has(existing)) {
        return existing;
      }
    }

    let nextIndex = session.counters[category] || 0;
    let candidate;
    do {
      nextIndex += 1;
      candidate = `[${category}_${nextIndex}]`;
    } while (session.tokenToValue.has(candidate) || reservedTokens.has(candidate));

    session.counters[category] = nextIndex;
    session.valueToToken.set(value, candidate);
    session.tokenToValue.set(candidate, value);
    session.tokenCategory.set(candidate, category);
    return candidate;
  }

  function pseudonymize(text, options = {}) {
    const sourceText = typeof text === 'string' ? text : '';
    const session = options.session || createSession();
    const customTerms = options.customTerms || [];

    const existingTokenSpans = findExistingTokenSpans(sourceText);
    const reservedTokens = new Set(existingTokenSpans.map((s) => s.token));

    const rawCandidates = [
      ...detectBuiltInPatterns(sourceText),
      ...detectCustomTerms(sourceText, customTerms)
    ];

    const matches = resolveNonOverlappingMatches(rawCandidates, existingTokenSpans);

    const countsByCategory = {
      EMAIL: 0,
      PHONE: 0,
      RRN: 0,
      IP: 0,
      CARD: 0,
      KEY: 0,
      CUSTOM: 0
    };

    const segments = [];
    const replacements = [];
    let cursor = 0;

    for (const match of matches) {
      if (match.start > cursor) {
        segments.push({ type: 'text', text: sourceText.slice(cursor, match.start) });
      }
      const token = allocateToken(session, match.category, match.value, reservedTokens);
      countsByCategory[match.category] += 1;

      segments.push({
        type: 'token',
        text: token,
        token,
        category: match.category
      });

      replacements.push({
        token,
        category: match.category,
        value: match.value,
        start: match.start,
        end: match.end
      });

      cursor = match.end;
    }

    if (cursor < sourceText.length) {
      segments.push({ type: 'text', text: sourceText.slice(cursor) });
    }

    const maskedText = segments.map((seg) => seg.text).join('');

    return {
      maskedText,
      segments,
      replacements,
      totalMatches: matches.length,
      countsByCategory,
      reservedTokens: Array.from(reservedTokens),
      session
    };
  }

  function restore(responseText, session) {
    const source = typeof responseText === 'string' ? responseText : '';
    const tokenToValue = session && session.tokenToValue ? session.tokenToValue : new Map();

    const restoredTokens = [];
    const unmappedTokens = [];
    const unmappedUnique = new Set();
    const segments = [];

    const cloned = new RegExp(TOKEN_REGEX.source, 'g');
    let cursor = 0;
    let m;

    while ((m = cloned.exec(source)) !== null) {
      if (m.index > cursor) {
        segments.push({ type: 'text', text: source.slice(cursor, m.index) });
      }

      const token = m[0];
      if (tokenToValue.has(token)) {
        const original = tokenToValue.get(token);
        restoredTokens.push(token);
        segments.push({
          type: 'restored',
          text: original,
          token
        });
      } else {
        unmappedTokens.push(token);
        unmappedUnique.add(token);
        segments.push({
          type: 'unmapped',
          text: token,
          token
        });
      }

      cursor = m.index + token.length;
    }

    if (cursor < source.length) {
      segments.push({ type: 'text', text: source.slice(cursor) });
    }

    const restoredText = segments.map((seg) => seg.text).join('');

    return {
      restoredText,
      segments,
      restoredCount: restoredTokens.length,
      unmappedCount: unmappedTokens.length,
      unmappedTokens: Array.from(unmappedUnique)
    };
  }

  return {
    CATEGORIES,
    CATEGORY_LABELS,
    createSession,
    passesLuhn,
    pseudonymize,
    restore
  };
});
