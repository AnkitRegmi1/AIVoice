import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, isAdmin, isAllowed, verifyPassword } from "../lib/auth/access.ts";

const env = { ADMIN_EMAIL: "Owner@Clinic.test ", ALLOWED_EMAILS: "front@clinic.test, , desk@clinic.test" };

test("only listed emails get in, whatever their case", () => {
  assert.equal(isAllowed("FRONT@clinic.test", env), true);
  assert.equal(isAllowed("owner@clinic.test", env), true);
  assert.equal(isAllowed("stranger@gmail.com", env), false);
  assert.equal(isAdmin("owner@clinic.test", env), true);
  assert.equal(isAdmin("front@clinic.test", env), false);
});

test("with nothing configured, nobody gets in", () => {
  for (const email of ["", null, undefined, "anyone@example.com", "demo@test.com"]) {
    assert.equal(isAllowed(email, {}), false);
    assert.equal(isAdmin(email, {}), false);
  }
});

test("passwords are checked against a salted hash, and no hash means no login", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.equal(await verifyPassword("correct horse battery", hash), true);
  assert.equal(await verifyPassword("Correct horse battery", hash), false);
  assert.notEqual(hash, await hashPassword("correct horse battery"));
  for (const stored of [undefined, "", "demo", "scrypt:", "scrypt:a"]) assert.equal(await verifyPassword("demo", stored), false);
});
