/**
 * Fableflight WebGPU / WebGL2 HDR RenderPipeline
 * Single-pass MRT scene rendering (output + emissive + normalView + velocity + metalness + roughness),
 * Reverse-Z safe depth linearization, GTAO, optional SSR, selective emissive Bloom,
 * photometric Auto-Exposure, TRAA, and ACES Filmic renderOutput.
 */

import * as THREE from 'three/webgpu';
import {
  emissive,
  float,
  metalness,
  mix,
  mrt,
  normalView,
  output,
  pass,
  renderOutput,
  roughness,
  smoothstep,
  uniform,
  vec4,
  velocity,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { QualityConfig } from './qualityPresets';

export class FlightRenderPipeline {
  private renderer: THREE.WebGPURenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private config: QualityConfig;

  private pipeline: THREE.RenderPipeline | null = null;
  private uAutoExposure = uniform(1.0);
  private currentExposure = 1.0;

  constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    config: QualityConfig
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.config = config;
    this.rebuild(config);
  }

  public rebuild(config: QualityConfig): void {
    this.dispose();
    this.config = config;

    if (!config.useRenderPipeline) {
      return;
    }

    // Samples must be 0 when GTAO / TRAA / SSR read scene depth/normal/velocity buffers
    const scenePass = pass(this.scene, this.camera, { samples: 0 });

    const mrtOutputs: Record<string, ReturnType<typeof float> | unknown> = {
      output,
    };
    if (config.bloomEnabled) {
      mrtOutputs.emissive = emissive;
    }
    if (config.gtaoEnabled || config.ssrEnabled) {
      mrtOutputs.normal = normalView;
    }
    if (config.traaEnabled) {
      mrtOutputs.velocity = velocity;
    }
    if (config.ssrEnabled) {
      mrtOutputs.metalness = metalness;
      mrtOutputs.roughness = roughness;
    }

    scenePass.setMRT(mrt(mrtOutputs as Parameters<typeof mrt>[0]));

    const sceneColor = scenePass.getTextureNode('output');
    const sceneDepth = scenePass.getTextureNode('depth');

    let workingColor = sceneColor as unknown as ReturnType<typeof vec4>;

    // 1. GTAO (Ground Truth Ambient Occlusion) — faded smoothly past 380m so distant mountains/sky stay crisp
    if (config.gtaoEnabled) {
      const sceneNormal = scenePass.getTextureNode('normal');
      const aoPass = ao(sceneDepth, sceneNormal, this.camera);
      aoPass.resolutionScale = config.gtaoScale;
      aoPass.radius.value = 1.35;
      aoPass.scale.value = 1.15;
      aoPass.thickness.value = 1.25;
      aoPass.samples.value = config.gtaoSamples;
      aoPass.useTemporalFiltering = config.traaEnabled;

      const viewZ = scenePass.getViewZNode();
      const distM = viewZ.negate();
      const aoFade = float(1.0).sub(smoothstep(float(120.0), float(400.0), distM));
      const aoMul = mix(float(1.0), aoPass.r, aoFade.mul(0.62));
      workingColor = vec4(workingColor.rgb.mul(aoMul), workingColor.a);
    }

    // 2. Screen-Space Reflections on ocean, wet runways & metallic aircraft surfaces (Ultra)
    if (config.ssrEnabled) {
      const sceneNormal = scenePass.getTextureNode('normal');
      const sceneMetalness = scenePass.getTextureNode('metalness');
      const sceneRoughness = scenePass.getTextureNode('roughness');
      const ssrPass = ssr(sceneColor, sceneDepth, sceneNormal.xyz, {
        metalnessNode: sceneMetalness.r,
        roughnessNode: sceneRoughness.r,
        reflectNonMetals: true,
        camera: this.camera,
      });
      ssrPass.resolutionScale = 0.5;
      ssrPass.maxDistance.value = 180;
      ssrPass.thickness.value = 0.4;
      ssrPass.intensity.value = 0.55;
      workingColor = vec4(workingColor.rgb.add(ssrPass.rgb), workingColor.a);
    }

    // 3. Temporal Reprojection Anti-Aliasing (TRAA) in linear HDR space
    if (config.traaEnabled) {
      const sceneVelocity = scenePass.getTextureNode('velocity');
      workingColor = traa(workingColor, sceneDepth, sceneVelocity, this.camera) as unknown as ReturnType<typeof vec4>;
    }

    // 4. Selective Bloom strictly from MRT `emissive` channel (strobes, ALS, HUD, PFD, AB)
    if (config.bloomEnabled) {
      const sceneEmissive = scenePass.getTextureNode('emissive');
      const bloomPass = bloom(sceneEmissive, 0.42, 0.36, 0.68);
      workingColor = vec4(workingColor.rgb.add(bloomPass.rgb), workingColor.a);
    }

    // 5. Photometric Auto-Exposure + ACES Filmic Tone Mapping + sRGB Conversion
    const exposedColor = vec4(workingColor.rgb.mul(this.uAutoExposure), workingColor.a);

    const pipeline = new THREE.RenderPipeline(this.renderer);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = renderOutput(
      exposedColor,
      THREE.ACESFilmicToneMapping,
      THREE.SRGBColorSpace
    );
    this.pipeline = pipeline;
  }

  public updateExposure(
    sunElev: number,
    nightFactor: number,
    cloudCoverage: number,
    isCockpit: boolean,
    dt: number
  ): void {
    // Photometric target: slightly brighter inside shaded cockpit & dusk, gently compressed at bright midday snow/clouds
    const dayCompression = 1.0 - Math.max(0, sunElev) * 0.08 * (1.0 - cloudCoverage * 0.4);
    const nightBoost = 1.0 + nightFactor * 0.38;
    const cockpitBoost = isCockpit ? 1.08 : 1.0;
    const target = Math.max(0.88, Math.min(1.48, dayCompression * nightBoost * cockpitBoost));
    const lerp = 1.0 - Math.exp(-dt * 2.2);
    this.currentExposure += (target - this.currentExposure) * lerp;
    this.uAutoExposure.value = this.currentExposure;
  }

  public render(): void {
    if (this.pipeline && this.config.useRenderPipeline) {
      this.pipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    if (this.pipeline) {
      this.pipeline.dispose();
      this.pipeline = null;
    }
  }
}
