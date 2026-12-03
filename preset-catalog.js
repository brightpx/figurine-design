"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FILE = path.join(__dirname, "preset-catalog.json");

function all() {
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function get(id) {
  return all().find((p) => p.id === String(id).toLowerCase());
}

module.exports = { all, get };
