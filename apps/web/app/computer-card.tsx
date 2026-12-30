"use client";
import { openComputer } from "./computer-panel";
import { useApp } from "./ui";

/** In the conversation, one line per computer in the cloud that is on; its screen lives in the panel beside it. */
export default function ComputerCards() {
  const { data } = useApp();
  return <>{((data.computers ?? []) as any[]).map((c) => (
    <li key={c.session_id} className="pending">
      <button className="chip pc-chip" onClick={() => openComputer(c.session_id)} title="Ver a tela ao vivo">
        <span className="dot" data-tone={c.status === "owner" ? "amber" : "cyan"} /><span className="truncate">Computador na nuvem: {c.activity || c.goal}</span>
      </button>
    </li>
  ))}</>;
}
