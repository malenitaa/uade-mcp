// `npm audit` con excepciones por aviso: npm solo sabe ignorar por severidad, y acá hace falta dejar
// pasar avisos puntuales sin dejar de frenar por los demás. Lo corre scripts/revisar.mjs:
//
//   node scripts/auditar.mjs produccion   # lo que se publica: frena por cualquier severidad
//   node scripts/auditar.mjs todo         # también lo de desarrollo: frena desde alta
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Avisos aceptados: id → paquete. El motivo y cuándo se sacan están en SECURITY.md ("Avisos conocidos").
export const ACEPTADOS = {
  'GHSA-42h4-gpjh-8xhf': 'domutils',
  'GHSA-qx47-vpjg-465w': 'domutils',
  'GHSA-f3vc-4w2g-4762': 'domutils',
  'GHSA-5pwf-qwq7-cwxj': 'domutils',
  'GHSA-pvqx-4ghw-x6gp': 'domutils',
  'GHSA-67qx-9g9r-35qr': 'domutils',
};
const SEVERIDADES = ['info', 'low', 'moderate', 'high', 'critical'];

export function avisosQueFrenan(informe, minima) {
  if (!informe?.vulnerabilities) throw new Error(`npm audit no devolvió un informe: ${informe?.message ?? 'respuesta vacía'}`);
  const avisos = Object.values(informe.vulnerabilities).flatMap((v) => v.via).filter((v) => typeof v === 'object');
  const unicos = [...new Map(avisos.map((a) => [`${a.name} ${a.url}`, a])).values()];
  return unicos.filter((a) => {
    if (ACEPTADOS[a.url.split('/').at(-1)] === a.name) return false;
    const nivel = SEVERIDADES.indexOf(a.severity);
    return nivel === -1 || nivel >= SEVERIDADES.indexOf(minima);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modo = process.argv[2];
  if (modo !== 'produccion' && modo !== 'todo') { console.log('uso: node scripts/auditar.mjs produccion|todo'); process.exit(2); }
  const { stdout } = spawnSync('npm', ['audit', '--json', ...(modo === 'produccion' ? ['--omit=dev'] : [])], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  const frenan = avisosQueFrenan(JSON.parse(stdout), modo === 'produccion' ? 'low' : 'high');
  for (const a of frenan) console.log(`${a.severity}  ${a.title}  ${a.url}`);
  process.exit(frenan.length ? 1 : 0);
}
