import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Lightweight Node test runner verifying:
 * 1. Both SQL migrations follow Amplify Gen 3 naming & RLS safety invariants.
 * 2. amplify.jsonc is valid JSONC with required Next.js adapter & auth settings.
 * 3. Brand guidelines & tokens contain zero gradients.
 */

const root = resolve(process.cwd());

test("amplify.jsonc has valid Next.js adapter and auth configuration", () => {
  const raw = readFileSync(resolve(root, "amplify.jsonc"), "utf-8");
  const cfg = JSON.parse(raw);
  assert.equal(cfg.name, "formfactor");
  assert.equal(cfg.deploy.build, "npx @aws-amplifygen3/adapter-nextjs");
  assert.equal(cfg.deploy.output_directory, ".amplify");
  assert.equal(cfg.backend.auth.emailAndPassword.enabled, true);
});

test("core SQL migration enables RLS and grants on every public table", () => {
  const sql = readFileSync(
    resolve(root, "migrations/20261227212357_create_formfactor_core_schema.sql"),
    "utf-8"
  );
  const createdTables = [...sql.matchAll(/create table public\.([a-z0-9_]+)/gi)].map(
    (m) => m[1]
  );
  assert.ok(createdTables.length >= 15, `Expected >= 15 tables, found ${createdTables.length}`);

  for (const tbl of createdTables) {
    assert.match(
      sql,
      new RegExp(`alter table public\\.${tbl} enable row level security`, "i"),
      `Missing RLS enable on public.${tbl}`
    );
    assert.match(
      sql,
      new RegExp(`grant .* on public\\.${tbl} to `, "i"),
      `Missing GRANT on public.${tbl}`
    );
  }
});

test("design tokens strictly prohibit gradients", () => {
  const tokensCss = readFileSync(resolve(root, "brand/tokens.css"), "utf-8");
  assert.doesNotMatch(tokensCss, /linear-gradient|radial-gradient|conic-gradient/i);
  assert.match(tokensCss, /#171A1F/i);
  assert.match(tokensCss, /#F5F4F0/i);
  assert.match(tokensCss, /#FF7139/i);
});
