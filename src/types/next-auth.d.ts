import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: DefaultSession["user"] & {
      authProvider?: string;
      googleSubject?: string;
      entraTenantId?: string;
      entraObjectId?: string;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    googleSubject?: string;
    authProvider?: string;
    entraTenantId?: string;
    entraObjectId?: string;
  }
}
