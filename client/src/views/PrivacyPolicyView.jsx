import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Shield } from 'lucide-react';

export default function PrivacyPolicyView() {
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
        
        <div className="prose prose-journal max-w-none text-journal-800/80">
            <p className="text-lg leading-relaxed mb-6">
                Your privacy is our top priority. This document outlines how Journal App collects, uses, and protects your data.
            </p>

            <h2 className="text-xl font-bold text-journal-900 mt-8 mb-4">1. Data Collection</h2>
            <p className="mb-4">
                We only collect the data necessary to provide you with the journaling service. This includes:
            </p>
            <ul className="list-disc pl-5 mb-6 space-y-2">
                <li>Account information (email address)</li>
                <li>Journal entries (text content)</li>
                <li>Voice recordings you choose to attach to an entry</li>
                <li>Usage statistics (feature usage, errors, performance), never the content of your entries</li>
            </ul>

            <h2 className="text-xl font-bold text-journal-900 mt-8 mb-4">2. Data Usage</h2>
            <p className="mb-4">
                We use your data strictly to:
            </p>
            <ul className="list-disc pl-5 mb-6 space-y-2">
                <li>Store and retrieve your journal entries across devices.</li>
                <li>Transcribe your voice notes. Transcription runs on our own server: your recordings are never sent to a third-party speech or AI service.</li>
                <li>Improve application performance and reliability.</li>
            </ul>

            <h2 className="text-xl font-bold text-journal-900 mt-8 mb-4">3. Data Security</h2>
            <p className="mb-4">
                All data is encrypted in transit (HTTPS). Entry text and voice recordings are encrypted at rest on the server (AES-256-GCM) with a key that never reaches the browser. The service is self-hosted; usage analytics are self-hosted too and never include what you write. We do not sell your personal data to third parties.
            </p>

            <h2 className="text-xl font-bold text-journal-900 mt-8 mb-4">4. Your Rights</h2>
            <p className="mb-4">
                You can take a copy of your whole journal at any time, recordings included: open Settings, then "Your data", then "Export my journal". You get a ZIP file you can read without the app, and import here or on another server. That file is not encrypted, so keep it somewhere safe.
            </p>
            <p className="mb-6">
                You can also request deletion of your account and all associated data at any time.
            </p>

             <h2 className="text-xl font-bold text-journal-900 mt-8 mb-4">5. Contact Us</h2>
             <p>
                If you have any questions about this policy, please contact us via our GitHub repository.
             </p>
        </div>
        
        <div className="mt-12 pt-8 border-t border-journal-100 text-sm text-journal-500">
            Last Updated: December 2026
        </div>
      </div>
    </div>
  );
}
