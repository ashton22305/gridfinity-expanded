/**
 * The Babylon.js scene behind the 3D preview: lights, camera, and one mesh
 * per printable part. BabylonViewer.tsx connects these to React.
 */
import '@babylonjs/core/Animations/animatable.js';
import { Animation } from '@babylonjs/core/Animations/animation.js';
import { CubicEase, EasingFunction } from '@babylonjs/core/Animations/easing.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { Material } from '@babylonjs/core/Materials/material.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';
import type { PreviewPiece } from '../../lib/preview';
import { binColor } from '../sidebar/binColors';

/** The starting camera angles, chosen so the preview faces the same way as the editor. */
const DEFAULT_ALPHA = Math.PI * 3 / 4;
const DEFAULT_BETA = Math.PI * 0.32;
const DEFAULT_RADIUS = 140;
/** Extra room around the parts when the camera frames them. */
const FIT_MARGIN = 1.08;
const ANIMATION_FPS = 60;
const ANIMATION_FRAMES = 36;

export interface ViewerScene {
  engine: Engine;
  scene: Scene;
  camera: ArcRotateCamera;
  /** Parent of every part mesh. */
  root: TransformNode;
}

export function createViewerScene(canvas: HTMLCanvasElement): ViewerScene {
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.11, 0.11, 0.13, 1);

  // The geometry has Z up, and already faces the same way as the editor.
  // Babylon has Y up, so only rotate it; never mirror it again.
  const root = new TransformNode('model-root', scene);
  root.rotation.x = -Math.PI / 2;

  const camera = new ArcRotateCamera('camera', DEFAULT_ALPHA, DEFAULT_BETA, DEFAULT_RADIUS, Vector3.Zero(), scene);
  camera.attachControl(canvas, true);
  camera.lowerRadiusLimit = 30;
  camera.upperRadiusLimit = 800;
  camera.wheelDeltaPercentage = 0.01;

  const ambient = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  ambient.intensity = 0.45;
  ambient.diffuse = new Color3(1, 1, 1);
  ambient.groundColor = new Color3(0.75, 0.75, 0.8);
  const key = new DirectionalLight('key', new Vector3(-1, -2, -1), scene);
  key.intensity = 0.7;
  const fill = new DirectionalLight('fill', new Vector3(0.5, 1, 0.5), scene);
  fill.intensity = 0.4;

  return { engine, scene, camera, root };
}

/**
 * Add one mesh per part, coloured by bin. Returns the meshes and a function
 * that removes them again.
 */
export function addParts({ scene, root }: ViewerScene, parts: PreviewPiece[]) {
  const materials = new Map<string, StandardMaterial>();
  const materialFor = (binId: string) => {
    let material = materials.get(binId);
    if (!material) {
      material = new StandardMaterial(binId, scene);
      material.diffuseColor = Color3.FromHexString(binColor(binId));
      material.specularColor = new Color3(0.15, 0.15, 0.15);
      material.sideOrientation = Material.CounterClockWiseSideOrientation;
      materials.set(binId, material);
    }
    return material;
  };

  const meshes = parts.map((part) => {
    const mesh = new Mesh(`${part.binId}-part-${part.pieceIndex + 1}`, scene);
    // Each triangle has its own three vertices, so computed normals are
    // flat, and every facet is lit evenly.
    const indices = Uint32Array.from({ length: part.triangles.length / 3 }, (_, index) => index);
    const normals: number[] = [];
    VertexData.ComputeNormals(part.triangles, indices, normals);
    const vertexData = new VertexData();
    vertexData.positions = part.triangles;
    vertexData.indices = indices;
    vertexData.normals = normals;
    vertexData.applyToMesh(mesh);
    mesh.material = materialFor(part.binId);
    mesh.parent = root;
    mesh.position.set(part.previewOffset.x, part.previewOffset.y, 0);
    return mesh;
  });

  const remove = () => {
    meshes.forEach((mesh) => mesh.dispose());
    materials.forEach((material) => material.dispose());
  };
  return { meshes, remove };
}

/**
 * Point the camera at the meshes and move it back until they all fit.
 * With `resetAngles`, also turn it back to the starting angle.
 */
export function frameMeshes(
  { scene, camera }: ViewerScene,
  meshes: Mesh[],
  { animate, resetAngles = false }: { animate: boolean; resetAngles?: boolean },
) {
  let target = Vector3.Zero();
  let radius = DEFAULT_RADIUS;
  if (meshes.length > 0) {
    let min: Vector3 | null = null;
    let max: Vector3 | null = null;
    for (const mesh of meshes) {
      mesh.computeWorldMatrix(true);
      const bounds = mesh.getBoundingInfo().boundingBox;
      min = min ? Vector3.Minimize(min, bounds.minimumWorld) : bounds.minimumWorld.clone();
      max = max ? Vector3.Maximize(max, bounds.maximumWorld) : bounds.maximumWorld.clone();
    }
    target = min!.add(max!).scale(0.5);
    // Fit a sphere around the parts inside the narrower of the two view angles.
    const boundingRadius = max!.subtract(min!).length() / 2;
    const verticalFov = camera.fov;
    const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * scene.getEngine().getAspectRatio(camera));
    radius = boundingRadius / Math.sin(Math.min(verticalFov, horizontalFov) / 2) * FIT_MARGIN;
  }
  camera.upperRadiusLimit = Math.max(800, radius * 3);
  // The starting angle, plus however many full turns the user has made, so
  // resetting takes the shortest way round.
  const twoPi = Math.PI * 2;
  const alpha = DEFAULT_ALPHA + twoPi * Math.round((camera.alpha - DEFAULT_ALPHA) / twoPi);

  if (!animate) {
    camera.target = target;
    camera.radius = radius;
    if (resetAngles) {
      camera.alpha = alpha;
      camera.beta = DEFAULT_BETA;
    }
    return;
  }

  scene.stopAnimation(camera);
  const easing = new CubicEase();
  easing.setEasingMode(EasingFunction.EASINGMODE_EASEINOUT);
  const animateTo = (key: 'target' | 'radius' | 'alpha' | 'beta', to: Vector3 | number) =>
    Animation.CreateAndStartAnimation(
      `camera-${key}`,
      camera,
      key,
      ANIMATION_FPS,
      ANIMATION_FRAMES,
      key === 'target' ? camera.target.clone() : camera[key],
      to,
      Animation.ANIMATIONLOOPMODE_CONSTANT,
      easing,
    );
  animateTo('target', target);
  animateTo('radius', radius);
  if (resetAngles) {
    animateTo('alpha', alpha);
    animateTo('beta', DEFAULT_BETA);
  }
}
