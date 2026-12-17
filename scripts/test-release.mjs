import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaceDir = resolve(projectDir, "../..");
const results = [];

function run(label, command, args, cwd = projectDir, env = process.env, metadata = {}) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
  });
  const exitCode = Number.isInteger(result.status) ? result.status : null;
  const status = exitCode === 0 && !result.error ? "PASSED" : "FAILED";
  const stage = {
    label,
    status,
    exitCode,
    ...(result.signal ? { signal: result.signal } : {}),
    ...(result.error ? { spawnError: result.error.message } : {}),
    ...metadata,
  };
  if (result.error) console.error(`${label} could not start: ${result.error.message}`);
  results.push(stage);
  const exitDetail = exitCode !== null
    ? `exit ${exitCode}`
    : result.signal
      ? `terminated by ${result.signal}; no exit code`
      : "could not start; no exit code";
  console.log(`=== ${label}: ${status} (${exitDetail}) ===`);
  return exitCode ?? 1;
}

function runE2eSuite(name, files, { limitation } = {}) {
  return run(`E2E — ${name}`, "node", ["--test", ...files], projectDir, process.env, {
    roundTripSuite: true,
    ...(limitation ? { limitation } : {}),
  });
}

console.log("WoollyTools v1.0.0 verification gate");
run("Rust tests", "cargo", ["test", "--locked"], projectDir, {
  ...process.env,
  GLIBC_TUNABLES: process.env.GLIBC_TUNABLES || "glibc.rtld.optional_static_tls=65536",
  RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN || "1.88.0",
});
run("JavaScript tests", "pnpm", ["run", "test"]);
run("Browser/editor integration tests", "node", [
  "--test",
  "web/bea.test.js",
  "web/bntx.test.js",
  "web/switch-toolbox-browser.test.js",
]);

const roundTripSuites = [
  ["Archive round-trip", [
    "web/sarc-alignment.test.js",
    "web/switch-archives-extra.test.js",
    "web/wiiu.test.js",
  ]],
  ["MSBT and BFLYT round-trip", [
    "web/msbt.test.js",
    "web/cafe-layout.test.js",
  ]],
  ["BYAML and AAMP round-trip", [
    "web/byaml.test.js",
    "web/aamp.test.js",
  ]],
  ["Texture replacement round-trip", [
    "web/bntx.test.js",
    "web/ctr-bflim.test.js",
  ]],
  ["BFRES model round-trip", [
    "web/bfres-model.test.js",
    "web/glb-export.test.js",
    "web/bfres-mesh-inject.test.js",
  ], {
    limitation: "Big-endian Wii U BFRES 2.x/3.x viewing and 3.x FSKA preview are the supported input scope. Synthetic static, unskinned 3.x geometry, material names, bones, and FSKA sampling are covered. Import rejects vertex-count changes, new shapes, skinning, non-identity bone transforms, unsupported versions, and stale bounds; materials, bones, animation tracks, full BFRES rebuilds, and RLT updates are not supported.",
  }],
  ["DSP audio round-trip", [
    "web/nintendo-audio.test.js",
    "web/bfsar.test.js",
  ]],
  ["KCL collision round-trip", ["web/kcl.test.js"]],
  ["Project and patch round-trip", [
    "web/project-workspace.test.js",
    "web/binary-patch.test.js",
  ]],
];
for (const [name, files, options] of roundTripSuites) runE2eSuite(name, files, options);

run("Workspace typecheck", "pnpm", ["run", "typecheck"], workspaceDir);
run("Production build", "pnpm", ["run", "build"], projectDir);
run("Standalone offline browser test", "pnpm", ["run", "test:offline"], projectDir);

console.log("\n=== Release gate summary ===");
for (const result of results) {
  const exitDetail = result.exitCode !== null
    ? `exit ${result.exitCode}`
    : result.signal
      ? `terminated by ${result.signal}; no exit code`
      : `could not start${result.spawnError ? `: ${result.spawnError}` : ""}`;
  const note = result.limitation ? ` — Limitation: ${result.limitation}` : "";
  console.log(`${result.status.padEnd(7)} ${result.label} (${exitDetail})${note}`);
}

const passedCount = results.filter((result) => result.status === "PASSED").length;
const failedCount = results.filter((result) => result.status === "FAILED").length;
const roundTripResults = results.filter((result) => result.roundTripSuite);
const roundTripPassed = roundTripResults.filter((result) => result.status === "PASSED").length;
const roundTripFailed = roundTripResults.length - roundTripPassed;
console.log(`\nTotals: ${passedCount} passed, ${failedCount} failed.`);
console.log(`Round-trip suites: ${roundTripResults.length} ran; ${roundTripPassed} passed, ${roundTripFailed} failed.`);

if (failedCount || roundTripResults.length !== roundTripSuites.length) {
  console.error(`\nVERIFICATION GATE FAILED: ${failedCount} stage(s) failed; ${roundTripResults.length}/${roundTripSuites.length} round-trip suites ran.`);
  process.exitCode = 1;
} else {
  console.log("\nVERIFICATION GATE PASSED.");
}
