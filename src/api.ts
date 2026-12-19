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

async function handleJson<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      (data as { error?: string }).error || `Yêu cầu thất bại (Mã ${resp.status})`
    );
  }
  return data as T;
}

export const api = {
  getBootstrap(): Promise<BootstrapPayload> {
    return fetch("/api/bootstrap").then((r) => handleJson<BootstrapPayload>(r));
  },

  createCharacter(formData: FormData): Promise<{ character: AICharacter }> {
    return fetch("/api/characters", { method: "POST", body: formData }).then((r) =>
      handleJson<{ character: AICharacter }>(r)
    );
  },

  toggleCharacterFavorite(id: string): Promise<{ character: AICharacter }> {
    return fetch(`/api/characters/${id}/favorite`, { method: "PATCH" }).then((r) =>
      handleJson<{ character: AICharacter }>(r)
    );
  },

  deleteCharacter(id: string): Promise<{ ok: boolean }> {
    return fetch(`/api/characters/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  createOutfit(formData: FormData): Promise<{ outfit: AIOutfit }> {
    return fetch("/api/outfits", { method: "POST", body: formData }).then((r) =>
      handleJson<{ outfit: AIOutfit }>(r)
    );
  },

  toggleOutfitFavorite(id: string): Promise<{ outfit: AIOutfit }> {
    return fetch(`/api/outfits/${id}/favorite`, { method: "PATCH" }).then((r) =>
      handleJson<{ outfit: AIOutfit }>(r)
    );
  },

  deleteOutfit(id: string): Promise<{ ok: boolean }> {
    return fetch(`/api/outfits/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  uploadLogo(formData: FormData): Promise<{ logo: BrandLogo }> {
    return fetch("/api/logos", { method: "POST", body: formData }).then((r) =>
      handleJson<{ logo: BrandLogo }>(r)
    );
  },

  updateLogoDefaults(
    id: string,
    payload: Partial<Pick<BrandLogo, "name" | "brandName" | "defaultPosition" | "defaultScalePercent">>
  ): Promise<{ logo: BrandLogo }> {
    return fetch(`/api/logos/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ logo: BrandLogo }>(r));
  },

  deleteLogo(id: string): Promise<{ ok: boolean }> {
    return fetch(`/api/logos/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  createProduct(formData: FormData): Promise<{ product: ProductItem }> {
    return fetch("/api/products", { method: "POST", body: formData }).then((r) =>
      handleJson<{ product: ProductItem }>(r)
    );
  },

  updateProduct(id: string, formData: FormData): Promise<{ product: ProductItem }> {
    return fetch(`/api/products/${id}`, { method: "PUT", body: formData }).then((r) =>
      handleJson<{ product: ProductItem }>(r)
    );
  },

  deleteProduct(id: string): Promise<{ ok: boolean }> {
    return fetch(`/api/products/${id}`, { method: "DELETE" }).then((r) =>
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
    return fetch("/api/ai/recognize-product", {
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
    return fetch("/api/tts/normalize", {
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
    return fetch("/api/tts/preview", {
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
    return fetch("/api/ai/draft-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ script: AdScriptStructure; scenes: VideoScene[] }>(r));
  },

  generateScriptWithAI(payload: Record<string, unknown>): Promise<{
    script: AdScriptStructure;
    scenes: VideoScene[];
  }> {
    return fetch("/api/ai/generate-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ script: AdScriptStructure; scenes: VideoScene[] }>(r));
  },

  createFullProject(payload: Record<string, unknown>): Promise<{ project: VideoProject }> {
    return fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  createQuickProject(
    formData: FormData
  ): Promise<{ project: VideoProject; product: ProductItem }> {
    return fetch("/api/projects/quick", {
      method: "POST",
      body: formData,
    }).then((r) => handleJson<{ project: VideoProject; product: ProductItem }>(r));
  },

  getProjects(): Promise<{
    projects: VideoProject[];
    queue: BootstrapPayload["queue"];
  }> {
    return fetch("/api/projects").then((r) =>
      handleJson<{ projects: VideoProject[]; queue: BootstrapPayload["queue"] }>(r)
    );
  },

  retryProject(
    id: string,
    payload?: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return fetch(`/api/projects/${id}/retry`, {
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
    return fetch(`/api/projects/${projectId}/scenes/${sceneId}/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch || {}),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  updateProjectEditor(
    projectId: string,
    payload: Record<string, unknown>
  ): Promise<{ project: VideoProject }> {
    return fetch(`/api/projects/${projectId}/editor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ project: VideoProject }>(r));
  },

  exportProjectPlatform(
    projectId: string,
    platformId: ExportPlatformPresetId
  ): Promise<{ exportRecord: ExportedVideoRecord }> {
    return fetch(`/api/projects/${projectId}/export-platform`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platformId }),
    }).then((r) => handleJson<{ exportRecord: ExportedVideoRecord }>(r));
  },

  deleteProject(id: string): Promise<{ ok: boolean }> {
    return fetch(`/api/projects/${id}`, { method: "DELETE" }).then((r) =>
      handleJson<{ ok: boolean }>(r)
    );
  },

  saveSettings(
    payload: Record<string, unknown>
  ): Promise<{ settings: AccountSettingsPublic }> {
    return fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<{ settings: AccountSettingsPublic }>(r));
  },

  testGeminiKey(geminiApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return fetch("/api/settings/test-gemini", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ geminiApiKey }),
    }).then((r) => handleJson<{ ok: boolean; message: string }>(r));
  },

  testVieneuKey(vieneuApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return fetch("/api/settings/test-vieneu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vieneuApiKey }),
    }).then((r) => handleJson<{ ok: boolean; message: string }>(r));
  },

  testKlingKey(klingApiKey?: string): Promise<{ ok: boolean; message: string }> {
    return fetch("/api/settings/test-kling", {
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
    return fetch("/api/vieneu/voices").then((r) =>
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
