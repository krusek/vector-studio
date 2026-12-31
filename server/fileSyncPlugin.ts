import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";

export interface CharacterSummary {
  id: string;
  name: string;
  rigPath: string;
  poses: string[];
  animations: string[];
}

export interface FileChangedEventPayload {
  path: string;
  hash: string;
  eventType: string;
}

export interface FileSyncMiddleware {
  (req: IncomingMessage, res: ServerResponse, next?: () => void): void;
  close: () => void;
}

export interface FileSyncPluginOptions {
  charactersRoot?: string;
}

interface SelfWriteEntry {
  hash: string;
  timestamp: number;
}

const SELF_WRITE_TTL_MS = 2000;
const WATCH_DEBOUNCE_MS = 60;
const KEEPALIVE_INTERVAL_MS = 15_000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

function computeSha256(content: string | Buffer): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          reject(new Error("JSON body must be an object"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });

    req.on("error", (err) => {
      reject(err);
    });
  });
}

function toPosixRelative(rootDir: string, targetPath: string): string {
  return path.relative(rootDir, targetPath).split(path.sep).join("/");
}

function resolveRootReal(charactersRoot: string): string {
  const resolved = path.resolve(charactersRoot);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }
  return resolved;
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal.startsWith(rootReal + path.sep);
}

function isInsideOrEqualRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + path.sep);
}

interface SafePathResult {
  absPath: string;
  relPath: string;
}

function resolveSafePath(charactersRoot: string, rawRelPath: string): SafePathResult | null {
  if (!rawRelPath || rawRelPath.includes("\0")) {
    return null;
  }

  const normalizedInput = rawRelPath.replace(/\\/g, "/");
  if (
    normalizedInput.startsWith("/") ||
    path.isAbsolute(rawRelPath) ||
    /^[a-zA-Z]:/.test(normalizedInput)
  ) {
    return null;
  }

  const segments = normalizedInput.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === ".." || s === ".")) {
    return null;
  }

  const rootReal = resolveRootReal(charactersRoot);
  const candidate = path.resolve(rootReal, ...segments);

  if (!isInsideRoot(rootReal, candidate)) {
    return null;
  }

  // Verify symlinks on the target (if it exists) or its deepest existing ancestor
  // cannot escape charactersRoot.
  let probe = candidate;
  while (true) {
    try {
      const lstat = fs.lstatSync(probe);
      if (lstat.isSymbolicLink()) {
        // Resolve the symlink target; if dangling, reject to prevent escape.
        const real = fs.realpathSync(probe);
        if (!isInsideOrEqualRoot(rootReal, real)) {
          return null;
        }
      } else {
        const real = fs.realpathSync(probe);
        if (!isInsideOrEqualRoot(rootReal, real)) {
          return null;
        }
      }
      break;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        // Check if probe itself is a dangling symlink (lstat succeeds on dangling symlinks,
        // realpathSync throws ENOENT).
        try {
          if (fs.lstatSync(probe).isSymbolicLink()) {
            return null;
          }
        } catch {
          // Truly does not exist yet; walk up to parent.
        }
        const parent = path.dirname(probe);
        if (parent === probe) {
          return null;
        }
        probe = parent;
        if (probe === rootReal) {
          break;
        }
      } else {
        return null;
      }
    }
  }

  if (fs.existsSync(candidate)) {
    try {
      const targetReal = fs.realpathSync(candidate);
      if (!isInsideRoot(rootReal, targetReal)) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return {
    absPath: candidate,
    relPath: toPosixRelative(rootReal, candidate),
  };
}

function listMatchingFiles(dirPath: string, suffix: string, prefix: string): string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
      .map((entry) => `${prefix}/${entry.name}`)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function discoverCharacters(charactersRoot: string): CharacterSummary[] {
  const rootReal = resolveRootReal(charactersRoot);
  if (!fs.existsSync(rootReal)) {
    return [];
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootReal, { withFileTypes: true });
  } catch {
    return [];
  }

  const characters: CharacterSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const charDir = path.join(rootReal, entry.name);
    const rigFile = path.join(charDir, "rig.vstudio.json");
    if (!fs.existsSync(rigFile)) {
      continue;
    }

    let name = entry.name;
    try {
      const raw = fs.readFileSync(rigFile, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { name?: unknown }).name === "string" &&
        (parsed as { name: string }).name.trim().length > 0
      ) {
        name = (parsed as { name: string }).name;
      }
    } catch {
      // Malformed rig JSON: fall back to folder name so the UI can still open and report errors.
    }

    const poses = listMatchingFiles(
      path.join(charDir, "poses"),
      ".pose.json",
      `${entry.name}/poses`,
    );
    const animations = listMatchingFiles(
      path.join(charDir, "animations"),
      ".anim.json",
      `${entry.name}/animations`,
    );

    characters.push({
      id: entry.name,
      name,
      rigPath: `${entry.name}/rig.vstudio.json`,
      poses,
      animations,
    });
  }

  characters.sort((a, b) => a.id.localeCompare(b.id));
  return characters;
}

