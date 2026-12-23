import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import dotenv from "dotenv";
import { createDB, DB } from "./db";
import { validateProject, validateUrl, TAB_KEYS, TabKey } from "./validation";
import {
  createStorage,
  Storage,
  KEY_PATTERN,
  PART_SIZE,
  MAX_FILES,
  MAX_TEXT_PREVIEW,
  extOf,
  kindOfName,
  StoredFile,
} from "./storage";
import { Project } from "./db";
import {
  AiError,
  parseGitHubRepo,
  fetchGitHubContext,
  compactHtml,
  buildPrompt,
  generateMarkdown,
  createRateLimiter,
  MAX_HTML_FILES,
} from "./ai";

dotenv.config();

const app = express();
const port = Number(process.env.SERVER_PORT) || 8000;

app.use(cors());
app.use(express.json());

let db: DB;
let storage: Storage | null = null;

// 응답용 변환: 저장소 key는 숨기고, 파일마다 임시 접근 URL(1시간)을 붙인다
const publicProject = async (p: Project) => ({
  ...p,
  files: await Promise.all(
    (p.files ?? []).map(async (f) => ({
      name: f.name,
      size: f.size,
      kind: f.kind,
      cover: f.cover === true,
      showIn: f.showIn ?? [],
      url: storage ? await storage.signUrl(f) : "",
    })),
  ),
});

const requireStorage = (req: Request, res: Response, next: NextFunction) => {
  if (!storage) {
    return res
      .status(501)
      .json({ error: "파일 업로드는 DB_TYPE=s3 일 때만 사용할 수 있습니다" });
  }
  next();
};

// DB 연결 상태 체크 미들웨어
const checkDB = (req: Request, res: Response, next: NextFunction) => {
  if (!db?.isConnected()) {
    return res.status(503).json({
      error: "데이터베이스 연결 실패",
      message: "현재 데이터베이스를 사용할 수 없습니다. 잠시 후 다시 시도해주세요.",
    });
  }
  next();
};

const parseId = (raw: string): number | null => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// ── Routes ─────────────────────────────────────────────

app.get("/", (req: Request, res: Response) => {
  res.json({
    message: "서버 실행 중",
    dbType: process.env.DB_TYPE || "sqlite",
    dbConnected: db?.isConnected() ?? false,
  });
});

// 프로젝트 목록 (검색: ?q= 제목/설명/작성자/태그, 카테고리: ?category=)
app.get("/api/projects", checkDB, async (req: Request, res: Response) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.toLowerCase() : "";
    const category =
      typeof req.query.category === "string" ? req.query.category : "";

    let projects = await db.listProjects();
    if (category) projects = projects.filter((p) => p.category === category);
    if (q) {
      projects = projects.filter((p) =>
        `${p.title} ${p.description} ${p.author} ${p.tags.join(" ")}`
          .toLowerCase()
          .includes(q),
      );
    }

    res.json({ projects: await Promise.all(projects.map(publicProject)) });
  } catch (error) {
    console.error("목록 조회 오류:", error);
    res.status(500).json({ error: "목록 조회 실패" });
  }
});

// 인기 프로젝트 (좋아요 순 상위 N개, 기본 3개)
app.get("/api/projects/popular", checkDB, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 3, 1), 20);
    const projects = (await db.listProjects())
      .sort((a, b) => b.likes - a.likes || b.id - a.id)
      .slice(0, limit);
    res.json({ projects: await Promise.all(projects.map(publicProject)) });
  } catch (error) {
    console.error("인기 목록 조회 오류:", error);
    res.status(500).json({ error: "인기 목록 조회 실패" });
  }
});

// 첨부한 마크다운(.md) 파일 내용 (상세 화면 탭에서 바로 보여주기 위함, 조회수에는 영향 없음)
app.get(
  "/api/projects/:id/files/:index/text",
  checkDB,
  requireStorage,
  async (req: Request, res: Response) => {
    try {
      const id = parseId(req.params.id);
      const index = Number(req.params.index);
      if (id === null || !Number.isInteger(index) || index < 0) {
        return res.status(400).json({ error: "유효하지 않은 요청입니다" });
      }
      const file = (await db.getProject(id))?.files?.[index];
      if (!file) return res.status(404).json({ error: "파일을 찾을 수 없습니다" });
      if (extOf(file.key) !== "md") {
        return res.status(400).json({ error: "마크다운(.md) 파일만 미리 볼 수 있습니다" });
      }
      const text = await storage!.readText(file.key, MAX_TEXT_PREVIEW);
      if (text === null) {
        return res.status(413).json({ error: "파일이 커서 미리 볼 수 없습니다. 다운로드해서 확인하세요" });
      }
      res.json({ text });
    } catch (error) {
      console.error("파일 내용 조회 오류:", error);
      res.status(500).json({ error: "파일 내용 조회 실패" });
    }
  },
);

