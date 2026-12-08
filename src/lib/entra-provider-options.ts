export function entraProviderOptions(tenantId: string, clientId: string, clientSecret: string) {
  return {
    clientId,
    clientSecret,
    issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
    authorization: { params: { prompt: "select_account" } },
  };
}
