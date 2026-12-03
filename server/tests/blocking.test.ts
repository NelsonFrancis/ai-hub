/* Seamless Episode → Blocking: map positions in camera words, rule scoping, the prompt block, and Claude's richer plan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeBlocking, rulesFor, blockingBrief, parseEpisodePlan, stateAt, sideOf, actionLine, cameraHalf } from "../../src/lib/blocking";
import type { CastMember, Episode, EpisodeLocation } from "../../src/types";

const cast: CastMember[] = [
  { id: "m", name: "Mira", look: "28, short black hair, grey wool coat", prop: "", propHand: "", color: "#4C8DFF" },
  { id: "k", name: "Kade", look: "35, stubble, leather jerkin", prop: "torch", propHand: "right", color: "#F28C3B" },
  { id: "i", name: "Ilsa", look: "60, white braid, warden's robe", prop: "ledger", propHand: "left", color: "#B48CFF" },
];
const loc = (side: 1 | -1): EpisodeLocation => ({ id: "gate", name: "Gate hall", desc: "stone hall, iron gate to the north", props: [{ id: "p1", label: "Iron gate", x: 0.5, y: 0.03, w: 0.2, h: 0.05 }], line: { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 }, cameraSide: side });
const twoFacing = { m: { x: 0.3, y: 0.5, facing: 90, present: true, note: "" }, k: { x: 0.4, y: 0.5, facing: 270, present: true, note: "torch raised" }, i: { x: 0.5, y: 0.1, facing: 180, present: false, note: "" } };

test("blocking: left and right swap with the camera side; facing reads relative to the camera", () => {
  const south = describeBlocking(twoFacing, cast, loc(-1)); // camera south of the line, looking north
  assert.deepEqual(south.lines, ["Mira is screen-left of Kade, close, faces screen-right toward Kade", "Kade is screen-right of Mira, close, faces screen-left toward Mira — torch raised"]);
  assert.equal(south.camera, "Camera on the south side of the action line");
  const north = describeBlocking(twoFacing, cast, loc(1));
  assert.match(north.lines[0], /^Mira is screen-right of Kade/); assert.equal(north.camera, "Camera on the north side of the action line");
  const facing = describeBlocking({ m: { x: 0.5, y: 0.5, facing: 180, present: true, note: "" } }, cast, loc(-1));
  assert.equal(facing.lines[0], "Mira is centre frame, faces camera", "facing south toward a camera that stands south of the line");
});

test("blocking: facing the camera, background, and which side a click lands on", () => {
  const s = { m: { x: 0.3, y: 0.55, facing: 180, present: true, note: "" }, k: { x: 0.7, y: 0.55, facing: 0, present: true, note: "" }, i: { x: 0.5, y: 0.1, facing: 180, present: true, note: "" } };
  const d = describeBlocking(s, cast, loc(-1));
  assert.match(d.lines[0], /faces camera/); assert.match(d.lines[1], /faces away from camera/); assert.match(d.lines[2], /in the background/);
  assert.equal(sideOf(loc(1).line!, { x: 0.5, y: 0.2 }), 1); assert.equal(sideOf(loc(1).line!, { x: 0.5, y: 0.8 }), -1);
  assert.deepEqual(actionLine(undefined, cast, s), { x1: 0.3, y1: 0.55, x2: 0.7, y2: 0.55 }, "no line drawn: the first two characters");
});

const episode = (): Episode => ({ id: "e", title: "Ep", script: "", model: "m", resolution: "720p", aspect: "9:16", seconds: 5, createdAt: 0, cast, locations: [loc(-1), { id: "vault", name: "Lower vault", desc: "", props: [], cameraSide: 1 }],
  rules: [
    { id: "r1", text: "Kade stays on Mira's left while they face the gate", scope: "scene", locationId: "gate", locked: true },
    { id: "r2", text: "Kade's torch is always in his right hand", scope: "show", locked: true },
    { id: "r3", text: "Only in clip two", scope: "clip", clipId: "c2", locked: true },
    { id: "r4", text: "Draft rule", scope: "show", locked: false },
  ],
  clips: [
    { id: "c1", shot: "a", handoff: "", seconds: 5, sceneCut: false, takes: [], chosen: -1, seam: { status: "pending", checks: [], note: "" }, locationId: "gate", state: twoFacing },
    { id: "c2", shot: "b", handoff: "", seconds: 5, sceneCut: false, takes: [], chosen: -1, seam: { status: "pending", checks: [], note: "" }, locationId: "gate" },
    { id: "c3", shot: "c", handoff: "", seconds: 5, sceneCut: true, takes: [], chosen: -1, seam: { status: "pending", checks: [], note: "" }, locationId: "vault" },
  ] });

test("blocking: rules apply by scope and only when locked; a clip without a state card carries the last one in its location", () => {
  const e = episode();
  assert.deepEqual(rulesFor(e, e.clips[0]).map(r => r.id), ["r1", "r2"]);
  assert.deepEqual(rulesFor(e, e.clips[1]).map(r => r.id), ["r1", "r2", "r3"]);
  assert.deepEqual(rulesFor(e, e.clips[2]).map(r => r.id), ["r2"]);
  assert.equal(stateAt(e, 1), twoFacing);
  assert.equal(Object.keys(stateAt(e, 2)).length, 3, "new location: everyone spread across the middle");
});

test("blocking: the prompt block carries cast, start and end positions, camera side and rules — and stays under its cap", () => {
  const e = episode(), b = blockingBrief(e, 1, true);
  assert.match(b, /^Continuity — keep exactly:\nLocation: Gate hall — stone hall, iron gate to the north\. Fixed set pieces: Iron gate\./);
  assert.match(b, /Cast \(keep identical\): Mira — 28, short black hair, grey wool coat\. Kade — 35, stubble, leather jerkin; torch always in the RIGHT hand\./);
  assert.doesNotMatch(b, /Ilsa/, "absent characters stay out");
  assert.match(b, /At the start \(matching the previous clip's last frame\): Mira is screen-left of Kade/);
  assert.match(b, /Camera on the south side of the action line; it never crosses the line\./);
  assert.match(b, /Locked rules: Kade stays on Mira's left while they face the gate; Kade's torch is always in his right hand; Only in clip two\.$/);
  assert.doesNotMatch(blockingBrief(e, 1, false), /At the start/, "not chained: no start state");
  const short = blockingBrief(e, 1, true, 260);
  assert.ok(short.length <= 260 && /Locked rules/.test(short) && !/Location:/.test(short), "rules kept, the location dropped first");
  assert.equal(blockingBrief({ ...e, cast: [] }, 1, true), "");
});

test("blocking: Claude's richer plan is read; the old list and numbered lines still work", () => {
  const plan = parseEpisodePlan('Plan:\n{"cast":[{"name":"Mira","look":"28, short black hair","prop":"","propHand":""},{"name":"Kade","look":"35","prop":"torch","propHand":"right"}],"locations":[{"name":"Gate hall","desc":"stone"}],"rules":[{"text":"Torch in right hand","scope":"show"},{"text":"Kade on Mira\'s left","scope":"scene","location":"Gate hall"}],"clips":[{"shot":"They reach the iron gate at night","handoff":"Kade turns","seconds":6,"location":"Gate hall","state":{"Mira":{"x":0.3,"y":0.5,"facing":90,"note":"hand on latch"},"Kade":{"x":2,"y":-1,"facing":-90}}}]}', 5);
  assert.equal(plan.cast.length, 2); assert.equal(plan.cast[1].propHand, "right");
  assert.deepEqual(plan.rules[1], { text: "Kade on Mira's left", scope: "scene", location: "Gate hall" });
  assert.equal(plan.clips[0].location, "Gate hall");
  assert.deepEqual(plan.clips[0].state!.Kade, { x: 0.96, y: 0.06, facing: 270, note: "" }, "positions kept on the map, facing wrapped to 0–359");
  assert.equal(parseEpisodePlan('[{"shot":"Just a list of clips here"}]', 5).clips[0].shot, "Just a list of clips here");
  assert.equal(parseEpisodePlan("1. First clip of the plan\n2. Second clip of the plan", 5).clips.length, 2);
  assert.deepEqual(parseEpisodePlan("{ not json", 5).cast, []);
});

test("blocking: the camera's half of the map is the square cut along the action line", () => {
  const round = (ps: { x: number; y: number }[]) => ps.map(p => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
  assert.deepEqual(round(cameraHalf({ x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 }, -1)), [[1, 0.5], [1, 1], [0, 1], [0, 0.5]], "south camera: the bottom half");
  assert.deepEqual(round(cameraHalf({ x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 }, 1)), [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], "north camera: the top half");
});

test("blocking: the camera keeps its side when characters swap places or the line is drawn the other way", () => {
  const before = { m: { x: 0.45, y: 0.4, facing: 0, present: true, note: "" }, k: { x: 0.33, y: 0.45, facing: 0, present: true, note: "" } };
  const after = { m: { x: 0.45, y: 0.4, facing: 0, present: true, note: "" }, k: { x: 0.7, y: 0.45, facing: 0, present: true, note: "" } };
  const auto: EpisodeLocation = { id: "g", name: "Gate hall", desc: "", props: [], cameraSide: -1 };
  assert.equal(describeBlocking(before, cast, auto).camera, describeBlocking(after, cast, auto).camera);
  assert.match(describeBlocking(before, cast, auto).lines[1], /^Kade is screen-left of Mira/);
  assert.match(describeBlocking(after, cast, auto).lines[1], /^Kade is screen-right of Mira/, "Kade crossed to Mira's other side, and the words say so");
  const drawnBack = { ...auto, line: { x1: 0.8, y1: 0.5, x2: 0.2, y2: 0.5 } }, drawnFwd = { ...auto, line: { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 } };
  assert.equal(describeBlocking(before, cast, drawnBack).camera, describeBlocking(before, cast, drawnFwd).camera);
});