// ── AI 요약 문서 생성 (Gemini) ──
// 입력: GitHub 저장소 주소 및/또는 업로드해 둔 HTML 파일 → 출력: 마크다운 본문
const aiPerIp = createRateLimiter(Number(process.env.AI_RATE_LIMIT_PER_HOUR) || 10, 60 * 60 * 1000);
const aiGlobal = createRateLimiter(200, 60 * 60 * 1000);

app.post("/api/ai/summary", async (req: Request, res: Response) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: "AI 요약 기능이 설정되지 않았습니다 (서버에 GEMINI_API_KEY가 없습니다)" });
    }
    const b = req.body ?? {};

    // 입력 검증
    const repoUrl = typeof b.repoUrl === "string" ? b.repoUrl.trim() : "";
    const urlError = repoUrl ? validateUrl(repoUrl, "저장소 주소") : null;
    if (urlError) return res.status(400).json({ error: urlError });
    const repo = repoUrl ? parseGitHubRepo(repoUrl) : null;
    if (repoUrl && !repo) {
      return res.status(400).json({ error: "GitHub 저장소 주소(https://github.com/사용자/저장소)만 지원합니다" });
    }
    const rawHtml = Array.isArray(b.htmlFiles) ? b.htmlFiles : [];
    if (rawHtml.length > MAX_HTML_FILES) {
      return res.status(400).json({ error: `HTML 파일은 최대 ${MAX_HTML_FILES}개까지 사용할 수 있습니다` });
    }
    for (const f of rawHtml) {
      if (
        !storage || typeof f?.key !== "string" || !KEY_PATTERN.test(f.key) ||
        !storage.verifyToken(f.key, f.token) || !["html", "htm"].includes(extOf(f.key))
      ) {
        return res.status(400).json({ error: "HTML 파일 정보가 올바르지 않습니다" });
      }
    }
    if (!repo && rawHtml.length === 0) {
      return res.status(400).json({ error: "GitHub 저장소 주소나 업로드한 HTML 파일이 필요합니다" });
    }

    // 사용량 제한 (검증을 통과한 요청만 센다)
    if (!aiPerIp(req.ip || "unknown") || !aiGlobal("all")) {
      return res.status(429).json({ error: "AI 요약 요청이 너무 많습니다. 잠시 후 다시 시도하세요" });
    }

    const repoText = repo
      ? await fetchGitHubContext(repo.owner, repo.repo, {
          base: process.env.GITHUB_API_BASE,
          token: process.env.GITHUB_TOKEN,
        })
      : undefined;
    const htmlDocs = await Promise.all(
      rawHtml.map(async (f: { key: string; name?: unknown }) => ({
        name: typeof f.name === "string" ? f.name.slice(0, 100) : "demo.html",
        text: compactHtml(await storage!.readHead(f.key, 400 * 1024)),
      })),
    );

    const prompt = buildPrompt({
      title: typeof b.title === "string" ? b.title.slice(0, 100) : undefined,
      description: typeof b.description === "string" ? b.description : undefined,
      category: typeof b.category === "string" ? b.category.slice(0, 20) : undefined,
      tags: Array.isArray(b.tags) ? b.tags.filter((t: unknown) => typeof t === "string").slice(0, 5) : undefined,
      repoUrl,
      repoText,
      htmlDocs,
    });
    const markdown = await generateMarkdown(prompt, {
      apiKey,
      model: process.env.GEMINI_MODEL,
      baseUrl: process.env.GEMINI_BASE_URL,
    });
    res.json({ markdown, used: { repo: !!repo, htmlFiles: htmlDocs.length } });
  } catch (error) {
    if (error instanceof AiError) return res.status(error.status).json({ error: error.message });
    console.error("AI 요약 오류:", error);
    res.status(500).json({ error: "AI 요약 생성에 실패했습니다" });
  }
});

