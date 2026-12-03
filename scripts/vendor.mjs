// Copies the browser builds of D3 and topojson-client into public/vendor/, so the pages
// load them as classic scripts from our own site (no CDN, still works from file://).
// Run after upgrading either package: npm run vendor
import { copyFileSync, mkdirSync } from "node:fs";
const out = "public/vendor";
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ["node_modules/d3/dist/d3.min.js", "d3.min.js"],
  ["node_modules/d3/LICENSE", "d3.LICENSE.txt"],
  ["node_modules/topojson-client/dist/topojson-client.min.js", "topojson-client.min.js"],
  ["node_modules/topojson-client/LICENSE", "topojson-client.LICENSE.txt"],
]) { copyFileSync(from, `${out}/${to}`); console.log(`${out}/${to}`); }
