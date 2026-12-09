import { test } from "node:test";
import assert from "node:assert/strict";
import { toRgb } from "../web/src/lib/css-color.ts";

const channels = (s: string) => s.match(/-?\d+(?:\.\d+)?/g)!.map(Number);

test("oklch greys land on the sRGB grey ramp; white and black are exact", () => {
  assert.equal(toRgb("oklch(1 0 0)"), "rgb(255, 255, 255)");
  assert.equal(toRgb("oklch(0 0 0)"), "rgb(0, 0, 0)");
  // The black theme's muted foreground (the graph edge colour Moli could not paint).
  const [r, g, b] = channels(toRgb("oklch(0.71 0 0)"));
  assert.equal(r, g);
  assert.equal(g, b);
  assert.ok(Math.abs(r - 161) <= 2, `got ${r}`);
  // Percent lightness and a "none" hue read the same as the number form.
  assert.equal(toRgb("oklch(71% 0 none)"), toRgb("oklch(0.71 0 0)"));
});

test("chroma and hue give a colour, and alpha becomes rgba()", () => {
  const [r, g, b] = channels(toRgb("oklch(0.65 0.2 25)"));
  assert.ok(r > g && r > b, `a hue of 25 is red-ish, got ${r},${g},${b}`);
  const blue = channels(toRgb("oklch(0.55 0.2 262)"));
  assert.ok(blue[2] > blue[0] && blue[2] > blue[1], `a hue of 262 is blue-ish, got ${blue}`);
  assert.equal(toRgb("oklch(1 0 0 / 0.12)"), "rgba(255, 255, 255, 0.12)");
  assert.equal(toRgb("oklch(0 0 0 / 9%)"), "rgba(0, 0, 0, 0.09)");
  assert.equal(toRgb("oklab(1 0 0)"), "rgb(255, 255, 255)");
});

test("anything else passes through untouched", () => {
  for (const v of ["rgb(1, 2, 3)", "#fff", "none", "currentcolor", "rgba(0, 0, 0, 0.5)", "red"]) assert.equal(toRgb(v), v);
});
