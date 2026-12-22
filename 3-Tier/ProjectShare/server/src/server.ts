import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import dotenv from "dotenv";
import { createDB, DB } from "./db";
import { validateProject } from "./validation";

dotenv.config();

const app = express();
const port = Number(process.env.SERVER_PORT) || 8000;

app.use(cors());
app.use(express.json());

let db: DB;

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

    res.json({ projects });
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
    res.json({ projects });
  } catch (error) {
    console.error("인기 목록 조회 오류:", error);
    res.status(500).json({ error: "인기 목록 조회 실패" });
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

    res.json({ project: await db.getProject(id) });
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

    const id = await db.insertProject(result.value);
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

    const deleted = await db.deleteProject(id);
    if (!deleted) return res.status(404).json({ error: "프로젝트를 찾을 수 없습니다" });

    res.json({ message: "프로젝트가 삭제되었습니다" });
  } catch (error) {
    console.error("삭제 오류:", error);
    res.status(500).json({ error: "프로젝트 삭제 실패" });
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
