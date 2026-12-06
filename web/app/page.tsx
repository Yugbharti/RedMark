"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import GhostFibers from "@/components/GhostFibers";
import LaserFlow from "@/components/LaserFlow";
import TechText from "@/components/TechText";
import { useAuth } from "@/lib/auth-context";
import "./landing.css";

type ShowcaseTab = "diff" | "search" | "qa" | "folders";

const TABS: { id: ShowcaseTab; label: string }[] = [
  { id: "diff", label: "Clause Diffing" },
  { id: "search", label: "Hybrid Retrieval" },
  { id: "qa", label: "Grounded Synthesis" },
  { id: "folders", label: "Document Vault" },
];

const WORKFLOW_STEPS = [
  {
    num: "01 · INGEST & PARSE",
    title: "Structured Ingestion",
    desc: "Upload PDFs, contracts, and SOPs into department folders. Redmark extracts text, page numbers, and section headers while automatically incrementing version history.",
  },
  {
    num: "02 · DIFF & INDEX",
    title: "Revision Alignment",
    desc: "Each new upload is compared against its prior version to surface added, removed, or modified clauses, then chunked and indexed into pgvector and full-text tables.",
  },
  {
    num: "03 · HYBRID RETRIEVAL",
    title: "Dual-Signal Search",
    desc: "Queries run across active revisions using both semantic vector similarity and PostgreSQL full-text matching so defined terms, IDs, and concepts surface together.",
  },
  {
    num: "04 · VERIFY & CITE",
    title: "Auditable Answers",
    desc: "A LangGraph pipeline drafts responses strictly from retrieved passages with exact document, version, and page citations—refusing to guess when evidence is absent.",
  },
];

