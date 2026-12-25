// ============================================
// tts-text: 발음 사전 + cleanTextForTTS 파이프라인
// 의존성: tts-core
// ============================================

// 가드 패턴: 중복 로드 방지
if (!window.cleanTextForTTS) {

    // ============================================
    // 기술 약어 발음 사전
    // ============================================
    window.PRONUNCIATION_DICT = {
        // 웹 기술
        'API': '에이피아이', 'HTTP': '에이치티티피', 'HTTPS': '에이치티티피에스',
        'HTML': '에이치티엠엘', 'CSS': '씨에스에스', 'JSON': '제이슨',
        'XML': '엑스엠엘', 'URL': '유알엘', 'URI': '유알아이',
        'REST': '레스트', 'SOAP': '소프', 'GraphQL': '그래프큐엘',
        'WebSocket': '웹소켓', 'AJAX': '에이젝스', 'DOM': '돔',

        // 데이터베이스
        'SQL': '에스큐엘', 'NoSQL': '노에스큐엘', 'DB': '디비', 'DBMS': '디비엠에스',
        'RDBMS': '알디비엠에스', 'ACID': '에씨아이디', 'CRUD': '크루드',
        'ORM': '오알엠', 'JDBC': '제이디비씨', 'ODBC': '오디비씨',

        // 클라우드/DevOps
        // BUG-10: 중복 키 'CD' 정리 (2회 정의 → 뒤 정의가 앞을 덮던 무의미한 중복)
        'AWS': '아마존 웹 서비스', 'GCP': '구글 클라우드 플랫폼', 'Azure': '애저',
        'DevOps': '데브옵스', 'CI/CD': '씨아이 씨디', 'CD': '씨디',
        'SRE': '에스알이', 'CI': '씨아이', 'C-ITS': '씨 아이티에스',

        // 컨테이너/오케스트레이션
        'Docker': '도커', 'Kubernetes': '쿠버네티스', 'K8s': '케이에이츠',
        'Pod': '파드', 'Node': '노드', 'Cluster': '클러스터',
        'Helm': '헬름', 'Istio': '이스티오', 'Prometheus': '프로메테우스',
        'Grafana': '그라파나', 'ELK': '엘크', 'Jenkins': '젠킨스',
        'GitHub': '깃허브', 'GitLab': '깃랩', 'Bitbucket': '빛버킷',
        'Git': '깃', 'SVN': '에스브이엔', 'Mercurial': '머큐리얼',
        'Architecture': '아키텍처', 'arch': '아크', 'Microservices': '마이크로서비스',

        // 인프라/IaC
        'Terraform': '테라폼', 'Ansible': '앤서블', 'Chef': '셰프',
        'Puppet': '퍼핏', 'SaltStack': '솔트스택', 'Vagrant': '베이그런트',
        'Packer': '패커', 'Consul': '콘설', 'Nomad': '노마드',
        'Infrastructure': '인프라', 'Infra': '인프라', 

        // 모니터링/로깅
        'Splunk': '스플렁크', 'Fluentd': '플루언트디',

        // 협업도구
        'Jira': '지라', 'Confluence': '컨플루언스', 'Slack': '슬랙',

        // 인공지능/머신러닝
        'AI': '인공지능', 'ML': '머신러닝', 'DL': '딥러닝', 'IoT': '아이오티',
        // BUG-10: 'CV' → 기술사 맥락에서는 Computer Vision 의미가 더 흔함 (기존: 크로스 밸리데이션)
        'NLP': '자연어처리', 'CV': '컴퓨터 비전', 'RPA': '알피에이',
        'LLM': '거대언어모델', 'LMM' : '거대 멀티모달 모델', 'LAM': '거대 액션 모델', 
	'GPT': '지피티', 'BERT': '버트', 'VLA': '브이엘에이', 'CoT': '생각 사슬',
	'ToT': '생각 나무',

        // 하드웨어
        'CPU': '씨피유', 'GPU': '지피유', 'RAM': '램',
        'SSD': '에스에스디', 'HDD': '에이치디디', 'NVMe': '엔브이엠이',
	'FPGA': '에프피지에이', 'ASIC': '에이직', 'HBM': '고대역폭 메모리',

        // 네트워크
        'IP': '아이피', 'TCP': '티씨피', 'UDP': '유디피',
        'DNS': '디엔에스', 'VPN': '브이피엔', 'NW': '네트워크',
        'LAN': '랜', 'WAN': '왠', 'VLAN': '브이랜', 'VPC': '브이피씨',
        'CDN': '씨디엔', 'LB': '엘비', 'NLB': '엔엘비',
        'NAT': '냇', 'DHCP': '디에이치피', 'ARP': '아알피',
        'MAC': '맥', 'SSID': '에스에스아이디', 'WPA': '더블유피에이',
        'Socket': '소켓', 'V2X': '브이투엑스', 'ProSe': '프로즈', 'D2D': '디투디',
	'eMBB': '이 엠비비 향상된 모바일 광대역', 'mMTC': '엠 엠티씨 대규모 기기 통신', 'uRLLC': '유알 엘엘씨 초 고신뢰 저지연 통신',
	'GHz': '기가 헤르쯔', 'THz': '테라 헤르쯔',

        // 보안
        'IDS': '아이디에스', 'IPS': '아이피에스', 'DoS': '도스','DDoS': '디도스',
        'XSS': '크로스사이트 스크립트', 'CSRF': '크로스 사이트 리퀘스트 포저리', 'SSRF': '서버사이드 리퀘스트 포저리',
        'MITM': '맨인더미들', 'Ransomware': '랜섬웨어', 'Malware': '멀웨어',
        'Phishing': '피싱', 'SOC': '에스오씨', 'SIEM': '시엠',
        'SOAR': '소아', 'WAF': '웹방화벽', 'WAAP': '와압프',

        // 인증/보안
        'JWT': '제이웨티', 'OAuth': '오 어스', 'SAML': '에스에이엠엘',
        'LDAP': '엘답', 'AD': '액티브 디렉토리', 'SSO': '에스에스오',
        'MFA': '멀티 팩터 인증', '2FA': '투 팩터 인증', 'TOTP': '티오티피',
        'SSL': '에스에스엘', 'TLS': '티엘에스', 'RSA': '알에스에이',
        'AES': '에이이에스', 'SHA': '샤', 'MD5': '엠디파이브',
        'IEEE': '아이트리플이 표준',

        // 가상화
        'VM': '가상 머신', 'Hypervisor': '하이퍼바이저',
        'VMware': '브이엠웨어', 'VirtualBox': '버추얼박스', 'KVM': '케이비엠',

        // 프로그래밍/개발
        // BUG-10: 중복 키 'API'(14행과 중복), 'SDK'(2회) 정리
        'OS': '오에스', 'IDE': '아이디이', 'SDK': '에스디케이',
        'CLI': '씨엘아이', 'GUI': '지유아이',
        'API_KEY': '에이피아이 키', 'WEBHOOK': '웹 훅',
	'CUDA': '쿠다', 'RoCE': '알오씨이', 'iWARP': '아이 왈프',
	'3R': '쓰리 알',

        // 기타
        'IT': '아이티', 'SW': '소프트웨어', 'HW': '하드웨어', 'OT': '오티',
    	'ADAS': '에이디에이에스', 'ADS': '에이디에스', 'HMI': '에이치 엠 아이',
	'BCI': '비씨아이', 'matrix': '매트릭스'
    };

    // ============================================
    // 한국어 발음 교정 사전
    // ============================================
    window.KOREAN_PRONUNCIATION_FIXES = {
        '정의': '정 의',
        '의존': '의 존',
        '의의': '의 의',
        '회의': '회 의',
        '합의': '합 의',
        '동의': '동 의',
        '의미': '의 미',
    };

    // ============================================
    // 특수문자 정규화
    // ============================================
    window.normalizeSpecialChars = function(text) {
        if (!text) return '';

        // 하이픈으로 연결된 한글/영문 단어 분리
        text = text.replace(/([가-힣])-([가-힣])/g, '$1 $2');

        // 슬래시로 구분된 한글/영문 단어 분리
        text = text.replace(/([가-힣A-Z])\/([가-힣A-Z])/g, '$1 $2');

        // 화살표 변환
        text = text.replace(/->|=>|→/g, ' ');

        // 범위 표시 (~) 자연어 변환
        text = text.replace(/(\d+)\s*~\s*(\d+)/g, '$1에서 $2까지');

        // 2026-05-11: 위첨자/특수기호 → 자연어 (TTS 가 못 읽는 기호들)
        // 위첨자 숫자
        text = text.replace(/²/g, ' 제곱');
        text = text.replace(/³/g, ' 세제곱');
        text = text.replace(/⁰/g, ' 영승');
        text = text.replace(/¹/g, ' 일승');
        text = text.replace(/⁴/g, ' 사승');
        text = text.replace(/⁵/g, ' 오승');
        text = text.replace(/⁶/g, ' 육승');
        text = text.replace(/⁷/g, ' 칠승');
        text = text.replace(/⁸/g, ' 팔승');
        text = text.replace(/⁹/g, ' 구승');
        // 아래첨자 숫자 (예: O₂, CO₂)
        text = text.replace(/₂/g, ' 이');
        text = text.replace(/₃/g, ' 삼');
        text = text.replace(/₀/g, ' 영');
        text = text.replace(/₁/g, ' 일');
        text = text.replace(/₄/g, ' 사');
        // 분수
        text = text.replace(/½/g, ' 이분의 일');
        text = text.replace(/⅓/g, ' 삼분의 일');
        text = text.replace(/⅔/g, ' 삼분의 이');
        text = text.replace(/¼/g, ' 사분의 일');
        text = text.replace(/¾/g, ' 사분의 삼');
        // 단위/기호
        text = text.replace(/°C/g, '도씨');
        text = text.replace(/°F/g, '도화씨');
        text = text.replace(/°/g, '도');
        text = text.replace(/±/g, ' 플러스마이너스 ');
        text = text.replace(/×/g, ' 곱하기 ');
        text = text.replace(/÷/g, ' 나누기 ');
        text = text.replace(/≤/g, ' 이하 ');
        text = text.replace(/≥/g, ' 이상 ');
        text = text.replace(/≠/g, ' 같지 않음 ');
        text = text.replace(/≈/g, ' 약 ');

        return text;
    };

    // ============================================
    // 개조식 문장 교정
    // ============================================
    window.fixBulletEndings = function(text) {
        if (!text) return '';
        // 개조식 어미 뒤에 마침표 추가
        text = text.replace(/([가-힣]+[함임됨])\s*$/gm, '$1.');
        return text;
    };

    // ============================================
    // 한국어 발음 교정
    // ============================================
    window.applyKoreanPronunciationFixes = function(text) {
        if (!text) return '';

        for (const [word, fix] of Object.entries(window.KOREAN_PRONUNCIATION_FIXES)) {
            const regex = new RegExp(`(?<![가-힣])${word}(?![가-힣])`, 'g');
            text = text.replace(regex, fix);
        }

        return text;
    };

    // ============================================
    // 기술 약어 치환
    //
    // BUG-10 (2026-07-31): 대소문자 무시(gi) 매칭이 일반 영단어를 오치환하던 문제.
    //   'IT' → 영어 문장의 "it" 이 '아이티' 로, 마찬가지로 'AD'→"ad", 'OS'→"os",
    //   'ML', 'CV', 'MAC', 'ADS' 등이 소문자 일반 단어를 잡아먹었다.
    // 규칙: 전부 대문자(+숫자/구분자)인 약어는 대소문자 구분(g),
    //       고유명사·혼합 표기(Docker, DevOps, DoS 등)만 기존대로 gi 유지.
    //
    // 부가: 정규식/정렬을 매 호출마다 새로 만들던 것을 모듈 로드 시 1회 컴파일로 변경
    //       (859개 노트 × 200여 term 반복 비용 제거).
    // ============================================

    /** 전부 대문자로 표기되는 약어인가? (2~7자, 소문자 미포함) */
    window.isUpperCaseAcronym = function(term) {
        return /^[A-Z0-9][A-Z0-9/_-]{1,6}$/.test(term) && /[A-Z]/.test(term);
    };

    // 긴 term 우선 (부분 겹침 시 더 구체적인 항목이 먼저 치환되도록)
    const COMPILED_PRONUNCIATION = Object.keys(window.PRONUNCIATION_DICT)
        .sort((a, b) => b.length - a.length)
        .map(term => ({
            regex: new RegExp('\\b' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b',
                              window.isUpperCaseAcronym(term) ? 'g' : 'gi'),
            replacement: window.PRONUNCIATION_DICT[term]
        }));
    window._COMPILED_PRONUNCIATION = COMPILED_PRONUNCIATION;

    window.applyPronunciation = function(text) {
        let result = text;
        for (const { regex, replacement } of COMPILED_PRONUNCIATION) {
            result = result.replace(regex, replacement);
        }
        return result;
    };

    // ============================================
    // 문장 pause 개선
    // ============================================
    window.improveDefinitionPauses = function(text) {
        if (!text) return '';
        text = text.replace(/\.\s+/g, '. ');
        text = text.replace(/\?\s+/g, '? ');
        text = text.replace(/!\s+/g, '! ');
        // 문장 끝 어미만 매칭: 뒤에 한글이 이어지지 않는 경우
        text = text.replace(/(다|요|임|음)\s+(?![가-힣])/g, '$1. ');
        return text;
    };

    // ============================================
    // 수식·하이라이트·위키링크 정제 (2026-12-19)
    //
    // - $…$ / $$…$$ 수식: \frac{a}{b} → "b 분의 a", \sqrt{x} → "루트 x", x^2 → "x 제곱",
    //   그리스 문자·연산자 → 한글. 백슬래시 제거(1단계) 전에 실행해야 명령어를 구분할 수 있다.
    // - ==강조== → 강조,  [[노트|별칭]] → 별칭,  [[노트#제목]] → 노트
    // ============================================
    const MATH_WORDS = [
        ['sum', ' 시그마 '], ['prod', ' 곱 '], ['int', ' 적분 '], ['lim', ' 극한 '],
        ['cdots', ' '], ['ldots', ' '], ['dots', ' '],
        ['cdot', ' 곱하기 '], ['times', ' 곱하기 '], ['div', ' 나누기 '],
        ['leq', ' 이하 '], ['le', ' 이하 '], ['geq', ' 이상 '], ['ge', ' 이상 '],
        ['neq', ' 같지 않음 '], ['approx', ' 약 '], ['sim', ' 따름 '], ['pm', ' 플러스마이너스 '],
        ['infty', ' 무한대 '], ['partial', ' 편미분 '], ['log', ' 로그 '], ['ln', ' 엘엔 '], ['exp', ' 익스포넨셜 '],
        ['alpha', ' 알파 '], ['beta', ' 베타 '], ['gamma', ' 감마 '], ['delta', ' 델타 '], ['Delta', ' 델타 '],
        ['epsilon', ' 엡실론 '], ['theta', ' 세타 '], ['lambda', ' 람다 '], ['mu', ' 뮤 '], ['pi', ' 파이 '],
        ['rho', ' 로 '], ['sigma', ' 시그마 '], ['Sigma', ' 시그마 '], ['tau', ' 타우 '], ['phi', ' 파이 '],
        ['chi', ' 카이 '], ['omega', ' 오메가 '], ['eta', ' 에타 ']
    ];
    // 백슬래시가 있거나, 앞에 영문자가 없는 독립 명령어만 (Var·sumX 같은 일반 표기 보호)
    const MATH_WORD_RES = MATH_WORDS.map(([w, r]) =>
        [new RegExp('(?:\\\\|(?<![A-Za-z]))' + w + '(?![A-Za-z])', 'g'), r]);

    window.convertMathExpr = function(expr) {
        let t = String(expr);
        t = t.replace(/\\?(left|right)(?![A-Za-z])/g, '');
        t = t.replace(/\\?(mathrm|text|mathbf|mathit|operatorname)\{([^{}]*)\}/g, ' $2 ');
        let prev;
        do {
            prev = t;
            t = t.replace(/\\?d?frac\{([^{}]*)\}\{([^{}]*)\}/g, ' $2 분의 $1 ');
            t = t.replace(/\\?sqrt\{([^{}]*)\}/g, ' 루트 $1 ');
            t = t.replace(/\\?(bar|overline)\{([^{}]*)\}/g, ' $2 바 ');
            t = t.replace(/\\?hat\{([^{}]*)\}/g, ' $1 햇 ');
            t = t.replace(/\^\{2\}/g, ' 제곱 ').replace(/\^\{3\}/g, ' 세제곱 ');
            t = t.replace(/\^\{([^{}]*)\}/g, ' 의 $1 승 ');
            t = t.replace(/_\{([^{}]*)\}/g, ' $1 ');
        } while (t !== prev);
        t = t.replace(/\^2(?![0-9])/g, ' 제곱 ').replace(/\^3(?![0-9])/g, ' 세제곱 ');
        t = t.replace(/\^([A-Za-z0-9])/g, ' 의 $1 승 ');
        t = t.replace(/_([A-Za-z0-9])/g, ' $1 ');
        for (const [re, r] of MATH_WORD_RES) t = t.replace(re, r);
        t = t.replace(/\\[A-Za-z]+/g, ' ');           // 모르는 명령어는 버림
        t = t.replace(/\s*=\s*/g, ' 는 ');
        t = t.replace(/\s*\+\s*/g, ' 플러스 ');
        t = t.replace(/\s+-\s+|(?<=[A-Za-z0-9)])-(?=[A-Za-z0-9(])/g, ' 마이너스 ');
        t = t.replace(/\s*\*\s*/g, ' 곱하기 ');
        t = t.replace(/[{}\\]/g, ' ');
        return t.replace(/\s+/g, ' ').trim();
    };

    window.convertMathForTTS = function(text) {
        if (!text || !/[$\\]/.test(text)) return text;
        // $$…$$ 먼저, 그다음 $…$ (수식 기호가 있는 경우만 — "$100 and $200" 같은 금액 보호)
        let t = text.replace(/\$\$([\s\S]+?)\$\$/g, (m, e) => ' ' + window.convertMathExpr(e) + ' ');
        t = t.replace(/\$([^$\n]+?)\$/g, (m, e) => /[\\^_{}=]/.test(e) ? ' ' + window.convertMathExpr(e) + ' ' : m);
        // $ 밖에 남은 \frac / \sqrt
        if (/\\(d?frac|sqrt)\{/.test(t)) {
            t = t.replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, ' $2 분의 $1 ')
                 .replace(/\\sqrt\{([^{}]*)\}/g, ' 루트 $1 ');
        }
        return t;
    };

    window.stripObsidianMarkup = function(text) {
        if (!text) return text;
        return String(text)
            .replace(/==([^=\n]+)==/g, '$1')
            .replace(/\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, '$2')
            .replace(/\[\[([^\]\n]+)\]\]/g, (m, p) => p.replace(/#.*$/, ''));
    };

    // ============================================
    // 전문용어 읽기 사전 (2026-12-19)
    //
    // 볼트 노트 'tts-text/TTS 발음 사전.md' 의 표(| 용어 | 읽기 | …)를 읽어
    // PRONUNCIATION_DICT 다음 단계에서 치환한다. 대소문자 구분, 긴 용어 우선(1회 패스).
    // 표에도 없는 대문자 약어(2~6자 + 끝 숫자 1개)는 알파벳 이름으로 읽는다 (XYZ → 엑스와이지).
    //
    // ⚠️ 캐시 영향: 산출 텍스트가 바뀌므로 바뀐 노트만 contentHash 가 달라져 재합성된다.
    //    사전 노트 수정 → tts-playlist-sync 플러그인이 loadTermReadings() 후 재게시.
    // ============================================
    window.TERM_READINGS_PATH = '3_Resource/obsidian/views/tts-text/TTS 발음 사전.md';
    const LETTER_NAMES = {
        A: '에이', B: '비', C: '씨', D: '디', E: '이', F: '에프', G: '지', H: '에이치', I: '아이',
        J: '제이', K: '케이', L: '엘', M: '엠', N: '엔', O: '오', P: '피', Q: '큐', R: '알',
        S: '에스', T: '티', U: '유', V: '브이', W: '더블유', X: '엑스', Y: '와이', Z: '지'
    };
    const DIGIT_NAMES = ['제로', '원', '투', '쓰리', '포', '파이브', '식스', '세븐', '에잇', '나인'];
    const ACRONYM_RE = /(?<![A-Za-z0-9])([A-Z]{2,6})([0-9])?(?![A-Za-z0-9])/g;

    let TERM_RE = null;
    let TERM_MAP = {};

    window.parseTermReadings = function(md) {
        const map = {};
        for (const line of String(md || '').split('\n')) {
            const m = line.match(/^\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|/);
            if (!m) continue;
            const term = m[1].trim(), reading = m[2].trim();
            if (!reading || term === '용어' || /^:?-{2,}:?$/.test(term)) continue;
            if (!/[A-Za-z]/.test(term)) continue;
            map[term] = reading;
        }
        return map;
    };

    window.setTermReadings = function(map) {
        TERM_MAP = Object.assign({}, map || {});
        const terms = Object.keys(TERM_MAP).sort((a, b) => b.length - a.length);
        TERM_RE = terms.length
            ? new RegExp('(?<![A-Za-z0-9])(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![A-Za-z0-9])', 'g')
            : null;
        // 사전 서명: 플러그인이 "사전이 바뀌었는지" 판단해 강제 재게시할 때 쓴다
        let h = 5381;
        for (const t of terms) for (const ch of t + '\u0001' + TERM_MAP[t] + '\u0002') h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
        window.TERM_READINGS_SIG = `${terms.length}-${h.toString(16)}`;
        return terms.length;
    };

    window.spellAcronym = function(letters, digit) {
        return letters.split('').map(c => LETTER_NAMES[c] || c).join('') + (digit != null ? DIGIT_NAMES[+digit] : '');
    };

    window.applyTermReadings = function(text) {
        if (!text) return text;
        let t = TERM_RE ? text.replace(TERM_RE, (m) => TERM_MAP[m] ?? m) : text;
        t = t.replace(ACRONYM_RE, (m, letters, digit) => window.spellAcronym(letters, digit));
        return t;
    };

    window.loadTermReadings = async function() {
        const obsidianApp = window.app || (typeof app !== 'undefined' ? app : null);
        const adapter = obsidianApp?.vault?.adapter;
        let map = {};
        try {
            if (adapter && await adapter.exists(window.TERM_READINGS_PATH)) {
                map = window.parseTermReadings(await adapter.read(window.TERM_READINGS_PATH));
            } else {
                console.warn('[tts-text] 발음 사전 노트 없음 — 알파벳 읽기 규칙만 적용:', window.TERM_READINGS_PATH);
            }
        } catch (e) {
            console.warn('[tts-text] 발음 사전 로드 실패 — 알파벳 읽기 규칙만 적용:', e);
        }
        const n = window.setTermReadings(map);
        window.ttsLog?.(`📖 [tts-text] 발음 사전 ${n}개 로드`);
        return n;
    };

    // cleanTextForTTS 를 노출하기 전에 사전을 먼저 읽는다
    // (노출 직후 다른 모듈이 사전 없이 키를 만들면 기기마다 캐시 키가 달라짐)
    await window.loadTermReadings();

    // ============================================
    // cleanTextForTTS: 6단계 파이프라인 (+0단계 수식/표기, 5-1단계 용어 사전)
    // ============================================
    window.cleanTextForTTS = function(text) {
        if (!text) return "";

        let cleaned = String(text);

        // 0. 수식·옵시디언 표기 (백슬래시·밑줄 제거 전에 해야 함)
        cleaned = window.convertMathForTTS(cleaned);
        cleaned = window.stripObsidianMarkup(cleaned);

        // 1. Markdown 정제
        cleaned = cleaned.replace(/```[\s\S]*?```/g, '');
        cleaned = cleaned.replace(/`[^`]+`/g, '');
        cleaned = cleaned.replace(/!\[([^\]]*)\]\([^\)]+\)/g, '');
        cleaned = cleaned.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');
        cleaned = cleaned.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
        cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, '$1');
        cleaned = cleaned.replace(/\*([^*]+)\*/g, '$1');
        cleaned = cleaned.replace(/___([^_]+)___/g, '$1');
        cleaned = cleaned.replace(/__([^_]+)__/g, '$1');
        cleaned = cleaned.replace(/_([^_]+)_/g, '$1');
        cleaned = cleaned.replace(/\\/g, '');
        cleaned = cleaned.replace(/^#{1,6}\s+/gm, '');
        cleaned = cleaned.replace(/^>\s+/gm, '');
        cleaned = cleaned.replace(/^[-*_]{3,}\s*$/gm, '');
        cleaned = cleaned.replace(/^\s*[-*+]\s+/gm, '');
        cleaned = cleaned.replace(/^\s*\d+\.\s+/gm, '');
        cleaned = cleaned.replace(/#[\w가-힣]+/g, '');
        cleaned = cleaned.replace(/\s+/g, ' ');

        // 2. 특수문자 정규화
        cleaned = window.normalizeSpecialChars(cleaned);

        // 3. 개조식 문장 교정
        cleaned = window.fixBulletEndings(cleaned);

        // 4. 한국어 발음 교정
        cleaned = window.applyKoreanPronunciationFixes(cleaned);

        // 5. 기술 약어 치환
        cleaned = window.applyPronunciation(cleaned);
        cleaned = window.applyTermReadings(cleaned);   // 5-1. 전문용어 읽기 사전 + 대문자 약어 알파벳 읽기

        // 6. 문장 pause 개선
        cleaned = window.improveDefinitionPauses(cleaned);
        cleaned = cleaned.replace(/\s+/g, ' ').trim();

        return cleaned;
    };

    window.ttsLog('✅ [tts-text] 모듈 로드 완료');
}
