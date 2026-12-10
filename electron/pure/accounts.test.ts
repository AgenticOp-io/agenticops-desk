import assert from "node:assert/strict";
import { test } from "node:test";
import { accountInfo, validAccountName } from "./accounts.ts";

test("account names are short and path-safe", () => {
  assert.equal(validAccountName("work"), true);
  assert.equal(validAccountName("../x"), false);
  assert.equal(validAccountName(""), false);
  assert.equal(validAccountName("a".repeat(33)), false);
});

test("email and org come from auth status or the config file, never tokens", () => {
  assert.deepEqual(accountInfo('{"loggedIn":true,"email":"a@b.c","orgName":"Acme"}'), { email: "a@b.c", org: "Acme" });
  assert.deepEqual(accountInfo('{"oauthAccount":{"emailAddress":"d@e.f","organizationName":"Org"},"token":"x"}'), { email: "d@e.f", org: "Org" });
  assert.deepEqual(accountInfo("not json"), { email: "", org: "" });
});
