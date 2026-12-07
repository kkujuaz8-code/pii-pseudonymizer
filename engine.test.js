'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createSession, passesLuhn, pseudonymize, restore } = require('./engine.js');
const { SAMPLES, buildMockAiResponse } = require('./samples.js');

test('1. 합성 샘플 1(고객 CSV) 및 샘플 2(서버 로그)의 민감정보가 토큰으로 치환된다', () => {
  const s1 = pseudonymize(SAMPLES['customer-csv'].text);
  assert.ok(s1.countsByCategory.EMAIL >= 3);
  assert.ok(s1.countsByCategory.PHONE >= 3);
  assert.ok(s1.countsByCategory.RRN >= 3);
  assert.ok(s1.countsByCategory.CARD >= 3);
  assert.ok(s1.countsByCategory.IP >= 3);
  assert.equal(s1.maskedText.includes('haneul.kim@example.invalid'), false);
  assert.equal(s1.maskedText.includes('010-0000-1122'), false);
  assert.equal(s1.maskedText.includes('4111-1111-1111-1111'), false);

  const s2 = pseudonymize(SAMPLES['server-log'].text);
  assert.ok(s2.countsByCategory.KEY >= 4);
  assert.ok(s2.countsByCategory.IP >= 3);
  assert.ok(s2.countsByCategory.EMAIL >= 2);
  assert.ok(s2.countsByCategory.PHONE >= 1);
  assert.ok(s2.countsByCategory.CARD >= 1);
  assert.ok(s2.countsByCategory.RRN >= 1);
  assert.equal(s2.maskedText.includes('sk_test_DemoSampleKey000000000001'), false);
  assert.equal(s2.maskedText.includes('203.0.113.8'), false);
});

test('2. 동일한 원문 값은 같은 세션에서 항상 동일한 토큰으로 치환된다', () => {
  const session = createSession();
  const r1 = pseudonymize('문의자: a@example.com / 연락처: 010-1111-2222 / 재확인: a@example.com', { session });
  assert.equal(r1.maskedText, '문의자: [EMAIL_1] / 연락처: [PHONE_1] / 재확인: [EMAIL_1]');

  const r2 = pseudonymize('추가 로그 a@example.com 과 신규 b@example.com', { session });
  assert.equal(r2.maskedText, '추가 로그 [EMAIL_1] 과 신규 [EMAIL_2]');
});

test('3. 사용자 지정 금지어는 특수문자 포함 시에도 리터럴로 안전하게 여러 위치에서 같은 토큰으로 치환된다', () => {
  const session = createSession();
  const text = '(주)한빛에서 C++ 모듈과 (주)한빛 내부망 [prod]를 점검했고 한빛클라우드와 C++을 비교했습니다.';
  const result = pseudonymize(text, {
    session,
    customTerms: ['(주)한빛', 'C++', '[prod]', '한빛', '한빛클라우드']
  });

  // "(주)한빛" (longer) wins over "한빛", and "한빛클라우드" (longer) wins over "한빛"
  assert.equal(result.maskedText.includes('(주)한빛'), false);
  assert.equal(result.maskedText.includes('C++'), false);
  assert.equal(result.maskedText.includes('[prod]'), false);
  assert.equal(result.maskedText.includes('한빛클라우드'), false);

  const restored = restore(result.maskedText, session);
  assert.equal(restored.restoredText, text);
});

test('4. 유효하지 않은 IPv4, Luhn 실패 카드번호, 잘못된 RRN 날짜는 가명화하지 않는다', () => {
  assert.equal(passesLuhn('4111111111111111'), true);
  assert.equal(passesLuhn('1234567890123456'), false);

  const text = [
    'invalid_ip=256.10.20.30',
    'version=v1.2.3.4',
    'too_long=1.2.3.4.5',
    'bad_card=1234-5678-9012-3456',
    'zeros=0000-0000-0000-0000',
    'bad_rrn=990231-1234567',
    'order_id=99-010-1234-5678',
    'valid_ip=192.0.2.15'
  ].join('\n');

  const res = pseudonymize(text);
  assert.equal(res.totalMatches, 1);
  assert.equal(res.countsByCategory.IP, 1);
  assert.ok(res.maskedText.includes('invalid_ip=256.10.20.30'));
  assert.ok(res.maskedText.includes('version=v1.2.3.4'));
  assert.ok(res.maskedText.includes('bad_card=1234-5678-9012-3456'));
  assert.ok(res.maskedText.includes('bad_rrn=990231-1234567'));
  assert.ok(res.maskedText.includes('order_id=99-010-1234-5678'));
  assert.ok(res.maskedText.includes('valid_ip=[IP_1]'));
});

