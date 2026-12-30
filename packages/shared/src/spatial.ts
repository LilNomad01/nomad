import { z } from "zod";
/** What the 3D lab understands, the same for the owner's typed/spoken commands and for the brain (MCP). */
export const SPATIAL_ACTIONS = ["explode", "assemble", "isolate", "show_all", "hide", "show", "transparent", "opaque", "select", "focus", "measure",
  "rotate", "zoom", "reset", "annotate", "move", "explain", "opacity", "shell", "mechanism", "restore"] as const;
export const spatialCommand = z.object({
  action: z.enum(SPATIAL_ACTIONS),
  part: z.string().max(200).optional().describe("nome (ou parte do nome) do componente, como aparece em spatial_state; também \"carcaça\" (camada externa) e \"mecanismo interno\" quando o modelo marca as camadas"),
  parts: z.array(z.string().max(200)).max(400).optional().describe("várias peças de uma vez (isolate, hide, show, opacity, select)"),
  all: z.boolean().optional().describe("opacity: todas as peças"),
  except: z.array(z.string().max(200)).max(400).optional().describe("opacity com all: menos estas"),
  value: z.number().min(-1000).max(1000).optional().describe("explode: 0-1; transparent/opacity/shell: opacidade 0-1; rotate: graus; zoom: fator; move: deslocamento em mm; mechanism: 1 liga, 0 para"),
  delta: z.number().min(-1).max(1).optional().describe("explode relativo: +0.3 = explode mais, -0.3 = junta um pouco"),
  text: z.string().max(500).optional().describe("annotate: texto da anotação"),
});
export type SpatialCommand = z.infer<typeof spatialCommand>;
