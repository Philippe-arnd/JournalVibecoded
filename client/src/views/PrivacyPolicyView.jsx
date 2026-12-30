import { Link } from 'react-router-dom';
import { ArrowLeft, Shield } from 'lucide-react';
import { analyticsConfigured } from '../openlens';
import { SOURCE_URL, isHostedByMaintainer } from '../source';

function Section({ title, children }) {
  return (
    <section className="mt-10 space-y-4">
      <h2 className="text-xl font-bold text-journal-900">{title}</h2>
      {children}
    </section>
  );
}

const List = ({ children }) => <ul className="list-disc pl-5 space-y-2">{children}</ul>;
const Strong = ({ children }) => <strong className="font-semibold text-journal-900">{children}</strong>;
const External = ({ href, children }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="underline text-journal-900">{children}</a>
);

// What the app really does, in plain words. Keep it in step with openlens.js (browser and server),
// auth.ts, entryCrypto.ts, transcribe.ts and the backup schedule.
export default function PrivacyPolicyView({ hostname = window.location.hostname, analytics = analyticsConfigured }) {
  // Facts about hosting and commitments hold for the maintainer's own instance only.
  const hosted = isHostedByMaintainer(hostname);
  return (
    <div className="min-h-screen bg-journal-50 text-journal-900 font-sans p-6 md:p-12">
      <div className="max-w-3xl mx-auto bg-white p-8 md:p-16 rounded-2xl shadow-sm border border-journal-200">
        <Link to="/" className="inline-flex items-center gap-2 text-journal-500 hover:text-journal-900 mb-8 transition-colors">
          <ArrowLeft size={16} /> Back to Home
        </Link>

        <div className="flex items-center gap-3 mb-8">
          <Shield size={32} className="text-journal-accent" />
          <h1 className="text-3xl md:text-4xl font-serif font-bold text-journal-900">Privacy Policy</h1>
        </div>

        <div className="text-journal-800 leading-relaxed">
          <List>
            <li>Your journal is yours: take it with you at any time, recordings included.</li>
            <li>The app never sends it to an AI provider, never uses it for advertising, and never sells it. If you connect a tool of your own, that tool can read it.</li>
            <li>Usage statistics are anonymous, for everyone.</li>
          </List>

          <Section title="What is stored">
            <List>
              <li><Strong>Your account:</Strong> your email address, a name made from it, and your password in hashed form.</li>
              <li><Strong>Your sign-ins:</Strong> for each open session, its dates, IP address and browser name.</li>
              <li><Strong>Your journal:</Strong> the text of your entries, their dates, and the voice recordings you make.</li>
              <li><Strong>What you delete:</Strong> a deleted day, recordings included, can be brought back for 30 days, then is erased.</li>
              <li>
                <Strong>If you turn on external access:</Strong> the applications you connected, your tokens in hashed form,
                and for 90 days what was read or changed through them (dates, the name of the token and of the app) and the texts they replaced, encrypted
                like your entries, so that you can undo.
              </li>
              <li>
                <Strong>In your browser:</Strong> the sign-in cookies, your voice settings, the app&apos;s own
                files (with live dictation, a language pack too), and an encrypted copy of your timeline so that it opens at once. That copy is erased when you
                sign out. Nothing for tracking.
              </li>
            </List>
          </Section>

          <Section title="Who can read your journal">
            <List>
              <li>Entries and recordings are encrypted in the database and its backups. This protects them if a copy is stolen.</li>
              <li>
                The server holds the key and uses it to run the app. Whoever hosts an instance could therefore
                technically read them: this is <Strong>not</Strong> end-to-end encryption.
              </li>
              <li>
                {hosted
                  ? 'On this instance, the maintainer commits not to use the key to read anyone’s content. No admin page, script or log shows it.'
                  : 'The app has no admin page, script or log that shows them. Any further commitment is up to the person who hosts this instance.'}
              </li>
              <li>
                Voice notes are transcribed by a speech-to-text engine that runs on
                {hosted ? ' our own server' : ' a server chosen by the person who hosts this instance'}. The app
                sends them to no speech or AI company.
              </li>
              <li>
                With live dictation (Settings, off by default), your words are recognized on your own device
                instead. The recording is still stored with your entry, and the engine above transcribes it when
                your device cannot.
              </li>
            </List>
          </Section>

          <Section title="If you connect a tool">
            <List>
              <li>External access is off until you turn it on in the settings, and you can turn it off at any time.</li>
              <li>
                An app, a script or an AI agent that you connect reads your entries in clear and may send them to
                others, such as its AI provider. Its own privacy policy applies, not this one.
              </li>
              <li>It never gets your recordings, and cannot delete your account.</li>
            </List>
          </Section>

          <Section title="Usage statistics">
            {analytics ? (
              <>
                <p>
                  To see which features are useful and what breaks, the app sends events such as “entry saved”, pages
                  opened, errors and loading times to OpenLens, an open-source tool{hosted && ' that the maintainer hosts'}.
                </p>
                <List>
                  <li>No account id, email, name, journal text or recording.</li>
                  <li>The server also counts how often external access is used, without saying by whom.</li>
                  <li>No cookie, nothing kept in your browser, no screen recording.</li>
                  <li>
                    Your IP address and browser are used on arrival to find the country, the type of device, and an
                    identifier that changes every day. The address is then dropped, so visits cannot be linked from one
                    day to the next.
                  </li>
                  <li>Events are kept 400 days. Totals, where no one appears, are kept longer.</li>
                  <li>
                    <Strong>To object:</Strong> turn on “Do Not Track” or “Global Privacy Control” in your browser.
                    Nothing is sent then.
                  </li>
                </List>
              </>
            ) : (
              <p>This instance collects none.</p>
            )}
          </Section>

          <Section title="How long, and where">
            {hosted ? (
              <List>
                <li>Your account and journal are kept until you delete them.</li>
                <li>
                  The database is copied every night. The last 14 copies stay on the server. Each one is also sent to
                  object storage at Scaleway, where copies have no automatic end date for now: deleted data can remain in them.
                </li>
                <li>Emails (confirmation, password reset) go through an email provider.</li>
              </List>
            ) : (
              <p>This depends on the person who hosts this instance: ask them about backups, location and email.</p>
            )}
          </Section>

          <Section title="Your choices">
            <List>
              <li>
                <Strong>Take your data:</Strong> Settings, Your data, Export my journal. You get a ZIP file you can read
                without the app, and import here or on another server. It is not encrypted: keep it somewhere safe.
              </li>
              <li><Strong>Check for yourself:</Strong> the <External href={SOURCE_URL}>source code</External> is public.</li>
              <li>
                <Strong>Delete your account:</Strong> Settings, Your data, Delete my account. Everything goes at once,
                except the copies in backups described above.
              </li>
              <li>
                <Strong>Ask a question:</Strong>{' '}
                {hosted
                  ? <>open an <External href={`${SOURCE_URL}/issues`}>issue</External>. It is public: leave out personal details.</>
                  : 'contact the person who hosts this instance.'}
              </li>
            </List>
          </Section>
        </div>

        <div className="mt-12 pt-8 border-t border-journal-100 text-sm text-journal-500">
          Last Updated: December 2026
        </div>
      </div>
    </div>
  );
}
