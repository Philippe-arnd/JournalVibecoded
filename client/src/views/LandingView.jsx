import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Sparkles, Feather, Lock, Layout, Code2, Calendar, ChevronDown, Mic, Smartphone, Plug, ShieldCheck, Flame, Settings, List, Plus, Play } from 'lucide-react';
import Logo from '../components/Logo';
import { SOURCE_URL, isHostedByMaintainer } from '../source';

// Animation Variants
const fadeInUp = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6 } }
};

const staggerContainer = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.2
    }
  }
};

export default function LandingView() {
  return (
    <div className="min-h-screen bg-journal-50 text-journal-900 font-sans selection:bg-journal-accent/20 overflow-x-hidden">
      
      {/* Navigation */}
      <motion.nav 
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="fixed top-0 w-full bg-journal-50/80 backdrop-blur-md z-50 border-b border-journal-200"
      >
        <div className="max-w-6xl mx-auto px-6 h-16 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <Logo size={28} />
            <span className="font-serif font-bold text-xl tracking-tight text-journal-900">Journal.</span>
          </div>
          <div className="flex gap-4 items-center">
            <Link to="/login" className="text-journal-800 hover:text-journal-900 font-medium text-sm transition-colors">
              Log in
            </Link>
            <Link 
              to="/signup" 
              className="bg-journal-900 text-white px-5 py-2 rounded-full text-sm font-medium hover:bg-black transition-transform hover:scale-105"
            >
              Get Started
            </Link>
          </div>
        </div>
      </motion.nav>

      {/* Hero Section */}
      <main className="pt-32 pb-20 px-6 relative overflow-hidden">
         {/* Simple background blobs */}
         <div className="absolute top-20 left-10 w-64 h-64 bg-green-100/50 rounded-full blur-3xl -z-10 animate-pulse" style={{ animationDuration: '4s' }}></div>
         <div className="absolute top-40 right-10 w-72 h-72 bg-orange-100/50 rounded-full blur-3xl -z-10 animate-pulse" style={{ animationDuration: '5s' }}></div>

        <div className="max-w-5xl mx-auto text-center relative z-10">
          
          <motion.div 
            initial="hidden"
            animate="visible"
            variants={staggerContainer}
            className="flex flex-col items-center"
          >
            <motion.div variants={fadeInUp} className="inline-flex items-center gap-2 bg-white border border-journal-200 px-4 py-1.5 rounded-full text-sm text-journal-800 mb-8 shadow-sm hover:shadow-md transition-shadow">
              <Sparkles size={14} className="text-journal-accent" />
              <span className="font-medium">Now with voice dictation</span>
            </motion.div>

            <motion.h1 variants={fadeInUp} className="text-5xl md:text-7xl font-serif font-bold mb-8 leading-[1.1] tracking-tight text-journal-900">
              Your mind, <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-journal-accent to-orange-600">
                clearer than ever.
              </span>
            </motion.h1>
            
            <motion.p variants={fadeInUp} className="text-xl text-journal-800/80 max-w-2xl mx-auto mb-10 leading-relaxed">
              Stop staring at a blank page. A guided 4-step flow helps you reflect, learn, and grow in under 5 minutes a day. Type it, or just say it.
            </motion.p>

            <motion.div variants={fadeInUp} className="flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto">
              <Link 
                to="/signup" 
                className="flex items-center gap-2 bg-journal-accent text-white px-8 py-4 rounded-xl font-medium text-lg hover:brightness-110 transition-all shadow-lg shadow-journal-accent/20 w-full sm:w-auto justify-center"
              >
                Start Writing Free <ArrowRight size={20} />
              </Link>
              <Link 
                to="/login"
                className="flex items-center gap-2 bg-white border border-journal-200 text-journal-900 px-8 py-4 rounded-xl font-medium text-lg hover:bg-journal-100 transition-colors w-full sm:w-auto justify-center"
              >
                Sign In
              </Link>
            </motion.div>
          </motion.div>

          {/* App Preview Mockup - Timeline Style */}
          <motion.div 
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.8, delay: 0.2 }}
            className="mt-20 relative mx-auto max-w-4xl"
          >
            <div className="absolute -inset-1 bg-gradient-to-r from-journal-accent to-purple-600 rounded-2xl blur opacity-20"></div>
            <div className="relative bg-white border border-journal-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-left">
              
              {/* Mock Browser Header */}
              <div className="h-10 bg-journal-50 border-b border-journal-200 flex items-center px-4 justify-between">
                <div className="flex gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-400"></div>
                  <div className="w-3 h-3 rounded-full bg-yellow-400"></div>
                  <div className="w-3 h-3 rounded-full bg-green-400"></div>
                </div>
                <div className="h-5 w-64 bg-white border border-journal-200 rounded flex items-center justify-center text-[10px] text-journal-800/50 font-mono">
                    journal.app/timeline
                </div>
                <div className="w-4"></div>
              </div>

              {/* Mock Application Interface: static replica of HomeView's timeline */}
              <TimelinePreview />
            </div>
          </motion.div>

        </div>
      </main>

      {/* Value Proposition / Features */}
      <section className="py-24 bg-white border-y border-journal-200 relative overflow-hidden">
         <div className="absolute top-1/2 left-0 w-96 h-96 bg-journal-100/50 rounded-full blur-3xl -translate-y-1/2 -translate-x-1/2 opacity-50"></div>
        <div className="max-w-6xl mx-auto px-6 relative z-10">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-4xl font-serif font-bold text-journal-900 mb-4">
              More than just a diary.
            </h2>
            <p className="text-lg text-journal-800/70 max-w-2xl mx-auto">
              Structured reflection that fits in your day, on a phone or a desktop, without giving your thoughts away.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <FeatureCard 
              icon={<Layout className="text-journal-accent" />}
              title="Guided 4-Step Flow"
              desc="Professional, Personal, Learning, and Gratitude. Capture what matters in minutes, with a few short ideas to start from."
            />
            <FeatureCard 
              icon={<Mic className="text-purple-500" />}
              title="Speak Instead of Typing"
              desc="Dictate each section. The text appears while you speak, recognized on your own device, and the recording stays with your entry so you can listen to it again."
            />
            <FeatureCard 
              icon={<Lock className="text-teal-600" />}
              title="Encrypted at Rest"
              desc="Entries and recordings are encrypted in the database and its backups. The server holds the key to run the app, so this is not end-to-end encryption."
            />
            <FeatureCard 
              icon={<Calendar className="text-orange-500" />}
              title="Timeline & Streaks"
              desc="Scroll back through past days, jump to any date on the calendar, and keep your streak going."
            />
            <FeatureCard 
              icon={<Smartphone className="text-blue-500" />}
              title="Works Like an App"
              desc="Install it on your phone or desktop. It opens instantly, saves as you go, and your timeline loads even with a weak connection."
            />
            <FeatureCard 
              icon={<Plug className="text-amber-500" />}
              title="Connect Your Own Tools"
              desc="If you choose to, let your AI assistant, a script or another app read your journal or add to it. Off by default, cut off in one click, and what they write can be undone."
            />
          </div>
        </div>
      </section>

      {/* How it Works / The Flow */}
      <section className="py-24 bg-journal-50">
        <div className="max-w-6xl mx-auto px-6">
            <div className="flex flex-col md:flex-row items-center gap-16">
                <div className="flex-1 space-y-8">
                    <h2 className="text-3xl md:text-4xl font-serif font-bold text-journal-900 leading-tight">
                        Turn chaos into clarity <br/> in 5 minutes a day.
                    </h2>
                    <p className="text-lg text-journal-800/80">
                        Most journaling apps leave you staring at a blank screen. We guide you through four specific sections to ensure a balanced reflection.
                    </p>
                    
                    <div className="space-y-6">
                        <StepItem number="1" title="Professional Recap" desc="What did you achieve? What blocked you?" />
                        <StepItem number="2" title="Personal Wins" desc="How did you recharge? Who did you connect with?" />
                        <StepItem number="3" title="Learning" desc="One thing you learned today." />
                        <StepItem number="4" title="Gratitude" desc="Three things that brought you joy." />
                    </div>
                </div>
                
                <div className="flex-1 bg-white p-8 rounded-3xl border border-journal-200 shadow-xl rotate-1 hover:rotate-0 transition-transform duration-500">
                    <div className="space-y-6">
                        <div className="flex items-center gap-4 border-b border-journal-100 pb-4">
                            <div className="w-10 h-10 bg-journal-100 rounded-full flex items-center justify-center text-journal-500">
                                <Feather size={20} />
                            </div>
                            <div>
                                <h4 className="font-serif font-bold text-journal-900">Today's Entry</h4>
                                <p className="text-xs text-journal-800/60">{new Date().toLocaleDateString()}</p>
                            </div>
                        </div>
                        <div className="space-y-2">
                            <p className="text-sm font-bold text-journal-900 uppercase tracking-wider">Professional</p>
                            <p className="text-journal-800/80 italic">"Finally shipped the new landing page design..."</p>
                        </div>
                        <div className="space-y-2">
                            <p className="text-sm font-bold text-journal-900 uppercase tracking-wider">Gratitude</p>
                            <ul className="text-journal-800/80 space-y-1 list-disc list-inside">
                                <li>Morning coffee</li>
                                <li>Team support</li>
                                <li>Walking the dog</li>
                            </ul>
                        </div>
                        <div className="mt-6 bg-journal-50 p-4 rounded-xl border border-journal-200">
                             <div className="flex items-center gap-2 mb-2 text-journal-accent">
                                <Mic size={16} />
                                <span className="text-xs font-bold uppercase">Dictated</span>
                            </div>
                            <p className="text-sm text-journal-800">
                                "Learned that a quick sketch on paper saves an hour of back and forth..."
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
      </section>

      {/* Privacy by design */}
      <section className="py-24 bg-white border-t border-journal-200">
        <div className="max-w-4xl mx-auto px-6">
           <div className="text-center mb-12">
              <ShieldCheck className="w-10 h-10 text-teal-600 mx-auto mb-4" />
              <h2 className="text-3xl md:text-4xl font-serif font-bold text-journal-900 mb-4">
                Private by design.
              </h2>
              <p className="text-lg text-journal-800/70 max-w-2xl mx-auto">
                A journal only works if you can be honest in it. So your words stay where they belong.
              </p>
           </div>
           <div className="grid sm:grid-cols-2 gap-6 text-left">
              <PrivacyPoint title="Self-hosted" desc="The app, the database, and the speech-to-text engine all run on our own server." />
              <PrivacyPoint title="No AI training, no resale" desc="The app never sends your entries or recordings to an AI provider, and they are never sold. Only a tool you connect yourself can read them." />
              <PrivacyPoint title="Encrypted where it's stored" desc={`A stolen copy of the database or of a backup cannot be read.${isHostedByMaintainer() ? ' The maintainer commits never to use the key to read your journal.' : ''}`} />
              <PrivacyPoint title="Anonymous statistics" desc="No cookie, no screen recording, no account id. They tell which features are useful, never who uses them." />
              <PrivacyPoint title="Yours to take away" desc="Export your whole journal, recordings included, as files you can open without the app. Import them here or on another server. Delete your account whenever you like." />
              <PrivacyPoint title="Open source" desc="Every line of the app is on GitHub, so you can check all of the above." />
           </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-24 bg-journal-900 text-white relative overflow-hidden">
        {/* Abstract Background Shapes */}
        <div className="absolute top-0 right-0 w-64 h-64 bg-journal-accent/10 rounded-full blur-3xl transform translate-x-1/2 -translate-y-1/2"></div>
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-teal-500/10 rounded-full blur-3xl transform -translate-x-1/2 translate-y-1/2"></div>

        <div className="max-w-4xl mx-auto px-6 text-center relative z-10">
          <Feather className="w-12 h-12 text-journal-accent mx-auto mb-6" />
          <h2 className="text-4xl md:text-5xl font-serif font-bold mb-6">
            Start your habit today.
          </h2>
          <p className="text-xl text-gray-300 mb-10 max-w-2xl mx-auto">
            Five minutes tonight is enough to start. Write it or say it, and see your days add up.
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-4">
             <Link 
                to="/signup" 
                className="bg-journal-accent text-white px-10 py-4 rounded-full font-bold text-lg hover:brightness-110 transition-all shadow-lg shadow-journal-accent/30"
              >
                Get Started for Free
              </Link>
          </div>
          <p className="mt-6 text-sm text-gray-400">Free • Open source • No ads</p>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-journal-50 border-t border-journal-200 py-12">
        <div className="max-w-6xl mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-6">
           <div className="flex items-center gap-2">
            <Logo size={24} />
            <span className="font-serif font-bold text-journal-900">Journal.</span>
          </div>
          
          <div className="flex items-center gap-4">
             <p className="text-journal-800/60 text-sm">
               &copy; {new Date().getFullYear()} Journal App. Built with Vibe Coding.
             </p>
             <a 
                href={SOURCE_URL}
                target="_blank" 
                rel="noopener noreferrer"
                className="text-journal-800/60 hover:text-journal-900 transition-colors"
                aria-label="GitHub Repository"
             >
                <Code2 size={20} />
             </a>
          </div>

          <div className="flex gap-6 text-sm font-medium text-journal-800/80">
            <Link to="/privacy" className="hover:text-journal-900">Privacy</Link>
            <Link to="/terms" className="hover:text-journal-900">Terms</Link>
            <a href={`${SOURCE_URL}/issues`} target="_blank" rel="noopener noreferrer" className="hover:text-journal-900">Contact</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

