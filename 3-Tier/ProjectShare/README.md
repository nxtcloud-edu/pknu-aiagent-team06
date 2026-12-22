# ProjectShare (ProjectHub) - 개인 프로젝트 공유 플랫폼

팀원들의 개인 프로젝트를 등록하고 둘러볼 수 있는 3-Tier 웹 사이트입니다.

## 구조

```
ProjectShare/
├── client/   # Presentation: React + Vite (포트 3000)
└── server/   # Logic + Data: Express + TypeScript (포트 8000)
    ├── src/server.ts       # 라우트
    ├── src/validation.ts   # 입력 검증
    ├── src/db.ts           # SQLite / MySQL 추상화
    ├── __tests__/          # Vitest
    └── db.sql              # MySQL 초기화 스크립트
```

```
React (3000) --HTTP--> Express API (8000) --SQL--> SQLite 또는 MySQL
```

## 실행

### 서버

```bash
cd server
cp .env.example .env     # Windows: copy .env.example .env
npm install
npm run dev
```

기본값은 SQLite(`data.db` 자동 생성, 샘플 2건 포함)입니다. MySQL을 쓰려면 `mysql -u root -p < db.sql`을 실행한 뒤 `.env`에서 `DB_TYPE=mysql`과 접속 정보를 설정합니다.

### 클라이언트

```bash
cd client
cp .env.example .env     # VITE_SERVER_URL=http://localhost:8000
npm install
npm run dev
```

http://localhost:3000 에서 확인합니다.

### 테스트

```bash
cd server && npm test
```

## API

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/` | 서버·DB 상태 |
| GET | `/api/projects?q=&category=` | 목록 (검색어는 제목/설명/작성자/태그, 카테고리 필터) |
| GET | `/api/projects/popular?limit=3` | 인기 프로젝트 (좋아요 순) |
| GET | `/api/projects/:id` | 상세 (호출할 때마다 조회수 +1) |
| POST | `/api/projects` | 등록 |
| POST | `/api/projects/:id/like` | 좋아요 +1 |
| DELETE | `/api/projects/:id/like` | 좋아요 -1 |
| DELETE | `/api/projects/:id` | 삭제 (body `{ "password": "..." }`, `ADMIN_PASSWORD`와 일치해야 함) |

### 등록 필드

| 필드 | 필수 | 제한 |
|------|------|------|
| title | O | 100자 |
| description | O | 1000자 |
| author | O | 100자 |
| category | X | 게임, 웹, 앱, 시스템, AI/ML, 기타 (기본 기타) |
| tags | X | 최대 5개, 각 20자, 쉼표 불가 |
| thumbnailUrl, repoUrl, demoUrl | X | http(s) 주소, 500자 |

로그인이 없어서 좋아요 여부는 브라우저 localStorage로만 기억합니다.
## 사전 조건

- Node.js 20+
- MySQL (선택)
