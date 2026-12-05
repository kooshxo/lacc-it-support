interface ProviderIdentity {
  provider: string;
  email?: unknown;
  googleSubject?: unknown;
  tenantId?: unknown;
  objectId?: unknown;
}

export function hasValidProviderIdentity(identity: ProviderIdentity, expectedTenantId: string) {
  if (identity.provider === "google")
    return typeof identity.googleSubject === "string" && identity.googleSubject.length > 0;
  return (
    identity.provider === "microsoft-entra-id" &&
    Boolean(expectedTenantId) &&
    identity.tenantId === expectedTenantId &&
    typeof identity.objectId === "string" &&
    identity.objectId.length > 0
  );
}

export function shouldUseDevelopmentAuthBypass(authBypass: string | undefined, nodeEnvironment: string | undefined) {
  return authBypass === "true" && nodeEnvironment !== "production";
}
