// El historial como quedaría en otro plan: lo que PIA reconoce en la simulación de equivalencias, con
// la nota y el estado de la materia de origen. Quién reconoce es PIA; el historial solo aporta datos.
import type { MateriaSimulada } from '../pia/equivalencias.js';
import type { MateriaHistorial } from '../webcampus/parse.js';

export interface EnOtroPlan {
  materias: MateriaHistorial[]; // con los códigos del plan de destino, para buildImportLink
  conEquivalente: string[]; // tienen materia de origen, pero no hay nada para marcar todavía
  sinEquivalencia: string[];
  aprobadasQueNoCuentan: string[]; // aprobadas en el plan de origen que ninguna materia de destino usa
}

const APROBADAS = new Set<MateriaHistorial['situacion']>(['aprobada', 'equivalencia']);
const EN_CAMINO = new Set<MateriaHistorial['situacion']>(['cursando', 'final_pendiente']);

export function enOtroPlan(historial: MateriaHistorial[], simuladas: MateriaSimulada[]): EnOtroPlan {
  const propias = new Map(historial.map((m) => [m.codigo, m]));
  const r: EnOtroPlan = { materias: [], conEquivalente: [], sinEquivalencia: [], aprobadasQueNoCuentan: [] };
  for (const s of simuladas) {
    const propia = s.origen ? propias.get(s.origen.codigo) : undefined;
    const aprobada = !!propia && APROBADAS.has(propia.situacion);
    const destino = { codigo: s.codigo, nombre: s.materia };
    if (s.estado === 'reconocida') {
      // PIA la reconoce y el historial no la muestra aprobada: va sin nota, como una equivalencia.
      r.materias.push(propia && aprobada ? { ...propia, ...destino } : {
        ...destino, horas: null, anio: '', situacion: 'equivalencia', situacionTexto: '', nota: null, notaTexto: null,
        fechaAprobacion: null, fechaRegularizacion: null, vencimientoRegularidad: null, intentos: [],
      });
    } else if (propia && EN_CAMINO.has(propia.situacion)) {
      r.materias.push({ ...propia, ...destino });
    } else if (s.origen) {
      const por = s.origen.codigo !== s.codigo ? ` ← ${s.origen.codigo} ${s.origen.materia}` : '';
      r.conEquivalente.push(`${s.codigo} ${s.materia}${por}${aprobada ? ' (aprobada en tu historial, PIA todavía no la reconoce)' : ''}`);
    } else {
      r.sinEquivalencia.push(`${s.codigo} ${s.materia}`);
    }
  }
  const usadas = new Set(simuladas.map((s) => s.origen?.codigo));
  r.aprobadasQueNoCuentan = historial.filter((m) => APROBADAS.has(m.situacion) && !usadas.has(m.codigo)).map((m) => `${m.codigo} ${m.nombre}`);
  return r;
}
