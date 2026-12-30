// Resumen de una inscripción (materia o examen previo), solo lectura. El MCP no inscribe: arma el
// resumen exacto de lo que pasaría y abre la ventana de inscripción con la sesión iniciada; la
// persona hace la inscripción y aprieta Finalizar en PIA.
import type { VentanaInscripcion } from '../inscripciones/index.js';
import type { ExamenPrevio } from '../webcampus/previos.js';
import type { ClaseOfertada } from '../webcampus/parse.js';
import { ErrorDeUso } from '../../error-de-uso.js';
import { sinLetra } from '../../codigos.js';

export interface FuentesClase {
  ventanas(): Promise<VentanaInscripcion[]>;
  oferta(materia: string): Promise<ClaseOfertada[]>;
}

export interface FuentesPrevio {
  ventanas(): Promise<VentanaInscripcion[]>;
  examenes(materia: string): Promise<ExamenPrevio[]>;
  // Si se puede rendir según historial + correlativas (uade_eligible_subjects).
  // `aviso`: se arma el resumen igual, pero hay algo que no se pudo confirmar (regularidad vencida).
  // `vence`: hasta cuándo vale la regularidad (ISO; WebCampus publica solo aaaa-mm). null: no se sabe.
  puedeRendir(materia: string): Promise<{ ok: boolean; motivo?: string; aviso?: string; vence?: { fecha: string; calculado: boolean } | null }>;
}

