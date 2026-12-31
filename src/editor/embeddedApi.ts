import type {
  CharacterSummary,
  FileReadResponse,
  FileWriteResponse,
} from "./api";
import { FileSyncApiError } from "./api";

interface EmbeddedFileEntry {
  content: string;
  mtimeMs: number;
  hash: string;
}

const RAW_CHARACTER_MODULES = import.meta.glob<string>(
  "../../characters/**/*.json",
  {
    eager: true,
    query: "?raw",
    import: "default",
  },
);

const CHARACTERS_PREFIX = "../../characters/";

/**
 * Deterministic synchronous hash that works on file:// origins where
 * crypto.subtle may be unavailable.
 */
function computeHash(content: string): string {
  let h1 = 0xdeadbeef ^ content.length;
  let h2 = 0x41c6ce57 ^ content.length;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

function normalizeRelPath(rawRelPath: string): string | null {
  if (!rawRelPath || rawRelPath.includes("\0")) {
    return null;
  }
  const normalized = rawRelPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) {
    return null;
  }
  return segments.join("/");
}

let filesMap: Map<string, EmbeddedFileEntry> | null = null;

function getFilesMap(): Map<string, EmbeddedFileEntry> {
  if (filesMap) {
    return filesMap;
  }
  const map = new Map<string, EmbeddedFileEntry>();
  const now = Date.now();
  for (const [modulePath, rawContent] of Object.entries(RAW_CHARACTER_MODULES)) {
    if (!modulePath.startsWith(CHARACTERS_PREFIX)) {
      continue;
    }
    const relPath = normalizeRelPath(modulePath.slice(CHARACTERS_PREFIX.length));
    if (!relPath) {
      continue;
    }
    map.set(relPath, {
      content: rawContent,
      mtimeMs: now,
      hash: computeHash(rawContent),
    });
  }
  filesMap = map;
  return map;
}

function triggerJsonDownload(relPath: string, content: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return;
  }
  try {
    const parts = relPath.split("/");
    const filename = parts[parts.length - 1] || "vector-studio.json";
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  } catch {
    // Ignore download errors in restricted/headless environments
  }
}

export async function embeddedListCharacters(): Promise<CharacterSummary[]> {
  const map = getFilesMap();
  const rigEntries = new Map<string, EmbeddedFileEntry>();
  const posesByChar = new Map<string, string[]>();
  const animsByChar = new Map<string, string[]>();

  for (const [relPath, entry] of map.entries()) {
    const segments = relPath.split("/");
    const charId = segments[0];
    if (!charId) continue;

    if (segments.length === 2 && segments[1] === "rig.vstudio.json") {
      rigEntries.set(charId, entry);
    } else if (
      segments.length === 3 &&
      segments[1] === "poses" &&
      segments[2].endsWith(".pose.json")
    ) {
      const list = posesByChar.get(charId) ?? [];
      list.push(relPath);
      posesByChar.set(charId, list);
    } else if (
      segments.length === 3 &&
      segments[1] === "animations" &&
      segments[2].endsWith(".anim.json")
    ) {
      const list = animsByChar.get(charId) ?? [];
      list.push(relPath);
      animsByChar.set(charId, list);
    }
  }

  const characters: CharacterSummary[] = [];
  for (const [charId, rigEntry] of rigEntries.entries()) {
    let name = charId;
    try {
      const parsed: unknown = JSON.parse(rigEntry.content);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { name?: unknown }).name === "string" &&
        (parsed as { name: string }).name.trim().length > 0
      ) {
        name = (parsed as { name: string }).name;
      }
    } catch {
      // Fall back to folder id if rig JSON is malformed
    }

    const poses = (posesByChar.get(charId) ?? []).sort((a, b) =>
      a.localeCompare(b),
    );
    const animations = (animsByChar.get(charId) ?? []).sort((a, b) =>
      a.localeCompare(b),
    );

    characters.push({
      id: charId,
      name,
      rigPath: `${charId}/rig.vstudio.json`,
      poses,
      animations,
    });
  }

  characters.sort((a, b) => a.id.localeCompare(b.id));
  return characters;
}

export async function embeddedReadFile(
  relPath: string,
): Promise<FileReadResponse> {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    throw new FileSyncApiError(400, "Invalid file path");
  }
  const entry = getFilesMap().get(normalized);
  if (!entry) {
    throw new FileSyncApiError(404, "File not found");
  }
  return {
    path: normalized,
    content: entry.content,
    mtimeMs: entry.mtimeMs,
    hash: entry.hash,
  };
}

export async function embeddedWriteFile(
  relPath: string,
  content: string,
): Promise<FileWriteResponse> {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    throw new FileSyncApiError(400, "Invalid file path");
  }
  const mtimeMs = Date.now();
  const hash = computeHash(content);
  getFilesMap().set(normalized, { content, mtimeMs, hash });
  triggerJsonDownload(normalized, content);
  return {
    ok: true,
    path: normalized,
    hash,
    mtimeMs,
  };
}

export async function embeddedCreateFile(
  relPath: string,
  content: string,
): Promise<FileWriteResponse> {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) {
    throw new FileSyncApiError(400, "Invalid file path");
  }
  if (
    !normalized.endsWith(".pose.json") &&
    !normalized.endsWith(".anim.json")
  ) {
    throw new FileSyncApiError(
      400,
      "POST /api/file only supports creating .pose.json or .anim.json files",
    );
  }
  const map = getFilesMap();
  if (map.has(normalized)) {
    throw new FileSyncApiError(409, "File already exists");
  }
  const mtimeMs = Date.now();
  const hash = computeHash(content);
  map.set(normalized, { content, mtimeMs, hash });
  return {
    ok: true,
    path: normalized,
    hash,
    mtimeMs,
  };
}
