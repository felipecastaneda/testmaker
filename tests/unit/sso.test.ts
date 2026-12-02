import { describe, expect, it } from "vitest";
import { isSsoProvider, normalizeCertificate, providerIdFor, ssoProblem, type SsoInput } from "@/lib/sso";

const oidc: SsoInput = { type: "oidc", displayName: "Riverside U", enabled: true, oidc: { issuer: "https://login.riverside.edu", clientId: "abc", clientSecret: "s3cret" } };
const cert = "MIIC" + "A".repeat(120);
const saml: SsoInput = { type: "saml", displayName: "Riverside U", enabled: true, saml: { idpEntityId: "https://idp.riverside.edu", ssoUrl: "https://idp.riverside.edu/sso", certificate: cert } };

describe("school sign-in configuration", () => {
  it("accepts a complete OIDC or SAML setup", () => {
    expect(ssoProblem(oidc)).toBeNull();
    expect(ssoProblem(saml)).toBeNull();
  });

  it("needs a name, https URLs and the secret the first time", () => {
    expect(ssoProblem({ ...oidc, displayName: " " })).toMatch(/name/);
    expect(ssoProblem({ ...oidc, oidc: { ...oidc.oidc!, issuer: "http://login.riverside.edu" } })).toMatch(/https/);
    expect(ssoProblem({ ...oidc, oidc: { issuer: "https://login.riverside.edu", clientId: "abc" } })).toMatch(/client secret/);
    // Editing later: the stored secret is kept.
    expect(ssoProblem({ ...oidc, oidc: { issuer: "https://login.riverside.edu", clientId: "abc" } }, true)).toBeNull();
    expect(ssoProblem({ ...saml, saml: { ...saml.saml!, ssoUrl: "not a url" } })).toMatch(/https/);
    expect(ssoProblem({ ...saml, saml: { ...saml.saml!, certificate: "hello!" } })).toMatch(/certificate/);
  });

  it("wraps a bare certificate in PEM markers", () => {
    const pem = normalizeCertificate(` ${cert} `);
    expect(pem.startsWith("-----BEGIN CERTIFICATE-----\nMIIC")).toBe(true);
    expect(pem.endsWith("\n-----END CERTIFICATE-----")).toBe(true);
    expect(pem.split("\n").every((l) => l.length <= 64 || l.startsWith("-----"))).toBe(true);
    expect(normalizeCertificate(pem)).toBe(pem);
  });

  it("derives lowercase provider ids", () => {
    const id = providerIdFor("oidc", "0123456789abcdef0123456789");
    expect(id).toBe("oidc.t-0123456789abcdef0123");
    expect(isSsoProvider(id)).toBe(true);
    expect(isSsoProvider("google.com")).toBe(false);
    expect(isSsoProvider("saml.Bad_ID")).toBe(false);
  });
});
