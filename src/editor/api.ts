export interface CharacterSummary {
  id: string;
  name: string;
  rigPath: string;
  poses: string[];
  animations: string[];
}

export interface FileReadResponse {
  path: string;
  content: string;
  mtimeMs: number;
  hash: string;
}

export interface FileWriteResponse {
  ok: true;
  path: string;
  hash: string;
  mtimeMs: number;
}

export interface FileChangedEvent {
  path: string;
  hash: string;
  eventType: string;
}

export class FileSyncApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "FileSyncApiError";
    this.status = status;
  }
}

async function parseResponseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errorMessage =
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : `HTTP ${res.status} ${res.statusText}`;
    throw new FileSyncApiError(res.status, errorMessage);
  }

  return parsed as T;
}

export const IS_STANDALONE = import.meta.env.VITE_STANDALONE === "true";

export async function listCharacters(): Promise<CharacterSummary[]> {
  if (IS_STANDALONE) {
    const { embeddedListCharacters } = await import("./embeddedApi");
    return embeddedListCharacters();
  }
  const res = await fetch("/api/characters", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const data = await parseResponseJson<{ characters: CharacterSummary[] }>(res);
  return data.characters;
}

export async function readFile(relPath: string): Promise<FileReadResponse> {
  if (IS_STANDALONE) {
    const { embeddedReadFile } = await import("./embeddedApi");
    return embeddedReadFile(relPath);
  }
  const query = new URLSearchParams({ path: relPath }).toString();
  const res = await fetch(`/api/file?${query}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseResponseJson<FileReadResponse>(res);
}

export async function writeFile(
  relPath: string,
  content: string,
): Promise<FileWriteResponse> {
  if (IS_STANDALONE) {
    const { embeddedWriteFile } = await import("./embeddedApi");
    return embeddedWriteFile(relPath, content);
  }
  const res = await fetch("/api/file", {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ path: relPath, content }),
  });
  return parseResponseJson<FileWriteResponse>(res);
}

export async function createFile(
  relPath: string,
  content: string,
): Promise<FileWriteResponse> {
  if (IS_STANDALONE) {
    const { embeddedCreateFile } = await import("./embeddedApi");
    return embeddedCreateFile(relPath, content);
  }
  const res = await fetch("/api/file", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ path: relPath, content }),
  });
  return parseResponseJson<FileWriteResponse>(res);
}

export function subscribeFileEvents(
  onEvent: (ev: FileChangedEvent) => void,
): () => void {
  if (IS_STANDALONE) {
    return () => {};
  }
  const source = new EventSource("/api/events");

  const handleFileChanged = (event: Event): void => {
    const messageEvent = event as MessageEvent<string>;
    if (typeof messageEvent.data !== "string") {
      return;
    }
    try {
      const parsed: unknown = JSON.parse(messageEvent.data);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { path?: unknown }).path === "string" &&
        typeof (parsed as { hash?: unknown }).hash === "string" &&
        typeof (parsed as { eventType?: unknown }).eventType === "string"
      ) {
        onEvent(parsed as FileChangedEvent);
      }
    } catch {
      // Ignore malformed event payloads
    }
  };

  source.addEventListener("file-changed", handleFileChanged);

  return () => {
    source.removeEventListener("file-changed", handleFileChanged);
    source.close();
  };
}
