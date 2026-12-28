/**
 * Live Cross-User Row-Level Security (RLS) Verification Script
 * Follows AWS Amplify Gen 3 backend-page-with-login.md Section 6.
 *
 * Usage (local stack):
 *   AMPLIFY_BACKEND_URL=http://localhost:3001 \
 *   AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
 *   CHECK_LOGIN_PASSWORD="<throwaway-password>" \
 *   node scripts/check-rls.mjs
 *
 * Always delete printed test users afterward via:
 *   aws amplifygen3 local backend user delete --email <email> --yes
 */

import { createClientFromEnv } from "@aws-amplifygen3/backend-client-js";

const password = process.env.CHECK_LOGIN_PASSWORD;
if (!password || password.length < 8) {
  throw new Error("CHECK_LOGIN_PASSWORD env var (>= 8 chars) is required.");
}

const createdEmails = [];

async function createAndSignInUser(tag) {
  const client = createClientFromEnv();
  const email = `rls-check-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  createdEmails.push(email);
  console.log("TEST_USER:", email);

  const signUp = await client.auth.signUp.email({
    email,
    password,
    name: `RLS Check ${tag.toUpperCase()}`,
  });
  if (signUp.error) {
    throw new Error(`signUp(${tag}) failed: ${signUp.error.code} ${signUp.error.message}`);
  }

  const signIn = await client.auth.signIn.email({ email, password });
  if (signIn.error) {
    throw new Error(`signIn(${tag}) failed: ${signIn.error.code} ${signIn.error.message}`);
  }
  return client;
}

const userA = await createAndSignInUser("a");
const userB = await createAndSignInUser("b");
const anon = createClientFromEnv();

const inserted = await userA
  .from("projects")
  .insert({
    name: "RLS Private Isolation Test Project",
    description: "Only User A may read, update, or delete this project.",
    default_units: "mm",
    default_process: "fdm",
  })
  .select("id, name, owner_id")
  .single();

if (inserted.error || !inserted.data) {
  throw new Error(
    `User A insert failed: ${inserted.error?.code} ${inserted.error?.message}`
  );
}

const projectId = inserted.data.id;

try {
  // 1. User A reads own project (expect 1)
  const aRead = await userA.from("projects").select("id").eq("id", projectId);
  const aCount = aRead.data?.length ?? 0;

  // 2. User B tries to read User A's project (expect 0)
  const bRead = await userB.from("projects").select("id").eq("id", projectId);
  const bCount = bRead.data?.length ?? 0;

  // 3. Anon tries to read projects (expect 401/42501 error or 0 rows)
  const anonRead = await anon.from("projects").select("id").eq("id", projectId);
  const anonCount = anonRead.data?.length ?? 0;

  // 4. User B tries to tamper/update User A's project (expect 0 rows modified)
  const bUpdate = await userB
    .from("projects")
    .update({ name: "TAMPERED" })
    .eq("id", projectId)
    .select("id");
  const bUpdated = bUpdate.data?.length ?? 0;

  // 5. User B tries to delete User A's project (expect 0 rows deleted)
  const bDelete = await userB
    .from("projects")
    .delete()
    .eq("id", projectId)
    .select("id");
  const bDeleted = bDelete.data?.length ?? 0;

  // 6. Reference catalog readable by authenticated users (expect 15 materials, 5 profiles)
  const mats = await userA.from("materials").select("code");
  const profiles = await userA.from("manufacturing_profiles").select("code");
  const materialsCount = mats.data?.length ?? 0;
  const profilesCount = profiles.data?.length ?? 0;

  const ok =
    aCount === 1 &&
    bCount === 0 &&
    anonCount === 0 &&
    bUpdated === 0 &&
    bDeleted === 0 &&
    materialsCount === 15 &&
    profilesCount === 5;

  console.log(
    JSON.stringify({
      ok,
      aCount,
      bCount,
      anonCount,
      anonErrorCode: anonRead.error?.code ?? null,
      bUpdated,
      bDeleted,
      materialsCount,
      profilesCount,
    })
  );
  process.exitCode = ok ? 0 : 1;
} finally {
  // Always clean up User A's test row
  await userA.from("projects").delete().eq("id", projectId);
}
