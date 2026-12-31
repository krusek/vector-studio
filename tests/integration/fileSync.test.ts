import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createFileSyncMiddleware,
  type FileChangedEventPayload,
  type FileSyncMiddleware,
} from "../../server/fileSyncPlugin";

interface TestServer {
  baseUrl: string;
  charactersRoot: string;
  outsideDir: string;
  close: () => Promise<void>;
}

async function startTestServer(): Promise<TestServer> {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "vstudio-sync-test-"));
  const charactersRoot = path.join(tempBase, "characters");
  const outsideDir = path.join(tempBase, "outside");
  fs.mkdirSync(charactersRoot, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // Seed a character folder
  const heroDir = path.join(charactersRoot, "hero-bot");
  fs.mkdirSync(path.join(heroDir, "poses"), { recursive: true });
  fs.mkdirSync(path.join(heroDir, "animations"), { recursive: true });
  fs.writeFileSync(
    path.join(heroDir, "rig.vstudio.json"),
    JSON.stringify({ schemaVersion: "1.0", type: "rig", name: "Hero Bot" }, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(heroDir, "poses", "salute.pose.json"),
    JSON.stringify({ schemaVersion: "1.0", type: "pose", name: "Salute" }, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(heroDir, "animations", "walk.anim.json"),
    JSON.stringify({ schemaVersion: "1.0", type: "animation", name: "Walk" }, null, 2) + "\n",
    "utf8",
  );

  // Seed a malformed rig folder (should fall back to folder name)
  const brokenDir = path.join(charactersRoot, "broken-bot");
  fs.mkdirSync(brokenDir, { recursive: true });
  fs.writeFileSync(path.join(brokenDir, "rig.vstudio.json"), "{ invalid json", "utf8");

  // Seed a non-character folder (no rig.vstudio.json; should be ignored)
  const miscDir = path.join(charactersRoot, "misc-folder");
  fs.mkdirSync(miscDir, { recursive: true });
  fs.writeFileSync(path.join(miscDir, "notes.txt"), "not a character", "utf8");

  const middleware: FileSyncMiddleware = createFileSyncMiddleware(charactersRoot);
  const server = http.createServer((req, res) => {
    middleware(req, res);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind test HTTP server");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    charactersRoot,
    outsideDir,
    close: async () => {
      middleware.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tempBase, { recursive: true, force: true });
    },
  };
}

interface SseStreamHandle {
  events: FileChangedEventPayload[];
  waitForEvent: (
    predicate: (ev: FileChangedEventPayload) => boolean,
    timeoutMs?: number,
  ) => Promise<FileChangedEventPayload>;
  close: () => void;
}

async function openSseStream(baseUrl: string): Promise<SseStreamHandle> {
  const events: FileChangedEventPayload[] = [];
  const waiters: Array<{
    predicate: (ev: FileChangedEventPayload) => boolean;
    resolve: (ev: FileChangedEventPayload) => void;
  }> = [];

  return new Promise<SseStreamHandle>((resolveConnected, rejectConnected) => {
    const req = http.get(`${baseUrl}/api/events`, (res) => {
      if (res.statusCode !== 200) {
        rejectConnected(new Error(`Unexpected SSE status: ${res.statusCode}`));
        return;
      }

      let buffer = "";
      let connected = false;

      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buffer += chunk;
        if (!connected && buffer.includes(": connected")) {
          connected = true;
          resolveConnected({
            events,
            waitForEvent: (predicate, timeoutMs = 2000) => {
              const existing = events.find(predicate);
              if (existing) {
                return Promise.resolve(existing);
              }
              return new Promise<FileChangedEventPayload>((resolve, reject) => {
                const timer = setTimeout(() => {
                  reject(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`));
                }, timeoutMs);
                waiters.push({
                  predicate,
                  resolve: (ev) => {
                    clearTimeout(timer);
                    resolve(ev);
                  },
                });
              });
            },
            close: () => {
              req.destroy();
            },
          });
        }

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const lines = frame.split("\n");
          let eventName = "";
          let dataLine = "";
          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventName = line.slice("event:".length).trim();
            } else if (line.startsWith("data:")) {
              dataLine = line.slice("data:".length).trim();
            }
          }
          if (eventName === "file-changed" && dataLine) {
            const payload = JSON.parse(dataLine) as FileChangedEventPayload;
            events.push(payload);
            for (let i = waiters.length - 1; i >= 0; i -= 1) {
              if (waiters[i].predicate(payload)) {
                const waiter = waiters.splice(i, 1)[0];
                waiter.resolve(payload);
              }
            }
          }
        }
      });
    });

    req.on("error", (err) => {
      rejectConnected(err);
    });
  });
}

describe("fileSyncPlugin integration", () => {
  let ctx: TestServer;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it("discovers characters with rig names, poses, animations, and malformed-rig fallback", async () => {
    const res = await fetch(`${ctx.baseUrl}/api/characters`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      characters: Array<{
        id: string;
        name: string;
        rigPath: string;
        poses: string[];
        animations: string[];
      }>;
    };

    expect(body.characters).toEqual([
      {
        id: "broken-bot",
        name: "broken-bot",
        rigPath: "broken-bot/rig.vstudio.json",
        poses: [],
        animations: [],
      },
      {
        id: "hero-bot",
        name: "Hero Bot",
        rigPath: "hero-bot/rig.vstudio.json",
        poses: ["hero-bot/poses/salute.pose.json"],
        animations: ["hero-bot/animations/walk.anim.json"],
      },
    ]);
  });

  it("reads existing files with SHA-256 hash and returns 404 for missing files", async () => {
    const res = await fetch(
      `${ctx.baseUrl}/api/file?path=${encodeURIComponent("hero-bot/rig.vstudio.json")}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      path: string;
      content: string;
      mtimeMs: number;
      hash: string;
    };
    const expectedHash = crypto.createHash("sha256").update(body.content).digest("hex");
    expect(body.path).toBe("hero-bot/rig.vstudio.json");
    expect(body.hash).toBe(expectedHash);
    expect(body.mtimeMs).toBeGreaterThan(0);

    const missing = await fetch(
      `${ctx.baseUrl}/api/file?path=${encodeURIComponent("hero-bot/does-not-exist.json")}`,
    );
    expect(missing.status).toBe(404);
  });

  it("rejects path traversal, absolute paths, and symlink escapes with 400", async () => {
    const secretFile = path.join(ctx.outsideDir, "secret.txt");
    fs.writeFileSync(secretFile, "top-secret", "utf8");
    const symlinkPath = path.join(ctx.charactersRoot, "hero-bot", "escape.json");
    fs.symlinkSync(secretFile, symlinkPath);

    for (const badPath of [
      "../outside/secret.txt",
      "hero-bot/../../outside/secret.txt",
      "/etc/passwd",
      "hero-bot/escape.json",
      "",
    ]) {
      const res = await fetch(
        `${ctx.baseUrl}/api/file?path=${encodeURIComponent(badPath)}`,
      );
      expect(res.status, `GET should reject "${badPath}"`).toBe(400);

      const putRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: badPath, content: "{}" }),
      });
      expect(putRes.status, `PUT should reject "${badPath}"`).toBe(400);
    }
  });

  it("creates new pose/anim files with POST (201) and rejects duplicates (409)", async () => {
    const newPoseContent = JSON.stringify({ schemaVersion: "1.0", type: "pose", name: "Jump" }) + "\n";

    const createRes = await fetch(`${ctx.baseUrl}/api/file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "hero-bot/poses/jump.pose.json",
        content: newPoseContent,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { ok: boolean; path: string; hash: string };
    expect(created.ok).toBe(true);
    expect(created.path).toBe("hero-bot/poses/jump.pose.json");

    // Duplicate POST must fail with 409
    const dupRes = await fetch(`${ctx.baseUrl}/api/file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "hero-bot/poses/jump.pose.json",
        content: newPoseContent,
      }),
    });
    expect(dupRes.status).toBe(409);

    // Non-pose/non-anim extension must fail with 400
    const badExtRes = await fetch(`${ctx.baseUrl}/api/file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "hero-bot/rig-copy.vstudio.json",
        content: "{}",
      }),
    });
    expect(badExtRes.status).toBe(400);
  });

  it("suppresses SSE echoes for PUT self-writes and broadcasts external disk edits", async () => {
    const sse = await openSseStream(ctx.baseUrl);
    try {
      const selfWriteContent =
        JSON.stringify({ schemaVersion: "1.0", type: "rig", name: "Self Updated" }, null, 2) + "\n";

      const putRes = await fetch(`${ctx.baseUrl}/api/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: "hero-bot/rig.vstudio.json",
          content: selfWriteContent,
        }),
      });
      expect(putRes.status).toBe(200);
      const putBody = (await putRes.json()) as { ok: boolean; hash: string };
      expect(putBody.ok).toBe(true);

      // Verify atomic write landed on disk
      const onDisk = fs.readFileSync(
        path.join(ctx.charactersRoot, "hero-bot", "rig.vstudio.json"),
        "utf8",
      );
      expect(onDisk).toBe(selfWriteContent);

      // Wait longer than debounce window to confirm self-write was suppressed
      await new Promise((r) => setTimeout(r, 200));
      expect(sse.events).toHaveLength(0);

      // Now perform an external disk edit
      const externalContent =
        JSON.stringify({ schemaVersion: "1.0", type: "rig", name: "External Edit" }, null, 2) + "\n";
      const externalHash = crypto.createHash("sha256").update(externalContent).digest("hex");
      fs.writeFileSync(
        path.join(ctx.charactersRoot, "hero-bot", "rig.vstudio.json"),
        externalContent,
        "utf8",
      );

      const ev = await sse.waitForEvent(
        (item) => item.path === "hero-bot/rig.vstudio.json" && item.hash === externalHash,
        2000,
      );
      expect(ev.path).toBe("hero-bot/rig.vstudio.json");
      expect(ev.hash).toBe(externalHash);
    } finally {
      sse.close();
    }
  });
});
