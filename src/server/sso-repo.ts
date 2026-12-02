import "server-only";
import { createHash } from "node:crypto";
import type { AuthProviderConfig } from "firebase-admin/auth";
import { adminAuth, adminDb } from "./admin";
import type { AuthedUser } from "./auth";
import { UserFacingError } from "./errors";
import { getOrgDoc, getOrgRole } from "./workspace";
import { isOrgAdmin } from "@/lib/permissions";
import { normalizeCertificate, providerIdFor, ssoProblem, type SsoInput, type SsoSummary } from "@/lib/sso";

/*
 * School sign-in (SSO) per institution.
 *   orgs/{orgId}/config/sso   type, providerId, displayName, enabled, oidc {issuer, clientId, hasClientSecret},
 *                             saml {idpEntityId, ssoUrl, certificate}, registered, updatedAt, updatedBy
 * The provider itself lives in Firebase Auth (Identity Platform) as `oidc.t-…` / `saml.t-…`.
 * The OIDC client secret goes to Identity Platform only.
 *
 * The Auth emulator can't store provider configs, but its sign-in pop-up accepts any oidc./saml.
 * provider, so with the emulator we skip registration and everything else works the same.
 */

const usingEmulator = () => !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
const authDomain = () => process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebaseapp.com`;
const ssoRef = (orgId: string) => adminDb().collection("orgs").doc(orgId).collection("config").doc("sso");
const orgHash = (orgId: string) => createHash("sha256").update(`sso:${orgId}`).digest("hex");

export const NOT_UPGRADED =
  "Saved, but students can't use it yet: the TestMaker project must first be upgraded to Identity Platform (Firebase console → Authentication → Settings). Ask your TestMaker administrator.";

async function requireInstitutionAdmin(user: AuthedUser, orgId: string) {
  const [role, org] = await Promise.all([getOrgRole(orgId, user.uid), getOrgDoc(orgId)]);
  if (!org.exists || !isOrgAdmin(role)) throw new UserFacingError("Only owners and admins can set up school sign-in.");
  if (org.get("kind") !== "institution") throw new UserFacingError("School sign-in is for institutions, not individual workspaces.");
}

function toSummary(d: FirebaseFirestore.DocumentData): SsoSummary {
  return {
    type: d.type,
    providerId: d.providerId,
    displayName: d.displayName,
    enabled: d.enabled === true,
    ...(d.oidc ? { oidc: { issuer: d.oidc.issuer, clientId: d.oidc.clientId, hasClientSecret: d.oidc.hasClientSecret === true } } : {}),
    ...(d.saml ? { saml: { idpEntityId: d.saml.idpEntityId, ssoUrl: d.saml.ssoUrl, certificate: d.saml.certificate } } : {}),
    callbackUrl: `https://${authDomain()}/__/auth/handler`,
    spEntityId: `https://${authDomain()}`,
    updatedAt: d.updatedAt,
    registered: d.registered === true,
  };
}

/** The org's SSO as stored (for assignments and the student page): null when none. */
export async function readOrgSso(orgId: string): Promise<SsoSummary | null> {
  const snap = await ssoRef(orgId).get();
  return snap.exists ? toSummary(snap.data()!) : null;
}

/** Usable for exams: configured, switched on, and registered with Firebase (or the emulator). */
export const ssoUsable = (sso: SsoSummary | null): sso is SsoSummary => !!sso && sso.enabled && (sso.registered || usingEmulator());

export async function getSso(user: AuthedUser, orgId: string): Promise<SsoSummary | null> {
  await requireInstitutionAdmin(user, orgId);
  return readOrgSso(orgId);
}

