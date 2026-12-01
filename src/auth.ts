import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { getApplicationUserByEntraIdentity, getApplicationUserByGoogleSubject } from "@/lib/application-users";
import { hasValidProviderIdentity } from "@/lib/auth-policy";
const authProvider = process.env.AUTH_PROVIDER ?? "google";
const entraTenantId = process.env.AUTH_ENTRA_TENANT_ID ?? "";
const tenantIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (authProvider !== "google" && authProvider !== "microsoft-entra-id") {
  throw new Error("AUTH_PROVIDER must be google or microsoft-entra-id.");
}
if (authProvider === "microsoft-entra-id" && !tenantIdPattern.test(entraTenantId)) {
  throw new Error("AUTH_ENTRA_TENANT_ID must be a tenant GUID when Microsoft Entra ID is selected.");
}

const providers =
  authProvider === "microsoft-entra-id"
    ? [
        MicrosoftEntraID({
          clientId: process.env.AUTH_MICROSOFT_ENTRA_ID_ID ?? "",
          clientSecret: process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET ?? "",
          issuer: `https://login.microsoftonline.com/${entraTenantId}/v2.0`,
        }),
      ]
    : [Google];

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  trustHost: true,
  callbacks: {
    async signIn({ profile, account }) {
      const claims = profile as Record<string, unknown> | null;
      const identity = {
        provider: account?.provider ?? "",
        googleSubject: claims?.sub,
        tenantId: claims?.tid,
        objectId: claims?.oid,
      };
      if (!hasValidProviderIdentity(identity, entraTenantId)) return false;
      try {
        if (identity.provider === "google" && typeof identity.googleSubject === "string")
          return Boolean(await getApplicationUserByGoogleSubject(identity.googleSubject));
        if (
          identity.provider === "microsoft-entra-id" &&
          typeof identity.tenantId === "string" &&
          typeof identity.objectId === "string"
        )
          return Boolean(await getApplicationUserByEntraIdentity(identity.tenantId, identity.objectId));
        return false;
      } catch {
        return false;
      }
    },
    async jwt({ token, account, profile }) {
      if (account) token.authProvider = account.provider;
      const claims = profile as Record<string, unknown> | null;
      if (typeof claims?.sub === "string" && account?.provider === "google") token.googleSubject = claims.sub;
      if (typeof claims?.tid === "string") token.entraTenantId = claims.tid;
      if (typeof claims?.oid === "string") token.entraObjectId = claims.oid;
      return token;
    },
    async session({ session, token }) {
      session.user.authProvider = typeof token.authProvider === "string" ? token.authProvider : undefined;
      session.user.googleSubject = typeof token.googleSubject === "string" ? token.googleSubject : undefined;
      session.user.entraTenantId = typeof token.entraTenantId === "string" ? token.entraTenantId : undefined;
      session.user.entraObjectId = typeof token.entraObjectId === "string" ? token.entraObjectId : undefined;
      return session;
    },
  },
  pages: { signIn: "/auth/signin", error: "/access-denied" },
  cookies: {
    sessionToken: {
      name: process.env.NODE_ENV === "production" ? "__Secure-lacc.session" : "lacc.session",
      options: { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" },
    },
  },
});
