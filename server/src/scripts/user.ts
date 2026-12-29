// Accounts without email, from the server's command line (docs/self-hosting.md):
//   tsx src/scripts/user.ts create you@example.com
//   tsx src/scripts/user.ts reset-password you@example.com
// Prints a random password, to change in the settings after signing in.
import "dotenv/config";
import { randomBytes } from "crypto";
import { createUser } from "../account/createUser";
import { auth } from "../auth";

async function main() {
    const [command, email = ""] = process.argv.slice(2);
    if (!["create", "reset-password"].includes(command) || !/^[^\s@]+@[^\s@]+$/.test(email)) {
        throw new Error("Usage: user.ts create|reset-password <email>");
    }
    // Long and random, with every kind of character the app's own form asks for.
    const secret = `Aa1!${randomBytes(15).toString("base64url")}`;

    if (command === "create") {
        await createUser(email, secret);
    } else {
        const { internalAdapter, password } = await auth.$context;
        const found = await internalAdapter.findUserByEmail(email.toLowerCase());
        if (!found) throw new Error("No account has this email.");
        await internalAdapter.updatePassword(found.user.id, await password.hash(secret));
        await internalAdapter.deleteUserSessions(found.user.id);
    }
    console.log(`Password: ${secret}`);
}

main().then(() => process.exit(0), (error) => {
    console.error(error.message);
    process.exit(1);
});
