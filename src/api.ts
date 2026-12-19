import type {
  AccountSettingsPublic,
  AdScriptStructure,
  AICharacter,
  AIOutfit,
  BackgroundMusicTrack,
  BrandLogo,
  ExportedVideoRecord,
  ExportPlatformPresetId,
  ProductItem,
  ProductRecognitionResult,
  VideoProject,
  VideoScene,
  VideoTemplate,
  VietnameseVoice,
} from "@shared/types";

export interface BootstrapPayload {
  characters: AICharacter[];
  outfits: AIOutfit[];
  products: ProductItem[];
  logos: BrandLogo[];
  templates: VideoTemplate[];
  voices: VietnameseVoice[];
  musicTracks: BackgroundMusicTrack[];
  projects: VideoProject[];
  exports: ExportedVideoRecord[];
  settings: AccountSettingsPublic;
  queue: {
    queuedCount: number;
    activeCount: number;
    activeProjectIds: string[];
  };
}

export const AUTH_REQUIRED_EVENT = "ai-ads-auth-required";

export class ApiError extends Error {
  public readonly status: number;

  public constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface HealthResponse {
  status: string;
  authRequired?: boolean;
  authMode?: string;
  db?: { ok: boolean };
}

export interface AuthStatusResponse {
  authenticated: boolean;
  authRequired: boolean;
  authMode: string;
}

function shouldEmitAuthEvent(url: string): boolean {
  const path = url.split("?")[0];
  return path !== "/api/auth/login" && path !== "/api/auth/status";
}

function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    credentials: "same-origin",
  }).then((resp) => {
    if (
      resp.status === 401 &&
      shouldEmitAuthEvent(url) &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
    }
    return resp;
  });
}

