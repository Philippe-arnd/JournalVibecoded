import DOMPurify from 'dompurify';

/** A section's HTML, made safe. */
export default function EntryText({ html }) {
  if (!html) return <p className="italic text-journal-500">Empty</p>;
  return (
    <div
      className="text-journal-800 leading-relaxed break-words [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }}
    />
  );
}
