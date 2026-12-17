// What the stage tests and the demo build: a page frame on a phone in a scene, through a real agent.
import type { Klein } from "./harness.ts";

type Agent = Awaited<ReturnType<Klein["agent"]>>;
const doc = "hello.klein";
export const solid = (color: string) => [{ kind: "solid", color }];

/**
 * A page frame that is one big button, and a scene that shows it on a phone, straight on, close enough that the
 * middle of the scene is the middle of the screen. No bloom: the screen's colour comes through as designed.
 */
export const stageScene = async (agent: Agent, more: { camera?: Record<string, unknown> } = {}) =>
  (
    await agent.apply(doc, "Phone on a stage", [
      {
        op: "create",
        ref: "$app",
        kind: "frame",
        name: "App",
        at: { parent: "p1" },
        props: { x: 600, y: 0, w: 390, h: 844, fills: solid("#101114") },
      },
      {
        op: "create",
        ref: "$button",
        kind: "rect",
        name: "Button",
        at: { parent: "$app" },
        props: { x: 0, y: 0, w: 390, h: 844, fills: solid("#2B50E0") },
      },
      {
        op: "create",
        ref: "$scene",
        kind: "scene",
        name: "Stage",
        at: { parent: "doc" },
        props: { w: 1280, h: 720, duration: 2, fps: 60, background: "#0E0F12" },
      },
      { op: "create", ref: "$stage", kind: "stage", at: { parent: "$scene" }, props: { bloom: 0 } },
      {
        op: "create",
        ref: "$camera",
        kind: "camera",
        name: "Camera",
        at: { parent: "$stage" },
        props: { position: [0, 0, 40], lookAt: [0, 0, 0], fov: 30, ...more.camera },
      },
      {
        op: "create",
        ref: "$phone",
        kind: "device",
        name: "Phone",
        at: { parent: "$stage" },
        props: { model: "phone", screen: "$app" },
      },
    ])
  ).refs as Record<"$app" | "$button" | "$scene" | "$stage" | "$camera" | "$phone", string>;
