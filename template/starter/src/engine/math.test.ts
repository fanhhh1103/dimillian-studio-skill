import { describe, expect, it } from "vitest";

// 示例数学与种子可复现契约测试：所有程序化地形、碎屑分布与坐标变换必须确定性可测
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("dimillian-studio starter contracts", () => {
  it("produces deterministic seeded random sequences", () => {
    const a = mulberry32(20261216);
    const b = mulberry32(20261216);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
