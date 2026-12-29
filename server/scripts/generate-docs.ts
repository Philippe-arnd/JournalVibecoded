// Writes the documents generated from the code: `npm run docs:generate`.
// src/__tests__/generated-docs.test.ts fails when a committed file is stale.
import { readFileSync, writeFileSync } from "fs";
import path from "path";
import { openapi } from "../src/v1/openapi";
import { generateClient } from "./generate-client";

const root = path.join(__dirname, "../..");

/** Path from the repository root -> content. */
export function generatedDocs(): Record<string, string> {
    const spec = openapi();
    return {
        "docs/openapi.json": JSON.stringify(spec, null, 2) + "\n",
        "client/src/lib/journal-api.js": generateClient(spec),
        // The guide, where a language model looks for it.
        "client/public/llms.txt": readFileSync(path.join(root, "docs/api.md"), "utf8"),
    };
}

if (require.main === module) {
    for (const [file, content] of Object.entries(generatedDocs())) {
        writeFileSync(path.join(root, file), content);
        console.log(file);
    }
    process.exit(0); // importing the API opened a database pool
}
