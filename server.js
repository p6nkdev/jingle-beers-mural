// Jingle Beers · Atlética Fatec ZL
// Servidor do mural: página, API de recados e moderação. Sem dependências externas.
import http from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || join(DIR, "data");
const ADMIN_SENHA = process.env.ADMIN_SENHA || "";
const INFO = process.env.EVENTO_INFO || "";
const URL_PUBLICA = process.env.URL_PUBLICA || "";
const TRUST_PROXY = process.env.TRUST_PROXY === "true";
const LIMITE_POR_MIN = Number(process.env.LIMITE_POR_MIN || 5);

// ---------- banco ----------
await mkdir(DATA_DIR, { recursive: true });
const db = new DatabaseSync(join(DATA_DIR, "recados.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS recados (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    nome      TEXT NOT NULL,
    mensagem  TEXT NOT NULL,
    criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    oculto    INTEGER NOT NULL DEFAULT 0
  );
`);
const q = {
  publicos: db.prepare("SELECT id, nome, mensagem, criado_em AS data FROM recados WHERE oculto = 0 ORDER BY id DESC LIMIT 300"),
  todos: db.prepare("SELECT id, nome, mensagem, criado_em AS data, oculto FROM recados ORDER BY id DESC"),
  inserir: db.prepare("INSERT INTO recados (nome, mensagem) VALUES (?, ?)"),
  ocultar: db.prepare("UPDATE recados SET oculto = ? WHERE id = ?"),
  apagar: db.prepare("DELETE FROM recados WHERE id = ?"),
};

// ---------- páginas (lidas uma vez) ----------
const paginas = {
  "/": await readFile(join(DIR, "public", "index.html")),
  "/admin": await readFile(join(DIR, "public", "admin.html")),
};
const estaticos = {
  "/logo.webp": [await readFile(join(DIR, "public", "logo.webp")), "image/webp"],
  "/qrcode.min.js": [await readFile(join(DIR, "public", "qrcode.min.js")), "text/javascript; charset=utf-8"],
};
const configJs =`window.JB_CONFIG=${JSON.stringify({ INFO, URL_PUBLICA }).replace(/</g, "\\u003c")};`;

// ---------- utilitários ----------
const SEGURANCA = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};
function enviar(res, status, corpo, tipo = "application/json; charset=utf-8", extra = {}) {
  const dados = typeof corpo === "string" || Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo);
  res.writeHead(status, { "Content-Type": tipo, "Cache-Control": "no-store", ...SEGURANCA, ...extra });
  res.end(dados);
}
function lerCorpo(req, max = 4096) {
  return new Promise((ok, erro) => {
    let tam = 0; const partes = [];
    req.on("data", c => {
      tam += c.length;
      if (tam > max) { erro(Object.assign(new Error("grande demais"), { status: 413 })); req.destroy(); }
      else partes.push(c);
    });
    req.on("end", () => {
      try { ok(JSON.parse(Buffer.concat(partes).toString("utf8") || "{}")); }
      catch { erro(Object.assign(new Error("json inválido"), { status: 400 })); }
    });
    req.on("error", erro);
  });
}
const limpar = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
const ip = req => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "?";

// limite simples de envios por IP (janela de 1 minuto)
const envios = new Map();
function podeEnviar(chave) {
  const agora = Date.now();
  const lista = (envios.get(chave) || []).filter(t => agora - t < 60_000);
  if (lista.length >= LIMITE_POR_MIN) { envios.set(chave, lista); return false; }
  lista.push(agora); envios.set(chave, lista); return true;
}
setInterval(() => { const agora = Date.now(); for (const [k, v] of envios) if (v.every(t => agora - t > 60_000)) envios.delete(k); }, 60_000).unref();

const hash = s => createHash("sha256").update(s).digest();
function ehAdmin(req) {
  if (!ADMIN_SENHA) return false;
  const tok = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return tok.length > 0 && timingSafeEqual(hash(tok), hash(ADMIN_SENHA));
}

// ---------- rotas ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const get = req.method === "GET" || req.method === "HEAD";
  try {
    if (get && paginas[p]) return enviar(res, 200, paginas[p], "text/html; charset=utf-8", { "Cache-Control": "no-cache" });
    if (get && estaticos[p]) return enviar(res, 200, estaticos[p][0], estaticos[p][1], { "Cache-Control": "public, max-age=86400" });
    if (get && p === "/config.js") return enviar(res, 200, configJs, "text/javascript; charset=utf-8");
    if (get && p === "/saude") return enviar(res, 200, { ok: true });

    if (p === "/api/recados") {
      if (req.method === "GET") return enviar(res, 200, { ok: true, mensagens: q.publicos.all() });
      if (req.method === "POST") {
        const d = await lerCorpo(req);
        if (d.site) return enviar(res, 200, { ok: true }); // armadilha anti-robô
        const nome = limpar(d.nome, 40), mensagem = limpar(d.mensagem, 500);
        if (nome.length < 2) return enviar(res, 400, { ok: false, erro: "Coloca seu nome." });
        if (mensagem.length < 2) return enviar(res, 400, { ok: false, erro: "Escreve uma mensagem." });
        if (!podeEnviar(ip(req))) return enviar(res, 429, { ok: false, erro: "Calma! Espera um minutinho pra mandar de novo." });
        q.inserir.run(nome, mensagem);
        return enviar(res, 201, { ok: true });
      }
      return enviar(res, 405, { ok: false });
    }

    if (p.startsWith("/api/admin/")) {
      if (!ehAdmin(req)) return enviar(res, 401, { ok: false, erro: "Senha errada." });
      if (req.method === "GET" && p === "/api/admin/recados") return enviar(res, 200, { ok: true, mensagens: q.todos.all() });
      const m = p.match(/^\/api\/admin\/recados\/(\d+)$/);
      if (m && req.method === "PATCH") {
        const d = await lerCorpo(req);
        q.ocultar.run(d.oculto ? 1 : 0, Number(m[1]));
        return enviar(res, 200, { ok: true });
      }
      if (m && req.method === "DELETE") { q.apagar.run(Number(m[1])); return enviar(res, 200, { ok: true }); }
      return enviar(res, 404, { ok: false });
    }

    enviar(res, 404, "Não encontrado", "text/plain; charset=utf-8");
  } catch (e) {
    if (!e.status) console.error(e);
    enviar(res, e.status || 500, { ok: false, erro: e.status ? e.message : "Erro no servidor." });
  }
});

server.listen(PORT, () => console.log(`Jingle Beers no ar em http://localhost:${PORT}  (admin: ${ADMIN_SENHA ? "/admin" : "desativado, defina ADMIN_SENHA"})`));
const parar = () => server.close(() => { db.close(); process.exit(0); });
process.on("SIGTERM", parar);
process.on("SIGINT", parar);
