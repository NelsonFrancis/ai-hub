/* Story editor → breakdown: splitting a script by episode, merging Claude's rows into sheets, and the CSV. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitEpisodes, batches, mergeBreakdown, epRange, sortedSheets, toCsv } from "../../src/lib/breakdown";
import type { Episode } from "../../src/types";

const story = (): Episode => ({ id: "s", title: "The Lighthouse", script: "", model: "", resolution: "720p", aspect: "16:9", seconds: 6, clips: [], createdAt: 0 });

test("story: a script splits on Ep lines, and one without them is a single episode", () => {
  const eps = splitEpisodes("Ep 1 - The Dark Lamp\nRain.\nEp 2: The Light\nShe strikes the flint.\nEpisode 3 – After\nCalm.");
  assert.deepEqual(eps.map(e => [e.n, e.title]), [[1, "The Dark Lamp"], [2, "The Light"], [3, "After"]]);
  assert.deepEqual(splitEpisodes("Just a story about a lighthouse.").map(e => e.n), [1]);
  assert.deepEqual(batches(eps, 30).map(b => b.length), [1, 1, 1]);
  assert.deepEqual(batches(eps).map(b => b.length), [3]);
});

test("story: breakdown rows merge by name — aliases add up, on screen beats mentioned, gaps get filled", () => {
  const e = story();
  let r = mergeBreakdown(e, [
    { name: "Mira", type: "character", aliases: ["MIRA", "the keeper"], desc: "Woman in her 30s, oilskin coat.", episodes: [{ ep: 1, status: "mentioned", why: "talked about" }] },
    { name: "Leviathan", type: "creature", desc: "Huge sea serpent.", scale: "~200 ft", scaleEstimated: true, check: "size not in script", episodes: [{ ep: 1, status: "mentioned", why: "" }] },
    { name: "Nobody", type: "spaceship" }, { name: "", type: "prop" },
  ]);
  assert.deepEqual(r, { added: 2, updated: 0 });
  r = mergeBreakdown(e, [{ name: "mira", type: "character", aliases: ["Keeper", "MIRA"], episodes: [{ ep: 1, status: "on screen", why: "climbs the stairs" }, { ep: 2, status: "on screen", why: "strikes the flint" }] }]);
  assert.deepEqual(r, { added: 0, updated: 1 });
  const mira = e.sheets!.find(s => s.name === "Mira")!, lev = e.sheets!.find(s => s.name === "Leviathan")!;
  assert.deepEqual(mira.aliases, ["MIRA", "the keeper", "Keeper"]);
  assert.deepEqual(mira.eps!.map(x => [x.ep, x.on]), [[1, true], [2, true]]);
  assert.equal(mira.mentionedOnly, false);
  assert.equal(lev.mentionedOnly, true);
  assert.equal(lev.scale, "~200 ft"); assert.equal(lev.scaleEstimated, true);
  assert.equal(mira.status, "draft");
});

test("story: episode ranges, kind order with looks under their character, and both CSVs", () => {
  const e = story();
  mergeBreakdown(e, [
    { name: "Lamp room", type: "location", episodes: [{ ep: 1, status: "on screen" }, { ep: 2, status: "on screen" }, { ep: 3, status: "on screen" }, { ep: 5, status: "on screen" }] },
    { name: "Mira – age 10 (memory)", type: "character", lookOf: "Mira", episodes: [{ ep: 2, status: "on screen" }] },
    { name: "Mira", type: "character", aliases: ["the keeper"], check: "unsure age", episodes: [{ ep: 1, status: "on screen", why: 'says "Now"' }] },
    { name: "Anchor", type: "character" },
  ]);
  assert.equal(epRange(e.sheets!.find(s => s.name === "Lamp room")!), "EP 1–3, 5");
  assert.deepEqual(sortedSheets(e).map(s => s.name), ["Anchor", "Mira", "Mira – age 10 (memory)", "Lamp room"]);
  const all = toCsv(e, null).split("\n");
  assert.equal(all[0], '"Name","Type","Names, nicknames, titles & aliases used","Episodes","Scale (creatures)","Status","Check"');
  assert.ok(all.includes('"Mira – age 10 (memory)","Costume / look","","EP 2","","",""'));
  const ep1 = toCsv(e, 1).split("\n");
  assert.equal(ep1.length, 3);
  assert.ok(ep1.includes('"Mira","Character","the keeper","On screen","says ""Now""","unsure age"'));
  e.sheets!.find(s => s.name === "Lamp room")!.status = "rejected";
  assert.equal(toCsv(e, 1).split("\n").length, 2);
});
