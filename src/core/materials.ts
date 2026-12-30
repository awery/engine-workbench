import * as THREE from 'three';
import { type Cutaway, type CutKind, HATCH_GLSL } from './Cutaway';

/**
 * Material library for engine models.
 *
 * Every material is created through `MaterialKit.make`, which registers it with
 * the cutaway system and, for sectionable parts, patches the shader so that
 * back faces revealed by a cut are drawn as a flat, hatched section face.
 */

export interface MatParams {
  color: number;
  metalness: number;
  roughness: number;
  /** colour of the section face when this part is cut (sRGB hex) */
  cut?: number;
  envMapIntensity?: number;
  clearcoat?: number;
  emissive?: number;
  emissiveIntensity?: number;
  opacity?: number;
  transmission?: number;
  flatShading?: boolean;
}

/** Section colours follow drawing-office practice: one tone per kind of material. */
const CUT_ALUMINIUM = 0xc9483a;
const CUT_STEEL = 0xd9862f;
const CUT_BRONZE = 0xd9a640;
const CUT_DARK = 0x8a4a3a;

export const PRESETS = {
  castAluminium: { color: 0x9a9ea3, metalness: 0.78, roughness: 0.66, cut: CUT_ALUMINIUM },
  machinedAluminium: { color: 0xb9bcc0, metalness: 0.92, roughness: 0.36, cut: CUT_ALUMINIUM },
  pistonAluminium: { color: 0xb5b2aa, metalness: 0.88, roughness: 0.42, cut: CUT_ALUMINIUM },
  steel: { color: 0xa4a9b0, metalness: 1, roughness: 0.3, cut: CUT_STEEL },
  barrelSteel: { color: 0x565c66, metalness: 0.85, roughness: 0.5, cut: CUT_STEEL },
  darkSteel: { color: 0x3b3e44, metalness: 0.9, roughness: 0.42, cut: CUT_STEEL },
  blackOxide: { color: 0x1c1d20, metalness: 0.7, roughness: 0.55, cut: CUT_DARK },
  bronze: { color: 0xb08a4e, metalness: 0.95, roughness: 0.38, cut: CUT_BRONZE },
  brass: { color: 0xc9a94e, metalness: 1, roughness: 0.3, cut: CUT_BRONZE },
  copper: { color: 0xc27a52, metalness: 1, roughness: 0.35, cut: CUT_BRONZE },
  chrome: { color: 0xeef0f2, metalness: 1, roughness: 0.08, cut: CUT_STEEL },
  stainless: { color: 0x9b958c, metalness: 0.95, roughness: 0.42, cut: CUT_STEEL },
  rubber: { color: 0x161618, metalness: 0, roughness: 0.85, cut: 0x4a3f3c },
  paintGrey: { color: 0x7d8790, metalness: 0.35, roughness: 0.45, cut: CUT_ALUMINIUM, clearcoat: 0.4 },
  paintBlack: { color: 0x1a1c1f, metalness: 0.3, roughness: 0.4, cut: CUT_DARK, clearcoat: 0.5 },
  paintRed: { color: 0xa82a22, metalness: 0.3, roughness: 0.42, cut: CUT_DARK, clearcoat: 0.5 },
  paintBlue: { color: 0x27508f, metalness: 0.3, roughness: 0.42, cut: CUT_DARK, clearcoat: 0.5 },
  paintYellow: { color: 0xd9a81e, metalness: 0.2, roughness: 0.5, cut: CUT_DARK },
  paintWhite: { color: 0xe6e4de, metalness: 0.1, roughness: 0.45, cut: CUT_DARK, clearcoat: 0.4 },
  ceramic: { color: 0xf1efe8, metalness: 0, roughness: 0.3, cut: 0xd9d2c0 },
  plastic: { color: 0x2a2d31, metalness: 0.05, roughness: 0.6, cut: 0x55504c },
  filterPaper: { color: 0xd8c9a0, metalness: 0, roughness: 0.95, cut: 0xb09a6a },
  standSteel: { color: 0x30363d, metalness: 0.6, roughness: 0.5, cut: CUT_DARK, clearcoat: 0.3 },
} satisfies Record<string, MatParams>;

export type PresetName = keyof typeof PRESETS;

