// Small operations on the editor's HTML, done on the server so that every client gets them right.

/** True when the HTML holds visible text (not just <br>, &nbsp; or empty tags). */
export const hasText = (html: string | null | undefined): boolean =>
    !!html && html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") !== "";

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const LIST_END = /<\/li>\s*<\/(ul|ol)>\s*$/i;

/** Plain text as new lines after what is there: list items when the section ends with a list. */
export function appendText(html: string | null, text: string): string {
    const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean).map(escapeHtml);
    const current = html && (hasText(html) || LIST_END.test(html)) ? html : "";
    if (LIST_END.test(current)) {
        const end = current.lastIndexOf("</");
        return current.slice(0, end) + lines.map((line) => `<li>${line}</li>`).join("") + current.slice(end);
    }
    return current + lines.map((line) => `<div>${line}</div>`).join("");
}

/** Whether appending this text is what gave this HTML: tells a repeated call from a new line. */
export function endsWithText(html: string | null, text: string): boolean {
    if (!html) return false;
    const added = appendText(null, text);
    const items = added.replace(/<(\/?)div>/g, "<$1li>");
    return html.endsWith(added) || html.replace(/\s*<\/(ul|ol)>\s*$/i, "").endsWith(items);
}
