import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { checkLogin, sessionKey } from "@/lib/admin-login";

class TooManyAttempts extends CredentialsSignin {
  code = "locked";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  providers: [
    Credentials({
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const result = await checkLogin(credentials, request.headers);
        if (result === "locked") throw new TooManyAttempts();
        return result === "ok" ? { id: "1", name: "Saurav Raghuvanshi", email: "admin" } : null;
      },
    }),
  ],
  pages: {
    signIn: "/admin/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      const key = await sessionKey();
      if (user) {
        token.id = user.id;
        token.key = key;
      }
      return token.key === key ? token : null;
    },
    async session({ session, token }) {
      if (token?.id && session.user) {
        session.user.id = token.id as string;
      }
      return session;
    },
    authorized({ auth: session, request }) {
      const { pathname } = request.nextUrl;
      const isAdmin = pathname.startsWith("/admin") || pathname.startsWith("/api/admin");
      const isLoginPage = pathname === "/admin/login";
      if (isLoginPage) return true;
      if (isAdmin) return !!session?.user;
      return true;
    },
  },
  trustHost: true,
});
