// Un aula por su id, de cualquier cuatrimestre: WebCampus publica el que viene antes de que termine el
// actual, y los apuntes de lo ya cursado se siguen usando para los finales.
import { cache, TTL } from '../cache/cache.js';
import { ErrorDeUso } from '../error-de-uso.js';
import { NoProcesadoError } from '../sources/webcampus/client.js';
import type { WebCampus } from '../sources/webcampus/index.js';
import { PageChangedError, type Aula } from '../sources/webcampus/parse.js';

export async function buscarAula(wc: WebCampus, idAula: string): Promise<Aula> {
  // Mismas claves y mismo valor que webcampus_current_courses: el objeto cursada entero.
  const { value: ultima } = await cache.get('cursada:', TTL.corto, () => wc.cursada());
  const enLaUltima = ultima.aulas.find((a) => a.idAula === idAula);
  if (enLaUltima) return enLaUltima;
  const { value: periodos } = await cache.get('periodos', TTL.dia, () => wc.periodos());
  let falla: PageChangedError | NoProcesadoError | undefined;
  for (const { id } of periodos) { // del más nuevo al más viejo
    if (id === ultima.periodo.id) continue;
    try {
      const { value } = await cache.get(`cursada:${id}`, TTL.corto, () => wc.cursada(id));
      const aula = value.aulas.find((a) => a.idAula === idAula);
      if (aula) return aula;
    } catch (err) {
      if (!(err instanceof PageChangedError || err instanceof NoProcesadoError)) throw err; // sesión vencida o sin red: con los otros pasaría lo mismo
      falla ??= err;
    }
  }
  throw falla ?? new ErrorDeUso(`No encontré el aula ${idAula} en tus cursos.`);
}
