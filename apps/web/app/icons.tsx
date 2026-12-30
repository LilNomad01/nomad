const PATHS: Record<string, string> = {
  "Command Center": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 1v4M12 19v4M1 12h4M19 12h4",
  Conversa: "M4 5h16v11H10l-5 4v-4H4zM8 9h8M8 12h5",
  "Laboratório 3D": "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z M12 12l8-4.5 M12 12v9 M12 12L4 7.5",
  "Neural Map": "M4 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M16 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M9.5 12a2.5 2.5 0 1 0 5.0 0a2.5 2.5 0 1 0 -5.0 0 M3 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M17 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M7.5 7.3l2.8 3M16.5 6.5l-2.8 3.6M6.8 16.8l3.3-3.2M17.3 16.9l-3.4-3.2",
  Atividade: "M4 6h2M4 12h2M4 18h2M9 6h11M9 12h8M9 18h10",
  "Autônoma": "M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2M12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6",
  Rede: "M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm14 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM6.5 6.5l4 4M17.500 6.500l-4 4M12 14v4",
  Agentes: "M12 2l8.500 5v10L12 22l-8.500-5V7zM12 8a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Zm-4 9c.7-2.600 7.300-2.600 8 0",
  "Operações": "M3 12h4l3-8 4 16 3-8h4",
  "Aprovações": "M12 2l8 3v6c0 5-3.500 9-8 11-4.500-2-8-6-8-11V5zM8.500 12l2.500 2.500 4.500-5",
  Projetos: "M3 6h7l2 2.500h9V19H3z",
  "Memória": "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  "Automações": "M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5M12 8v4.500l3 2",
  "Inteligência": "M4 20V10M10 20V4M16 20v-7M22 20H2",
  Registros: "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
  Ajustes: "M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M16 4v4M8 10v4M18 16v4",
  Mais: "M5 12h.01M12 12h.01M19 12h.01",
  Buscar: "M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13ZM15.500 15.500L21 21",
  Enviar: "M4 12l16-8-6 17-3-7z",
  Anexar: "M20 11l-8 8a5 5 0 0 1-7-7l9-9a3.500 3.500 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8",
  Cadeado: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  Camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  Telefone: "M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 6a2 2 0 0 1 2-2z",
  Microfone: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  Onda: "M3 12h2M7 8v8M11 5v14M15 8v8M19 10v4M21 12h0",
  Tema: "M12 3a9 9 0 1 0 9 9c-5 2-11-4-9-9Z",
};

export const Icon = ({ name, size = 18 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "Mais" ? 3 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name] ?? PATHS.Mais} />
  </svg>
);