/** Create or update the provider in Firebase Auth. Returns false when the project isn't on Identity Platform yet. */
async function register(providerId: string, input: SsoInput, exists: boolean): Promise<boolean> {
  if (usingEmulator()) return false;
  const auth = adminAuth();
  const config: AuthProviderConfig =
    input.type === "oidc"
      ? {
          providerId,
          displayName: input.displayName,
          enabled: input.enabled,
          issuer: input.oidc!.issuer.trim(),
          clientId: input.oidc!.clientId.trim(),
          ...(input.oidc!.clientSecret?.trim() ? { clientSecret: input.oidc!.clientSecret.trim() } : {}),
          responseType: { code: true, idToken: false },
        }
      : {
          providerId,
          displayName: input.displayName,
          enabled: input.enabled,
          idpEntityId: input.saml!.idpEntityId.trim(),
          ssoURL: input.saml!.ssoUrl.trim(),
          x509Certificates: [normalizeCertificate(input.saml!.certificate)],
          rpEntityId: `https://${authDomain()}`,
          callbackURL: `https://${authDomain()}/__/auth/handler`,
        };
  try {
    if (exists) {
      const { providerId: _id, ...update } = config as AuthProviderConfig & Record<string, unknown>;
      void _id;
      await auth.updateProviderConfig(providerId, update);
    } else {
      await auth.createProviderConfig(config);
    }
    return true;
  } catch (error) {
    const message = String((error as Error).message ?? "");
    const code = String((error as { code?: string }).code ?? "");
    if (/CONFIGURATION_NOT_FOUND|identity platform|not enabled|BILLING/i.test(message + code)) return false;
    if (code === "auth/configuration-not-found" && exists) return register(providerId, input, false);
    console.error("SSO provider registration failed:", error);
    throw new UserFacingError("Firebase rejected this configuration. Check the values from your identity provider.");
  }
}

export async function saveSso(user: AuthedUser, orgId: string, input: SsoInput): Promise<{ sso: SsoSummary; warning: string | null }> {
  await requireInstitutionAdmin(user, orgId);
  const ref = ssoRef(orgId);
  const existing = (await ref.get()).data();
  const sameType = existing?.type === input.type;
  const problem = ssoProblem(input, sameType && existing?.oidc?.hasClientSecret === true);
  if (problem) throw new UserFacingError(problem);

  const providerId = providerIdFor(input.type, orgHash(orgId));
  // Switching between OIDC and SAML: remove the old provider first.
  if (existing && !sameType && existing.registered && !usingEmulator()) {
    await adminAuth().deleteProviderConfig(existing.providerId).catch(() => undefined);
  }
  const registered = await register(providerId, input, !!existing && sameType && existing.registered === true);

  const data = {
    type: input.type,
    providerId,
    displayName: input.displayName.trim(),
    enabled: input.enabled,
    ...(input.type === "oidc"
      ? {
          oidc: {
            issuer: input.oidc!.issuer.trim(),
            clientId: input.oidc!.clientId.trim(),
            hasClientSecret: !!input.oidc!.clientSecret?.trim() || (sameType && existing?.oidc?.hasClientSecret === true),
          },
          saml: null,
        }
      : {
          saml: { idpEntityId: input.saml!.idpEntityId.trim(), ssoUrl: input.saml!.ssoUrl.trim(), certificate: normalizeCertificate(input.saml!.certificate) },
          oidc: null,
        }),
    registered,
    updatedAt: new Date().toISOString(),
    updatedBy: user.uid,
  };
  await ref.set(data);
  // Course data reads this copy to offer "School sign-in" when assigning (only when it can work).
  const usable = input.enabled && (registered || usingEmulator());
  await adminDb()
    .collection("orgs")
    .doc(orgId)
    .update({ studentSso: usable ? { providerId, name: data.displayName } : null });
  return { sso: toSummary(data), warning: registered || usingEmulator() ? null : NOT_UPGRADED };
}

export async function removeSso(user: AuthedUser, orgId: string): Promise<void> {
  await requireInstitutionAdmin(user, orgId);
  const ref = ssoRef(orgId);
  const existing = (await ref.get()).data();
  if (!existing) return;
  if (existing.registered && !usingEmulator()) await adminAuth().deleteProviderConfig(existing.providerId).catch(() => undefined);
  await ref.delete();
  await adminDb().collection("orgs").doc(orgId).update({ studentSso: null });
}
