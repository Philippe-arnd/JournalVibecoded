// Tables and columns the baseline creates, read from its SQL.
export function baselineColumns(baselineSql: string): Map<string, string[]> {
    const tables = new Map<string, string[]>();
    for (const m of baselineSql.matchAll(/CREATE TABLE "(\w+)" \(([\s\S]*?)\n\);/g)) {
        tables.set(m[1], [...m[2].matchAll(/^\s*"(\w+)"/gm)].map((c) => c[1]));
    }
    return tables;
}