test('5. 이미 생성된 토큰을 재탐지하지 않으며 원문에 있는 토큰과 충돌을 피한다', () => {
  const session = createSession();
  const originalWithLiteralToken = '기존 참조 [EMAIL_1] 과 실제 메일 real.user@example.invalid';
  const res = pseudonymize(originalWithLiteralToken, { session });

  assert.equal(res.maskedText, '기존 참조 [EMAIL_1] 과 실제 메일 [EMAIL_2]');
  assert.deepEqual(res.reservedTokens, ['[EMAIL_1]']);

  // Passing the masked text again must not double-tokenize [EMAIL_2]
  const reScanned = pseudonymize(res.maskedText, { session });
  assert.equal(reScanned.totalMatches, 0);
  assert.equal(reScanned.maskedText, res.maskedText);

  // Restoring keeps literal [EMAIL_1] intact (unmapped) and restores [EMAIL_2]
  const restored = restore(res.maskedText, session);
  assert.equal(restored.restoredText, originalWithLiteralToken);
  assert.deepEqual(restored.unmappedTokens, ['[EMAIL_1]']);
});

test('6. [KEY_1]과 [KEY_10]이 혼동되지 않고 정확히 복원되며 단일 패스로 치환된다', () => {
  const session = createSession();
  const keys = Array.from({ length: 12 }, (_, i) => `sk_test_DemoKeyNumber${String(i + 1).padStart(2, '0')}AAAAAA`);
  const source = keys.map((k, idx) => `k${idx + 1}=${k}`).join('\n');

  const masked = pseudonymize(source, { session });
  assert.equal(masked.countsByCategory.KEY, 12);
  assert.ok(masked.maskedText.includes('k1=[KEY_1]'));
  assert.ok(masked.maskedText.includes('k10=[KEY_10]'));
  assert.ok(masked.maskedText.includes('k11=[KEY_11]'));

  const aiReply = '우선 [KEY_10]과 [KEY_1], 그리고 [KEY_11] 및 [KEY_2]를 점검하세요.';
  const restored = restore(aiReply, session);
  assert.equal(
    restored.restoredText,
    `우선 ${keys[9]}과 ${keys[0]}, 그리고 ${keys[10]} 및 ${keys[1]}를 점검하세요.`
  );
  assert.equal(restored.unmappedCount, 0);
});

test('7. 매핑에 없는 토큰은 그대로 남고 미매핑 토큰 알림 목록에 포함된다', () => {
  const session = createSession();
  pseudonymize('담당자: one@example.invalid', { session });

  const reply = '담당자 [EMAIL_1] 및 외부 [EMAIL_99], [KEY_42], 반복 [EMAIL_99] 확인 필요';
  const restored = restore(reply, session);

  assert.equal(
    restored.restoredText,
    '담당자 one@example.invalid 및 외부 [EMAIL_99], [KEY_42], 반복 [EMAIL_99] 확인 필요'
  );
  assert.equal(restored.restoredCount, 1);
  assert.equal(restored.unmappedCount, 3);
  assert.deepEqual(restored.unmappedTokens, ['[EMAIL_99]', '[KEY_42]']);
});

test('8. 오프라인 가상 AI 답변 시연 흐름이 샘플 1·2 모두 정상 복원된다', () => {
  for (const sampleId of ['customer-csv', 'server-log']) {
    const session = createSession();
    const masked = pseudonymize(SAMPLES[sampleId].text, { session });
    const mockReply = buildMockAiResponse(sampleId, masked);
    const restored = restore(mockReply, session);

    assert.equal(restored.unmappedCount, 0);
    assert.ok(restored.restoredCount >= 4);
    assert.equal(/\[(?:EMAIL|PHONE|RRN|IP|CARD|KEY|CUSTOM)_\d+\]/.test(restored.restoredText), false);
  }
});

