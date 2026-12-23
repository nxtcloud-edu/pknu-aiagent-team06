export const CATEGORIES = ["게임", "웹", "앱", "시스템", "AI/ML", "기타"] as const;

// 상세 화면의 "설계 및 구조"(design), "실행 방법"(run) 탭 구성
// auto: 업로드한 파일에서 자동으로 채움(기본) / off: 탭을 숨김 / manual: 직접 고른 파일만 표시
export const TAB_KEYS = ["design", "run"] as const;
export type TabKey = (typeof TAB_KEYS)[number];
export const TAB_MODES = ["auto", "off", "manual"] as const;
export type TabMode = (typeof TAB_MODES)[number];
export type TabModes = Record<TabKey, TabMode>;

export interface ProjectInput {
  title: string;
  description: string;
  author: string;
  category: string;
  repoUrl: string;
  demoUrl: string;
  thumbnailUrl: string;
  tags: string[];
  /** 지정하지 않으면 두 탭 모두 auto */
  tabs?: TabModes;
}

export const validateTitle = (v: unknown): string | null => {
  if (typeof v !== "string" || !v.trim()) return "프로젝트 제목은 필수입니다";
  if (v.length > 100) return "프로젝트 제목은 100자 이하여야 합니다";
  return null;
};

export const validateDescription = (v: unknown): string | null => {
  if (typeof v !== "string" || !v.trim()) return "프로젝트 설명은 필수입니다";
  if (v.length > 5000) return "프로젝트 설명은 5000자 이하여야 합니다";
  return null;
};

export const validateAuthor = (v: unknown): string | null => {
  if (typeof v !== "string" || !v.trim()) return "작성자 이름은 필수입니다";
  if (v.length > 100) return "작성자 이름은 100자 이하여야 합니다";
  return null;
};

// 미지정이면 통과(기본값 "기타"), 값이 있으면 목록 중 하나여야 한다
export const validateCategory = (v: unknown): string | null => {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !(CATEGORIES as readonly string[]).includes(v)) {
    return `카테고리는 ${CATEGORIES.join(", ")} 중 하나여야 합니다`;
  }
  return null;
};

// 선택 항목: 비어 있으면 통과, 값이 있으면 http(s) URL이어야 한다
export const validateUrl = (v: unknown, label: string): string | null => {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > 500) {
    return `${label}은(는) 500자 이하의 문자열이어야 합니다`;
  }
  try {
    const u = new URL(v);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
  } catch {
    return `${label}은(는) http 또는 https 주소여야 합니다`;
  }
  return null;
};

export const validateTags = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) return "태그는 배열이어야 합니다";
  if (v.length > 5) return "태그는 최대 5개까지 가능합니다";
  for (const t of v) {
    if (typeof t !== "string" || !t.trim() || t.length > 20 || t.includes(",")) {
      return "태그는 쉼표 없는 1~20자의 문자열이어야 합니다";
    }
  }
  return null;
};

// 미지정이면 통과, 객체라면 각 탭 값은 auto/off/manual 중 하나여야 한다
export const validateTabs = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "탭 설정 형식이 올바르지 않습니다";
  for (const key of TAB_KEYS) {
    const mode = (v as Record<string, unknown>)[key];
    if (mode !== undefined && !(TAB_MODES as readonly unknown[]).includes(mode)) {
      return `탭 설정은 ${TAB_MODES.join(", ")} 중 하나여야 합니다`;
    }
  }
  return null;
};

export const validateProject = (
  body: any,
): { error: string } | { value: ProjectInput } => {
  const b = body ?? {};
  const error =
    validateTitle(b.title) ||
    validateDescription(b.description) ||
    validateAuthor(b.author) ||
    validateCategory(b.category) ||
    validateUrl(b.repoUrl, "저장소 주소") ||
    validateUrl(b.demoUrl, "데모 주소") ||
    validateUrl(b.thumbnailUrl, "썸네일 주소") ||
    validateTags(b.tags) ||
    validateTabs(b.tabs);
  if (error) return { error };

  return {
    value: {
      title: b.title.trim(),
      description: b.description.trim(),
      author: b.author.trim(),
      category: b.category || "기타",
      repoUrl: b.repoUrl || "",
      demoUrl: b.demoUrl || "",
      thumbnailUrl: b.thumbnailUrl || "",
      tags: (b.tags ?? []).map((t: string) => t.trim()),
      ...(b.tabs
        ? { tabs: { design: b.tabs.design ?? "auto", run: b.tabs.run ?? "auto" } }
        : {}),
    },
  };
};
