#!/usr/bin/env node
/**
 * Baixa para public/enem/ as imagens das questões do ENEM hospedadas em
 * enem.dev, mantendo o mesmo caminho:
 *
 *   https://enem.dev/2016/questions/152/abc.png  →  public/enem/2016/questions/152/abc.png
 *
 * O banco continua guardando as URLs do enem.dev; o QuizGame troca pela cópia
 * local na hora de exibir (e volta pro enem.dev se a cópia não existir).
 *
 * Uso:
 *   node scripts/espelhar-imagens-enem.mjs --api
 *       todas as imagens de todas as questões da API do enem.dev (enunciado e
 *       alternativas, todos os anos e idiomas) — cobre qualquer importação
 *       feita com scripts/import-enem.js da API. Leva ~1-2 min (1 req/s).
 *   node scripts/espelhar-imagens-enem.mjs ../../../IC/IC/jornada-matemagica-api/migrations
 *   node scripts/espelhar-imagens-enem.mjs lista-de-urls.txt
 *       URLs do enem.dev encontradas nos arquivos/pastas indicados.
 *
 * Só baixa o que ainda não existe em public/enem — pode rodar de novo sempre
 * que entrarem questões novas (ex.: um ano novo do ENEM na API).
 */
import { readFile, readdir, stat, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DESTINO = join(RAIZ, "public", "enem");
// Qualquer arquivo de questão, sem filtrar extensão: o enem.dev tem .bmp e até
// GIFs com extensão .latex. O que vale é o conteúdo (ver pareceImagem).
// A pasta da questão é o nº ("152") ou nº-idioma ("95-espanhol").
const URL_RE = /https:\/\/enem\.dev\/\d{4}\/questions\/[^/\s"'()\\,\]]+\/[^\s"'()\\,\]]+/gi;
// Mesma regra, para uma URL isolada (sem /g, que guarda estado entre testes).
const URL_IMAGEM = new RegExp(`^${URL_RE.source}$`, "i");

// Confere a assinatura do arquivo (o Content-Type do enem.dev nem sempre é
// confiável): PNG, JPEG, GIF, BMP, WEBP ou SVG.
function pareceImagem(buf) {
  const inicio = buf.subarray(0, 16);
  const hex = inicio.toString("hex");
  const txt = buf.subarray(0, 512).toString("utf8").trimStart().toLowerCase();
  return (
    hex.startsWith("89504e47") ||                       // PNG
    hex.startsWith("ffd8ff") ||                         // JPEG
    inicio.toString("latin1").startsWith("GIF8") ||     // GIF
    inicio.toString("latin1").startsWith("BM") ||       // BMP
    (inicio.toString("latin1", 0, 4) === "RIFF" && inicio.toString("latin1", 8, 12) === "WEBP") ||
    txt.startsWith("<svg") || (txt.startsWith("<?xml") && txt.includes("<svg"))
  );
}
const EXT_TEXTO = /\.(sql|json|js|mjs|txt|csv|md)$/i;
const CONCORRENCIA = 6;
const API = "https://api.enem.dev/v1";
const API_INTERVALO_MS = 1100; // limite da API: 1 req/s

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// Percorre todas as questões da API e junta as imagens que o import-enem.js
// grava no banco: `files` do enunciado e `file` de cada alternativa.
async function urlsDaApi() {
  let ultima = 0;
  async function get(caminho) {
    for (let tentativa = 1; tentativa <= 6; tentativa++) {
      const espera = ultima + API_INTERVALO_MS - Date.now();
      if (espera > 0) await dormir(espera);
      ultima = Date.now();
      const res = await fetch(API + caminho);
      if (res.status === 429) { await dormir(10_000); continue; }
      if (!res.ok) throw Object.assign(new Error(`GET ${caminho} -> ${res.status}`), { status: res.status });
      return res.json();
    }
    throw new Error(`GET ${caminho}: 429 persistente`);
  }

  const urls = new Set();
  let questoes = 0;
  for (const { year } of await get("/exams")) {
    let offset = 0, limit = 50, mais = true;
    while (mais) {
      let pagina;
      try {
        pagina = await get(`/exams/${year}/questions?limit=${limit}&offset=${offset}`);
      } catch (err) {
        if ((err.status === 400 || err.status === 422) && limit > 10) { limit = 10; continue; }
        throw err;
      }
      for (const q of pagina.questions) {
        questoes++;
        const candidatas = [
          ...(Array.isArray(q.files) ? q.files : []),
          ...(Array.isArray(q.alternatives) ? q.alternatives.map((a) => a && a.file) : []),
        ];
        for (const u of candidatas) if (typeof u === "string" && URL_IMAGEM.test(u)) urls.add(u);
      }
      mais = pagina.metadata.hasMore;
      offset += limit;
    }
    console.log(`  ${year}: ok`);
  }
  console.log(`${questoes} questões lidas na API.`);
  return urls;
}

async function coletarArquivos(caminho) {
  const s = await stat(caminho);
  if (s.isFile()) return [caminho];
  const saida = [];
  for (const nome of await readdir(caminho)) {
    if (nome === "node_modules" || nome.startsWith(".")) continue;
    const filho = join(caminho, nome);
    const fs = await stat(filho);
    if (fs.isDirectory()) saida.push(...(await coletarArquivos(filho)));
    else if (EXT_TEXTO.test(nome)) saida.push(filho);
  }
  return saida;
}

// Caminho local da URL, garantindo que fica dentro de public/enem.
function destinoDe(url) {
  const caminho = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, "");
  const alvo = resolve(DESTINO, caminho);
  if (!alvo.startsWith(DESTINO + sep)) throw new Error(`caminho inválido: ${url}`);
  return alvo;
}

async function existe(arquivo) {
  try { return (await stat(arquivo)).size > 0; } catch { return false; }
}

async function baixar(url) {
  const alvo = destinoDe(url);
  if (await existe(alvo)) return "ja-existe";
  const res = await fetch(url);
  if (res.status === 404) return "nao-existe-na-origem";
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const dados = Buffer.from(await res.arrayBuffer());
  if (!pareceImagem(dados)) {
    throw new Error(`não é imagem (${res.headers.get("content-type") || "sem tipo"})`);
  }
  await mkdir(dirname(alvo), { recursive: true });
  await writeFile(alvo, dados);
  return "baixada";
}

async function main() {
  const args = process.argv.slice(2);
  const usarApi = args.includes("--api");
  const entradas = args.filter((a) => a !== "--api");
  if (!usarApi && entradas.length === 0) {
    console.error("Uso: node scripts/espelhar-imagens-enem.mjs --api | <arquivo-ou-pasta> [...]");
    process.exit(2);
  }

  const urls = usarApi ? await urlsDaApi() : new Set();
  for (const entrada of entradas) {
    for (const arq of await coletarArquivos(resolve(entrada))) {
      for (const m of (await readFile(arq, "utf8")).matchAll(URL_RE)) urls.add(m[0]);
    }
  }
  console.log(`${urls.size} URL(s) do enem.dev encontrada(s).`);

  const fila = [...urls];
  const contagem = { "baixada": 0, "ja-existe": 0, "nao-existe-na-origem": 0 };
  const falhas = [];
  const ausentes = [];
  async function trabalhador() {
    while (fila.length) {
      const url = fila.shift();
      try {
        const r = await baixar(url);
        contagem[r]++;
        if (r === "nao-existe-na-origem") ausentes.push(url);
      } catch (err) {
        falhas.push(`${url} → ${err.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCORRENCIA }, trabalhador));

  console.log(`Baixadas: ${contagem["baixada"]} | Já existiam: ${contagem["ja-existe"]}`);
  if (ausentes.length) {
    console.log(`404 no enem.dev (ignoradas): ${ausentes.length}`);
    ausentes.forEach((u) => console.log(`  ${u}`));
  }
  if (falhas.length) {
    console.error(`Falharam: ${falhas.length} (rode de novo para tentar outra vez)`);
    falhas.forEach((f) => console.error(`  ${f}`));
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