const ddmmaaaa = (iso: string | null): string => {
  if (!iso) return 'sin fecha';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/);
  return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}` : iso;
};

const PASOS_FINALES = 'La inscripción la hacés vos en PIA: cuando llegues a la pantalla con el resumen y el arancel, revisalo y recién ahí apretá Finalizar.';

// `ventana`: la que se va a abrir. Sin ella van todas las abiertas, sin elegir una.
export async function resumenClase(fuentes: FuentesClase, materia: string, clase: string, ventana?: VentanaInscripcion): Promise<string> {
  const ventanas = await fuentes.ventanas();
  const abiertas = ventana ? [ventana] : ventanas.filter((v) => v.tipo === 'inscripcion' && v.abierta);
  if (!abiertas.length) throw new Error('No hay ninguna ventana de inscripción a materias abierta ahora.');
  const clases = await fuentes.oferta(materia);
  const elegida = clases.find((c) => c.clase === clase);
  if (!elegida) {
    const lista = clases.map((c) => `${c.clase} (${c.sede}, ${c.turno}, ${c.dias.join('/')} ${c.horario ?? ''})`).join('; ');
    throw new ErrorDeUso(`No encontré la clase ${clase} de ${materia}. Clases programadas: ${lista || 'ninguna'}.`);
  }
  // Puede haber varias (materias, intensivos) o ser la de otra cursada: van todas, sin elegir una.
  const bajas = ventanas.filter((v) => v.tipo === 'bajas_o_cambios').map((v) => `${v.nombre} (del ${ddmmaaaa(v.desde)} al ${ddmmaaaa(v.hasta)})`);
  return [
    'INSCRIPCIÓN A MATERIA: todavía no se hizo nada.',
    `Materia: ${elegida.materia} (${elegida.codigo})`,
    `Clase: ${elegida.clase} · ${elegida.sede} · turno ${elegida.turno} · ${elegida.dias.join('/')} ${elegida.horario ?? ''}`,
    `Cursada: del ${ddmmaaaa(elegida.desde)} al ${ddmmaaaa(elegida.hasta)} · ${elegida.regimenAprobacion ?? ''}`,
    `${ventana ? 'Ventana' : 'Ventanas abiertas'}: ${abiertas.map((v) => `${v.nombre} (cierra el ${ddmmaaaa(v.hasta)})`).join('; ')}`,
    bajas.length
      ? `Ventanas de bajas o cambios publicadas: ${bajas.join('; ')}. Fijate por el nombre cuál corresponde a esta cursada.`
      : 'No hay ninguna ventana de bajas publicada ahora: todavía no se sabe hasta cuándo te podés dar de baja. Volvé a mirar con uade_enrollment_windows.',
    'Consecuencias: genera cuotas en tu cuenta corriente y ocupa un cupo. Los cursos intensivos pueden retener cuotas: PIA te muestra esas condiciones antes de agregar al carrito.',
    PASOS_FINALES,
  ].join('\n');
}

// `elegida`: como `ventana` en resumenClase.
export async function resumenPrevio(fuentes: FuentesPrevio, materia: string, elegida?: VentanaInscripcion): Promise<string> {
  const abiertas = elegida ? [elegida] : (await fuentes.ventanas()).filter((v) => v.tipo === 'examenes' && v.abierta);
  if (!abiertas.length) throw new Error('No hay ninguna ventana de inscripción a exámenes previos abierta ahora.');
  const puede = await fuentes.puedeRendir(materia);
  if (!puede.ok) throw new ErrorDeUso(`Según tu historial y las correlativas no podés rendir ${materia}: ${puede.motivo}.`);
  // Sin la letra: salen la mesa presencial y la online, y cada una se muestra con su código.
  const examenes = await fuentes.examenes(sinLetra(materia));
  if (!examenes.length) throw new ErrorDeUso(`No encontré ${materia} en el cronograma de previos publicado.`);
  // Por mes, como la elegibilidad: la mesa del mismo mes en que vence no se da por perdida.
  const { vence } = puede;
  const tarde = vence ? [...new Set(examenes.map((e) => e.fecha).filter((f) => f !== null && f.slice(0, 7) > vence.fecha.slice(0, 7)))] : [];
  const hastaMes = vence ? `${vence.fecha.slice(5, 7)}/${vence.fecha.slice(0, 4)}` : '';
  const codigos = [...new Set(examenes.map((e) => e.codigo))];
  const lineas = examenes.map((e) => `${codigos.length > 1 ? `${e.codigo} · ` : ''}${e.sede} · ${e.fechaTexto ? `"${e.fechaTexto}" (así lo publicó UADE: no se pudo leer como fecha)` : ddmmaaaa(e.fecha)}${e.hora ? ` ${e.hora}` : ''}${e.clase ? ` · clase ${e.clase}` : ''}${e.aula ? ` · aula ${e.aula}` : ''}`);
  return [
    'INSCRIPCIÓN A EXAMEN PREVIO: todavía no se hizo nada.',
    `Materia: ${examenes[0]!.materia} (${codigos.join(' y ')})`,
    ...(puede.aviso ? [puede.aviso] : []),
    // Va siempre: la mesa que se confirma sale de PIA y puede no ser ninguna del cronograma.
    ...(vence ? [`Regularidad: vale hasta ${hastaMes} inclusive${vence.calculado ? ' (WebCampus no publica la fecha: está calculada a 2 años de la regularización)' : ''}. Fijate que el examen que elijas sea antes.`] : []),
    ...(vence === null ? ['No se sabe hasta cuándo vale tu regularidad: consultalo antes de inscribirte.'] : []),
    ...(tarde.length ? [`OJO: estas mesas son después de que venza tu regularidad (${hastaMes}): ${tarde.map(ddmmaaaa).join(', ')}. No se pudo confirmar que puedas rendir en ellas: consultalo antes de inscribirte.`] : []),
    `Fechas en el cronograma: ${lineas.join('; ')}`,
    `${abiertas.length > 1 ? 'Ventanas abiertas' : 'Ventana'}: ${abiertas.map((v) => `${v.nombre}, del ${ddmmaaaa(v.desde)} al ${ddmmaaaa(v.hasta)}`).join('; ')}. Cada examen puede cerrar antes: PIA muestra el límite.`,
    'Consecuencias: al Finalizar se factura el derecho a examen (PIA muestra el monto y el vencimiento en la última pantalla) y la inscripción a examen no se puede dar de baja.',
    PASOS_FINALES,
  ].join('\n');
}
