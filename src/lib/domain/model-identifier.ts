/** 기기 식별정보의 표기용 공백·구분자를 제거한다. */
export function stripModelSeparators(raw: string): string {
  return raw.replace(/[\s_-]/g, "");
}

/** 전체 ASCII 모델 코드 조회용 키. 접미사와 기호는 그대로 보존한다. */
export function modelLookupKey(raw: string): string | null {
  const key = stripModelSeparators(raw);
  if (!/^[!-~]+$/.test(key) || !/[a-z0-9]/i.test(key)) return null;
  return key.toUpperCase();
}
