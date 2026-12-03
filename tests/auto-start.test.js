// tests/auto-start.test.js — starting the web server must start the runner
const assert = require("node:assert/strict");
const path = require("node:path");

const runnerPath = require.resolve("../runner");
global.__runnerStarted = 0;
require.cache[runnerPath] = {
  id: runnerPath,
  filename: runnerPath,
  loaded: true,
  exports: {
    startRunner: () => {
      global.__runnerStarted++;
      return 1;
    },
    runNextJob: () => null,
    commandFor: () => ({ cmd: "", args: [] }),
  },
  children: [],
  paths: [],
};

const server = require("../server");

async function main() {
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  assert.equal(global.__runnerStarted, 1, "server.start() must start the serial runner");
  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-auto-start tests PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