export default function LandingPage() {
  const showcaseRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<ShowcaseTab>("diff");
  const { user, loading } = useAuth();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="rm-landing">
      {/* Full-viewport GhostFibers background */}
      <div className="rm-bg-fibers" aria-hidden="true">
        <GhostFibers
          glowColor="#f43f5e"
          secondaryColor="#7c3aed"
          layers={3}
          twist={1.2}
          threads={72}
          fiberStyle="dots"
          depthOfField={0.85}
          hoverEffect="focus"
          intro={true}
          mouseInteraction={true}
          brightness={0.85}
          vignette={0.45}
        />
      </div>
      <div className="rm-bg-scrim" aria-hidden="true" />

      {/* LaserFlow starting from the very top of the page down onto the showcase card */}
      <div className="rm-laser-layer" aria-hidden="true">
        <LaserFlow
          surfaceRef={showcaseRef}
          beamPosition={0.78}
          color="#f43f5e"
          intensity={1.7}
          flare={1.5}
          spread={1.5}
          spill={1}
          fog={0.22}
          dust={1.5}
          intro={true}
          mouseInteraction={true}
        />
      </div>

      <div className="rm-shell">
        {/* Top Navbar */}
        <header className="rm-nav">
          <Link href="/" className="rm-brand" aria-label="redmark">
            <div style={{ width: 148, height: 42, position: "relative" }}>
              <TechText
                text="redmark"
                fontWeight={800}
                fontSize={150}
                align="left"
                reveal="letter"
                dashLength={4}
                dashGap={2}
                specks={15}
                labels={false}
                intro="none"
                introDuration={2}
                clickKick
                guides={false}
                color="#e92424"
                accentColor="#fb7185"
              />
            </div>
          </Link>

          <div className="rm-nav-right">
            <nav className="rm-nav-links" aria-label="Primary">
              <a href="#preview" className="rm-nav-link">
                What it does
              </a>
              <a href="#workflow" className="rm-nav-link">
                Workflow
              </a>
              <Link href="/library" className="rm-nav-link">
                Library
              </Link>
              <Link href="/search" className="rm-nav-link">
                Search
              </Link>
              <Link href="/ask" className="rm-nav-link">
                Ask
              </Link>
            </nav>

            <div className="rm-nav-actions">
              {mounted && !loading && user ? (
                <Link href="/library" className="rm-btn-ghost">
                  Hi, {user.name || user.email}
                </Link>
              ) : (
                <Link href="/login" className="rm-btn-ghost">
                  Sign in
                </Link>
              )}
              <Link href="/library" className="rm-btn-primary">
                Open Workspace
              </Link>
            </div>
          </div>
        </header>

        {/* Hero */}
        <section className="rm-hero">
          <h1 className="rm-h1">
            Structure every record.{" "}
            <span className="rm-h1-accent">Track every decision.</span>
          </h1>
          <p className="rm-subtitle">
            Redmark gives legal, compliance, and leadership teams a single
            source of truth to organize versioned agreements, audit clause
            changes before sign-off, and make decisions backed by verified
            citations.
          </p>
          <div className="rm-hero-cta">
            <Link href="/library" className="rm-btn-primary">
              Open Document Vault
            </Link>
            <Link href="/ask" className="rm-btn-ghost">
              Ask a Question
            </Link>
            <Link href="/search" className="rm-btn-ghost">
              Hybrid Search
            </Link>
          </div>
        </section>

        {/* LaserFlow Showcase */}
        <section id="preview" className="rm-laser-stage">
          <div ref={showcaseRef} className="rm-showcase-card">
            <div className="rm-showcase-top">
              <div className="rm-tabs" role="tablist" aria-label="Redmark capabilities">
                {TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`rm-tab${activeTab === tab.id ? " rm-tab--active" : ""}`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <span className="rm-doc-pill">Vendor_MSA_2026_v3.pdf · 3 revisions</span>
            </div>

            <div className="rm-showcase-body">
              {activeTab === "diff" && (
                <div>
                  <h3 className="rm-pane-title">Clause-Level Redline Comparison</h3>
                  <p className="rm-pane-desc">
                    Redmark aligns sections between approved revisions and highlights exact contractual deltas before execution.
                  </p>
                  <div className="rm-diff-grid">
                    <div className="rm-diff-box">
                      <span className="rm-diff-label">REVISION 2 · PRIOR APPROVED</span>
                      Either party may terminate for convenience upon{" "}
                      <span className="rm-del">thirty (30) days</span> prior written notice,
                      with aggregate liability capped at <span className="rm-del">6 months</span> of fees paid.
                    </div>
                    <div className="rm-diff-box">
                      <span className="rm-diff-label">REVISION 3 · ACTIVE</span>
                      Either party may terminate for convenience upon{" "}
                      <span className="rm-add">forty-five (45) days</span> prior written notice,
                      with aggregate liability capped at <span className="rm-add">12 months</span> of fees paid.
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "search" && (
                <div>
                  <h3 className="rm-pane-title">Hybrid Vector + Full-Text Retrieval</h3>
                  <p className="rm-pane-desc">
                    Combines pgvector semantic embeddings with PostgreSQL full-text ranking, scoped strictly to active document versions.
                  </p>
                  <div className="rm-hit-list">
                    <div className="rm-hit">
                      <div className="rm-hit-meta">
                        <span>Vendor_MSA_2026_v3.pdf · §8.2 Termination Notice</span>
                        <span>Hybrid Score 0.94</span>
                      </div>
                      <p className="rm-hit-text">
                        &ldquo;Either party may terminate for convenience upon forty-five (45) days prior written notice to the other party...&rdquo;
                      </p>
                    </div>
                    <div className="rm-hit">
                      <div className="rm-hit-meta">
                        <span>Data_Processing_Addendum_v2.pdf · §4.1 Breach SLA</span>
                        <span>Hybrid Score 0.89</span>
                      </div>
                      <p className="rm-hit-text">
                        &ldquo;Processor shall notify Controller without undue delay and within 24 hours of confirming any Personal Data Breach...&rdquo;
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "qa" && (
                <div>
                  <h3 className="rm-pane-title">Zero-Hallucination Grounded Synthesis</h3>
                  <p className="rm-pane-desc">
                    Answers are generated strictly from verified passages with clickable document, version, and page provenance.
                  </p>
                  <div className="rm-qa-box">
                    <div className="rm-qa-q">
                      &gt; What is our current vendor termination notice period and liability cap?
                    </div>
                    <p className="rm-qa-a">
                      Under the active agreement (v3), termination for convenience requires{" "}
                      <strong>45 days prior written notice</strong> (up from 30 days in v2),
                      and aggregate liability is capped at <strong>12 months of fees paid</strong>.
                    </p>
                    <div>
                      <span className="rm-cite">[1] Vendor_MSA_2026_v3.pdf · §8.2 (p. 11)</span>
                      <span className="rm-cite">[2] Vendor_MSA_2026_v3.pdf · §10.1 (p. 14)</span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "folders" && (
                <div>
                  <h3 className="rm-pane-title">Departmental Folder Vault</h3>
                  <p className="rm-pane-desc">
                    Organize corporate records by team, upload new versions in place, and scope search or Q&amp;A to specific folders.
                  </p>
                  <div className="rm-folder-grid">
                    <div className="rm-folder-card">
                      <div className="rm-folder-name">Legal &amp; Procurement</div>
                      <div className="rm-folder-meta">14 agreements · 38 revisions</div>
                    </div>
                    <div className="rm-folder-card">
                      <div className="rm-folder-name">Compliance &amp; SOC 2</div>
                      <div className="rm-folder-meta">9 policies · 21 revisions</div>
                    </div>
                    <div className="rm-folder-card">
                      <div className="rm-folder-name">IT &amp; Security SOPs</div>
                      <div className="rm-folder-meta">18 runbooks · 52 revisions</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* How Redmark Works */}
        <section id="workflow" className="rm-section">
          <div className="rm-section-head">
            <h2 className="rm-h2">How Redmark processes your documents</h2>
            <p className="rm-section-sub">
              An end-to-end pipeline engineered for version control, auditability, and grounded retrieval.
            </p>
          </div>
          <div className="rm-steps-grid">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className="rm-step-card">
                <span className="rm-step-num">{step.num}</span>
                <h3 className="rm-step-title">{step.title}</h3>
                <p className="rm-step-desc">{step.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Footer CTA */}
        <section className="rm-footer-cta">
          <div>
            <h2 className="rm-footer-title">Put Redmark to work on your document corpus</h2>
            <p className="rm-footer-sub">
              Upload policies or contracts into your vault, compare revisions, and query with verified citations.
            </p>
          </div>
          <div className="rm-hero-cta">
            <Link href="/library" className="rm-btn-primary">
              Open Document Vault
            </Link>
            <Link href="/ask" className="rm-btn-ghost">
              Run Grounded Q&amp;A
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
