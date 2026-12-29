// Boot step (Dockerfile CMD): the account of FIRST_USER_EMAIL / FIRST_USER_PASSWORD, if both are
// set, for hosting platforms without a terminal (elsewhere: user.ts). No default: an instance must
// not come up with a known account.
import "dotenv/config";
import { AccountExists, createUser } from "../account/createUser";

const MIN_PASSWORD = 8;

async function main() {
    const { FIRST_USER_EMAIL: email, FIRST_USER_PASSWORD: password } = process.env;
    if (!email || !password) return;
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error("FIRST_USER_EMAIL is not an email address.");
    if (password.length < MIN_PASSWORD) throw new Error(`FIRST_USER_PASSWORD needs at least ${MIN_PASSWORD} characters.`);
    try {
        await createUser(email, password);
        console.log("[first-user] Account created. Sign in, change the password, then remove both variables.");
    } catch (error) {
        if (!(error instanceof AccountExists)) throw error;
        console.log("[first-user] Account already there: both variables can be removed.");
    }
}

main().then(() => process.exit(0), (error) => {
    // A failed query's message holds its parameters: the database's own error only.
    console.error("[first-user]", error?.cause?.message ?? error.message);
    process.exit(1);
});
