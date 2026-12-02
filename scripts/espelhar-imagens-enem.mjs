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
 * Uso (procura URLs do enem.dev nos arquivos/pastas indicados):
 *   node scripts/espelhar-imagens-enem.mjs ../../../IC/IC/jornada-matemagica-api/migrations
 *   node scripts/espelhar-imagens-enem.mjs lista-de-urls.txt
 *
 * Só baixa o que ainda não existe em public/enem — pode rodar de novo sempre
 * que entrarem questões novas.
 */
import { readFile, readdir, stat, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DESTINO = join(RAIZ, "public", "enem");
const URL_RE = /https:\/\/enem\.dev\/\d{4}\/questions\/[^\s"'()\\]+?\.(?:png|jpe?g|gif|webp|svg)/gi;
const EXT_TEXTO = /\.(sql|json|js|mjs|txt|csv|md)$/i;
const CONCORRENCIA = 6;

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
  const tipo = res.headers.get("content-type") || "";
  if (!tipo.startsWith("image/")) throw new Error(`não é imagem (${tipo})`);
  const dados = Buffer.from(await res.arrayBuffer());
  await mkdir(dirname(alvo), { recursive: true });
  await writeFile(alvo, dados);
  return "baixada";
}

async function main() {
  const entradas = process.argv.slice(2);
  if (entradas.length === 0) {
    console.error("Uso: node scripts/espelhar-imagens-enem.mjs <arquivo-ou-pasta> [...]");
    process.exit(2);
  }

  const urls = new Set();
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
