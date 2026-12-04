/**
 * Marketing landing page (added 2026-12-04) - what a brand-new visitor
 * sees before signing in or signing up, instead of going straight to the
 * bare AuthScreen form. See docs/ARCHITECTURE.md -> "Marketing landing
 * page" for the full reasoning, including why this deliberately has no
 * fake customer counts/logos/testimonials: this app has no real
 * customers yet, so unlike a real SaaS homepage's social-proof strip,
 * every claim here maps to something actually built and shipped in this
 * codebase - a "built differently" architecture section stands in for
 * social proof instead of fabricating any.
 *
 * Motion pass (2026-12-04): a Three.js particle/wireframe scene behind the
 * hero, plus IntersectionObserver-driven scroll reveals on every section
 * below it. The scene is purely decorative (aria-hidden, pointer-events:
 * none) and fails soft - no WebGL, no scene; reduced-motion, one static
 * frame instead of a render loop.
 */

import { useEffect, useRef, useState } from "react";

/** The hero's decorative backdrop - a drifting orange/purple particle field
 * plus one slow-rotating wireframe icosahedron, both on-brand and faint
 * enough to never fight the headline/CTA text sitting above it.
 *
 * `three` is dynamically imported (not a top-level `import`) so it lands
 * in its own chunk, loaded only when this component actually mounts -
 * i.e. only for a logged-out visitor on this marketing page, never added
 * to the main app bundle every signed-in user downloads on every route. */
function HeroScene() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let cleanup: (() => void) | undefined;

    import("three")
      .then((THREE) => {
        if (cancelled) return;

        let renderer: InstanceType<typeof THREE.WebGLRenderer> | null = null;
        try {
          renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        } catch {
          renderer = null;
        }
        if (!renderer) return; // no WebGL - fail soft, render nothing

        const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        const scene = new THREE.Scene();
        const VIEW_SIZE = 20;
        let aspect = Math.max(canvas.clientWidth, 1) / Math.max(canvas.clientHeight, 1);
        const camera = new THREE.OrthographicCamera(-VIEW_SIZE * aspect, VIEW_SIZE * aspect, VIEW_SIZE, -VIEW_SIZE, 0.1, 100);
        camera.position.z = 10;

        const PARTICLE_COUNT = 220;
        const positions = new Float32Array(PARTICLE_COUNT * 3);
        const velocities = new Float32Array(PARTICLE_COUNT * 2);
        const colors = new Float32Array(PARTICLE_COUNT * 3);
        const orange = new THREE.Color(0xf55809);
        const purple = new THREE.Color(0x9a57ff);
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          positions[i * 3] = (Math.random() * 2 - 1) * VIEW_SIZE * aspect;
          positions[i * 3 + 1] = (Math.random() * 2 - 1) * VIEW_SIZE;
          positions[i * 3 + 2] = 0;
          velocities[i * 2] = (Math.random() - 0.5) * 0.012;
          velocities[i * 2 + 1] = (Math.random() - 0.5) * 0.012;
          const c = i % 2 === 0 ? orange : purple;
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        const particleGeometry = new THREE.BufferGeometry();
        particleGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        particleGeometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        const particleMaterial = new THREE.PointsMaterial({
          size: 3,
          sizeAttenuation: false,
          vertexColors: true,
          transparent: true,
          opacity: 0.5,
        });
        const particles = new THREE.Points(particleGeometry, particleMaterial);
        scene.add(particles);

        const wireGeometry = new THREE.IcosahedronGeometry(11, 1);
        const wireMaterial = new THREE.MeshBasicMaterial({ color: 0x9a57ff, wireframe: true, transparent: true, opacity: 0.1 });
        const wireMesh = new THREE.Mesh(wireGeometry, wireMaterial);
        scene.add(wireMesh);

        function resize() {
          const width = canvas!.clientWidth;
          const height = canvas!.clientHeight;
          if (width === 0 || height === 0) return;
          aspect = width / height;
          camera.left = -VIEW_SIZE * aspect;
          camera.right = VIEW_SIZE * aspect;
          camera.top = VIEW_SIZE;
          camera.bottom = -VIEW_SIZE;
          camera.updateProjectionMatrix();
          renderer!.setPixelRatio(Math.min(window.devicePixelRatio, 2));
          renderer!.setSize(width, height, false);
        }
        resize();

        let frameId: number | null = null;
        let running = true;

        function renderFrame() {
          renderer!.render(scene, camera);
        }

        function animate() {
          if (!running) return;
          const posAttr = particleGeometry.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>;
          const boundX = VIEW_SIZE * aspect;
          for (let i = 0; i < PARTICLE_COUNT; i++) {
            let x = posAttr.getX(i) + velocities[i * 2];
            let y = posAttr.getY(i) + velocities[i * 2 + 1];
            if (x > boundX) x = -boundX;
            if (x < -boundX) x = boundX;
            if (y > VIEW_SIZE) y = -VIEW_SIZE;
            if (y < -VIEW_SIZE) y = VIEW_SIZE;
            posAttr.setX(i, x);
            posAttr.setY(i, y);
          }
          posAttr.needsUpdate = true;
          wireMesh.rotation.x += 0.0012;
          wireMesh.rotation.y += 0.0018;
          renderFrame();
          frameId = requestAnimationFrame(animate);
        }

        if (prefersReducedMotion) {
          renderFrame();
        } else {
          animate();
        }

        function handleVisibility() {
          if (document.hidden) {
            running = false;
            if (frameId !== null) cancelAnimationFrame(frameId);
          } else if (!prefersReducedMotion) {
            running = true;
            animate();
          }
        }
        document.addEventListener("visibilitychange", handleVisibility);

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            resize();
            if (prefersReducedMotion) renderFrame();
          });
          resizeObserver.observe(canvas);
        } else {
          window.addEventListener("resize", resize);
        }

        cleanup = () => {
          running = false;
          if (frameId !== null) cancelAnimationFrame(frameId);
          document.removeEventListener("visibilitychange", handleVisibility);
          if (resizeObserver) resizeObserver.disconnect();
          else window.removeEventListener("resize", resize);
          particleGeometry.dispose();
          particleMaterial.dispose();
          wireGeometry.dispose();
          wireMaterial.dispose();
          renderer!.dispose();
        };
        if (cancelled) cleanup();
      })
      .catch(() => {
        // three failed to load (offline, blocked CDN-less chunk, etc.) -
        // fail soft, the hero just has no animated backdrop.
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  return (
    <div className="landing-hero-scene" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}

/** Reveals its section once scrolled into view - defaults to visible
 * (never permanently hidden by a failed/unsupported observer): content
 * already in the viewport at mount, or any environment without a working
 * IntersectionObserver, is marked visible immediately. */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    if (node.getBoundingClientRect().top < window.innerHeight) {
      setVisible(true);
      return;
    }
    let observer: IntersectionObserver | null = null;
    try {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              setVisible(true);
              observer?.disconnect();
            }
          }
        },
        { threshold: 0.15 },
      );
      observer.observe(node);
    } catch {
      setVisible(true);
      return;
    }
    return () => observer?.disconnect();
  }, []);

  return { ref, visible };
}

