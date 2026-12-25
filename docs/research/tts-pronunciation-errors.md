# TTS 발음 오류 — 5대 카테고리와 해결 전략

> **작성**: 2026-05-05 / **대상 엔진**: edge-tts (Microsoft Neural TTS, rany2/edge-tts wrapper)
> **출처**: [Deepgram — Common TTS Pronunciation Errors](https://deepgram.com/learn/common-tts-pronunciation-errors), W3C SSML 1.1, Microsoft Azure Speech 문서, 학계 텍스트 정규화 연구
> **참고**: 본 프로젝트(obsidian-tts)는 SSML 직접 입력이 차단된 edge-tts 환경 전제

---

## 카테고리 요약

| # | 카테고리 | 대표 증상 | 표준 해결책 | edge-tts 환경에서 적용 가능? |
|---|---------|----------|-----------|------------------------------|
| 1 | Homograph (동철이음) | "read"의 시제 혼동 | SSML `<phoneme>` / 음성 재표기 | ❌ SSML 차단 → 텍스트 치환만 가능 |
| 2 | Alphanumeric Entity | 계좌번호·ID 일관성 결여 | Entity-aware 포맷 룰 | ⚠️ 전처리로만 |
| 3 | Number Format | 날짜·통화·수량 오역 | SSML `<say-as interpret-as="...">` | ❌ SSML 차단 |
| 4 | Proper Name | 외래어·고유명사 오발음 | 음성 사전 / 음역 | ⚠️ 전처리로만 |
| 5 | **Acronym/Abbreviation** | 자음 클러스터(JWT, HTTP, SCC)에서 뭉개짐 | SSML `<say-as>spell-out` / 사전 / 휴리스틱 | ⚠️ **본 프로젝트의 핵심 과제** |

---

## 1. Homograph 오류 (동철이음)

**증상**: 같은 철자가 문맥에 따라 다르게 읽혀야 하는 경우 오발음.
- `read` (현재형 /riːd/ vs 과거형 /rɛd/)
- `lead` (이끌다 /liːd/ vs 납 /lɛd/)
- `bow` (활 /boʊ/ vs 절 /baʊ/)

**표준 해결책**:
- SSML `<phoneme alphabet="ipa" ph="rɛd">read</phoneme>`
- 또는 음성 재표기(phonetic respelling): `read` → `red`(과거형 의미일 때)

**edge-tts에서**:
- SSML `<phoneme>` 막힘 → 본문 치환은 노트 가독성 해침(사용자가 노트 읽을 때 혼란)
- 현실적으로 **무시하거나 LLM 전처리에 위임**

---

## 2. Alphanumeric Entity 오류

**증상**: 계좌번호·주문번호·트래킹 ID 같은 영숫자 혼합 문자열을 단어처럼 읽으려다 실패.
- `AB12345CD` → "에이비 만이천삼백사십오 시디" vs "에이 비 일 이 삼 사 오 시 디"
- `v2.3.1-beta` → 버전 번호인지 모름

**표준 해결책**:
- Entity 인식 전처리: 패턴 매칭으로 "ID/버전/시리얼"인지 분류 후 명시적 포맷 룰 적용
- SSML `<say-as interpret-as="characters">` 또는 `digits`

**edge-tts에서**:
- 정규식 기반 entity 분류기 + 글자 분리(공백 삽입) 또는 LLM 전처리

---

## 3. Number Format 오류

**증상**: 숫자가 의도된 단위로 해석되지 않음.
- `2026-05-05` → "이천이십육 빼기 오 빼기 오"로 읽힘 (날짜로 인식 실패)
- `$1,500` → 통화 단위 누락
- `45kg`, `3.14`, `1/2` → 단위·소수·분수 처리 불일치

**표준 해결책**:
- SSML `<say-as interpret-as="date" format="ymd">2026-05-05</say-as>`
- `<say-as interpret-as="cardinal">`, `interpret-as="currency"`, `interpret-as="fraction"`

**edge-tts에서**:
- SSML 차단 → **텍스트 정규화 단계가 필수** (예: `$1,500` → "천오백 달러", `2026-05-05` → "이천이십육년 오월 오일")
- NVIDIA NeMo, Sproat & Jaitly의 BiLSTM seq2seq 정규화기 같은 모델 활용 가능
- 가벼운 대안: 정규식 기반 Locale 정규화기 (한국어 컨텍스트 전제)

---

## 4. Proper Name 오발음

**증상**: 사람 이름·지명·외래어·브랜드명 등 OOV(Out-Of-Vocabulary) 단어 오발음.
- `Schadenfreude`, `Worcestershire`, `Eyjafjallajökull`
- 한국어 노트에 섞인 외국 학자명: "Bonferroni", "Mahalanobis"

**표준 해결책**:
- 도메인 음성 사전(pronunciation lexicon): 단어 → IPA 매핑
- SSML `<phoneme>` 인라인 표기
- 음역(transliteration): `Bonferroni` → 본페로니

**edge-tts에서**:
- SSML 차단 → 음역(한글 음차) 치환만 가능
- 본 프로젝트는 **노트 원문 보존 원칙**상 본문 직접 치환 불가 → **TTS 입력 파이프라인에서만** 변환

---

## 5. Acronym/Abbreviation 실패 ★

**증상 (본 프로젝트의 핵심 문제)**:
- 자음 클러스터를 단어로 발음하려다 뭉개짐: `JWT`, `HTTP`, `TCP`, `SCC`, `NHL`, `SQL`
- Acronym vs Initialism 분기 실패: `NATO`(단어처럼) vs `FBI`(글자별)
- 짧게 압축되어 들리지 않음 (edge-tts가 인식 실패한 토큰을 빠르게 넘김)

### 5-1. 표준 해결책 4종

| 방법 | 설명 | 비용 | 정확도 | edge-tts 적용 |
|------|------|-----|-------|--------------|
| SSML `<say-as>spell-out` | 표준 마크업 | 0 | 높음 | ❌ 차단 |
| 사전(lexicon) | 약어→발음 매핑 유지 | 운영 부담 ↑ | 높음 | ⚠️ 모든 약어 손봐야 함 |
| 휴리스틱 분류 | 모음/자음 패턴으로 자동 판정 | 코드 한 줄 | 중간(85~90%) | ✅ |
| 신경망 정규화기 | UniTA, NeMo 등 | 인프라 ↑ | 매우 높음 | ⚠️ 별도 모델 운영 필요 |

### 5-2. 휴리스틱 분류 룰 (즉시 적용 가능)

```
모음 비율 < 25%  OR  모음 0개  OR  자음 클러스터 길이 ≥ 3
   → Initialism 판정 → "X X X X" 글자 분리

그 외 (모음 적당히 있음, CVC 패턴)
   → Acronym 판정 → 그대로 두기
```

| 토큰 | 모음 비율 | 판정 | TTS 입력 |
|------|----------|-----|---------|
| NATO | 50% | Acronym | NATO |
| NASA | 50% | Acronym | NASA |
| HTTP | 0% | Initialism | H T T P |
| JWT | 0% | Initialism | J W T |
| SQL | 0% | Initialism | S Q L |
| ARMA | 50% | Acronym | ARMA |
| SCUBA | 40% | Acronym | SCUBA |
| JSON | 25% | 경계 | (사전 보강 필요) |

**경계 케이스**(JSON, GIF, JPEG 등)만 짧은 화이트리스트로 보강 → 사전 폭증 회피.

### 5-3. 신경망 / LLM 전처리 (고급)

- **Microsoft UniTA** ([Tech Community](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/unified-neural-text-analyzer-an-innovation-to-improve-neural-tts-pronunciation-a/2102187)): 발음 오류 50%+ 감소. Azure Speech SDK 한정 (edge-tts엔 미적용).
- **NVIDIA NeMo Text Normalization**: BiLSTM 기반 NSW 분류·확장.
- **LLM 전처리**: GPT-4o-mini, Claude Haiku 등 가벼운 모델로 "TTS-ready 정규화" 작업 위임.
  - 장점: 휴리스틱이 못 잡는 동음이의·문맥 의존 케이스도 해결
  - 단점: 외부 API 의존, 지연·비용
  - 본 프로젝트 대응: **노트 인덱싱/캐시 시점에 한 번** LLM 정규화 → 이후 재생은 캐시 히트로 0 비용

---

## 본 프로젝트 적용 방향

### 제약
1. **edge-tts는 SSML 차단** — `say-as`, `phoneme`, `sub` 모두 거부
2. **노트 원문 변형 금지** — 학습용 노트는 사용자/제3자가 직접 읽음. `ARMA → A R M A` 같은 본문 치환은 가독성 해침
3. **TTS 입력 파이프라인에서만 변환** — 노트(SoT)는 그대로, 합성용 텍스트만 변환

### 권장 전략 (우선순위)

1. **즉시 적용**: 휴리스틱 분류 (5-2) — 모음 비율로 Initialism 자동 분리. 사전 없이 80~90% 해결.
2. **중기 적용**: 화이트리스트 30~50개 — 경계 케이스(JSON, JPEG, GIF, SCUBA 등)만 명시.
3. **선택 적용**: LLM 전처리 분리 모듈 — 휴리스틱이 부족한 케이스(고유명사, 동철이음, 숫자 포맷)까지 일괄 처리. 캐시 키와 결합 시 비용 0 수렴.

### 적용 위치 (server.py 흐름)

```
clients → /api/tts (POST)
         → _handle_tts_request(text, ...)         [server.py:140]
         → ★ NORMALIZE HERE ★                     ← 변환 단계 삽입
         → cache_key = hash(normalized_text)      [server.py:154]
         → cache HIT/MISS
         → edge-tts 합성
         → 캐시 저장 → 응답
```

정규화 결과로 cache_key를 생성하면 **재생 시점엔 LLM 호출 없음** (정규화 자체도 별도 캐시 가능).

---

## 출처

- [Deepgram — Common TTS Pronunciation Errors: 5 Categories from Real Tests](https://deepgram.com/learn/common-tts-pronunciation-errors)
- [W3C — SSML 1.1 Specification](https://www.w3.org/TR/speech-synthesis11/)
- [Microsoft Learn — Speech Synthesis Markup Language Pronunciation](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-synthesis-markup-pronunciation)
- [rany2/edge-tts — SSML 제한 (issue #426)](https://github.com/rany2/edge-tts/issues/426)
- [coqui-ai/TTS — Can't pronounce abbreviations (#987)](https://github.com/coqui-ai/TTS/discussions/987)
- [espnet — pronouncing Acronyms and Abbreviations by TTS (#4120)](https://github.com/espnet/espnet/issues/4120)
- [Balacoon — en-US abbreviation detection](https://balacoon.com/blog/en_us_abbreviation_detection/)
- [Microsoft — Unified Neural Text Analyzer (UniTA)](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/unified-neural-text-analyzer-an-innovation-to-improve-neural-tts-pronunciation-a/2102187)
- [Sproat & Jaitly — RNN Approaches to Text Normalization](https://www.semanticscholar.org/paper/RNN-Approaches-to-Text-Normalization%3A-A-Challenge-Sproat-Jaitly/eb5280aff90135c4c3a14f0bf6d6d298260a9887)
- [NVIDIA NeMo — Text Normalization](https://developer.nvidia.com/blog/text-normalization-and-inverse-text-normalization-with-nvidia-nemo/)
- [Devopedia — Text Normalization 개관](https://devopedia.org/text-normalization)