// Helper Component for Feature Cards
function FeatureCard({ icon, title, desc }) {
  return (
    <motion.div 
      whileHover={{ y: -5 }}
      className="bg-journal-50 p-8 rounded-2xl border border-journal-200 hover:border-journal-300 transition-colors"
    >
      <div className="mb-6 bg-white w-14 h-14 rounded-xl flex items-center justify-center shadow-sm border border-journal-100">
        {icon}
      </div>
      <h3 className="text-xl font-serif font-bold mb-3 text-journal-900">{title}</h3>
      <p className="text-journal-800/70 leading-relaxed">{desc}</p>
    </motion.div>
  );
}

// Helper Component for Step Items
function StepItem({ number, title, desc }) {
    return (
        <div className="flex gap-4">
            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-journal-200 text-journal-900 font-bold flex items-center justify-center text-sm">
                {number}
            </div>
            <div>
                <h3 className="font-bold text-journal-900 text-lg">{title}</h3>
                <p className="text-journal-800/70">{desc}</p>
            </div>
        </div>
    )
}

// Helper Component for the privacy points
function PrivacyPoint({ title, desc }) {
    return (
        <div className="bg-journal-50 p-6 rounded-2xl border border-journal-200">
            <h3 className="font-bold text-journal-900 mb-2">{title}</h3>
            <p className="text-journal-800/70 leading-relaxed">{desc}</p>
        </div>
    )
}

