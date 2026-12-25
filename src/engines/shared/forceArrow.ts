import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CutKind } from '../../core/Cutaway';
import type { BenchContext } from '../../core/types';
import { setText } from '../../ui/dom';

/** Figures standing in the view, at a point of `parent`. `center` says which point of the text stands there: 0.5, 1 is the middle of its lower edge. */
export class Figures {
  readonly object: CSS2DObject;

  constructor(parent: THREE.Object3D, center: [number, number]) {
    const text = document.createElement('div');
    text.className = 'thrust-label';
    this.object = new CSS2DObject(text);
    this.object.center.set(...center);
    parent.add(this.object);
  }

  set text(text: string) {
    setText(this.object.element, text);
  }

  dispose(): void {
    this.object.element.remove();
  }
}

interface ArrowState {
  /** there is a force worth showing, and the operator wants to see it */
  shown: boolean;
  /** m, without the head */
  length: number;
  /** the force works against what the engine is there for: the arrow is amber */
  against?: boolean;
  /** where the figures stand, from the tail of the arrow; the arrow points along +Z */
  figuresAt: [number, number, number];
  text: () => string;
}

const at = new THREE.Vector3();

/**
 * An arrow with figures riding on it, for showing a force at the point where
 * it acts. It goes with what it is fixed to: a cut that takes that away takes
 * the arrow away too.
 */
export class ForceArrow {
  readonly group = new THREE.Group();
  private material = new THREE.MeshBasicMaterial({ color: 0xefefef, transparent: true, opacity: 0.92, depthTest: false });
  private shaft: THREE.Mesh;
  private head: THREE.Mesh;
  private figures: Figures;

  /**
   * @param center which point of the figures stands at `figuresAt`
   * @param fixedTo what the arrow is fixed to, and where that is; left out: something that stands round the engine, where the arrow starts
   */
  constructor(
    private ctx: BenchContext,
    center: [number, number] = [0.5, 1],
    private fixedTo: { kind: CutKind; at?: THREE.Vector3 } = { kind: 'fixture' },
  ) {
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 16).rotateX(Math.PI / 2).translate(0, 0, 0.5), this.material);
    this.head = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.09, 20).rotateX(Math.PI / 2).translate(0, 0, 0.045), this.material);
    this.shaft.renderOrder = this.head.renderOrder = 6;
    this.group.add(this.shaft, this.head);
    this.group.visible = false;
    this.figures = new Figures(this.group, center);
  }

  /** Once per frame, after the group has been moved and turned to where the force acts. */
  update(s: ArrowState): void {
    const cut = this.ctx.cutaway;
    const cutAway = cut.cuts(this.fixedTo.kind) && cut.isRemoved(this.fixedTo.at ?? this.group.getWorldPosition(at));
    this.group.visible = s.shown && !cutAway;
    if (!this.group.visible) return;
    this.shaft.scale.z = s.length;
    this.head.position.z = s.length;
    if (s.against) this.material.color.set(this.ctx.stage.lightness > 0.5 ? 0xa86400 : 0xfbb315);
    else this.material.color.copy(this.ctx.stage.ink);
    this.figures.object.position.set(...s.figuresAt);
    this.figures.text = s.text();
  }

  dispose(): void {
    this.figures.dispose();
    this.material.dispose();
  }
}
