// The editor's HTML -> Markdown, for the readable copy of each day. journal.json holds the exact
// text: this only has to read well.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decode = (text: string) =>
    text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (whole, dec, hex, name) => {
        if (name) return ENTITIES[name.toLowerCase()] ?? whole;
        const code = dec ? Number(dec) : parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });

export function htmlToMarkdown(html: string): string {
    const lists: { ordered: boolean; n: number }[] = [];
    let out = "";
    const newline = () => { if (out && !out.endsWith("\n")) out += "\n"; };

    // Tags, comments, then text. A lone "<" is text.
    for (const [token] of html.matchAll(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>|[^<]+|</gi)) {
        const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(token);
        if (token.startsWith("<!--")) continue;
        if (!tag) {
            out += decode(token.replace(/\s+/g, " "));
            continue;
        }
        const closing = tag[1] === "/";
        switch (tag[2].toLowerCase()) {
            case "br": out += "\n"; break;
            case "b": case "strong": out += "**"; break;
            case "i": case "em": out += "*"; break;
            case "ul": case "ol":
                if (closing) lists.pop();
                else lists.push({ ordered: tag[2].toLowerCase() === "ol", n: 0 });
                newline();
                if (closing && lists.length === 0) out += "\n";
                break;
            case "li":
                newline();
                if (!closing) {
                    const list = lists.at(-1);
                    if (list) list.n += 1;
                    out += "  ".repeat(Math.max(0, lists.length - 1)) + (list?.ordered ? `${list.n}. ` : "- ");
                }
                break;
            case "p": case "div": case "h1": case "h2": case "h3": case "blockquote":
                newline();
                break;
        }
    }
    return out.replace(/\*{4}/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
