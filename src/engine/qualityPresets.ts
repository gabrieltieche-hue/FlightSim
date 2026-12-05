/**
 * Adaptive GPU Quality Profiles for Fableflight WebGPU/WebGL2 Renderer
 * Supports Auto, Bas (low), Moyen (medium), Haut (high), and Ultra,
 * with automatic Bas lock on software WebGL (SwiftShader/llvmpipe).
 */

export type QualityPresetId = 'auto' | 'low' | 'medium' | 'high' | 'ultra';
export type ResolvedQualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface QualityConfig {
  id: ResolvedQualityId;
  labelFr: string;
  labelEn: string;
  pixelRatioCap: number;
  shadowsEnabled: boolean;
  csmCascades: number;
  shadowMapSize: number;
  shadowMaxFar: number;
  useRenderPipeline: boolean;
  gtaoEnabled: boolean;
  gtaoScale: number;
  gtaoSamples: number;
  bloomEnabled: boolean;
  ssrEnabled: boolean;
  traaEnabled: boolean;
  volumetricClouds: boolean;
  volumetricCloudSteps: number;
  cloudResolutionScale: number;
  maxBuildingDistM: number;
  maxTreeInstances: number;
  anisotropy: number;
}

const STORAGE_KEY = 'fableflight_quality_preset_v1';

export const QUALITY_PRESET_OPTIONS: Array<{
  id: QualityPresetId;
  labelFr: string;
  labelEn: string;
}> = [
  { id: 'auto', labelFr: 'Auto', labelEn: 'Auto' },
  { id: 'low', labelFr: 'Bas', labelEn: 'Low' },
  { id: 'medium', labelFr: 'Moyen', labelEn: 'Medium' },
  { id: 'high', labelFr: 'Haut', labelEn: 'High' },
  { id: 'ultra', labelFr: 'Ultra', labelEn: 'Ultra' },
];

const PRESET_CONFIGS: Record<ResolvedQualityId, QualityConfig> = {
  low: {
    id: 'low',
    labelFr: 'Bas',
    labelEn: 'Low',
    pixelRatioCap: 1.0,
    shadowsEnabled: false,
    csmCascades: 0,
    shadowMapSize: 512,
    shadowMaxFar: 400,
    useRenderPipeline: false,
    gtaoEnabled: false,
    gtaoScale: 0.5,
    gtaoSamples: 8,
    bloomEnabled: false,
    ssrEnabled: false,
    traaEnabled: false,
    volumetricClouds: false,
    volumetricCloudSteps: 0,
    cloudResolutionScale: 0.5,
    maxBuildingDistM: 0,
    maxTreeInstances: 2800,
    anisotropy: 1,
  },
  medium: {
    id: 'medium',
    labelFr: 'Moyen',
    labelEn: 'Medium',
    pixelRatioCap: 1.25,
    shadowsEnabled: true,
    csmCascades: 2,
    shadowMapSize: 1024,
    shadowMaxFar: 1800,
    useRenderPipeline: true,
    gtaoEnabled: false,
    gtaoScale: 0.5,
    gtaoSamples: 10,
    bloomEnabled: true,
    ssrEnabled: false,
    traaEnabled: false,
    volumetricClouds: true,
    volumetricCloudSteps: 20,
    cloudResolutionScale: 0.5,
    maxBuildingDistM: 3200,
    maxTreeInstances: 8000,
    anisotropy: 4,
  },
  high: {
    id: 'high',
    labelFr: 'Haut',
    labelEn: 'High',
    pixelRatioCap: 1.5,
    shadowsEnabled: true,
    csmCascades: 3,
    shadowMapSize: 2048,
    shadowMaxFar: 2800,
    useRenderPipeline: true,
    gtaoEnabled: true,
    gtaoScale: 0.5,
    gtaoSamples: 14,
    bloomEnabled: true,
    ssrEnabled: false,
    traaEnabled: true,
    volumetricClouds: true,
    volumetricCloudSteps: 32,
    cloudResolutionScale: 0.5,
    maxBuildingDistM: 4800,
    maxTreeInstances: 16000,
    anisotropy: 8,
  },
  ultra: {
    id: 'ultra',
    labelFr: 'Ultra',
    labelEn: 'Ultra',
    pixelRatioCap: 2.0,
    shadowsEnabled: true,
    csmCascades: 4,
    shadowMapSize: 2048,
    shadowMaxFar: 3800,
    useRenderPipeline: true,
    gtaoEnabled: true,
    gtaoScale: 0.75,
    gtaoSamples: 20,
    bloomEnabled: true,
    ssrEnabled: true,
    traaEnabled: true,
    volumetricClouds: true,
    volumetricCloudSteps: 44,
    cloudResolutionScale: 0.75,
    maxBuildingDistM: 6500,
    maxTreeInstances: 28000,
    anisotropy: 16,
  },
};

export function loadSavedQualityPreset(): QualityPresetId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'ultra') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'auto';
}

export function saveQualityPreset(preset: QualityPresetId): void {
  try {
    localStorage.setItem(STORAGE_KEY, preset);
  } catch {
    // Ignore storage errors
  }
}

export function resolveQualityConfig(
  requested: QualityPresetId,
  isSoftwareGl: boolean,
  isWebGPU: boolean
): QualityConfig {
  if (isSoftwareGl) {
    return PRESET_CONFIGS.low;
  }
  if (requested === 'auto') {
    return isWebGPU ? PRESET_CONFIGS.high : PRESET_CONFIGS.medium;
  }
  return PRESET_CONFIGS[requested];
}
