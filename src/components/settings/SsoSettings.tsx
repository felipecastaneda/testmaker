"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2 } from "lucide-react";
import { getSso, removeSso, saveSso } from "@/app/actions/settings";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { ssoProblem, type SsoInput, type SsoSummary, type SsoType } from "@/lib/sso";

/** Public Firebase config: where Firebase handles sign-in callbacks. */
const AUTH_DOMAIN = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "";

const field = "space-y-1.5";
const label = "text-sm font-medium";

/** Institution owners/admins: connect the school's own sign-in (SAML or OpenID Connect) for students. */
export function SsoSettings({ orgId, onSaved }: { orgId: string; onSaved: () => Promise<void> }) {
  const { callAction } = useAuth();
  const [current, setCurrent] = useState<SsoSummary | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const result = await callAction((t) => getSso(t, orgId));
    if (result.success) setCurrent(result.data ?? null);
    else setError(result.error ?? "Couldn't load school sign-in.");
  }, [callAction, orgId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="space-y-4" aria-label="School sign-in">
      <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
        <KeyRound className="h-5 w-5 text-slate-500" />
        <h2 className="text-lg font-semibold text-slate-800">School sign-in (SSO)</h2>
      </div>
      <p className="text-sm text-slate-600">
        Let students sign in to online exams with your institution&apos;s own login (SAML or OpenID Connect), instead of typing a name and ID. Your
        IT team sets up TestMaker in your identity provider, then you enter its details here.
      </p>
      {error ? (
        <p className="text-sm text-rose-600">{error}</p>
      ) : current === undefined ? (
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      ) : editing || !current ? (
        editing ? (
          <SsoForm
            orgId={orgId}
            current={current}
            onCancel={() => setEditing(false)}
            onSaved={async (sso) => {
              setCurrent(sso);
              setEditing(false);
              await onSaved();
            }}
          />
        ) : (
          <Button variant="outline" onClick={() => setEditing(true)}>
            Set up school sign-in
          </Button>
        )
      ) : (
        <div className="space-y-3 text-sm">
          <p data-testid="sso-status">
            <span className="font-medium">{current.displayName}</span> · {current.type === "oidc" ? "OpenID Connect" : "SAML"} ·{" "}
            {current.enabled ? (current.registered ? "On" : "On (not active yet: see below)") : "Off"}
          </p>
          {!current.registered && current.enabled && (
            <p className="text-xs text-amber-700" data-testid="sso-not-registered">
              Students can&apos;t use it until the TestMaker project is upgraded to Identity Platform. (Test environments skip this step.)
            </p>
          )}
          <ForIt sso={current} />
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              variant="ghost"
              className="text-slate-500 hover:text-rose-600"
              onClick={async () => {
                if (!confirm("Remove school sign-in? Exams that use it will stop accepting new students.")) return;
                const result = await callAction((t) => removeSso(t, orgId));
                if (!result.success) toast({ title: "Couldn't remove", description: result.error, variant: "destructive" });
                else {
                  setCurrent(null);
                  await onSaved();
                }
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The values the school's IT needs to register TestMaker. */
function ForIt({ sso }: { sso: Pick<SsoSummary, "callbackUrl" | "spEntityId" | "type"> }) {
  const [copied, setCopied] = useState<string | null>(null);
  const row = (name: string, value: string) => (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground w-40 shrink-0">{name}</span>
      <code className="text-xs bg-slate-100 rounded px-2 py-1 break-all">{value}</code>
      <button
        type="button"
        className="text-slate-400 hover:text-primary"
        aria-label={`Copy ${name}`}
        onClick={() => {
          void navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(name);
        }}
      >
        {copied === name ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 space-y-1.5">
      <p className="text-xs font-medium text-slate-700">For your IT team</p>
      {sso.type === "saml" ? (
        <>
          {row("ACS / reply URL", sso.callbackUrl)}
          {row("SP entity ID", sso.spEntityId)}
        </>
      ) : (
        row("Redirect URI", sso.callbackUrl)
      )}
      <p className="text-[11px] text-muted-foreground">
        Students&apos; name and email should be sent ({sso.type === "saml" ? "SAML attributes or NameID as email" : "openid, email and profile scopes"}).
      </p>
    </div>
  );
}

function SsoForm({
  orgId,
  current,
  onCancel,
  onSaved,
}: {
  orgId: string;
  current: SsoSummary | null;
  onCancel: () => void;
  onSaved: (sso: SsoSummary) => Promise<void>;
}) {
  const { callAction } = useAuth();
  const [type, setType] = useState<SsoType>(current?.type ?? "oidc");
  const [displayName, setDisplayName] = useState(current?.displayName ?? "");
  const [enabled, setEnabled] = useState(current?.enabled ?? true);
  const [issuer, setIssuer] = useState(current?.oidc?.issuer ?? "");
  const [clientId, setClientId] = useState(current?.oidc?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [idpEntityId, setIdpEntityId] = useState(current?.saml?.idpEntityId ?? "");
  const [ssoUrl, setSsoUrl] = useState(current?.saml?.ssoUrl ?? "");
  const [certificate, setCertificate] = useState(current?.saml?.certificate ?? "");
  const [busy, setBusy] = useState(false);

  const input: SsoInput = {
    type,
    displayName,
    enabled,
    ...(type === "oidc" ? { oidc: { issuer, clientId, ...(clientSecret ? { clientSecret } : {}) } } : { saml: { idpEntityId, ssoUrl, certificate } }),
  };
  const hasSecret = current?.type === "oidc" && current.oidc?.hasClientSecret === true;
  const problem = ssoProblem(input, hasSecret);

  const save = async () => {
    setBusy(true);
    const result = await callAction((t) => saveSso(t, orgId, input));
    setBusy(false);
    if (!result.success || !result.data) {
      toast({ title: "Couldn't save school sign-in", description: result.error, variant: "destructive" });
      return;
    }
    toast(
      result.data.warning
        ? { title: "School sign-in saved", description: result.data.warning }
        : { title: "School sign-in saved", description: "Professors can now choose it when assigning online exams." }
    );
    await onSaved(result.data.sso);
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 p-4">
      <div className="grid sm:grid-cols-2 gap-4">
        <div className={field}>
          <label htmlFor="sso-name" className={label}>
            Name students see
          </label>
          <Input id="sso-name" value={displayName} maxLength={60} placeholder="Riverside University" onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div className={field}>
          <label htmlFor="sso-type" className={label}>
            Protocol
          </label>
          <select id="sso-type" className="w-full h-10 px-3 rounded-md border border-input bg-white text-sm" value={type} onChange={(e) => setType(e.target.value as SsoType)}>
            <option value="oidc">OpenID Connect</option>
            <option value="saml">SAML</option>
          </select>
        </div>
      </div>
      {type === "oidc" ? (
        <div className="space-y-4">
          <div className={field}>
            <label htmlFor="sso-issuer" className={label}>
              Issuer URL
            </label>
            <Input id="sso-issuer" value={issuer} placeholder="https://login.school.edu" onChange={(e) => setIssuer(e.target.value)} />
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className={field}>
              <label htmlFor="sso-client-id" className={label}>
                Client ID
              </label>
              <Input id="sso-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </div>
            <div className={field}>
              <label htmlFor="sso-client-secret" className={label}>
                Client secret
              </label>
              <Input
                id="sso-client-secret"
                type="password"
                autoComplete="off"
                value={clientSecret}
                placeholder={hasSecret ? "Saved (leave empty to keep it)" : ""}
                onChange={(e) => setClientSecret(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">The client secret is sent to Firebase only; TestMaker never stores or shows it.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className={field}>
              <label htmlFor="sso-entity" className={label}>
                Identity provider entity ID
              </label>
              <Input id="sso-entity" value={idpEntityId} onChange={(e) => setIdpEntityId(e.target.value)} />
            </div>
            <div className={field}>
              <label htmlFor="sso-url" className={label}>
                Single sign-on URL
              </label>
              <Input id="sso-url" value={ssoUrl} placeholder="https://idp.school.edu/sso" onChange={(e) => setSsoUrl(e.target.value)} />
            </div>
          </div>
          <div className={field}>
            <label htmlFor="sso-cert" className={label}>
              Signing certificate (X.509)
            </label>
            <textarea
              id="sso-cert"
              rows={5}
              spellCheck={false}
              className="w-full rounded-md border border-input p-3 text-xs font-mono"
              placeholder="-----BEGIN CERTIFICATE-----"
              value={certificate}
              onChange={(e) => setCertificate(e.target.value)}
            />
          </div>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Students can use it
      </label>
      <ForIt sso={{ type, callbackUrl: `https://${AUTH_DOMAIN}/__/auth/handler`, spEntityId: `https://${AUTH_DOMAIN}` }} />
      {problem && displayName && (
        <p className="text-sm text-amber-700" role="status">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy || !!problem}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save school sign-in"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
