/**
 * Extract the Swagger 2.0 JSON embedded in a swag-generated docs.go file.
 * Intended to run after upstream tools/swagger-postprocess.mjs.
 *
 * Usage: node scripts/extract-swagger-from-docs.mjs <docs.go> <out.json>
 */

import { readFileSync, writeFileSync } from "node:fs";

const [, , docsFile, outFile] = process.argv;
if (!docsFile || !outFile) {
  console.error("usage: node scripts/extract-swagger-from-docs.mjs <docs.go> <out.json>");
  process.exit(2);
}

const source = readFileSync(docsFile, "utf8");
const marker = "const docTemplate = `";
const start = source.indexOf(marker);
if (start < 0) throw new Error("missing docTemplate start");
const templateStart = start + marker.length;
const end = source.indexOf("`\n\n// SwaggerInfo", templateStart);
if (end < 0) throw new Error("missing docTemplate end");

const rawBacktickJoin = '` + "`" + `';
let parseable = source.slice(templateStart, end).replaceAll(rawBacktickJoin, "`");

function swaggerInfo(key) {
  const match = source.match(new RegExp(`\\b${key}:\\s+"((?:[^"\\\\]|\\\\.)*)"`));
  if (!match) throw new Error(`missing SwaggerInfo.${key}`);
  return JSON.parse(`"${match[1]}"`);
}

function jsonInner(value) {
  return JSON.stringify(value).slice(1, -1);
}

function swaggerSchemes() {
  const match = source.match(/\bSchemes:\s*\[\]string\{([^}]*)\}/);
  if (!match) throw new Error("missing SwaggerInfo.Schemes");
  return [...match[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
    JSON.parse(`"${m[1]}"`),
  );
}

for (const [token, value] of [
  ["{{ marshal .Schemes }}", JSON.stringify(swaggerSchemes())],
  ["{{escape .Description}}", jsonInner(swaggerInfo("Description"))],
  ["{{.Title}}", jsonInner(swaggerInfo("Title"))],
  ["{{.Version}}", jsonInner(swaggerInfo("Version"))],
  ["{{.BasePath}}", jsonInner(swaggerInfo("BasePath"))],
  ["{{.Host}}", jsonInner(swaggerInfo("Host"))],
]) {
  parseable = parseable.replaceAll(token, value);
}

const spec = JSON.parse(parseable);
if ("host" in spec && !spec.host) delete spec.host;

writeFileSync(outFile, `${JSON.stringify(spec, null, 1)}\n`);
console.log(`paths: ${Object.keys(spec.paths).length}, definitions: ${Object.keys(spec.definitions).length}`);
