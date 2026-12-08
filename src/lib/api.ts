const base = import.meta.env.VITE_API_BASE || "http://127.0.0.1:4320";
const token = import.meta.env.VITE_PERSONAL_TOKEN || "";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(token ? { "x-lingua-token": token } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(
      "无法连接 LINGUA LAB 服务，请确认 API 已启动",
      "NETWORK_ERROR",
      0,
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      data?.error?.message || "请求失败",
      data?.error?.code || "REQUEST_FAILED",
      response.status,
    );
  return data as T;
}

export const api = {
  base,
  health: () => request<import("../types").Health>("/health"),
  models: () =>
    request<{ models: string[]; defaultModel: string; scope: string }>(
      "/api/ai/models",
    ),
  dashboard: () => request<import("../types").Dashboard>("/api/dashboard"),
  batches: () => request<import("../types").Batch[]>("/api/batches"),
  preview: (body: unknown) =>
    request<{
      rows: import("../types").ImportRow[];
      total: number;
      warnings: number;
      boldCount: number;
    }>("/api/import/preview", { method: "POST", body: JSON.stringify(body) }),
  confirmImport: (body: unknown) =>
    request<{ id: string }>("/api/import/confirm", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  analyzeBatch: (id: string) =>
    request<{ analyzed: number; warnings: number }>(
      `/api/batches/${id}/analyze`,
      { method: "POST", body: "{}" },
    ),
  vocabulary: (search = "", page = 1) =>
    request<{ items: import("../types").Vocabulary[]; total: number }>(
      `/api/vocabulary?search=${encodeURIComponent(search)}&page=${page}`,
    ),
  exams: () => request<import("../types").Exam[]>("/api/exams"),
  generateExam: (batchId: string, title: string, model: string) =>
    request<{ id: string }>("/api/exams/generate", {
      method: "POST",
      body: JSON.stringify({ batchId, title, model }),
    }),
  exam: (id: string) =>
    request<import("../types").ExamDetail>(`/api/exams/${id}`),
  startAttempt: (id: string, mode: "exam" | "practice") =>
    request<import("../types").Attempt>(`/api/exams/${id}/attempts`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  attempt: (id: string) =>
    request<import("../types").Attempt>(`/api/attempts/${id}`),
  results: (id: string) =>
    request<{
      attempt: import("../types").Attempt;
      items: Array<{
        id: string;
        prompt: string;
        question_type: string;
        correct_answer: unknown;
        explanation?: string;
        points: number;
        section_title: string;
        section_type: string;
        user_answer: unknown;
        is_correct?: boolean;
        score?: number;
      }>;
    }>(`/api/attempts/${id}/results`),
  saveAnswer: (attemptId: string, questionId: string, body: unknown) =>
    request<import("../types").Answer>(
      `/api/attempts/${attemptId}/answers/${questionId}`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  submit: (attemptId: string) =>
    request<import("../types").Attempt>(`/api/attempts/${attemptId}/submit`, {
      method: "POST",
      body: "{}",
    }),
  evaluate: (attemptId: string, model: string) =>
    request<{ evaluations: unknown[]; report: unknown; model: string }>(
      `/api/attempts/${attemptId}/evaluate`,
      { method: "POST", body: JSON.stringify({ model }) },
    ),
  feedback: (attemptId: string) =>
    request<
      Array<{
        feedback_type: string;
        content: unknown;
        dimensions: unknown;
        model_name: string;
        prompt_version: string;
      }>
    >(`/api/attempts/${attemptId}/feedback`),
  recording: (attemptId: string, body: unknown) =>
    request(`/api/attempts/${attemptId}/recordings`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  analytics: () => request<import("../types").Analytics>("/api/analytics"),
  exportUrl: (format: "csv" | "json") =>
    `${base}/api/export/${format}${token ? `?token=${encodeURIComponent(token)}` : ""}`,
};

export async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
