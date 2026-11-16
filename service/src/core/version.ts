// 결과 파일에 함께 기록하는 생성·분석 방법 버전. 방법을 바꾸면 버전을 올린다.
export const GENERATOR_VERSION = 'synthetic-relaxation/2.0 (공핍형 OECT 출력식 · 펄스 크기 반영 · 로그정규 소자 간 편차 · 독립 가우시안 측정 노이즈, mV)';
export const FIT_VERSION = 'exp-relaxation-fit/1.1 (τ 로그 격자 + 황금분할 탐색, 기준선·진폭 선형 최소제곱, R²는 t0~t0+5τ 구간)';
export const ANALYSIS_VERSION = 'tau-gap/1.0 (소자별 대표 τ = 유효 반복값 중앙값, 최대 공백 = 인접 τ 비율 최댓값)';
export const APP_VERSION = '0.5.0';
