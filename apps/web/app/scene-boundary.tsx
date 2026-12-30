"use client";
import { Component, Fragment, type ReactNode } from "react";

/**
 * Keeps a failure of a 3D view inside that view: the conversation, the call and the rest of the page go on.
 * A first failure is retried once by itself (a lost GPU context, a refused WebGL context); after that the view
 * says what happened and offers to try again. Code of a version that was replaced by a newer publication can only
 * come back with a reload, so that case says so and waits for the owner.
 */
type Props = { children: ReactNode; label: string; onGiveUp?: () => void };
type State = { error: Error | null; tries: number; key: number };

const stale = (e: Error) => /chunk|Loading CSS|dynamically imported module|Importing a module script failed/i.test(`${e.name} ${e.message}`);

export class SceneBoundary extends Component<Props, State> {
  state: State = { error: null, tries: 0, key: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    // diagnostics stay in the console of the browser (never in the conversation)
    console.error(`[${this.props.label}] falha isolada:`, error);
    if (stale(error) || this.state.tries >= 1) return;
    this.timer = setTimeout(() => this.retry(), 1200);
  }
  componentWillUnmount() { clearTimeout(this.timer); }
  retry = () => this.setState((s) => ({ error: null, tries: s.tries + 1, key: s.key + 1 }));
  render() {
    const e = this.state.error;
    if (!e) return <Fragment key={this.state.key}>{this.props.children}</Fragment>;
    const old = stale(e);
    return (
      <div className="scene-fault" role="alert">
        <strong>{old ? `${this.props.label}: há uma versão nova publicada` : `${this.props.label} parou`}</strong>
        <p>{old ? "Esta tela ainda é da versão anterior e o código 3D dela não existe mais no servidor. A conversa continua; recarregue quando puder." : this.state.tries < 1 ? "Tentando de novo…" : e.message.slice(0, 200)}</p>
        <div>
          {old ? <button onClick={() => location.reload()}>Recarregar</button> : <button onClick={this.retry}>Tentar de novo</button>}
          {this.props.onGiveUp && <button onClick={this.props.onGiveUp}>Fechar</button>}
        </div>
      </div>
    );
  }
}

/** Dynamic import that tries once more after a short wait (a dropped connection, not a missing file). */
export function retryImport<T>(load: () => Promise<T>): () => Promise<T> {
  return () => load().catch((e) => new Promise<T>((ok, fail) => setTimeout(() => load().then(ok, () => fail(e)), 900)));
}