test('9. 보안/프라이버시 감사: 외부 네트워크 요청, 저장소 API, console.log, innerHTML, 원격 URL 미사용', () => {
  const appFiles = ['index.html', 'styles.css', 'engine.js', 'samples.js', 'app.js'];
  const forbiddenPatterns = [
    { name: 'remote URL', regex: /https?:\/\//i },
    { name: 'fetch()', regex: /\bfetch\s*\(/ },
    { name: 'XMLHttpRequest', regex: /\bXMLHttpRequest\b/ },
    { name: 'sendBeacon', regex: /\bsendBeacon\b/ },
    { name: 'WebSocket', regex: /\bWebSocket\b/ },
    { name: 'localStorage', regex: /\blocalStorage\b/ },
    { name: 'sessionStorage', regex: /\bsessionStorage\b/ },
    { name: 'indexedDB', regex: /\bindexedDB\b/i },
    { name: 'document.cookie', regex: /document\.cookie/ },
    { name: 'console.log', regex: /console\.log\s*\(/ },
    { name: 'innerHTML', regex: /\.innerHTML\b/ }
  ];

  for (const file of appFiles) {
    const content = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const rule of forbiddenPatterns) {
      assert.equal(
        rule.regex.test(content),
        false,
        `${file} 파일에 금지된 패턴(${rule.name})이 포함되어 있습니다.`
      );
    }
  }
});

test('10. HTML DOM ID 정합성 및 UI 컨트롤러 전체 흐름(샘플·금지어·수동복사·복원·전체초기화) 검증', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const appCode = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

  const htmlIds = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]));
  const referencedIds = Array.from(appCode.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);
  assert.ok(referencedIds.length > 10);
  for (const id of referencedIds) {
    assert.ok(htmlIds.has(id), `index.html에 #${id} 요소가 누락되었습니다.`);
  }

  function createMockClassList() {
    const set = new Set();
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) set.delete(c);
          else set.add(c);
        } else if (force) {
          set.add(c);
        } else {
          set.delete(c);
        }
      },
      contains: (c) => set.has(c)
    };
  }

  function createMockNode(tagName, id) {
    const listeners = new Map();
    const node = {
      tagName: tagName.toUpperCase(),
      id: id || '',
      value: '',
      disabled: false,
      selectionStart: 0,
      selectionEnd: 0,
      children: [],
      className: '',
      title: '',
      style: {},
      attributes: {},
      classList: createMockClassList(),
      _textContent: '',
      get textContent() {
        if (this.children.length > 0) {
          return this.children.map((c) => c.textContent).join('');
        }
        return this._textContent;
      },
      set textContent(v) {
        this._textContent = String(v);
        this.children = [];
      },
      appendChild(child) {
        if (child.tagName === 'FRAGMENT') {
          for (const c of child.children) {
            this.children.push(c);
          }
        } else {
          this.children.push(child);
        }
        return child;
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, eventObj = {}) {
        const list = listeners.get(type) || [];
        const evt = { preventDefault() {}, stopPropagation() {}, ...eventObj };
        for (const fn of list) {
          fn(evt);
        }
      }
    };
    return node;
  }

  const elementsById = new Map();
  for (const id of htmlIds) {
    elementsById.set(id, createMockNode('div', id));
  }
  elementsById.get('stale-badge').classList.add('hidden');
  elementsById.get('unmapped-alert').classList.add('hidden');
  elementsById.get('mapping-table').classList.add('hidden');

  const clipboardWrites = [];
  const mockDocument = {
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (tag) => createMockNode(tag, ''),
    createTextNode: (text) => ({ tagName: '#TEXT', textContent: String(text), children: [] }),
    createDocumentFragment: () => createMockNode('FRAGMENT', '')
  };

  const sandbox = {
    window: {
      PiiEngine: require('./engine.js'),
      PiiSamples: require('./samples.js')
    },
    document: mockDocument,
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          clipboardWrites.push(txt);
        }
      }
    }
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(appCode, sandbox, { filename: 'app.js' });

  // 1. 샘플 1 클릭 시 자동 클립보드 복사 없이 가명화 결과 표시
  elementsById.get('sample-csv-btn').dispatch('click');
  assert.equal(clipboardWrites.length, 0);
  const maskedText = elementsById.get('masked-output').textContent;
  assert.ok(maskedText.includes('[EMAIL_1]'));
  assert.ok(maskedText.includes('[PHONE_1]'));
  assert.equal(elementsById.get('copy-masked-btn').disabled, false);

  // 2. 사용자 지정 금지어(특수문자 포함) 추가 후 반영 확인
  elementsById.get('custom-term-input').value = '한빛클라우드';
  elementsById.get('custom-term-form').dispatch('submit');
  assert.equal(elementsById.get('custom-term-count').textContent, '1');
  assert.ok(elementsById.get('masked-output').textContent.includes('[CUSTOM_1]'));

  // 3. 복사 버튼 클릭 시에만 클립보드 기록
  elementsById.get('copy-masked-btn').dispatch('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(clipboardWrites.length, 1);
  assert.ok(clipboardWrites[0].includes('[CUSTOM_1]'));

  // 4. 오프라인 가상 AI 답변 불러오기 & 복원 & 미매핑 토큰 알림
  elementsById.get('load-mock-ai-btn').dispatch('click');
  elementsById.get('response-input').value += '\n확인되지 않은 토큰: [KEY_99]';
  elementsById.get('run-restore-btn').dispatch('click');

  const restoredText = elementsById.get('restored-output').textContent;
  assert.ok(restoredText.includes('haneul.kim@example.invalid'));
  assert.ok(restoredText.includes('한빛클라우드'));
  assert.ok(restoredText.includes('[KEY_99]'));
  assert.equal(elementsById.get('unmapped-alert').classList.contains('hidden'), false);
  assert.ok(elementsById.get('unmapped-alert').textContent.includes('[KEY_99]'));

  // 5. 전체 초기화 후 모든 입력·매핑·금지어 제거 확인
  elementsById.get('reset-all-btn').dispatch('click');
  assert.equal(elementsById.get('source-input').value, '');
  assert.equal(elementsById.get('response-input').value, '');
  assert.equal(elementsById.get('custom-term-count').textContent, '0');
  assert.equal(elementsById.get('mapping-count').textContent, '0');
  assert.equal(elementsById.get('copy-masked-btn').disabled, true);
  assert.equal(elementsById.get('copy-restored-btn').disabled, true);
});

