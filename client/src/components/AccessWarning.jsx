/** What giving access to a journal means. Shown wherever access is given. */
export default function AccessWarning() {
  return (
    <ul className="text-sm text-journal-800 leading-relaxed list-disc pl-5 space-y-2">
      <li>
        <strong className="font-medium text-journal-900">What you connect reads your entries in clear</strong>, and may send
        them to others, such as an AI provider. This app cannot see or stop that.
      </li>
      <li>
        An AI agent that also browses the web or sends messages can be tricked, by a text it reads, into passing your entries
        on. Prefer read-only access.
      </li>
      <li>Your recordings stay closed. Whatever is written or deleted this way can be undone in the settings.</li>
    </ul>
  );
}
