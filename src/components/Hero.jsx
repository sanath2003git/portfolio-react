import { useState } from "react";
import { FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import PortalCanvas from "./PortalCanvas";

function Hero() {
  const [soundEnabled, setSoundEnabled] = useState(true);

  return (
    <section id="home" className="portal-host">
      <PortalCanvas soundEnabled={soundEnabled} />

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

        <div className="portal-controls">

          <button
            type="button"
            className={`portal-sound-toggle ${soundEnabled ? "active" : ""}`}
            onClick={() => setSoundEnabled((prev) => !prev)}
            aria-pressed={soundEnabled}
            aria-label={
              soundEnabled
                ? "Mute portal sound effects"
                : "Enable portal sound effects"
            }
          >
            {soundEnabled ? (
              <FaVolumeUp className="portal-sound-icon" aria-hidden="true" />
            ) : (
              <FaVolumeMute className="portal-sound-icon" aria-hidden="true" />
            )}
            <span>{soundEnabled ? "Sound: ON" : "Sound: OFF"}</span>
          </button>
        </div>

      </div>
    </section>
  );
}

export default Hero;