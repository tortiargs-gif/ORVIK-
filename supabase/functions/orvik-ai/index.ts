// Orvik · lector de horarios con IA (Supabase Edge Function)
// La clave de Anthropic vive solo aquí, como secreto ANTHROPIC_API_KEY. Nunca va en la app.
const MODEL = "claude-sonnet-5-5";
const DAY_MAX = Number(Deno.env.get("ORVIK_AI_DAY_MAX") || "300"); // lecturas máximas al día (todas las personas juntas)
const ORIGINS = ["https://tortiargs-gif.github.io", "null"]; // la web y la app abierta como archivo
const MAX_FILES = 4, MAX_B64 = 5_000_000; // ~3,7 MB por archivo

const PROMPT = 'Extrae la rutina semanal de lo anterior. Responde SOLO con JSON: {"Lun":[["HH:MM","HH:MM","actividad"]],"Mar":[],"Mié":[],"Jue":[],"Vie":[],"Sáb":[],"Dom":[],"notas":{"Lun":"texto de entrenamiento o notas del día"}}. Cada bloque es [hora de empezar, hora de terminar, actividad]; si no sabes cuándo termina, deja la segunda hora vacía "". Usa 24 horas, ordena por hora y deja vacío el día sin datos.';

function cors(origin: string | null) {
  const o = origin && ORIGINS.includes(origin) ? origin : ORIGINS[0];
  return { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const out = (b: unknown, s: number, h: Record<string, string>) => new Response(JSON.stringify(b), { status: s, headers: { ...h, "content-type": "application/json" } });

async function bump(): Promise<number> {
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return 0;
  try {
    const r = await fetch(url + "/rest/v1/rpc/orvik_ai_bump", { method: "POST", headers: { apikey: key, authorization: "Bearer " + key, "content-type": "application/json" }, body: "{}" });
    return r.ok ? Number(await r.json()) || 0 : 0;
  } catch { return 0; }
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return out({ error: "Método no permitido" }, 405, h);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return out({ error: "Falta la clave en el servidor" }, 503, h);
  let body: { files?: { t: string; d: string }[]; text?: string };
  try { body = await req.json(); } catch { return out({ error: "Datos no válidos" }, 400, h); }
  const files = (body.files || []).slice(0, MAX_FILES).filter((f) => f && typeof f.d === "string" && f.d.length <= MAX_B64 && /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/.test(f.t));
  const text = typeof body.text === "string" ? body.text.slice(0, 4000) : "";
  if (!files.length && !text.trim()) return out({ error: "No hay nada que leer" }, 400, h);
  if (await bump() > DAY_MAX) return out({ error: "Hoy ya se han leído muchos horarios. Prueba mañana." }, 429, h);

  const content: unknown[] = files.map((f) => f.t === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: f.t, data: f.d } }
    : { type: "image", source: { type: "base64", media_type: f.t, data: f.d } });
  if (text.trim()) content.push({ type: "text", text });
  content.push({ type: "text", text: PROMPT });

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: MODEL, max_tokens: 3000, messages: [{ role: "user", content }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return out({ error: "La IA no respondió" }, 502, h);
  const txt = (j.content || []).map((x: { text?: string }) => x.text || "").join("");
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) return out({ error: "Respuesta sin datos" }, 502, h);
  try { return out({ data: JSON.parse(m[0]) }, 200, h); } catch { return out({ error: "Respuesta sin datos" }, 502, h); }
});
