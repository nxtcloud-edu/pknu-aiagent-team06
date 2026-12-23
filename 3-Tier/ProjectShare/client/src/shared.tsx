import { ReactNode } from "react";

// 같은 서버에서 서빙하면 빈 문자열, 분리 배포 시 "http://서버주소:8000"
export const SERVER_URL = import.meta.env.VITE_SERVER_URL ?? "";

export const CATEGORIES = ["게임", "웹", "앱", "시스템", "AI/ML", "기타"];

export type FileKind = "video" | "image" | "pdf" | "doc" | "html";

export interface ProjectFile {
  name: string;
  size: number;
  kind: FileKind;
  url: string;
  cover?: boolean;
  /** 직접 선택(manual) 모드인 탭에서 이 파일을 보여줄 위치 */
  showIn?: TabKey[];
}

// "설계 및 구조"(design), "실행 방법"(run) 탭: 자동 / 사용 안 함 / 직접 선택
export type TabKey = "design" | "run";
export type TabMode = "auto" | "off" | "manual";
export type TabModes = Record<TabKey, TabMode>;
export const DEFAULT_TAB_MODES: TabModes = { design: "auto", run: "auto" };

export interface Project {
  id: number;
  title: string;
  description: string;
  author: string;
  category: string;
  repoUrl: string;
  demoUrl: string;
  thumbnailUrl: string;
  tags: string[];
  likes: number;
  views: number;
  createdAt: string;
  files: ProjectFile[];
  /** 없으면(예전 프로젝트) 두 탭 모두 자동 */
  tabs?: TabModes;
}

export const MAX_FILE_SIZE = 500 * 1024 * 1024;
export const MAX_FILES = 10;

// 서버(storage.ts)와 같은 확장자 → 종류 표
const EXT_KIND: Record<string, FileKind> = {
  mp4: "video", mov: "video", webm: "video", m4v: "video",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image",
  pdf: "pdf",
  doc: "doc", docx: "doc", ppt: "doc", pptx: "doc", xls: "doc", xlsx: "doc", txt: "doc", md: "doc",
  html: "html", htm: "html",
};

export const kindOfFile = (name: string): FileKind | null =>
  EXT_KIND[(name.split(".").pop() || "").toLowerCase()] ?? null;

export const ACCEPT_BY_KIND: Record<FileKind, string> = {
  video: ".mp4,.mov,.webm,.m4v",
  image: ".png,.jpg,.jpeg,.gif,.webp",
  pdf: ".pdf",
  doc: ".doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md",
  html: ".html,.htm",
};

export const KIND_LABEL: Record<FileKind, string> = {
  video: "동영상",
  image: "이미지",
  pdf: "PDF",
  doc: "문서",
  html: "HTML",
};

export const KIND_ICON: Record<FileKind, string> = {
  video: "▶",
  image: "🖼",
  pdf: "📕",
  doc: "📄",
  html: "</>",
};

export const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`;
};

export const timeAgo = (iso: string): string => {
  const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return "방금 전";
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전`;
  return `${Math.floor(sec / 86400)}일 전`;
};

/** 카드/목록용 대표 이미지: 썸네일 주소 > 대표로 고른 이미지 > 표시 순서상 첫 이미지 */
export const coverUrl = (p: Project): string =>
  p.thumbnailUrl ||
  p.files.find((f) => f.kind === "image" && f.cover)?.url ||
  p.files.find((f) => f.kind === "image")?.url ||
  "";

export function Thumb({ p, small }: { p: Project; small?: boolean }): ReactNode {
  const cls = `thumb cat-${CATEGORIES.indexOf(p.category)} ${small ? "small" : ""}`;
  const src = coverUrl(p);
  return src ? (
    <img className={cls} src={src} alt={p.title} loading="lazy" />
  ) : (
    <div className={cls}>{p.title.slice(0, 1)}</div>
  );
}

// ── 해시 라우팅 (S3 정적 호스팅에서는 새로고침 시 경로가 404가 되므로 #/ 사용) ──

export type Route =
  | { name: "home" }
  | { name: "projects" }
  | { name: "developers" }
  | { name: "new" }
  | { name: "detail"; id: number };

export const parseRoute = (hash: string): Route => {
  const path = hash.replace(/^#/, "");
  if (path === "/projects") return { name: "projects" };
  if (path === "/developers") return { name: "developers" };
  if (path === "/new") return { name: "new" };
  const m = path.match(/^\/projects\/(\d+)$/);
  if (m) return { name: "detail", id: Number(m[1]) };
  return { name: "home" };
};

export const go = (path: string) => {
  window.location.hash = path;
  window.scrollTo(0, 0);
};