const HUB_CARDS: { icon: string; name: string; bullets: [string, string] }[] = [
  {
    icon: "\u{1F9E9}",
    name: "Smart CRM",
    bullets: [
      "Custom properties, pipelines, and associations on every object - contacts, companies, deals, tickets, or anything you define.",
      "Live rollups, dedup tooling, CSV import/export, team-based permissions, a full audit log, and deal forecasting - all included.",
    ],
  },
  {
    icon: "\u{1F4E3}",
    name: "Marketing",
    bullets: [
      "Landing pages with custom themes and smart content, lead forms, email sequences and blasts, and lead scoring.",
      "SEO recommendations, A/B testing, a built-in blog, and NPS/CSAT surveys - no bolt-on tools required.",
    ],
  },
  {
    icon: "\u{1F4BC}",
    name: "Sales",
    bullets: [
      "Quotes with e-signature, a products catalog, and booking pages with automatic round-robin meeting assignment.",
      "Sales sequences, playbooks, and calling - built on the same records your whole team already works in.",
    ],
  },
  {
    icon: "\u{1F3A7}",
    name: "Service",
    bullets: [
      "A full help desk with ticket queues, automatic assignment rules, SLAs, and canned replies.",
      "A knowledge base, a live conversations inbox, and a customer portal - support that doesn't live in a separate tool.",
    ],
  },
  {
    icon: "\u{1F310}",
    name: "CMS & Pages",
    bullets: [
      "Build and host real pages with custom themes, smart/dynamic content blocks, and embeddable forms.",
      "The same SEO and A/B testing tools your marketing team already uses, applied directly to what you publish.",
    ],
  },
  {
    icon: "\u{2699}\u{FE0F}",
    name: "Operations & automation",
    bullets: [
      "A visual workflow builder - name it, pick a trigger, add actions - with sandboxed custom-code steps when you need them.",
      "A real REST API, signed webhooks, and private app tokens that connect to Zapier, Make.com, n8n, or anything else.",
    ],
  },
];

