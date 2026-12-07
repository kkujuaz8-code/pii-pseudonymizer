(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PiiSamples = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SAMPLES = {
    'customer-csv': {
      id: 'customer-csv',
      label: '샘플 1: 고객 문의 CSV',
      description: '반복된 이메일·휴대전화·테스트 카드번호·가상 주민번호 형태가 포함된 합성 CSV',
      text: [
        'ticket_id,customer_name,company,phone,email,rrn_demo,card_test,ip_addr,note',
        'CS-1041,김하늘,한빛클라우드,010-0000-1122,haneul.kim@example.invalid,920314-1000001,4111-1111-1111-1111,192.0.2.15,"결제 승인 재시도 요청 (가상 테스트 데이터)"',
        'CS-1042,박지우,서연테크,010-0000-3344,jiwoo.park@example.test,951108-2000002,5500-0000-0000-0004,198.51.100.42,"세금계산서 담당자 메일 변경 문의"',
        'CS-1043,김하늘,한빛클라우드,010-0000-1122,haneul.kim@example.invalid,920314-1000001,4111-1111-1111-1111,192.0.2.15,"동일 고객 2차 확인 요청 — 동일 값 반복 치환 확인용"'
      ].join('\n')
    },
    'server-log': {
      id: 'server-log',
      label: '샘플 2: 서버 장애 로그',
      description: '반복 IP·테스트 API 키·JWT·담당자 연락처가 포함된 합성 서버 오류 로그',
      text: [
        '2026-12-07T09:14:22+09:00 ERROR [auth-gateway] client_ip=203.0.113.8 upstream=198.51.100.42 status=401 msg="토큰 검증 실패"',
        '2026-12-07T09:14:23+09:00 WARN  [auth-gateway] header="Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZW1vLXVzZXItMDEiLCJpc3MiOiJkZW1vLWF1dGgifQ.demoSignaturePlaceholderOnly01"',
        '2026-12-07T09:14:25+09:00 ERROR [billing-worker] 한빛클라우드 결제 웹훅 서명 오류 api_key=sk_test_DemoSampleKey000000000001 card=4111111111111111',
        '2026-12-07T09:14:28+09:00 INFO  [ci-runner] repo_token=ghp_DemoToken00000000000000000001 retry_from=203.0.113.8',
        '2026-12-07T09:14:31+09:00 ALERT [oncall] 담당자 최민준 (010-0000-5678, oncall-dev@example.invalid) 알림 발송 완료 / 재시도 담당자: oncall-dev@example.invalid',
        '2026-12-07T09:14:35+09:00 DEBUG [verify] rrn_sample=900101-1000001 backup_key=sk_test_DemoSampleKey000000000001'
      ].join('\n')
    }
  };

  function firstTokensByCategory(replacements) {
    const byCat = {
      EMAIL: [],
      PHONE: [],
      RRN: [],
      IP: [],
      CARD: [],
      KEY: [],
      CUSTOM: []
    };
    const seen = new Set();
    for (const item of replacements || []) {
      if (!seen.has(item.token)) {
        seen.add(item.token);
        if (byCat[item.category]) {
          byCat[item.category].push(item.token);
        }
      }
    }
    return byCat;
  }

  function buildMockAiResponse(activeSampleId, lastResult) {
    const replacements = (lastResult && lastResult.replacements) || [];
    const byCat = firstTokensByCategory(replacements);

    const pick = (cat, index, fallback) =>
      byCat[cat] && byCat[cat][index] ? byCat[cat][index] : fallback;

    const customMention =
      byCat.CUSTOM.length > 0
        ? `\n- 사용자 지정 금지어(${byCat.CUSTOM.join(', ')}) 관련 요청 문맥도 함께 확인했습니다.`
        : '';

    if (activeSampleId === 'customer-csv') {
      const email1 = pick('EMAIL', 0, '[EMAIL_1]');
      const email2 = pick('EMAIL', 1, email1);
      const phone1 = pick('PHONE', 0, '[PHONE_1]');
      const phone2 = pick('PHONE', 1, phone1);
      const card1 = pick('CARD', 0, '[CARD_1]');
      const rrn1 = pick('RRN', 0, '[RRN_1]');
      const ip1 = pick('IP', 0, '[IP_1]');

      return [
        '[가상 AI 분석 요약 — 네트워크 호출 없이 생성된 오프라인 예시 응답]',
        '',
        '1. 중복 접수 확인',
        `- ${email1} (${phone1}) 계정이 CS-1041과 CS-1043에 중복 접수되어 동일 건으로 병합하는 편이 좋습니다.`,
        `- 접속 IP ${ip1} 및 테스트 카드 ${card1} 승인 이력을 먼저 확인하고, 본인 확인 정보(${rrn1})는 내부 시스템에서만 대조하세요.`,
        '',
        '2. 후속 안내 초안',
        `- ${email2} (${phone2}) 담당자 앞으로 세금계산서 수신 메일 변경 완료 안내를 발송하면 됩니다.${customMention}`
      ].join('\n');
    }

    if (activeSampleId === 'server-log') {
      const ip1 = pick('IP', 0, '[IP_1]');
      const ip2 = pick('IP', 1, ip1);
      const key1 = pick('KEY', 0, '[KEY_1]');
      const key2 = pick('KEY', 1, key1);
      const key3 = pick('KEY', 2, key2);
      const email1 = pick('EMAIL', 0, '[EMAIL_1]');
      const phone1 = pick('PHONE', 0, '[PHONE_1]');
      const card1 = pick('CARD', 0, '[CARD_1]');

      return [
        '[가상 AI 장애 원인 분석 — 네트워크 호출 없이 생성된 오프라인 예시 응답]',
        '',
        '1. 주요 원인 추정',
        `- ${ip1}에서 ${ip2}로 전달된 인증 토큰(${key1}) 검증이 401로 실패했습니다.`,
        `- billing-worker에서는 결제 키(${key2}) 서명 검증 오류와 함께 카드 식별자(${card1}) 처리 중 예외가 기록되었습니다.`,
        '',
        '2. 권장 조치',
        `- CI 토큰(${key3}) 및 결제 키(${key2})의 만료/권한 설정을 점검하고 필요 시 로테이션하세요.`,
        `- 조치 결과는 온콜 담당자 ${email1} (${phone1})에게 공유하시기 바랍니다.${customMention}`
      ].join('\n');
    }

    const uniqueTokens = Array.from(new Set(replacements.map((r) => r.token)));
    if (uniqueTokens.length === 0) {
      return [
        '[가상 AI 예시 응답 — 감지된 토큰 없음]',
        '',
        '현재 가명화된 토큰이 없어 예시 응답을 그대로 표시합니다.',
        '샘플을 불러오거나 민감정보·금지어가 포함된 원문을 가명화한 뒤 다시 시도해 주세요.'
      ].join('\n');
    }

    const tokenLines = uniqueTokens
      .slice(0, 8)
      .map((t, i) => `${i + 1}. 항목 ${t}의 형식과 사용 위치를 내부 기준에 맞게 검토하세요.`)
      .join('\n');

    return [
      '[가상 AI 분석 예시 — 네트워크 호출 없이 생성된 오프라인 응답]',
      '',
      '전달받은 가명화 텍스트를 기준으로 다음 항목을 우선 점검해 보세요:',
      tokenLines,
      '',
      `요약: 총 ${uniqueTokens.length}종의 고유 토큰이 전달되었으며, 아래 '원본 복원'을 누르면 브라우저 메모리에서 원래 값으로 되돌립니다.`
    ].join('\n');
  }

  return {
    SAMPLES,
    buildMockAiResponse
  };
});
