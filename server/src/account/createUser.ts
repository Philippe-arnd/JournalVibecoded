import { auth } from "../auth";

export class AccountExists extends Error {
    constructor() {
        super("This account exists already.");
    }
}

/** A confirmed account, without email. Returns its id. */
export async function createUser(email: string, password: string): Promise<string> {
    const context = await auth.$context;
    const { internalAdapter } = context;
    if (await internalAdapter.findUserByEmail(email.toLowerCase())) throw new AccountExists();
    const user = await internalAdapter.createUser({ email, name: email.split("@")[0], emailVerified: true }, { method: "admin" });
    await internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await context.password.hash(password) });
    return user.id;
}
