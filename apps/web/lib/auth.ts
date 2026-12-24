import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { bearer } from "better-auth/plugins";
import { expo } from "@better-auth/expo";
import { prisma } from "@/lib/prisma";
import { sendPasswordResetEmail } from "./email";


export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET,
  plugins: [expo(), bearer()],
  trustedOrigins: (request) => {
    const origins = new Set<string>([
      "wachat://",
      "wachat://*",
      "exp://*",
      "exp://**",
      "http://localhost:3000",
      "http://localhost:8081",
    ]);
    if (process.env.BETTER_AUTH_URL) {
      origins.add(process.env.BETTER_AUTH_URL);
    }
    if (process.env.NODE_ENV !== "production" && request) {
      const origin = request.headers.get("origin");
      if (
        origin &&
        (origin.startsWith("http://192.168.") ||
          origin.startsWith("http://10.") ||
          origin.startsWith("http://172.") ||
          origin.startsWith("http://localhost:") ||
          origin.startsWith("exp://") ||
          origin.startsWith("wachat://"))
      ) {
        origins.add(origin);
      }
    }
    return Array.from(origins);
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    async sendResetPassword({ user, url }) {
      try {
        await sendPasswordResetEmail(user.email, url, user.name);
      } catch (err) {
        console.error("[BetterAuth] Failed sending reset password email:", err);
      }
    },
  },
  // Strictly email and password authentication
  // (Social logins disabled as per requirements)
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },
});

export type AuthSession = typeof auth.$Infer.Session;
export type AuthUser = typeof auth.$Infer.Session.user;
