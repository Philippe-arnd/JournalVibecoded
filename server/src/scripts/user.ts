// Accounts without email, from the server's command line (docs/self-hosting.md):
//   tsx src/scripts/user.ts create you@example.com
//   tsx src/scripts/user.ts reset-password you@example.com
// Prints a random password, to change in the settings after signing in.
import "dotenv/config";
import { randomBytes } from "crypto";
import { auth } from "../auth";

async function main() {
    const [command, email = ""] = process.argv.slice(2);
    if (!["create", "reset-password"].includes(command) || !/^[^\s@]+@[^\s@]+$/.test(email)) {
        throw new Error("Usage: user.ts create|reset-password <email>");
    }
    const { internalAdapter, password } = await auth.$context;
    const found = await internalAdapter.findUserByEmail(email.toLowerCase());
    // Long and random, with every kind of character the app's own form asks for.
    const secret = `Aa1!${randomBytes(15).toString("base64url")}`;
    const hash = await password.hash(secret);

    if (command === "create") {
        if (found) throw new Error("This account exists already.");
        const user = await internalAdapter.createUser({ email, name: email.split("@")[0], emailVerified: true }, { method: "admin" });
        await internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: hash });
    } else {
        if (!found) throw new Error("No account has this email.");
        await internalAdapter.updatePassword(found.user.id, hash);
        await internalAdapter.deleteUserSessions(found.user.id);
    }
    console.log(`Password: ${secret}`);
}

main().then(() => process.exit(0), (error) => {
    console.error(error.message);
    process.exit(1);
});
