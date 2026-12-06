export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface HealthResponse {
  status: string;
  db: boolean;
}

export interface VersionInfo {
  id: string;
  version_number: number;
  label: string | null;
  effective_from: string;
  effective_to: string | null;
  is_current: boolean;
  filename: string | null;
  mime: string | null;
  size_bytes: number | null;
  sha256: string | null;
  status: "queued" | "processing" | "ready" | "failed" | string;
  error: string | null;
  page_count: number | null;
  chunk_count: number | null;
  change_note: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
}

export interface ShareInfo {
  user_id: string;
  email: string;
  name: string | null;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  owner_id: string | null;
  owner_email: string | null;
  owner_name: string | null;
  title: string;
  kind: string | null;
  tags: string[];
  created_at: string;
  current_version: VersionInfo | null;
  is_shared_with_me: boolean;
}

export interface DocumentDetail extends DocumentItem {
  versions: VersionInfo[];
  shares: ShareInfo[];
}

export async function checkHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_URL}/healthz`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Health check failed: ${res.status}`);
  }
  return res.json();
}

export async function apiFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export function uploadWithProgress(
  path: string,
  token: string,
  formData: FormData,
  onProgress: (pct: number) => void
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}${path}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      try {
        const body = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(body);
        } else {
          reject(new Error(body.detail ?? `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(formData);
  });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
