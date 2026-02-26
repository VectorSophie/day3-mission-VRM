import * as THREE from "three";
import {
  VRM,
  VRMExpressionPresetName,
  VRMLoaderPlugin,
  VRMUtils,
  type VRMExpressionManager
} from "@pixiv/three-vrm";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { LipSyncController } from "./LipSyncController";

type EmotionKey = "neutral" | "happy" | "sad" | "angry";

const emotionMap: Record<EmotionKey, VRMExpressionPresetName | null> = {
  neutral: null,
  happy: "happy",
  sad: "sad",
  angry: "angry"
};

export class AvatarScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private clock: THREE.Clock;
  private directionalLight: THREE.DirectionalLight;
  private ambientLight: THREE.AmbientLight;
  private vrm: VRM | null = null;
  private readonly lipSync: LipSyncController;
  private readonly idleBaseRotations = new Map<THREE.Object3D, THREE.Quaternion>();
  private audioTimeSec = 0;
  private audioFallback = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
    this.camera.position.set(0, 1.3, 1.6);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 1.2, 0);
    this.controls.enableDamping = true;
    this.controls.maxDistance = 3;
    this.controls.minDistance = 0.8;

    this.directionalLight = new THREE.DirectionalLight(0xffffff, 0.7);
    this.directionalLight.position.set(0.8, 1.4, 0.9);
    this.ambientLight = new THREE.AmbientLight(0xb8d5ff, 0.45);
    this.scene.add(this.directionalLight, this.ambientLight);

    this.clock = new THREE.Clock();
    this.lipSync = new LipSyncController();

    window.addEventListener("resize", this.resize);
    this.resize();
    this.loop();
  }

  async loadModel(url: string): Promise<void> {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const loadedVrm = gltf.userData.vrm as VRM;

    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.removeUnnecessaryJoints(gltf.scene);
    VRMUtils.rotateVRM0(loadedVrm);
    loadedVrm.scene.traverse((obj) => {
      obj.frustumCulled = false;
    });

    if (this.vrm) {
      this.scene.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
    }

    this.vrm = loadedVrm;
    this.idleBaseRotations.clear();
    this.scene.add(loadedVrm.scene);
    this.controls.target.set(0, 1.25, 0);
    this.controls.update();
  }

  setLighting(ambient: number, directional: number): void {
    this.ambientLight.intensity = ambient;
    this.directionalLight.intensity = directional;
  }

  setEmotion(emotion: EmotionKey): void {
    const manager = this.vrm?.expressionManager;
    if (!manager) return;
    this.resetEmotion(manager);
    const mapped = emotionMap[emotion];
    if (mapped) {
      manager.setValue(mapped, 1);
    }
  }

  setVisemesFromBackend(visemes: { phoneme: string; start: number; end: number }[]): void {
    this.lipSync.setVisemes(visemes);
  }

  updateAudioClock(timeSec: number, fallbackAmplitude: number): void {
    this.audioTimeSec = timeSec;
    this.audioFallback = fallbackAmplitude;
  }

  clearLipSync(): void {
    this.audioTimeSec = 0;
    this.audioFallback = 0;
    this.lipSync.reset();
  }

  private resetEmotion(manager: VRMExpressionManager): void {
    manager.setValue("happy", 0);
    manager.setValue("sad", 0);
    manager.setValue("angry", 0);
  }

  private autoBlinkAndIdle(delta: number): void {
    if (!this.vrm?.expressionManager) return;
    const t = performance.now() * 0.001;
    const blinkPulse = Math.max(0, Math.sin(t * 1.75 + Math.sin(t * 0.33) * 1.5));
    this.vrm.expressionManager.setValue("blink", blinkPulse > 0.92 ? 1 : 0);

    const root = this.vrm.scene;
    root.rotation.y = Math.sin(t * 0.5) * 0.05;
    root.position.y = Math.sin(t * 1.2) * 0.01;

    this.applyIdleHumanoidPose(t);

    this.vrm.update(delta);
  }

  private applyIdleHumanoidPose(t: number): void {
    const humanoid = this.vrm?.humanoid;
    if (!humanoid) return;

    const breathing = Math.sin(t * 1.1) * 0.03;
    const sway = Math.sin(t * 0.7) * 0.04;
    const headYaw = Math.sin(t * 0.42) * 0.18 + Math.sin(t * 0.11) * 0.07;
    const headPitch = Math.sin(t * 0.64) * 0.05;
    const shoulderSettle = Math.sin(t * 0.9) * 0.03;

    this.applyBoneOffset(humanoid, "hips", new THREE.Euler(0, sway * 0.1, 0));
    this.applyBoneOffset(humanoid, "spine", new THREE.Euler(breathing * 0.35, sway * 0.3, 0));
    this.applyBoneOffset(
      humanoid,
      "chest",
      new THREE.Euler(breathing * 0.45, sway * 0.45, Math.sin(t * 0.8) * 0.01)
    );
    this.applyBoneOffset(
      humanoid,
      "neck",
      new THREE.Euler(headPitch * 0.45, headYaw * 0.55, 0)
    );
    this.applyBoneOffset(
      humanoid,
      "head",
      new THREE.Euler(headPitch, headYaw, Math.sin(t * 0.34) * 0.02)
    );

    this.applyBoneOffset(
      humanoid,
      "leftUpperArm",
      new THREE.Euler(-0.12 + breathing * 0.1, shoulderSettle * 0.25, -1.05 + Math.sin(t * 0.9) * 0.04)
    );
    this.applyBoneOffset(
      humanoid,
      "rightUpperArm",
      new THREE.Euler(-0.12 + breathing * 0.1, -shoulderSettle * 0.25, 1.05 - Math.sin(t * 0.9) * 0.04)
    );
    this.applyBoneOffset(
      humanoid,
      "leftLowerArm",
      new THREE.Euler(-0.55 + Math.sin(t * 1.1) * 0.05, 0, -0.08)
    );
    this.applyBoneOffset(
      humanoid,
      "rightLowerArm",
      new THREE.Euler(-0.55 + Math.sin(t * 1.1) * 0.05, 0, 0.08)
    );
    this.applyBoneOffset(
      humanoid,
      "leftHand",
      new THREE.Euler(0, 0, -0.07 + Math.sin(t * 1.2) * 0.04)
    );
    this.applyBoneOffset(
      humanoid,
      "rightHand",
      new THREE.Euler(0, 0, 0.07 - Math.sin(t * 1.2) * 0.04)
    );
  }

  private applyBoneOffset(
    humanoid: NonNullable<VRM["humanoid"]>,
    boneName:
      | "spine"
      | "hips"
      | "chest"
      | "neck"
      | "head"
      | "leftUpperArm"
      | "rightUpperArm"
      | "leftLowerArm"
      | "rightLowerArm"
      | "leftHand"
      | "rightHand",
    offset: THREE.Euler
  ): void {
    const node = humanoid.getNormalizedBoneNode(boneName);
    if (!node) return;

    const cachedBase = this.idleBaseRotations.get(node);
    const baseQuat = cachedBase ? cachedBase : node.quaternion.clone();
    if (!cachedBase) {
      this.idleBaseRotations.set(node, baseQuat.clone());
    }

    const target = baseQuat.clone().multiply(new THREE.Quaternion().setFromEuler(offset));
    node.quaternion.slerp(target, 0.16);
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    const delta = this.clock.getDelta();
    this.controls.update();
    this.autoBlinkAndIdle(delta);
    this.lipSync.update(this.vrm, this.audioTimeSec, this.audioFallback);
    this.renderer.render(this.scene, this.camera);
  };

  private resize = (): void => {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };
}
