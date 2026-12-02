/**
 * School sign-in (SSO) for students: an institution registers its own SAML or OpenID Connect
 * identity provider. Shared by the Settings form and the server.
 *
 * Firebase (Identity Platform) holds the provider config, under a provider id derived from the
 * organization. Firestore keeps a copy of the non-secret fields for display; an OIDC client
 * secret is sent to Identity Platform only and never stored by TestMaker.
 */

export type SsoType = "oidc" | "saml";

export interface SsoInput {
  type: SsoType;
  /** Shown to students: "Sign in with {displayName}". */
  displayName: string;
  enabled: boolean;
  oidc?: { issuer: string; clientId: string; /** Only when setting or changing it. */ clientSecret?: string };
  saml?: { idpEntityId: string; ssoUrl: string; certificate: string };
}

/** What professors and the settings page see: never a secret. */
export interface SsoSummary {
  type: SsoType;
  providerId: string;
  displayName: string;
  enabled: boolean;
  oidc?: { issuer: string; clientId: string; hasClientSecret: boolean };
  saml?: { idpEntityId: string; ssoUrl: string; certificate: string };
  /** Give these to the school's IT. */
  callbackUrl: string;
  spEntityId: string;
  updatedAt: string;
  /** False until the project is upgraded to Identity Platform (or on the emulator). */
  registered: boolean;
}

const httpsUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:";
  } catch {
    return false;
  }
};

const PEM = /^-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+\s+-----END CERTIFICATE-----\s*$/;

/** Wrap a bare base64 certificate in PEM markers; trim stray whitespace. */
export function normalizeCertificate(text: string): string {
  const t = text.trim();
  if (!t) return "";
  if (t.startsWith("-----BEGIN CERTIFICATE-----")) return t;
  const body = t.replace(/\s+/g, "");
  return `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join("\n") ?? body}\n-----END CERTIFICATE-----`;
}

/** What's wrong with this configuration, or null. `hasSecret`: a client secret is already stored. */
export function ssoProblem(input: SsoInput, hasSecret = false): string | null {
  const name = input.displayName.trim();
  if (!name || name.length > 60) return "Give the sign-in a name students recognise (up to 60 characters), e.g. your school's name.";
  if (input.type === "oidc") {
    const o = input.oidc;
    if (!o || !httpsUrl(o.issuer.trim())) return "The issuer must be an https:// URL (from your identity provider).";
    if (!o.clientId.trim() || o.clientId.length > 300) return "Enter the client ID your identity provider gave TestMaker.";
    if (!hasSecret && !o.clientSecret?.trim()) return "Enter the client secret.";
    if ((o.clientSecret ?? "").length > 500) return "That client secret is too long.";
    return null;
  }
  const s = input.saml;
  if (!s || !s.idpEntityId.trim() || s.idpEntityId.length > 500) return "Enter the identity provider's entity ID (from its metadata).";
  if (!httpsUrl(s.ssoUrl.trim())) return "The single sign-on URL must be an https:// URL.";
  const cert = normalizeCertificate(s.certificate);
  if (!PEM.test(cert) || cert.length > 10_000) return "Paste the identity provider's X.509 signing certificate.";
  return null;
}

/** "oidc.t-…" / "saml.t-…": Identity Platform provider ids are lowercase and fixed per organization. */
export function providerIdFor(type: SsoType, orgHash: string): string {
  return `${type}.t-${orgHash.slice(0, 20)}`;
}

export const isSsoProvider = (providerId: string) => /^(oidc|saml)\.[a-z0-9-]+$/.test(providerId);
