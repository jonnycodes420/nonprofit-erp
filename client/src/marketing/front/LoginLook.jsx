// LANDING-6 item 8 · the look of /login: full-screen photos crossfading every 5 seconds, each
// drifting in slightly, darkened toward the edges; "Welcome back." in the serif with gold italics;
// a frosted dark glass card for the form; "No account? Book a conversation" under it. The only
// chrome is Steward's logo, linking home. This is a look only: LoginPage.jsx keeps every line
// of sign-in, reset, two-factor, ?next=, lockouts and every message.
import { useEffect, useState } from "react";
import { StewardLogo } from "../../components/StewardLogo";   // LOGO-1
import { Link } from "react-router-dom";
import { Pic } from "./pics";
import "./login.css";

const BGS = ["paint", "glass", "meadow", "service"];
const EVERY_MS = 5000;
const still = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function LoginLook({ children, below }) {
  const [on, setOn] = useState(0);
  useEffect(() => {
    if (still()) return undefined;
    const t = setInterval(() => setOn(i => (i + 1) % BGS.length), EVERY_MS);
    return () => clearInterval(t);
  }, []);
  return <div className="lgx" data-login-look>
    <div className="lg-bgs" aria-hidden="true">{BGS.map((k, i) => <Pic key={k} k={k} eager={i === 0} className={i === on ? "on" : undefined} />)}</div>
    <header className="lg-top"><Link to="/" aria-label="Steward home"><StewardLogo on="dark" height={40} alt="" /></Link></header>
    <main className="lg-main">
      <div className="lgc">
        <h1 className="sf">Welcome <em className="g">back.</em></h1>
        <p className="sub">Everyone who believes in your work is right where you left them.</p>
        <div className="lgf">{children}</div>
        <p className="lgn">No account? <Link to="/book">Book a conversation</Link></p>
        {below}
      </div>
    </main>
  </div>;
}
