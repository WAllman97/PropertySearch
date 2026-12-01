// Development certificates made by a TestFlight run, cleaned up after it
// (.github/workflows/ios-testflight.yml).
//
// Each GitHub Mac starts with no signing certificates, so every signed
// archive asks Apple for a new "Apple Development" one ("Created via API").
// The Mac is then thrown away and the certificate is left on the account
// until Apple's limit is reached and builds fail (1 Dec 2026). So:
//
//   node scripts/asc-certs.mjs snapshot <file>    before the archive: note the
//                                                 development certificates there now
//   node scripts/asc-certs.mjs revoke-new <file>  after it: revoke any made since
//
// Only certificates that weren't there before the run are revoked, so the
// one Xcode uses on your own Mac is never touched. Revoking a development
// certificate doesn't affect builds already uploaded. Uses the App Store
// Connect key the job already has (no extra secret):
//   ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID
// ASC_API_BASE overrides the API address (tests only).

import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const API = process.env.ASC_API_BASE || "https://api.appstoreconnect.apple.com";
const DEV_TYPES = new Set(["DEVELOPMENT", "IOS_DEVELOPMENT"]);

const b64url = (data) => Buffer.from(data).toString("base64url");

// App Store Connect's token: ES256, valid for 10 minutes.
function token() {
  const { ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID } = process.env;
  if (!ASC_KEY_PATH || !ASC_KEY_ID || !ASC_ISSUER_ID) throw new Error("ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID are needed");
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: ASC_ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1" }));
  const key = createPrivateKey(readFileSync(ASC_KEY_PATH, "utf8"));
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64url(signature)}`;
}

async function call(method, path, auth) {
  const response = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${auth}` } });
  if (!response.ok && !(method === "DELETE" && response.status === 404)) {
    const text = await response.text().catch(() => "");
    throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`);
  }
  return response.status === 204 || method === "DELETE" ? null : response.json();
}

// Every development certificate on the account -> [{ id, name, type }]
async function developmentCertificates(auth) {
  const found = [];
  let next = "/v1/certificates?limit=200&fields[certificates]=name,displayName,certificateType";
  while (next) {
    const page = await call("GET", next, auth);
    for (const c of page.data || []) {
      const type = c.attributes?.certificateType;
      if (DEV_TYPES.has(type)) found.push({ id: c.id, name: c.attributes?.displayName || c.attributes?.name || "", type });
    }
    const link = page.links?.next;
    next = link ? link.replace(API, "") : null;
  }
  return found;
}

async function main() {
  const [command, file] = process.argv.slice(2);
  if (!["snapshot", "revoke-new"].includes(command) || !file) {
    throw new Error("usage: asc-certs.mjs snapshot|revoke-new <file>");
  }
  const auth = token();
  const now = await developmentCertificates(auth);

  if (command === "snapshot") {
    writeFileSync(file, JSON.stringify(now.map((c) => c.id)));
    console.log(`Development certificates before the build: ${now.length}`);
    return;
  }

  // Without a snapshot we can't tell what this run made: leave everything.
  if (!existsSync(file)) {
    console.log("::warning::No snapshot from before the build, so no certificates were revoked.");
    return;
  }
  const before = new Set(JSON.parse(readFileSync(file, "utf8")));
  const made = now.filter((c) => !before.has(c.id));
  for (const c of made) {
    await call("DELETE", `/v1/certificates/${c.id}`, auth);
    console.log(`Revoked ${c.type} certificate ${c.id} (${c.name}), made by this run`);
  }
  console.log(`Development certificates left: ${now.length - made.length} (revoked ${made.length})`);
}

main().catch((error) => {
  // Never fail the build over clean-up: warn instead.
  console.log(`::warning::Certificate clean-up didn't finish: ${error.message}`);
});
