// An entry section, between its stored HTML and the editor's document (ProseMirror).
//
// The HTML keeps the shape it always had, so older bundles, the server (`entries/html.ts`), the
// export and the timeline read it unchanged: a first line without a tag, then one <div> per line,
// <b> for bold, and list items holding their text directly.
import { DOMParser, DOMSerializer, Schema } from 'prosemirror-model';
import { marks, nodes } from 'prosemirror-schema-basic';
import { bulletList, listItem, orderedList } from 'prosemirror-schema-list';

const BLOCK = 'address, article, aside, blockquote, dd, div, dl, dt, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, tbody, td, tfoot, th, thead, tr, ul';
const isBlock = (node) => node?.nodeType === 1 && node.matches(BLOCK);
// A <div> around other blocks is only a wrapper: read as a line, it would add an empty one.
const line = (tag) => ({ tag, getAttrs: (el) => (el.querySelector(BLOCK) ? false : null) });

export const schema = new Schema({
  nodes: {
    doc: nodes.doc,
    paragraph: {
      ...nodes.paragraph,
      parseDOM: ['p', 'div', 'td', 'th', 'dt', 'dd'].map(line),
      toDOM: () => ['div', 0],
    },
    blockquote: nodes.blockquote,
    horizontal_rule: nodes.horizontal_rule,
    heading: nodes.heading,
    code_block: nodes.code_block,
    ordered_list: { ...orderedList, content: 'list_item+', group: 'block' },
    bullet_list: { ...bulletList, content: 'list_item+', group: 'block' },
    list_item: { ...listItem, content: 'paragraph block*' },
    text: nodes.text,
    image: nodes.image,
    hard_break: nodes.hard_break,
  },
  marks: {
    link: marks.link,
    em: { ...marks.em, toDOM: () => ['i', 0] },
    strong: { ...marks.strong, toDOM: () => ['b', 0] },
    underline: { parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }], toDOM: () => ['u', 0] },
    strike: {
      parseDOM: [{ tag: 's' }, { tag: 'strike' }, { tag: 'del' }, { style: 'text-decoration=line-through' }],
      toDOM: () => ['s', 0],
    },
    code: marks.code,
  },
});

const parser = DOMParser.fromSchema(schema);
const serializer = DOMSerializer.fromSchema(schema);

/** Sanitized HTML -> document. */
export function toDocument(html) {
  const body = new window.DOMParser().parseFromString(html, 'text/html').body;
  // A <br> that ends a line only holds it open: as a character it would be a second line.
  for (const br of body.querySelectorAll('br')) {
    const { previousSibling: before, nextSibling: after } = br;
    if (after && !isBlock(after)) continue;
    const alone = !before || isBlock(before);
    if (alone && after) br.replaceWith(document.createElement('div'));
    else br.remove();
  }
  return parser.parse(body);
}

/** Document -> HTML to save; '' when there is nothing in it. */
export function toHtml(doc) {
  if (isEmpty(doc)) return '';
  const root = document.createElement('div');
  root.append(serializer.serializeFragment(doc.content));
  for (const block of root.querySelectorAll('div, h1, h2, h3, h4, h5, h6')) {
    if (!block.hasChildNodes()) block.append(document.createElement('br'));
  }
  const unwrap = (block) => block.replaceWith(...block.childNodes);
  root.querySelectorAll('li > div:first-child').forEach(unwrap);
  if (doc.firstChild.type === schema.nodes.paragraph && doc.firstChild.content.size) unwrap(root.firstChild);
  return root.innerHTML;
}

/** One line with nothing in it. An empty list is not empty: its bullet is drawn. */
export const isEmpty = (doc) =>
  doc.childCount === 1 && doc.firstChild.type === schema.nodes.paragraph && !doc.firstChild.content.size;
