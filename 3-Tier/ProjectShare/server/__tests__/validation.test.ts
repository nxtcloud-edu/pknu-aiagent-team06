import { describe, it, expect } from "vitest";
import {
  validateTitle,
  validateDescription,
  validateAuthor,
  validateUrl,
  validateCategory,
  validateTags,
  validateProject,
} from "../src/validation";

describe("validateTitle", () => {
  it("비어 있거나 문자열이 아니면 에러", () => {
    for (const v of ["", "   ", null, undefined, 123]) {
      expect(validateTitle(v)).toBe("프로젝트 제목은 필수입니다");
    }
  });
  it("100자 초과면 에러, 100자는 통과", () => {
    expect(validateTitle("a".repeat(101))).toBe("프로젝트 제목은 100자 이하여야 합니다");
    expect(validateTitle("a".repeat(100))).toBeNull();
  });
});

describe("validateDescription", () => {
  it("비어 있으면 에러", () => {
    expect(validateDescription("  ")).toBe("프로젝트 설명은 필수입니다");
  });
  it("5000자 초과면 에러", () => {
    expect(validateDescription("a".repeat(5001))).toBe(
      "프로젝트 설명은 5000자 이하여야 합니다",
    );
    expect(validateDescription("a".repeat(5000))).toBeNull();
  });
});

describe("validateAuthor", () => {
  it("비어 있으면 에러", () => {
    expect(validateAuthor(undefined)).toBe("작성자 이름은 필수입니다");
  });
  it("100자 초과면 에러", () => {
    expect(validateAuthor("a".repeat(101))).toBe("작성자 이름은 100자 이하여야 합니다");
  });
});

describe("validateUrl", () => {
  it("비어 있으면 통과", () => {
    expect(validateUrl("", "x")).toBeNull();
    expect(validateUrl(undefined, "x")).toBeNull();
  });
  it("http/https만 허용", () => {
    expect(validateUrl("https://github.com/a/b", "x")).toBeNull();
    expect(validateUrl("javascript:alert(1)", "x")).not.toBeNull();
    expect(validateUrl("not a url", "x")).not.toBeNull();
  });
});

describe("validateCategory", () => {
  it("미지정은 통과, 목록 밖 값은 에러", () => {
    expect(validateCategory(undefined)).toBeNull();
    expect(validateCategory("")).toBeNull();
    expect(validateCategory("게임")).toBeNull();
    expect(validateCategory("AI/ML")).toBeNull();
    expect(validateCategory("음악")).not.toBeNull();
    expect(validateCategory(1)).not.toBeNull();
  });
});

describe("validateTags", () => {
  it("배열이 아니면 에러", () => {
    expect(validateTags("react")).not.toBeNull();
  });
  it("6개 이상이면 에러", () => {
    expect(validateTags(["a", "b", "c", "d", "e", "f"])).not.toBeNull();
  });
  it("쉼표 포함, 빈 값, 21자 이상은 에러", () => {
    expect(validateTags(["a,b"])).not.toBeNull();
    expect(validateTags([" "])).not.toBeNull();
    expect(validateTags(["a".repeat(21)])).not.toBeNull();
  });
  it("정상 태그와 미지정은 통과", () => {
    expect(validateTags(["React", "Node"])).toBeNull();
    expect(validateTags(undefined)).toBeNull();
  });
});

describe("validateProject", () => {
  it("정상 입력은 공백을 정리한 값을 반환", () => {
    const r = validateProject({
      title: " T ",
      description: "D",
      author: "A",
      tags: ["x"],
    });
    expect(r).toEqual({
      value: {
        title: "T",
        description: "D",
        author: "A",
        category: "기타",
        repoUrl: "",
        demoUrl: "",
        thumbnailUrl: "",
        tags: ["x"],
      },
    });
  });
  it("잘못된 입력은 첫 에러를 반환", () => {
    expect(validateProject({})).toEqual({ error: "프로젝트 제목은 필수입니다" });
    expect(validateProject(null)).toEqual({ error: "프로젝트 제목은 필수입니다" });
  });
});