// Static replica of the app's timeline view (HomeView > TimelineView), shown in
// the hero. Markup mirrors the real component's classes so the preview stays
// faithful; keep the two in sync when the timeline UI changes.
// 12-day streak ending Thursday Jan 22: Jan 11 -> Jan 22, grouped by week like the app.
const PREVIEW_WEEKS = [
  { label: 'Jan 19 - Jan 25', count: 4, days: [[22, 'Thursday'], [21, 'Wednesday'], [20, 'Tuesday'], [19, 'Monday']] },
  { label: 'Jan 12 - Jan 18', count: 7, days: [[18, 'Sunday'], [17, 'Saturday'], [16, 'Friday']] },
];

const PREVIEW_SECTIONS = [
  ['Professional', 'Planning meeting went much better than expected. We finally agreed on the Q1 scope.', true],
  ['Personal', 'Long walk this morning before work, then dinner with Léa.', false],
  ['Learning', 'A quick sketch on paper saves an hour of back and forth.', false],
  ['Gratitude', <ul key="g"><li>Morning coffee</li><li>Team support</li><li>Walking the dog</li></ul>, false],
];

function TimelinePreview() {
  return (
    <div className="relative bg-journal-50 h-[560px] md:h-[640px] overflow-hidden" aria-hidden="true">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="px-5 md:px-6 pt-6 md:pt-8 pb-6 flex justify-between items-start">
          <div>
            <div className="flex items-center gap-3">
              <Logo size={28} />
              <span className="text-2xl md:text-3xl font-serif font-medium text-journal-900">My Journal</span>
            </div>
            <div className="flex items-center gap-2 mt-2">
              <p className="text-journal-500 text-sm md:text-base font-light whitespace-nowrap">Consistency is the key.</p>
              <div className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1 rounded-full border shadow-sm whitespace-nowrap bg-orange-100 text-orange-600 border-orange-200">
                <Flame size={16} fill="currentColor" strokeWidth={1} />
                <span className="text-sm font-bold">12 Days</span>
              </div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-1 text-journal-400">
            <div className="p-2"><Calendar size={22} strokeWidth={1.5} /></div>
            <div className="p-2"><Settings size={22} strokeWidth={1.5} /></div>
          </div>
        </div>

        {/* View switcher */}
        <div className="px-6 mb-8 flex justify-center">
          <div className="bg-white/90 p-1 rounded-2xl shadow-sm border border-journal-100 flex gap-1">
            <div className="px-5 py-2 rounded-xl flex items-center gap-2 text-sm font-medium bg-journal-900 text-white shadow-md">
              <List size={16} strokeWidth={2} /> Timeline
            </div>
            <div className="px-5 py-2 rounded-xl flex items-center gap-2 text-sm font-medium text-journal-500">
              <Sparkles size={16} strokeWidth={2} /> Insights
            </div>
          </div>
        </div>

        {/* Timeline */}
        <div className="px-4 md:px-6">
          <div className="max-w-xl mx-auto relative">
            <div className="absolute left-1/2 top-0 bottom-0 w-px bg-journal-200/60 -translate-x-1/2" />
            <div className="space-y-8 relative z-10">
              <div className="flex justify-center">
                <div className="bg-journal-900 text-white w-14 h-14 rounded-full shadow-xl shadow-journal-900/20 flex items-center justify-center border-[3px] border-journal-50">
                  <Plus size={28} strokeWidth={1.5} />
                </div>
              </div>

              {PREVIEW_WEEKS.map((week, wi) => (
                <div key={week.label}>
                  <div className="flex justify-center mb-5">
                    <div className="bg-journal-50 border border-journal-200 px-4 py-1.5 rounded-full flex items-center gap-3 shadow-sm">
                      <span className="text-xs font-bold text-journal-400 uppercase tracking-widest">{week.label}</span>
                      <span className="w-px h-3 bg-journal-200" />
                      <span className="text-[10px] font-bold bg-white text-journal-900 px-2 py-0.5 rounded-full border border-journal-100">
                        {week.count} Entries
                      </span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {week.days.map(([day, weekday], di) => (
                      <PreviewCard key={day} day={day} weekday={weekday} expanded={wi === 0 && di === 0} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Fade out: the timeline keeps going */}
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-journal-50 to-transparent pointer-events-none" />
    </div>
  );
}

function PreviewCard({ day, weekday, expanded }) {
  return (
    <div className={`w-full bg-white rounded-2xl border border-journal-100 shadow-sm overflow-hidden ${expanded ? 'ring-1 ring-journal-900/5' : ''}`}>
      <div className="p-4 md:p-5 flex justify-between items-center">
        <div className="flex items-center gap-4">
          <div className="flex flex-col items-center justify-center w-12 h-12 bg-journal-50 rounded-xl border border-journal-100 text-journal-900">
            <span className="text-[10px] font-bold uppercase text-journal-400 leading-none mb-0.5">Jan</span>
            <span className="text-lg font-serif font-bold leading-none">{day}</span>
          </div>
          <h3 className="font-serif font-medium text-lg text-journal-900">{weekday}</h3>
        </div>
        <div className={`w-8 h-8 rounded-full flex items-center justify-center ${expanded ? 'rotate-180 text-journal-900 bg-journal-50' : 'text-journal-300'}`}>
          <ChevronDown size={20} strokeWidth={1.5} />
        </div>
      </div>
      {expanded && (
        <div className="border-t border-journal-50 p-5 md:p-6 space-y-5">
          {PREVIEW_SECTIONS.map(([title, content, hasAudio]) => (
            <div key={title}>
              <h4 className="text-[10px] font-bold text-journal-400 uppercase mb-1.5 tracking-widest flex items-center gap-1.5">
                {title}
                {hasAudio && (
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full text-journal-300">
                    <Play size={9} className="fill-current translate-x-[0.5px]" />
                  </span>
                )}
              </h4>
              <div className="text-journal-700 leading-relaxed text-sm md:text-base [&_ul]:list-disc [&_ul]:pl-5">
                {content}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