// 프로젝트 상세 (조회할 때마다 조회수 +1)
app.get("/api/projects/:id", checkDB, async (req: Request, res: Response) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(400).json({ error: "유효하지 않은 ID입니다" });

    if (!(await db.getProject(id))) {
      return res.status(404).json({ error: "프로젝트를 찾을 수 없습니다" });
    }
    await db.incrementViews(id);

    res.json({ project: await publicProject((await db.getProject(id))!) });
  } catch (error) {
    console.error("상세 조회 오류:", error);
    res.status(500).json({ error: "상세 조회 실패" });
  }
});

// 좋아요 (+1) / 좋아요 취소 (-1)
const likeHandler = (delta: 1 | -1) => async (req: Request, res: Response) => {
  try {
    const id = parseId(req.params.id);
    if (id === null) return res.status(400).json({ error: "유효하지 않은 ID입니다" });

    const likes = await db.changeLikes(id, delta);
    if (likes === null) {
      return res.status(404).json({ error: "프로젝트를 찾을 수 없습니다" });
    }
    res.json({ likes });
  } catch (error) {
    console.error("좋아요 처리 오류:", error);
    res.status(500).json({ error: "좋아요 처리 실패" });
  }
};
app.post("/api/projects/:id/like", checkDB, likeHandler(1));
app.delete("/api/projects/:id/like", checkDB, likeHandler(-1));

// 프로젝트 등록
app.post("/api/projects", checkDB, async (req: Request, res: Response) => {
  try {
    const result = validateProject(req.body);
    if ("error" in result) return res.status(400).json({ error: result.error });

    // 첨부 파일: 업로드 때 발급한 key+token이 맞는 파일만 허용
    const rawFiles = req.body?.files ?? [];
    if (!Array.isArray(rawFiles) || rawFiles.length > MAX_FILES) {
      return res.status(400).json({ error: `파일은 최대 ${MAX_FILES}개까지 첨부할 수 있습니다` });
    }
    if (rawFiles.length > 0 && !storage) {
      return res.status(400).json({ error: "이 서버는 파일 첨부를 지원하지 않습니다" });
    }
    const files: StoredFile[] = [];
    for (const f of rawFiles) {
      const name = typeof f?.name === "string" ? f.name.trim() : "";
      if (
        !name || name.length > 200 ||
        typeof f.key !== "string" || !KEY_PATTERN.test(f.key) ||
        !storage!.verifyToken(f.key, f.token) ||
        files.some((x) => x.key === f.key)
      ) {
        return res.status(400).json({ error: "첨부 파일 정보가 올바르지 않습니다" });
      }
      const stored = await storage!.describe(f.key, name);
      if (!stored) {
        return res.status(400).json({ error: `업로드가 완료되지 않은 파일입니다: ${name}` });
      }
      // 탭에 보여줄 파일 선택: manual 모드인 탭에 대한 지정만 저장한다
      if (f.showIn !== undefined) {
        if (!Array.isArray(f.showIn) || !f.showIn.every((t: unknown) => (TAB_KEYS as readonly unknown[]).includes(t))) {
          return res.status(400).json({ error: "탭 표시 위치가 올바르지 않습니다" });
        }
        const modes = result.value.tabs ?? { design: "auto", run: "auto" };
        const keep = ([...new Set(f.showIn)] as TabKey[]).filter((t) => modes[t] === "manual");
        if (keep.length) stored.showIn = keep;
      }
      if (f.cover === true) {
        if (stored.kind !== "image") {
          return res.status(400).json({ error: "대표 이미지는 이미지 파일만 지정할 수 있습니다" });
        }
        stored.cover = true;
      }
      files.push(stored);
    }
    // 파일은 보낸 순서 그대로 저장되며, 이 순서가 상세 화면의 표시 순서가 된다
    if (files.filter((f) => f.cover).length > 1) {
      return res.status(400).json({ error: "대표 이미지는 1개만 지정할 수 있습니다" });
    }

    const id = await db.insertProject(result.value, files);
    res.status(201).json({ id, message: "프로젝트가 등록되었습니다" });
  } catch (error) {
    console.error("등록 오류:", error);
    res.status(500).json({ error: "프로젝트 등록 실패" });
  }
});

// 프로젝트 삭제 (관리자 비밀번호 필요)
app.delete("/api/projects/:id", checkDB, async (req: Request, res: Response) => {
  try {
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword || req.body?.password !== adminPassword) {
      return res.status(403).json({ error: "비밀번호가 올바르지 않습니다" });
    }

    const id = parseId(req.params.id);
    if (id === null) return res.status(400).json({ error: "유효하지 않은 ID입니다" });

    const target = await db.getProject(id);
    const deleted = await db.deleteProject(id);
    if (!deleted) return res.status(404).json({ error: "프로젝트를 찾을 수 없습니다" });
    if (storage && target?.files?.length) {
      await storage.deleteFiles(target.files.map((f) => f.key));
    }

    res.json({ message: "프로젝트가 삭제되었습니다" });
  } catch (error) {
    console.error("삭제 오류:", error);
    res.status(500).json({ error: "프로젝트 삭제 실패" });
  }
});

