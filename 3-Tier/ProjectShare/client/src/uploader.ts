import { SERVER_URL } from "./shared";

export type UploadStatus = "uploading" | "paused" | "done" | "error";

export interface UploadSnapshot {
  status: UploadStatus;
  loaded: number;
  error?: string;
  result?: { key: string; token: string };
}

/**
 * 서버를 거쳐 S3 멀티파트로 올린다. 조각(partSize) 단위로 보내기 때문에
 * 일시정지하면 진행 중인 조각만 다시 보내고 이어서 올릴 수 있다.
 */
export class Uploader {
  private snap: UploadSnapshot = { status: "uploading", loaded: 0 };
  private session: { key: string; uploadId: string; token: string; partSize: number } | null = null;
  private parts: { partNumber: number; etag: string }[] = [];
  private nextPart = 1;
  private xhr: XMLHttpRequest | null = null;
  private running = false;
  private cancelled = false;
  private resumeRequested = false;

  constructor(
    private file: File,
    private onChange: (s: UploadSnapshot) => void,
  ) {
    void this.run();
  }

  private set(patch: Partial<UploadSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.onChange(this.snap);
  }

  pause() {
    if (this.snap.status !== "uploading") return;
    this.set({ status: "paused" });
    this.xhr?.abort();
  }

  resume() {
    if (this.snap.status !== "paused") return;
    this.set({ status: "uploading" });
    // 직전 전송이 아직 정리되는 중이면 끝난 뒤 이어서 시작한다
    if (this.running) this.resumeRequested = true;
    else void this.run();
  }

  /** 업로드 중단 또는 완료된 파일 삭제 (서버 쪽 S3 정리) */
  async cancel() {
    this.cancelled = true;
    this.xhr?.abort();
    if (!this.session) return;
    const { key, uploadId, token } = this.session;
    const done = this.snap.status === "done";
    const q = new URLSearchParams({ key, token, ...(done ? {} : { uploadId }) });
    await fetch(`${SERVER_URL}/api/uploads?${q}`, { method: "DELETE" }).catch(() => undefined);
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      if (!this.session) {
        const res = await fetch(`${SERVER_URL}/api/uploads/init`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: this.file.name, size: this.file.size }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "업로드를 시작하지 못했습니다");
        this.session = data;
        if (this.cancelled) return void this.cancel();
      }
      const { key, uploadId, token, partSize } = this.session!;
      const total = Math.ceil(this.file.size / partSize);

      while (this.nextPart <= total) {
        if (this.snap.status !== "uploading" || this.cancelled) return;
        const start = (this.nextPart - 1) * partSize;
        const chunk = this.file.slice(start, start + partSize);
        const etag = await this.sendPart(chunk, start, key, uploadId, token);
        if (etag === null) return; // 일시정지/취소로 중단됨
        this.parts.push({ partNumber: this.nextPart, etag });
        this.nextPart++;
      }

      const res = await fetch(`${SERVER_URL}/api/uploads/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, uploadId, token, parts: this.parts }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "업로드 완료 처리 실패");
      this.set({ status: "done", loaded: this.file.size, result: { key, token } });
    } catch (err) {
      if (!this.cancelled) {
        this.set({ status: "error", error: err instanceof Error ? err.message : "업로드 실패" });
      }
    } finally {
      this.running = false;
      if (this.resumeRequested) {
        this.resumeRequested = false;
        void this.run();
      }
    }
  }

  /** 조각 1개 전송(최대 3회 재시도). 일시정지·취소로 끊기면 null */
  private async sendPart(
    chunk: Blob, base: number, key: string, uploadId: string, token: string,
  ): Promise<string | null> {
    const partNumber = this.nextPart;
    let lastError = "업로드 실패";
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await new Promise<{ etag?: string; error?: string; aborted?: boolean }>((resolve) => {
        const xhr = new XMLHttpRequest();
        this.xhr = xhr;
        const q = new URLSearchParams({ key, uploadId, token, partNumber: String(partNumber) });
        xhr.open("PUT", `${SERVER_URL}/api/uploads/part?${q}`);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.upload.onprogress = (e) => this.set({ loaded: base + e.loaded });
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText);
            if (xhr.status === 200 && data.etag) resolve({ etag: data.etag });
            else resolve({ error: data.error || "업로드 실패" });
          } catch {
            resolve({ error: "업로드 실패" });
          }
        };
        xhr.onerror = () => resolve({ error: "네트워크 오류" });
        xhr.onabort = () => resolve({ aborted: true });
        xhr.send(chunk);
      });
      if (result.aborted) return null;
      if (result.etag) return result.etag;
      lastError = result.error || lastError;
    }
    throw new Error(lastError);
  }
}
