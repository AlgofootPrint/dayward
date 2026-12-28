import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { NOTCH, notchAngle, ringsFor, type Ring } from "./seal-geometry.ts";
import { reducedMotion } from "../lib/motion.ts";

const TAU = Math.PI * 2;

function ringShape(ring: Ring): THREE.Shape {
  // Drawn with the notch at the top (+y). Angles run clockwise from there.
  const at = (r: number, a: number) => new THREE.Vector2(r * Math.sin(a), r * Math.cos(a));
  const from = NOTCH / 2;
  const to = TAU - NOTCH / 2;
  const points: THREE.Vector2[] = [];
  const steps = 220;
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    const tooth = ring.teeth.find((t) => Math.abs(t.at - a) < 0.085);
    points.push(at(ring.outer + (tooth?.height ?? 0), a));
  }
  for (let i = steps; i >= 0; i--) {
    points.push(at(ring.inner, from + ((to - from) * i) / steps));
  }
  return new THREE.Shape(points);
}

/** Light leaving through the notches: narrow at the core, wider and fainter out. */
function beamGeometry(): THREE.BufferGeometry {
  const rows = 24;
  const reach = 1.42;
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const { r, g, b } = new THREE.Color(0xff6a2b);
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const half = 0.014 + t * 0.14;
    const alpha = 1 - THREE.MathUtils.smoothstep(t, 0.45, 1);
    [-half, 0, half].forEach((x, side) => {
      position.push(x, t * reach, 0);
      color.push(r, g, b, side === 1 ? alpha : alpha * (1 - t) * 0.8);
    });
    if (i < rows) {
      const a = i * 3;
      index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3, a + 1, a + 2, a + 4, a + 2, a + 5, a + 4);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 4));
  geometry.setIndex(index);
  return geometry;
}

/**
 * The seal as an object. Rings hold still between drand rounds and click forward
 * a hair on each one, so the motion on screen is the beacon's real rhythm.
 */
export default function Seal3D({
  bytes,
  progress,
  className,
}: {
  bytes: Uint8Array;
  /** Read every frame: 0 sealed, 1 open. */
  progress: () => number;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const read = useRef(progress);
  read.current = progress;

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      el.dataset.failed = "true"; // The flat seal underneath stays visible.
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.append(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = room.texture;
    scene.environmentIntensity = 0.9;
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
    camera.position.set(0, 0, 4.9);

    const key = new THREE.DirectionalLight(0xdfe8ff, 2.4);
    key.position.set(-3, 4, 4);
    const sun = new THREE.PointLight(0xff6a2b, 0, 6, 1.4);
    sun.position.set(0, 0, -0.25);
    scene.add(key, sun);

    const seal = new THREE.Group();
    seal.rotation.set(-0.42, 0.34, 0);
    scene.add(seal);
    const shapes = ringsFor(bytes);
    const metal = new THREE.MeshPhysicalMaterial({
      color: 0xb9c3d2,
      metalness: 1,
      roughness: 0.28,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25,
    });
    const meshes = shapes.map((ring, i) => {
      const geometry = new THREE.ExtrudeGeometry(ringShape(ring), {
        depth: 0.1 + (shapes.length - i) * 0.022,
        bevelEnabled: true,
        bevelSize: 0.008,
        bevelThickness: 0.012,
        bevelSegments: 3,
      });
      // Dark outside to light inside, so the rings stay apart on a white page.
      const shade = metal.clone();
      shade.color.lerp(new THREE.Color(0x3a4558), i / (shapes.length - 1));
      const mesh = new THREE.Mesh(geometry, shade);
      seal.add(mesh);
      return mesh;
    });

    // What is behind the seal: a core, and a beam only aligned notches let out.
    const light = new THREE.MeshBasicMaterial({ color: 0xff6a2b, toneMapped: false });
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 32), light);
    const beam = new THREE.Mesh(
      beamGeometry(),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        toneMapped: false,
        depthWrite: false,
      }),
    );
    beam.position.z = 0.03;
    seal.add(core, beam);

    const still = reducedMotion();
    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      pointer.x = THREE.MathUtils.clamp(((e.clientX - box.left) / box.width - 0.5) * 2, -1, 1);
      pointer.y = THREE.MathUtils.clamp(((e.clientY - box.top) / box.height - 0.5) * 2, -1, 1);
    };
    if (!still) addEventListener("pointermove", onMove, { passive: true });

    const resize = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera); // Resizing clears the canvas.
    });
    resize.observe(el);

    const angles = shapes.map((ring, i) => notchAngle(ring, i, read.current()));
    let opened = read.current() >= 1 ? 1 : 0;
    let visible = true;
    const seen = new IntersectionObserver(([e]) => (visible = e!.isIntersecting));
    seen.observe(el);

    let last = performance.now();
    renderer.setAnimationLoop((now) => {
      if (!visible) return;
      // A slow start can put the first frame before `last`, and damping backwards diverges.
      const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.05);
      last = now;
      const p = read.current();
      const beat = Math.floor(Date.now() / 3000);
      shapes.forEach((ring, i) => {
        const detent = still || p >= 1 ? 0 : (((beat + i) % 2) * 2 - 1) * 0.022;
        const target = notchAngle(ring, i, p) + detent;
        const pace = p >= 1 ? 2.6 + (shapes.length - i) * 0.5 : 11;
        angles[i] = still ? target : THREE.MathUtils.damp(angles[i]!, target, pace, dt);
        meshes[i]!.rotation.z = -angles[i]!;
      });
      const aligned = p >= 1 && angles.every((a) => Math.abs(a) < 0.05);
      opened = still ? Number(p >= 1) : THREE.MathUtils.damp(opened, aligned ? 1 : 0, 3.2, dt);
      (beam.material as THREE.MeshBasicMaterial).opacity = opened;
      beam.scale.y = 0.2 + opened * 0.8;
      sun.intensity = 1.2 + opened * 16;
      meshes.forEach((m, i) => (m.position.z = -0.1 + opened * (shapes.length - i) * 0.07));
      core.position.z = 0.06 + opened * 0.34; // Keeps the core in front of the raised rings.
      const tiltX = -0.42 + (still ? 0 : pointer.y * 0.12);
      const tiltY = 0.34 + (still ? 0 : pointer.x * 0.2);
      seal.rotation.x = THREE.MathUtils.damp(seal.rotation.x, tiltX, 4, still ? 10 : dt);
      seal.rotation.y = THREE.MathUtils.damp(seal.rotation.y, tiltY, 4, still ? 10 : dt);
      renderer.render(scene, camera);
    });
    el.dataset.ready = "true";

    return () => {
      renderer.setAnimationLoop(null);
      removeEventListener("pointermove", onMove);
      resize.disconnect();
      seen.disconnect();
      meshes.forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
      for (const part of [core, beam]) part.geometry.dispose();
      [metal, light, beam.material as THREE.Material].forEach((m) => m.dispose());
      room.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [bytes]);

  return <div ref={host} className={className} aria-hidden />;
}
