import PortalCanvas from "./PortalCanvas";

function Hero() {
  return (
    <section id="home" className="portal-host">
      <PortalCanvas />

      <div className="hero-content">

        <h1>
          C S Sanath Sreekumar
        </h1>

        <p>
          React Developer | Python Developer | MCA Student
        </p>

        <div className="hero-buttons">
          <a href="#projects" className="btn-primary">
            View Projects
          </a>

          <a href="/resume.pdf" className="btn-secondary">
            Download Resume
          </a>
        </div>

        <div className="portal-hint" aria-hidden="true">
          <span className="portal-hint-dot" />
          <span>Drag across the hero to open an energy portal</span>
        </div>

      </div>
    </section>
  );
}

export default Hero;