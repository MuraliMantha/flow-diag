import assert from "node:assert/strict";
import { test } from "node:test";
import { wrapText } from "../src/shared/grid-route.js";
import { builtFrom, headline, homeAreas, keyJourneys } from "../src/shared/home.js";
import { bigMap } from "./big-map.js";

const map = bigMap();

test("home: one journey per business area, started by a person when the area has one", () => {
  const top = keyJourneys(map, 6);
  assert.equal(top.length, 6);
  assert.equal(new Set(top.map((j) => j.area)).size, 6);
  for (const j of top) assert.equal(map.processes.find((p) => p.id === j.id)!.trigger.kind, "user-action");
  assert.equal(new Set(keyJourneys(map, 500).map((j) => j.id)).size, map.processes.length);
});

test("home: every running part is listed once", () => {
  const ids = builtFrom(map).flatMap((p) => p.items.map((i) => i.id));
  assert.deepEqual([...ids].sort(), map.containers.map((c) => c.id).sort());
});

test("home: the facts line and the areas add up, and an empty map says nothing", () => {
  assert.match(headline(map), /14 business areas, 120 journeys and 800 entry points/);
  assert.equal(homeAreas(map).reduce((n, a) => n + a.journeys, 0), 120);
  const empty = { ...map, actors: [], containers: [], domains: [], processes: [], traces: [], inventory: [] };
  assert.equal(headline(empty), "");
  assert.deepEqual([keyJourneys(empty), builtFrom(empty), homeAreas(empty)], [[], [], []]);
});

test("wrapping breaks long code names where they naturally break, and loses nothing", () => {
  assert.deepEqual(wrapText("GET /api/v1/assessment/quiz/", 16), ["GET /api/v1/", "assessment/quiz/"]);
  for (const s of ["WholenessAttempt / WholenessResponse", "x".repeat(50), "a b  c"]) {
    const lines = wrapText(s, 14);
    assert.ok(lines.every((l) => l.length <= 14));
    assert.equal(lines.join("").replace(/\s/g, ""), s.replace(/\s/g, ""));
  }
});