function NavBar({ onGetStarted, onLogin }: { onGetStarted: () => void; onLogin: () => void }) {
  return (
    <header className="landing-nav">
      <span className="landing-wordmark">Nova</span>
      <div className="landing-nav-actions">
        <button type="button" className="landing-btn-secondary" onClick={onLogin}>
          Log in
        </button>
        <button type="button" onClick={onGetStarted}>
          Get started free
        </button>
      </div>
    </header>
  );
}

export function LandingPage({ onGetStarted, onLogin }: { onGetStarted: () => void; onLogin: () => void }) {
  const aiSpotlight = useReveal<HTMLElement>();
  const hubGrid = useReveal<HTMLElement>();
  const builtDifferent = useReveal<HTMLElement>();
  const finalCta = useReveal<HTMLElement>();

  return (
    <div className="landing-page">
      <NavBar onGetStarted={onGetStarted} onLogin={onLogin} />

      <section className="landing-hero">
        <HeroScene />
        <div className="landing-hero-content">
          <span className="landing-eyebrow">AI-Native CRM Platform</span>
          <h1 className="landing-hero-title">Run your whole business on one CRM that actually keeps up.</h1>
          <p className="landing-hero-subtitle">
            Marketing, sales, service, a website, and automation - on one generic, fully customizable data model, with an
            AI assistant built in from day one, not bolted on.
          </p>
          <div className="landing-cta-row">
            <button type="button" onClick={onGetStarted}>
              Get started free
            </button>
            <button type="button" className="landing-btn-secondary" onClick={onLogin}>
              Log in
            </button>
          </div>
        </div>
      </section>

      <section ref={aiSpotlight.ref} className={`landing-ai-spotlight landing-reveal${aiSpotlight.visible ? " is-visible" : ""}`}>
        <div className="landing-ai-copy">
          <span className="landing-eyebrow landing-eyebrow-purple">Built-in AI Assistant</span>
          <h2>Tell it what you want done. It does it.</h2>
          <p>
            Nova's assistant lives right inside your CRM and can take real action on your records - not just answer
            questions about them. Create records, update properties, and more, in plain English.
          </p>
        </div>
        <div className="landing-ai-chat-mock" aria-hidden="true">
          <div className="landing-chat-bubble landing-chat-user">create 5 test contacts</div>
          <div className="landing-chat-bubble landing-chat-agent">
            Done - created 5 contacts. Want me to add them to a list or assign an owner?
          </div>
        </div>
      </section>

      <section ref={hubGrid.ref} className={`landing-hub-grid-section landing-reveal${hubGrid.visible ? " is-visible" : ""}`}>
        <h2 className="landing-section-title">Everything a growing team needs, in one place.</h2>
        <div className="landing-hub-grid">
          {HUB_CARDS.map((hub) => (
            <div key={hub.name} className="landing-hub-card">
              <span className="landing-hub-icon" aria-hidden="true">
                {hub.icon}
              </span>
              <strong>{hub.name}</strong>
              <ul>
                {hub.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section
        ref={builtDifferent.ref}
        className={`landing-built-different landing-reveal${builtDifferent.visible ? " is-visible" : ""}`}
      >
        <h2 className="landing-section-title">Built differently, from the ground up.</h2>
        <p>
          Most CRMs treat custom objects and custom fields as an upsell. In Nova, every object - Contacts, Companies,
          Deals, Tickets, or anything you create yourself - runs on the exact same engine: the same properties,
          pipelines, associations, permissions, and workflow triggers. There's no "custom object add-on" and no
          enterprise tier gating how far you can shape your own data. It's generic and tenant-definable from the
          first day you sign up.
        </p>
      </section>

      <section ref={finalCta.ref} className={`landing-final-cta landing-reveal${finalCta.visible ? " is-visible" : ""}`}>
        <h2>Get started - free.</h2>
        <button type="button" onClick={onGetStarted}>
          Get started free
        </button>
      </section>

      <footer className="landing-footer">
        <span className="landing-wordmark">Nova</span>
        <span className="landing-footer-tagline">One CRM. Every team. Built to keep up.</span>
        <span className="landing-footer-copyright">&copy; {new Date().getFullYear()} Nova.</span>
      </footer>
    </div>
  );
}