/**
 * The fill of a section (see Cutaway): the back faces of whatever is cut, in
 * a flat colour. It is done before the lighting is worked out, not after: in
 * an engine cut open the back faces are half of what is drawn, and their
 * light would be thrown away.
 */
const HATCH_CHUNK = /* glsl */ `
  #include <clipping_planes_fragment>
  if (uCutFill > 0.5 && !gl_FrontFacing) {
    #ifdef OPAQUE
      gl_FragColor = vec4(uCutColor * mix(0.8, 1.0, cutHatch()), 1.0);
    #else
      gl_FragColor = vec4(uCutColor * mix(0.8, 1.0, cutHatch()), opacity);
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
    return;
  }
`;

/**
 * Where two parts touch, the far side of the one that is cut and the near side of the next lie in
 * the same place, and rounding alone would decide, pixel by pixel, whether the section or the next
 * part is seen: the hatching would blink with every movement of the camera. So while a cut is
 * active, whatever faces away leans a hair toward the eye, and the section wins. The hair is about
 * 0.15 mm, within limits: enough for the depth buffer to tell the two apart, and too little for the
 * far side of a thin sheet to come through its near side.
 *
 * It cannot settle everything. Two faces that lie on one another and look the same way have to be
 * kept a hair apart by the model, and a section plane must not run along a face.
 */
const LEAN_CHUNK = /* glsl */ `
  #include <project_vertex>
  if (uCutFill > 0.5 && dot(transformedNormal, mvPosition.xyz) > 0.0) {
    gl_Position.z -= clamp(6e-6 / (gl_Position.w * gl_Position.w), 4e-7, 1e-6) * gl_Position.w;
  }
`;

export class MaterialKit {
  private made: { dispose(): void }[] = [];

  constructor(private cutaway: Cutaway) {}

  /**
   * @param preset look of the surface
   * @param kind how the part reacts to section planes
   * @param overrides per-part tweaks
   */
  make(preset: PresetName, kind: CutKind = 'casing', overrides: Partial<MatParams> = {}): THREE.MeshPhysicalMaterial {
    return this.custom({ ...PRESETS[preset], ...overrides }, kind);
  }

  custom(p: MatParams, kind: CutKind = 'casing'): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({
      color: p.color,
      metalness: p.metalness,
      roughness: p.roughness,
      envMapIntensity: p.envMapIntensity ?? 1,
      clearcoat: p.clearcoat ?? 0,
      clearcoatRoughness: 0.25,
      emissive: p.emissive ?? 0x000000,
      emissiveIntensity: p.emissiveIntensity ?? 1,
      flatShading: p.flatShading ?? false,
    });
    if (p.opacity !== undefined && p.opacity < 1) {
      mat.transparent = true;
      mat.opacity = p.opacity;
      mat.depthWrite = false;
    }
    if (p.transmission) mat.transmission = p.transmission;
    this.patch(mat, p.cut ?? CUT_ALUMINIUM);
    this.cutaway.register(mat, kind);
    mat.userData.kind = kind;
    mat.userData.baseColor = mat.color.clone();
    mat.userData.baseEmissive = mat.emissive.clone();
    mat.userData.baseEmissiveIntensity = mat.emissiveIntensity;
    this.made.push(mat);
    return mat;
  }

  private patch(mat: THREE.MeshPhysicalMaterial, cut: number): void {
    const cutColor = { value: new THREE.Color(cut) };
    const fill = this.cutaway.fill;
    mat.userData.cutColor = cutColor;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCutColor = cutColor;
      shader.uniforms.uCutFill = fill;
      shader.uniforms.uCutHatch = this.cutaway.hatch;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uCutFill;').replace('#include <project_vertex>', LEAN_CHUNK);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec3 uCutColor;\nuniform float uCutFill;\n${HATCH_GLSL}`)
        .replace('#include <clipping_planes_fragment>', HATCH_CHUNK);
    };
    mat.customProgramCacheKey = () => 'cutfill';
  }

  /** Take charge of something made elsewhere, such as the picture on a plate: it is released together with the materials. */
  own<T extends { dispose(): void }>(thing: T): T {
    this.made.push(thing);
    return thing;
  }

  dispose(): void {
    for (const m of this.made) m.dispose();
    this.made = [];
  }
}