// ── 파일 업로드 (S3 멀티파트, 일시정지/이어하기를 위해 조각 단위로 전송) ──

app.post("/api/uploads/init", requireStorage, async (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name : "";
    if (!name || name.length > 200 || !kindOfName(name)) {
      return res.status(400).json({ error: "지원하지 않는 파일 형식입니다" });
    }
    const result = await storage!.init(name, Number(req.body?.size));
    if ("error" in result) return res.status(400).json(result);
    res.json(result);
  } catch (error) {
    console.error("업로드 시작 오류:", error);
    res.status(500).json({ error: "업로드 시작 실패" });
  }
});

app.put(
  "/api/uploads/part",
  requireStorage,
  express.raw({ type: "*/*", limit: PART_SIZE + 1024 }),
  async (req: Request, res: Response) => {
    try {
      const { key, uploadId, token } = req.query;
      const partNumber = Number(req.query.partNumber);
      if (
        typeof key !== "string" || !KEY_PATTERN.test(key) ||
        typeof uploadId !== "string" || !uploadId ||
        !storage!.verifyToken(key, token) ||
        !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 ||
        !Buffer.isBuffer(req.body) || req.body.length === 0
      ) {
        return res.status(400).json({ error: "잘못된 업로드 요청입니다" });
      }
      const etag = await storage!.uploadPart(key, uploadId, partNumber, req.body);
      res.json({ etag });
    } catch (error) {
      console.error("조각 업로드 오류:", error);
      res.status(500).json({ error: "업로드 실패" });
    }
  },
);

app.post("/api/uploads/complete", requireStorage, async (req: Request, res: Response) => {
  try {
    const { key, uploadId, token, parts } = req.body ?? {};
    if (
      typeof key !== "string" || !KEY_PATTERN.test(key) ||
      typeof uploadId !== "string" || !storage!.verifyToken(key, token) ||
      !Array.isArray(parts) || parts.length === 0 || parts.length > 10000 ||
      !parts.every((p) => Number.isInteger(p?.partNumber) && typeof p?.etag === "string")
    ) {
      return res.status(400).json({ error: "잘못된 업로드 요청입니다" });
    }
    await storage!.complete(key, uploadId, parts);
    res.json({ ok: true });
  } catch (error) {
    console.error("업로드 완료 오류:", error);
    res.status(500).json({ error: "업로드 완료 처리 실패" });
  }
});

// 업로드 취소/파일 제거: uploadId가 있으면 진행 중인 업로드를 중단, 없으면 완료된 파일 삭제
app.delete("/api/uploads", requireStorage, async (req: Request, res: Response) => {
  try {
    const { key, uploadId, token } = req.query;
    if (typeof key !== "string" || !KEY_PATTERN.test(key) || !storage!.verifyToken(key, token)) {
      return res.status(400).json({ error: "잘못된 요청입니다" });
    }
    await storage!.abort(key, typeof uploadId === "string" && uploadId ? uploadId : undefined);
    res.json({ ok: true });
  } catch (error) {
    console.error("업로드 취소 오류:", error);
    res.status(500).json({ error: "업로드 취소 실패" });
  }
});

// ── Error Handler ──────────────────────────────────────

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error("예상치 못한 에러:", err);
  res.status(500).json({ error: "서버에서 오류가 발생했습니다" });
});

// ── Start ──────────────────────────────────────────────

const start = async () => {
  db = await createDB();
  if (process.env.DB_TYPE === "s3" && process.env.S3_BUCKET && db.isConnected()) {
    storage = createStorage(process.env.S3_BUCKET, process.env.AWS_REGION || "us-east-1");
  }
  app.listen(port, () => {
    console.log(`서버가 ${port}번 포트에서 실행 중입니다`);
  });
};

start().catch((error) => {
  console.error("서버 시작 실패:", error);
  process.exit(1);
});

process.on("uncaughtException", (error) => {
  console.error("처리되지 않은 에러:", error);
  process.exit(1);
});

process.on("unhandledRejection", (error) => {
  console.error("처리되지 않은 Promise 거부:", error);
  process.exit(1);
});

export { app };
