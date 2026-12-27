import { ErrorDeUso } from '../error-de-uso.js';

// Si dos tools manejan la ventana a la vez, una puede navegar debajo de la otra (y lo que la persona
// confirmó puede no ser lo que hay en pantalla). Exámenes y materias tienen cada uno su pestaña, pero
// no se sabe si PIA acepta dos recorridos a la vez (#176). De a una, también entre pia.ts y planuade.ts.
let ventanaEnUso = false;
export async function conVentana<T>(fn: () => Promise<T>): Promise<T> {
  if (ventanaEnUso) throw new ErrorDeUso('Hay otra operación en curso en la ventana de inscripciones (puede estar esperando tu confirmación). Terminala o cancelala y volvé a pedirlo.');
  ventanaEnUso = true;
  try {
    return await fn();
  } finally {
    ventanaEnUso = false;
  }
}