async function handleJson<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `Yêu cầu thất bại (Mã ${resp.status})`,
      resp.status
    );
  }
  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return apiFetch("/api/health").then((r) => handleJson<HealthResponse>(r));
  },

  getAuthStatus(): Promise<AuthStatusResponse> {
    return apiFetch("/api/auth/status").then((r) =>
      handleJson<AuthStatusResponse>(r)
    );
  },

  loginAdmin(password: string): Promise<{ ok: boolean }> {
    return apiFetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).then((r) => handleJson<{ ok: boolean }>(r));
  },

  logoutAdmin(): Promise<{ ok: boolean }> {
    return apiFetch("/api/auth/logout", {
      method: "POST",
    }).then((r) => handleJson<{ ok: boolean }>(r));
  },

  getBootstrap(): Promise<BootstrapPayload> {
    return apiFetch("/api/bootstrap").then((r) =>
      handleJson<BootstrapPayload>(r)
    );
  },

  createCharacter(formData: FormData): Promise<{ character: AICharacter }> {
    return apiFetch("/api/characters", { method: "POST", body: formData }).then(
      (r) => handleJson<{ character: AICharacter }>(r)
    );
  },

  toggleCharacterFavorite(id: string): Promise<{ character: AICharacter }> {
    return apiFetch(`/api/characters/${id}/favorite`, { method: "PATCH" }).then(
      (r) => handleJson<{ character: AICharacter }>(r)
    );
  },

  deleteCharacter(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/characters/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  createOutfit(formData: FormData): Promise<{ outfit: AIOutfit }> {
    return apiFetch("/api/outfits", { method: "POST", body: formData }).then(
      (r) => handleJson<{ outfit: AIOutfit }>(r)
    );
  },

  toggleOutfitFavorite(id: string): Promise<{ outfit: AIOutfit }> {
    return apiFetch(`/api/outfits/${id}/favorite`, { method: "PATCH" }).then(
      (r) => handleJson<{ outfit: AIOutfit }>(r)
    );
  },

  deleteOutfit(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/outfits/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  uploadLogo(formData: FormData): Promise<{ logo: BrandLogo }> {
    return apiFetch("/api/logos", { method: "POST", body: formData }).then((r) =>
      handleJson<{ logo: BrandLogo }>(r)
    );
  },

  updateLogoDefaults(
    id: string,
    payload: Partial<
      Pick<BrandLogo, "name" | "brandName" | "defaultPosition" | "defaultScalePercent">
    >
  ): Promise<{ logo: BrandLogo }> {
    return apiFetch(`/api/logos/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ logo: BrandLogo }>(r));
  },

  deleteLogo(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/logos/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  createProduct(formData: FormData): Promise<{ product: ProductItem }> {
    return apiFetch("/api/products", { method: "POST", body: formData }).then(
      (r) => handleJson<{ product: ProductItem }>(r)
    );
  },

  updateProduct(id: string, formData: FormData): Promise<{ product: ProductItem }> {
    return apiFetch(`/api/products/${id}`, {
      method: "PUT",
      body: formData,
    }).then((r) => handleJson<{ product: ProductItem }>(r));
  },

  deleteProduct(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/products/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  recognizeProductImage(
    file: File,
    nameHint?: string
  ): Promise<{ recognition: ProductRecognitionResult }> {
    const fd = new FormData();
    fd.append("image", file);
    if (nameHint) fd.append("nameHint", nameHint);
    return apiFetch("/api/ai/recognize-product", {
      method: "POST",
      body: fd,
    }).then((r) => handleJson<{ recognition: ProductRecognitionResult }>(r));
  },

  normalizeVietnameseText(payload: {
    text: string;
    brandName?: string;
    brandPronunciation?: string;
    pauseStyle?: string;
  }): Promise<{ normalizedText: string }> {
    return apiFetch("/api/tts/normalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ normalizedText: string }>(r));
  },

  previewVoice(payload: Record<string, unknown>): Promise<{
    audioUrl: string;
    normalizedText: string;
    providerUsed: string;
    voiceName: string;
  }> {
    return apiFetch("/api/tts/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      handleJson<{
        audioUrl: string;
        normalizedText: string;
        providerUsed: string;
        voiceName: string;
      }>(r)
    );
  },

  draftScriptFromFacts(payload: Record<string, unknown>): Promise<{
    script: AdScriptStructure;
    scenes: VideoScene[];
  }> {
    return apiFetch("/api/ai/draft-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      handleJson<{ script: AdScriptStructure; scenes: VideoScene[] }>(r)
    );
  },

  generateScriptWithAI(payload: Record<string, unknown>): Promise<{
    script: AdScriptStructure;
    scenes: VideoScene[];
  }> {
    return apiFetch("/api/ai/generate-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      handleJson<{ script: AdScriptStructure; scenes: VideoScene[] }>(r)
    );
  },

  createFullProject(
    payload: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return apiFetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  createQuickProject(
    formData: FormData
  ): Promise<{ project: VideoProject; product: ProductItem }> {
    return apiFetch("/api/projects/quick", {
      method: "POST",
      body: formData,
    }).then((r) =>
      handleJson<{ project: VideoProject; product: ProductItem }>(r)
    );
  },

  getProjects(): Promise<{
    projects: VideoProject[];
    queue: BootstrapPayload["queue"];
  }> {
    return apiFetch("/api/projects").then((r) =>
      handleJson<{ projects: VideoProject[]; queue: BootstrapPayload["queue"] }>(
        r
      )
    );
  },

  retryProject(
    id: string,
    payload?: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return apiFetch(`/api/projects/${id}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  regenerateScene(
    projectId: string,
    sceneId: string,
    patch?: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return apiFetch(`/api/projects/${projectId}/scenes/${sceneId}/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch || {}),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  updateProjectEditor(
    projectId: string,
    payload: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return apiFetch(`/api/projects/${projectId}/editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  exportProjectPlatform(
    projectId: string,
    platformId: ExportPlatformPresetId
  ): Promise<{ exportRecord: ExportedVideoRecord }> {
    return apiFetch(`/api/projects/${projectId}/export-platform`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platformId }),
    }).then((r) => handleJson<{ exportRecord: ExportedVideoRecord }>(r));
  },

  deleteProject(id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/projects/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  saveSettings(
    payload: Record<string, unknown>
  ): Promise<{ settings: AccountSettingsPublic }> {
    return apiFetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ settings: AccountSettingsPublic }>(r));
  },

  testGeminiKey(geminiApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return apiFetch("/api/settings/test-gemini", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ geminiApiKey }),
    }).then((r) => handleJson<{ ok: boolean; message: string }>(r));
  },

  testVieneuKey(vieneuApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return apiFetch("/api/settings/test-vieneu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vieneuApiKey }),
    }).then((r) => handleJson<{ ok: boolean; message: string }>(r));
  },

  testKlingKey(klingApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return apiFetch("/api/settings/test-kling", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ klingApiKey }),
    }).then((r) => handleJson<{ ok: boolean; message: string }>(r));
  },

  getVieneuVoices(): Promise<{
    voices: Array<{
      id: string;
      name: string;
      description: string;
      gender: string;
      region: string;
      kind: string;
    }>;
  }> {
    return apiFetch("/api/vieneu/voices").then((r) =>
      handleJson<{
        voices: Array<{
          id: string;
          name: string;
          description: string;
          gender: string;
          region: string;
          kind: string;
        }>;
      }>(r)
    );
  },
};