function atomicWriteFile(absPath: string, content: string): void {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  const tmpName = `.${base}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

function isTempAtomicFile(filename: string): boolean {
  const base = path.basename(filename);
  return base.startsWith(".") && base.endsWith(".tmp");
}

export function createFileSyncMiddleware(charactersRoot: string): FileSyncMiddleware {
  const resolvedRoot = path.resolve(charactersRoot);
  const selfWrites = new Map<string, SelfWriteEntry>();
  const sseClients = new Set<ServerResponse>();
  const watchers = new Map<string, fs.FSWatcher>();
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let closed = false;

  const pruneSelfWrites = (now: number): void => {
    for (const [key, entry] of selfWrites.entries()) {
      if (now - entry.timestamp > SELF_WRITE_TTL_MS) {
        selfWrites.delete(key);
      }
    }
  };

  const recordSelfWrite = (relPath: string, hash: string): void => {
    const now = Date.now();
    pruneSelfWrites(now);
    selfWrites.set(relPath, { hash, timestamp: now });
  };

  const isRecentSelfWrite = (relPath: string, hash: string): boolean => {
    const now = Date.now();
    pruneSelfWrites(now);
    const entry = selfWrites.get(relPath);
    return Boolean(entry && entry.hash === hash && now - entry.timestamp <= SELF_WRITE_TTL_MS);
  };

  const broadcastEvent = (payload: FileChangedEventPayload): void => {
    if (sseClients.size === 0) {
      return;
    }
    const frame = `event: file-changed\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const scheduleFileChange = (absFilePath: string, eventType: string): void => {
    if (closed) {
      return;
    }
    const rootReal = resolveRootReal(resolvedRoot);
    const relPath = toPosixRelative(rootReal, absFilePath);
    if (!relPath || relPath.startsWith("..") || path.isAbsolute(relPath)) {
      return;
    }
    if (isTempAtomicFile(relPath)) {
      return;
    }

    const existing = debounceTimers.get(relPath);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      debounceTimers.delete(relPath);
      if (closed) {
        return;
      }

      try {
        const stat = fs.statSync(absFilePath);
        if (stat.isDirectory()) {
          watchDirectoryRecursive(absFilePath);
          return;
        }
        if (!stat.isFile()) {
          return;
        }
        const content = fs.readFileSync(absFilePath, "utf8");
        const hash = computeSha256(content);
        if (isRecentSelfWrite(relPath, hash)) {
          return;
        }
        broadcastEvent({ path: relPath, hash, eventType });
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          broadcastEvent({ path: relPath, hash: "", eventType: "unlink" });
        }
      }
    }, WATCH_DEBOUNCE_MS);

    debounceTimers.set(relPath, timer);
  };

  const watchDirectoryRecursive = (dirPath: string): void => {
    if (closed || !fs.existsSync(dirPath)) {
      return;
    }

    let realDir: string;
    try {
      realDir = fs.realpathSync(dirPath);
    } catch {
      return;
    }

    const rootReal = resolveRootReal(resolvedRoot);
    if (!isInsideOrEqualRoot(rootReal, realDir)) {
      return;
    }

    if (!watchers.has(realDir)) {
      try {
        const watcher = fs.watch(realDir, (eventType, filename) => {
          if (closed || !filename) {
            return;
          }
          const fileStr = filename.toString();
          if (isTempAtomicFile(fileStr)) {
            return;
          }
          const fullPath = path.join(realDir, fileStr);
          try {
            if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
              watchDirectoryRecursive(fullPath);
              return;
            }
          } catch {
            // File may have been deleted or renamed mid-flight
          }
          scheduleFileChange(fullPath, eventType);
        });

        watcher.on("error", () => {
          watcher.close();
          watchers.delete(realDir);
        });

        watchers.set(realDir, watcher);
      } catch {
        return;
      }
    }

    try {
      const entries = fs.readdirSync(realDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          watchDirectoryRecursive(path.join(realDir, entry.name));
        }
      }
    } catch {
      // Ignore transient directory read errors
    }
  };

  watchDirectoryRecursive(resolvedRoot);

  const keepaliveTimer = setInterval(() => {
    if (closed) {
      return;
    }
    for (const client of sseClients) {
      try {
        client.write(": keepalive\n\n");
      } catch {
        sseClients.delete(client);
      }
    }
  }, KEEPALIVE_INTERVAL_MS);
  keepaliveTimer.unref?.();

  const handler = (req: IncomingMessage, res: ServerResponse, next?: () => void): void => {
    const rawUrl = req.url ?? "/";
    const parsedUrl = new URL(rawUrl, "http://localhost");
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? "GET").toUpperCase();

    if (!pathname.startsWith("/api/")) {
      if (next) {
        next();
      } else {
        sendJson(res, 404, { error: "Not found" });
      }
      return;
    }

    if (method === "GET" && pathname === "/api/characters") {
      const characters = discoverCharacters(resolvedRoot);
      sendJson(res, 200, { characters });
      return;
    }

    if (method === "GET" && pathname === "/api/file") {
      const relParam = parsedUrl.searchParams.get("path") ?? "";
      const safe = resolveSafePath(resolvedRoot, relParam);
      if (!safe) {
        sendJson(res, 400, { error: "Invalid file path" });
        return;
      }

      try {
        const stat = fs.statSync(safe.absPath);
        if (!stat.isFile()) {
          sendJson(res, 404, { error: "File not found" });
          return;
        }
        const content = fs.readFileSync(safe.absPath, "utf8");
        const hash = computeSha256(content);
        sendJson(res, 200, {
          path: safe.relPath,
          content,
          mtimeMs: stat.mtimeMs,
          hash,
        });
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          sendJson(res, 404, { error: "File not found" });
        } else {
          sendJson(res, 500, { error: "Failed to read file" });
        }
      }
      return;
    }

    if ((method === "PUT" || method === "POST") && pathname === "/api/file") {
      void readJsonBody(req)
        .then((body) => {
          const rawPath = body.path;
          const content = body.content;
          if (typeof rawPath !== "string" || typeof content !== "string") {
            sendJson(res, 400, { error: "Body must include string 'path' and 'content'" });
            return;
          }

          const safe = resolveSafePath(resolvedRoot, rawPath);
          if (!safe) {
            sendJson(res, 400, { error: "Invalid file path" });
            return;
          }

          if (method === "POST") {
            if (
              !safe.relPath.endsWith(".pose.json") &&
              !safe.relPath.endsWith(".anim.json")
            ) {
              sendJson(res, 400, {
                error: "POST /api/file only supports creating .pose.json or .anim.json files",
              });
              return;
            }
            if (fs.existsSync(safe.absPath)) {
              sendJson(res, 409, { error: "File already exists" });
              return;
            }
          }

          const parentDir = path.dirname(safe.absPath);
          fs.mkdirSync(parentDir, { recursive: true });
          watchDirectoryRecursive(resolvedRoot);

          const hash = computeSha256(content);
          recordSelfWrite(safe.relPath, hash);
          atomicWriteFile(safe.absPath, content);

          const stat = fs.statSync(safe.absPath);
          sendJson(res, method === "POST" ? 201 : 200, {
            ok: true,
            path: safe.relPath,
            hash,
            mtimeMs: stat.mtimeMs,
          });
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : "Bad request";
          sendJson(res, 400, { error: message });
        });
      return;
    }

    if (method === "GET" && pathname === "/api/events") {
      watchDirectoryRecursive(resolvedRoot);
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write(": connected\n\n");
      sseClients.add(res);

      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }

    sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
  };

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    clearInterval(keepaliveTimer);
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
    for (const watcher of watchers.values()) {
      watcher.close();
    }
    watchers.clear();
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // Ignore already-closed clients
      }
    }
    sseClients.clear();
  };

  return Object.assign(handler, { close });
}

export function fileSyncPlugin(options?: FileSyncPluginOptions): Plugin {
  return {
    name: "vector-studio-file-sync",
    configureServer(server) {
      const charactersRoot =
        options?.charactersRoot ?? path.resolve(server.config.root, "characters");
      const middleware = createFileSyncMiddleware(charactersRoot);
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next);
      });
      server.httpServer?.once("close", () => {
        middleware.close();
      });
    },
  };
}
