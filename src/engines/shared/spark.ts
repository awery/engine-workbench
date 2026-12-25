import * as THREE from 'three';

function draw(rays: boolean): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  if (rays) {
    grad.addColorStop(0.18, 'rgba(210,220,255,0.9)');
    grad.addColorStop(0.45, 'rgba(140,150,255,0.25)');
  } else {
    grad.addColorStop(0.2, 'rgba(215,225,255,0.9)');
    grad.addColorStop(0.5, 'rgba(150,160,255,0.25)');
  }
  grad.addColorStop(1, 'rgba(120,120,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  if (rays) {
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      g.beginPath();
      g.moveTo(32, 32);
      g.lineTo(32 + Math.cos(a) * 26, 32 + Math.sin(a) * 26);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const drawn = new Map<'plug' | 'igniter', THREE.Texture>();

/**
 * The picture of a spark: with rays at a spark plug, a plain glow at a
 * turbine's igniter. Each is drawn once and stays for the next engine that
 * needs it, so it must not be disposed of with the engine.
 */
function sparkTexture(kind: 'plug' | 'igniter'): THREE.Texture {
  let t = drawn.get(kind);
  if (!t) drawn.set(kind, (t = draw(kind === 'plug')));
  return t;
}

/** A spark at a point of `parent`, out of sight until it jumps. */
export function makeSpark(kind: 'plug' | 'igniter', at: THREE.Vector3, parent: THREE.Object3D, size = 0.05): THREE.Sprite {
  const spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTexture(kind), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0, toneMapped: false }));
  spark.position.copy(at);
  spark.scale.setScalar(size);
  spark.renderOrder = 5;
  spark.visible = false;
  parent.add(spark);
  return spark;
}
