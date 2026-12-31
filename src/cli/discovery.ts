import { randomBytes } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { CliError, EXIT_USAGE_ERROR, type DocumentKind } from "./types";

const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "dist-cli",
  "dist-standalone",
]);

export interface DiscoveredFile {
  absPath: string;
  relPath: string;
  kind: DocumentKind;
}

export interface CharacterDiscovery {
  dirAbsPath: string;
  rig: DiscoveredFile;
  poses: DiscoveredFile[];
  animations: DiscoveredFile[];
}

export function classifyBySuffix(filePath: string): DocumentKind | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".vstudio.json")) return "rig";
  if (lower.endsWith(".pose.json")) return "pose";
  if (lower.endsWith(".anim.json")) return "animation";
  return null;
}

export async function classifyDocumentFile(
  absPath: string,
): Promise<DocumentKind | null> {
  const bySuffix = classifyBySuffix(absPath);
  if (bySuffix) return bySuffix;

  if (!absPath.toLowerCase().endsWith(".json")) {
    return null;
  }

  try {
    const raw = await readFile(absPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed.type === "rig" ||
        parsed.type === "pose" ||
        parsed.type === "animation")
    ) {
      return parsed.type;
    }
  } catch {
    return null;
  }

  return null;
}

export function toDisplayPath(absPath: string, cwd: string): string {
  const rel = path.relative(cwd, absPath);
  if (!rel) return ".";
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return absPath;
  }
  return rel.split(path.sep).join("/");
}

async function walkDirectory(
  dirAbsPath: string,
  rootBasePath: string,
  out: DiscoveredFile[],
): Promise<void> {
  const entries = await readdir(dirAbsPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      await walkDirectory(
        path.join(dirAbsPath, entry.name),
        rootBasePath,
        out,
      );
    } else if (entry.isFile()) {
      const fullPath = path.join(dirAbsPath, entry.name);
      const kind = classifyBySuffix(fullPath);
      if (kind) {
        out.push({
          absPath: fullPath,
          relPath: toDisplayPath(fullPath, rootBasePath),
          kind,
        });
      }
    }
  }
}

export async function isCharacterDirectory(
  dirAbsPath: string,
): Promise<boolean> {
  try {
    const rigStat = await stat(path.join(dirAbsPath, "rig.vstudio.json"));
    return rigStat.isFile();
  } catch {
    return false;
  }
}

export async function discoverCharacterFolder(
  dirAbsPath: string,
  cwd: string,
): Promise<CharacterDiscovery | null> {
  if (!(await isCharacterDirectory(dirAbsPath))) {
    return null;
  }

  const allFiles: DiscoveredFile[] = [];
  await walkDirectory(dirAbsPath, cwd, allFiles);
  allFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));

  const rigPath = path.join(dirAbsPath, "rig.vstudio.json");
  const rig = allFiles.find((f) => f.absPath === rigPath);
  if (!rig) return null;

  const poses = allFiles.filter((f) => f.kind === "pose");
  const animations = allFiles.filter((f) => f.kind === "animation");

  return {
    dirAbsPath,
    rig,
    poses,
    animations,
  };
}

export async function findChildCharacterFolders(
  dirAbsPath: string,
  cwd: string,
): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(dirAbsPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;
    const childDir = path.join(dirAbsPath, entry.name);
    if (await isCharacterDirectory(childDir)) {
      found.push(toDisplayPath(childDir, cwd));
    }
  }
  return found;
}

export async function discoverTargets(
  targetInput: string,
  cwd: string,
): Promise<{
  isDirectory: boolean;
  isCharacterDir: boolean;
  absTarget: string;
  files: DiscoveredFile[];
}> {
  const absTarget = path.resolve(cwd, targetInput);
  let targetStat;
  try {
    targetStat = await stat(absTarget);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Target path not found: ${targetInput}`,
      );
    }
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot access target "${targetInput}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (targetStat.isFile()) {
    const kind = await classifyDocumentFile(absTarget);
    if (!kind) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Unrecognized Vector Studio file: ${targetInput} (expected *.vstudio.json, *.pose.json, *.anim.json, or JSON with top-level "type")`,
      );
    }
    return {
      isDirectory: false,
      isCharacterDir: false,
      absTarget,
      files: [
        {
          absPath: absTarget,
          relPath: toDisplayPath(absTarget, cwd),
          kind,
        },
      ],
    };
  }

  if (targetStat.isDirectory()) {
    const isChar = await isCharacterDirectory(absTarget);
    const files: DiscoveredFile[] = [];
    await walkDirectory(absTarget, cwd, files);
    files.sort((a, b) => a.relPath.localeCompare(b.relPath));

    if (files.length === 0) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `No Vector Studio files found in directory: ${targetInput}`,
      );
    }

    return {
      isDirectory: true,
      isCharacterDir: isChar,
      absTarget,
      files,
    };
  }

  throw new CliError(
    EXIT_USAGE_ERROR,
    `Target is neither a file nor a directory: ${targetInput}`,
  );
}

/**
 * Resolves a pose or animation document's `rig` field relative to the directory
 * containing that clip file.
 */
export function resolveRigPath(clipAbsPath: string, rigField: string): string {
  return path.resolve(path.dirname(clipAbsPath), rigField);
}

/**
 * Atomically writes content to `targetAbsPath` by creating parent directories,
 * writing to a sibling temp file, and renaming into place.
 */
export async function writeFileAtomic(
  targetAbsPath: string,
  content: string | Buffer,
): Promise<void> {
  const dir = path.dirname(targetAbsPath);
  const base = path.basename(targetAbsPath);
  await mkdir(dir, { recursive: true });

  const suffix = randomBytes(6).toString("hex");
  const tempPath = path.join(dir, `.${base}.${process.pid}.${suffix}.tmp`);

  try {
    await writeFile(tempPath, content);
    await rename(tempPath, targetAbsPath);
  } catch (err) {
    try {
      await unlink(tempPath);
    } catch {
      // Ignore cleanup errors
    }
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Failed to write file "${targetAbsPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
