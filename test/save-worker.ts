/** Started several times at once by saving.test.ts: adds its own entry points, one save each. */
import { readMap, withMap, writeMap } from "../src/store.js";

const [root, name, count] = process.argv.slice(2);
for (let i = 0; i < Number(count); i++) {
  await withMap(root!, async () => {
    const r = await readMap(root!);
    if (r.status !== "ok") throw new Error(r.status);
    const saved = await writeMap(root!, { ...r.map, inventory: [...r.map.inventory, { kind: "other", name: `${name} ${i}` }] }, "test", r);
    if (!saved.ok) throw new Error(saved.errors.join());
  });
}
